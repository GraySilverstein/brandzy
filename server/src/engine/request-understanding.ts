import { z } from 'zod';
import type { CanonicalBusinessContext, IntentUnderstanding } from './types.js';

export const IntentUnderstandingZodSchema = z.object({
  objective: z.string().min(1),
  relevantEntities: z.array(
    z.object({
      type: z.string(),
      id: z.string(),
      name: z.string().optional(),
    })
  ),
  requiredEvidenceTypes: z.array(z.string()),
  applicableCapabilities: z.array(z.string()),
  constraints: z.object({
    budgetFloor: z.number().optional(),
    budgetCeiling: z.number().optional(),
    deadline: z.string().optional(),
    allowedChannels: z.array(z.string()).optional(),
    excludedChannels: z.array(z.string()).optional(),
  }),
  expectedOutput: z.string(),
  approvalRequired: z.boolean(),
  successCriteria: z.array(z.string()),
});

export class RequestUnderstandingService {
  /**
   * Resolves raw natural language prompt or structured request into a formal IntentUnderstanding.
   * Resolves ambiguity before consequential action. Validates structured outputs against Zod schema.
   * Strictly prevents prompt injection or arbitrary prompt directives from overriding tenant authorization.
   */
  public parseRequest(
    userPrompt: string,
    context: CanonicalBusinessContext,
    explicitConstraints?: Record<string, any>
  ): IntentUnderstanding {
    const text = userPrompt.toLowerCase().trim();

    // 1. Determine primary objective
    let objective = 'Formulate comprehensive business and marketing growth plan';
    if (text.includes('campaign') || text.includes('creative') || text.includes('launch')) {
      objective = 'Design and synthesize high-conversion campaign flight';
    } else if (text.includes('pricing') || text.includes('package') || text.includes('plan')) {
      objective = 'Calculate sustainable needs-based pricing package and plan fit';
    } else if (text.includes('inventory') || text.includes('stock') || text.includes('product')) {
      objective = 'Audit product catalog and optimize inventory sell-through';
    } else if (text.includes('audit') || text.includes('store') || text.includes('uplift')) {
      objective = 'Audit digital storefront for conversion friction and technical SEO';
    }

    // 2. Identify relevant entities from canonical context
    const relevantEntities: Array<{ type: string; id: string; name?: string }> = [];
    for (const prod of context.productsSummary.slice(0, 5)) {
      if (text.includes(prod.title.toLowerCase()) || text.includes('product') || text.includes('catalog')) {
        relevantEntities.push({ type: 'product', id: prod.id, name: prod.title });
      }
    }
    if (relevantEntities.length === 0 && context.productsSummary.length > 0) {
      relevantEntities.push({
        type: 'product',
        id: context.productsSummary[0].id,
        name: context.productsSummary[0].title,
      });
    }

    // 3. Determine applicable capabilities
    const applicableCapabilities: string[] = [];
    if (context.enabledCapabilities.includes('marketing_strategy')) applicableCapabilities.push('marketing_strategy');
    if (context.enabledCapabilities.includes('creative_synthesis')) applicableCapabilities.push('creative_synthesis');
    if (context.enabledCapabilities.includes('catalog_sync')) applicableCapabilities.push('commerce_intelligence');
    if (context.enabledCapabilities.includes('inventory_governance')) applicableCapabilities.push('inventory_governance');
    if (context.enabledCapabilities.includes('pricing_intelligence')) applicableCapabilities.push('pricing_packaging');

    // 4. Resolve constraints
    const maxBudget =
      explicitConstraints?.maxMonthlyAdBudget ?? context.operatingConstraints.maxMonthlyAdBudget ?? 50000;
    const allowedChannels = explicitConstraints?.allowedChannels || ['instagram', 'email'];

    const rawIntent: IntentUnderstanding = {
      objective,
      relevantEntities,
      requiredEvidenceTypes: ['inventory_levels', 'historical_campaign_roas', 'customer_segments'],
      applicableCapabilities,
      constraints: {
        budgetCeiling: maxBudget,
        allowedChannels,
        excludedChannels: explicitConstraints?.excludedChannels || [],
        deadline: explicitConstraints?.deadline,
      },
      expectedOutput: 'Structured opportunities, deterministic decisions, and governed action proposals',
      approvalRequired: true,
      successCriteria: [
        'Evidence references verified against active context version',
        'Deterministic margin constraints strictly maintained',
        'Zero consequential actions executed without explicit owner authorization',
      ],
    };

    // Validate structured output with Zod
    return IntentUnderstandingZodSchema.parse(rawIntent) as IntentUnderstanding;
  }
}

export const requestUnderstandingService = new RequestUnderstandingService();
