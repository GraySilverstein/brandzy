import crypto from 'node:crypto';
import { z } from 'zod';
import { getDatabase } from '../db/connection.js';
import { AppError } from '../middleware/errorHandler.js';
import { AIOrchestratorService } from './ai-orchestrator.service.js';
import type { AIProviderAdapter } from '../adapters/ai/ai-provider.interface.js';
import { auditService } from './audit.service.js';
import { masterIntelligenceEngine } from '../engine/master-intelligence-engine.js';

/**
 * Spoken-command intent gateway (Stage 10).
 *
 * Turns a transcript ("Change the price of The Minimal Snowboard to 800")
 * into ONE governed action proposal. The model only interprets language:
 * the product, its GIDs and its current price come from the tenant's own
 * mirrored Shopify catalogue, and the price is applied later by the
 * governed executor after a human authorizes the action. The model can
 * therefore never name a product Brandzy does not have, nor execute anything.
 *
 * Nothing is fabricated when interpretation fails: an unusable provider, an
 * unknown product, an unsupported command or low confidence are explicit
 * refusals, never a guessed action.
 */

export const CommandIntentSchema = z.object({
  intent: z.enum(['set_product_price', 'unsupported']),
  productQuery: z.string().max(200).nullable(),
  newPrice: z.number().min(0).max(1_000_000).nullable(),
  confidence: z.number().min(0).max(1),
  rationale: z.string().max(600),
});

export type CommandIntent = z.infer<typeof CommandIntentSchema>;

/** Below this the model is guessing; the command is refused instead. */
export const MIN_COMMAND_CONFIDENCE = 0.5;
/** Below this the transcript does not name a catalogue product clearly enough. */
const MIN_PRODUCT_MATCH_SCORE = 0.6;

export interface CatalogueEntry {
  productId: string;
  title: string;
  handle: string;
  price: number;
  currency: string;
  productGid: string;
  variantId: string;
  variantGid: string;
}

export interface CommandPrepareResult {
  intentSource: 'gemini';
  model: string | null;
  intent: CommandIntent;
  command: string;
  product: {
    id: string;
    title: string;
    currentPrice: number;
    currency: string;
    productGid: string;
    variantGid: string;
  };
  action: ReturnType<typeof masterIntelligenceEngine.governedExecution.proposeAction>;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokens(text: string): string[] {
  return normalize(text).split(' ').filter(Boolean);
}

/**
 * Reads the tenant's mirrored Shopify catalogue. Only real synced rows are
 * eligible: a product without external GIDs cannot be executed against.
 */
/**
 * Shopify's mirrored `external_id` is the bare numeric id; the Admin API
 * mutations need the full global id. Values that already carry a gid://
 * prefix pass through untouched.
 */
function toGid(kind: 'Product' | 'ProductVariant', raw: string): string {
  return raw.startsWith('gid://') ? raw : `gid://shopify/${kind}/${raw}`;
}

export function readCatalogue(organizationId: string): CatalogueEntry[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT p.id, p.title, p.handle, p.price, p.currency, p.external_id,
              v.id AS variant_id, v.external_variant_id, v.price AS variant_price
       FROM products p
       JOIN product_variants v ON v.product_id = p.id AND v.organization_id = p.organization_id
       WHERE p.organization_id = ?
         AND p.external_provider = 'shopify'
         AND p.external_id IS NOT NULL
         AND v.external_variant_id IS NOT NULL
       ORDER BY p.updated_at DESC`
    )
    .all(organizationId) as Array<{
    id: string;
    title: string;
    handle: string | null;
    price: number;
    currency: string;
    external_id: string;
    variant_id: string;
    external_variant_id: string;
    variant_price: number | null;
  }>;

  // One entry per product (first variant) so a multi-variant product does not
  // crowd the prompt or the match.
  const seen = new Set<string>();
  const entries: CatalogueEntry[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    entries.push({
      productId: row.id,
      title: row.title,
      handle: row.handle || '',
      price: Number(row.variant_price ?? row.price),
      currency: row.currency || 'USD',
      productGid: toGid('Product', row.external_id),
      variantId: row.variant_id,
      variantGid: toGid('ProductVariant', row.external_variant_id),
    });
  }
  return entries;
}

/** Deterministic resolution against the tenant's own catalogue. */
export function matchCatalogueProduct(
  entries: CatalogueEntry[],
  query: string | null
): { entry: CatalogueEntry; score: number } | null {
  if (!query || !query.trim()) return null;
  const queryTokens = tokens(query);
  if (queryTokens.length === 0) return null;
  const normalizedQuery = normalize(query);

  let best: { entry: CatalogueEntry; score: number } | null = null;
  for (const entry of entries) {
    const titleTokens = new Set(tokens(entry.title));
    let overlap = 0;
    for (const token of queryTokens) {
      if (titleTokens.has(token)) overlap += 1;
    }
    let score = overlap / queryTokens.length;
    // Exact/substring title match is decisive only when it is not ambiguous.
    const normalizedTitle = normalize(entry.title);
    if (normalizedTitle === normalizedQuery) score = 1;
    else if (normalizedTitle.includes(normalizedQuery) || normalizedQuery.includes(normalizedTitle)) {
      score = Math.max(score, 0.95);
    }
    if (!best || score > best.score) best = { entry, score };
  }
  return best;
}

const SYSTEM_PROMPT =
  'You convert an operator\'s spoken command into exactly one structured intent for Brandzy, an e-commerce operator. ' +
  'Allowed intents: set_product_price (change the price of one product in the supplied catalogue) and unsupported. ' +
  'You must copy productQuery from a catalogue title verbatim; never invent a product or a price. ' +
  'If the command is not a single product price change, answer unsupported with null productQuery and null newPrice. ' +
  'Confidence must reflect how certain you are that the command matches the catalogue entry you named.';

function buildPrompt(command: string, entries: CatalogueEntry[]): string {
  const catalogue = entries
    .slice(0, 60)
    .map((e) => `- ${e.title} | ${e.price.toFixed(2)} ${e.currency}`)
    .join('\n');
  return [
    'Catalogue (title | current price | currency):',
    catalogue || '(empty catalogue)',
    '',
    `Spoken command: "${command}"`,
    '',
    'Return the single intent this command expresses. newPrice is the numeric amount the operator said, with no currency symbol.',
  ].join('\n');
}

export class CommandIntentService {
  /**
   * Interprets a transcript with the configured reasoning provider and, when
   * the command is a price change for a product this tenant actually sells,
   * opens a governed action awaiting owner approval.
   */
  public async prepareActionFromCommand(input: {
    organizationId: string;
    userId: string;
    command: string;
    correlationId?: string;
    /** Test seam: injects a provider adapter for the interpretation call. */
    adapter?: AIProviderAdapter;
  }): Promise<CommandPrepareResult> {
    const command = input.command.trim().slice(0, 1000);
    if (!command) {
      throw new AppError(400, 'EMPTY_COMMAND', 'A spoken command is required.');
    }

    const entries = readCatalogue(input.organizationId);
    if (entries.length === 0) {
      throw new AppError(
        422,
        'CATALOGUE_EMPTY',
        'No synced Shopify catalogue exists for this organization, so there is no product to act on. Connect and sync the store first.'
      );
    }
    // `entries` is re-read by proposePriceChange; keeping this early refusal
    // here avoids spending a provider call on a store with nothing to act on.

    const status = AIOrchestratorService.getProviderStatus();
    if (status.mock && !input.adapter) {
      throw new AppError(
        503,
        'INTENT_UNAVAILABLE',
        'Command interpretation needs a live reasoning provider; the deterministic mock cannot parse spoken intent and will not guess.'
      );
    }

    const prompt = buildPrompt(command, entries);
    const generated = await AIOrchestratorService.meteredCall({
      organizationId: input.organizationId,
      userId: input.userId,
      kind: 'generateStructured',
      feature: 'command_intent',
      promptChars: prompt.length,
      correlationId: input.correlationId,
      adapter: input.adapter,
      runWith: (adapter: AIProviderAdapter) =>
        adapter.generateStructured(prompt, CommandIntentSchema, {
          systemPrompt: SYSTEM_PROMPT,
          maxTokens: 400,
          temperature: 0,
          correlationId: input.correlationId,
        }),
    });

    const parsed = CommandIntentSchema.safeParse(generated);
    if (!parsed.success) {
      throw new AppError(502, 'INTENT_INVALID', 'The provider returned an intent that does not match the command schema.');
    }
    const intent = parsed.data;

    auditService.log({
      organizationId: input.organizationId,
      userId: input.userId,
      action: 'intelligence.command_intent_parsed',
      entityType: 'voice_command',
      entityId: `cmd_${crypto.randomUUID()}`,
      correlationId: input.correlationId,
      details: {
        command,
        intent: intent.intent,
        productQuery: intent.productQuery,
        newPrice: intent.newPrice,
        confidence: intent.confidence,
      },
    });

    if (intent.intent !== 'set_product_price') {
      throw new AppError(422, 'UNSUPPORTED_COMMAND', intent.rationale || 'This command is not a supported governed action.', {
        intent,
      });
    }
    if (intent.confidence < MIN_COMMAND_CONFIDENCE) {
      throw new AppError(
        422,
        'LOW_CONFIDENCE',
        `The command was not understood reliably (confidence ${intent.confidence.toFixed(2)}).`,
        { intent }
      );
    }
    if (intent.newPrice === null || !Number.isFinite(intent.newPrice)) {
      throw new AppError(422, 'MISSING_PRICE', 'The command did not state a target price.', { intent });
    }

    const queued = this.proposePriceChange({
      organizationId: input.organizationId,
      userId: input.userId,
      productQuery: intent.productQuery,
      newPrice: intent.newPrice,
      command,
      correlationId: input.correlationId,
    });

    const model =
      (input.adapter?.getLastUsage?.() as { model?: string } | null)?.model ||
      AIOrchestratorService.getProviderStatus().model;

    return {
      intentSource: 'gemini',
      model: model ?? null,
      intent,
      command,
      product: {
        id: queued.product.productId,
        title: queued.product.title,
        currentPrice: queued.product.price,
        currency: queued.product.currency,
        productGid: queued.product.productGid,
        variantGid: queued.product.variantGid,
      },
      action: queued.action,
    };
  }

  /**
   * Deterministic half of the gateway: resolve the named product against the
   * tenant's own catalogue and queue the governed action. Shared by the
   * text-command route and the chat tool so both produce identical records.
   * Nothing is executed here — the action stops at `awaiting_approval`.
   */
  public proposePriceChange(input: {
    organizationId: string;
    userId: string;
    productQuery: string | null;
    newPrice: number;
    command: string;
    correlationId?: string;
  }): {
    product: CatalogueEntry;
    action: ReturnType<typeof masterIntelligenceEngine.governedExecution.proposeAction>;
  } {
    const entries = readCatalogue(input.organizationId);
    const match = matchCatalogueProduct(entries, input.productQuery);
    if (!match || match.score < MIN_PRODUCT_MATCH_SCORE) {
      throw new AppError(
        422,
        'PRODUCT_NOT_FOUND',
        `No catalogue product matched '${input.productQuery ?? ''}'.`,
        { candidates: entries.slice(0, 10).map((e) => e.title) }
      );
    }
    const product = match.entry;

    const opportunityId = this.recordCommandOpportunity({
      organizationId: input.organizationId,
      userId: input.userId,
      command: input.command,
      product,
      newPrice: input.newPrice,
      correlationId: input.correlationId,
    });

    const governed = masterIntelligenceEngine.governedExecution;
    const proposed = governed.proposeAction({
      organizationId: input.organizationId,
      opportunityId,
      actionType: 'shopify.product_variant_price_update',
      targetResource: product.variantGid,
      payload: {
        productGid: product.productGid,
        variantGid: product.variantGid,
        newPrice: input.newPrice,
        productId: product.productId,
        currentPrice: product.price,
        source: 'voice_command',
        command: input.command,
      },
      // Retrying the same spoken command must not propose a second write, but
      // the key is scoped to the price the product is at NOW: reverting to an
      // earlier price after a later change is a different transition, not a
      // duplicate of the original action.
      idempotencyKey: `voice_cmd_${crypto
        .createHash('sha256')
        .update(`${input.organizationId}|${input.command.toLowerCase()}|${input.newPrice}|from:${product.price}`)
        .digest('hex')
        .slice(0, 24)}`,
      rollbackSupported: true,
      rollbackData: { restorePrice: product.price },
    });

    // Proposed → validated → awaiting_approval: this is the approval queue.
    const action =
      proposed.status === 'proposed' ? governed.validateAction(input.organizationId, proposed.id) : proposed;
    return { product, action };
  }

  /**
   * The governance parent for an operator-issued command.
   *
   * `opportunity_actions.opportunity_id` is a non-null foreign key, so a
   * command needs a real parent record. This row is not a detected business
   * signal and does not pretend to be one: it is the operator's own
   * transcript, stored verbatim as evidence, in the margin-defence category a
   * price decision belongs to.
   */
  private recordCommandOpportunity(input: {
    organizationId: string;
    userId: string;
    command: string;
    product: CatalogueEntry;
    newPrice: number;
    correlationId?: string;
  }): string {
    const db = getDatabase();
    const id = `opp_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO opportunities (
         id, organization_id, category, title, description, affected_entities_json,
         evidence_json, reasoning, confidence, urgency, cost_effort, risk_factor,
         priority_score, recommended_action_json, required_permissions_json,
         requires_human_approval, status
       ) VALUES (?, ?, 'margin_defense', ?, ?, ?, ?, ?, 1.0, 0.5, 0.1, 0.4, 0.5, ?, ?, 1, 'discovered')`
    ).run(
      id,
      input.organizationId,
      `Operator command: set ${input.product.title} price to ${input.newPrice}`.slice(0, 180),
      `Voice command issued by the operator: "${input.command}"`,
      JSON.stringify([
        { type: 'product', id: input.product.productId, title: input.product.title },
        { type: 'product_variant', id: input.product.variantGid },
      ]),
      JSON.stringify({
        source: 'operator_voice_command',
        transcript: input.command,
        productId: input.product.productId,
        variantGid: input.product.variantGid,
        previousPrice: input.product.price,
        requestedPrice: input.newPrice,
      }),
      'Created from the operator\'s own spoken command; no detected business signal is implied.',
      JSON.stringify({
        actionType: 'shopify.product_variant_price_update',
        newPrice: input.newPrice,
      }),
      JSON.stringify(['integration_connect']),
    );

    auditService.log({
      organizationId: input.organizationId,
      userId: input.userId,
      action: 'opportunity.command_recorded',
      entityType: 'opportunity',
      entityId: id,
      correlationId: input.correlationId,
      details: { source: 'operator_voice_command', productId: input.product.productId },
    });

    return id;
  }
}

export const commandIntentService = new CommandIntentService();
