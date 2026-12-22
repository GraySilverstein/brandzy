import crypto from 'crypto';
import { z } from 'zod';
import { getDb, runTransaction } from '../db/connection.js';
import { AIOrchestratorService } from './ai-orchestrator.service.js';
import { AuditService } from './audit.service.js';
import { AppError } from '../middleware/errorHandler.js';
import { entitlementService } from './entitlements.service.js';
import { config } from '../config.js';
import type { AIProviderAdapter } from '../adapters/ai/ai-provider.interface.js';
import type { BusinessFact, FactCategory, FactType, FactSource } from '../types/index.js';

const ExtractedFactsSchema = z.object({
  business_name: z.string().optional(),
  facts: z.array(
    z.object({
      category: z.enum(['identity', 'product', 'audience', 'positioning', 'competitor', 'channel', 'constraint']),
      statement: z.string(),
      fact_type: z.enum(['confirmed_fact', 'working_assumption']),
      confidence: z.number().min(0).max(1),
    })
  ),
  missing_information: z.array(z.string()).default([]),
});

export class BusinessIntelligenceService {
  public static getCanonicalProfile(organizationId: string) {
    const db = getDb();
    const profile = db
      .prepare(
        `SELECT id, organization_id, version, business_name, industry, mission, brand_voice, positioning, target_audience, budget_constraints, preferred_channels, raw_context, updated_by, created_at, updated_at
         FROM business_profiles
         WHERE organization_id = ?
         ORDER BY version DESC LIMIT 1`
      )
      .get(organizationId) as any;

    if (!profile) {
      throw new AppError(404, 'PROFILE_NOT_FOUND', 'Business profile not found for this organization');
    }

    const facts = db
      .prepare(
        `SELECT id, organization_id, profile_id, category, statement, fact_type, source, confidence, is_active, created_at
         FROM business_facts
         WHERE organization_id = ? AND is_active = 1
         ORDER BY confidence DESC, created_at DESC`
      )
      .all(organizationId) as any[];

    const confirmedFacts = facts.filter((f) => f.fact_type === 'confirmed_fact');
    const assumptions = facts.filter((f) => f.fact_type === 'working_assumption');

    return {
      profile: {
        ...profile,
        preferred_channels: JSON.parse(profile.preferred_channels || '[]'),
      },
      factsSummary: {
        totalFacts: facts.length,
        confirmedCount: confirmedFacts.length,
        assumptionsCount: assumptions.length,
      },
      confirmedFacts,
      assumptions,
    };
  }

  public static updateProfile(
    organizationId: string,
    userId: string,
    data: {
      businessName?: string;
      industry?: string;
      mission?: string;
      brandVoice?: string;
      positioning?: string;
      targetAudience?: string;
      budgetConstraints?: string;
      preferredChannels?: string[];
      rawContext?: string;
    }
  ) {
    const db = getDb();
    const current = db
      .prepare(
        `SELECT id, version, business_name, industry, mission, brand_voice, positioning, target_audience, budget_constraints, preferred_channels, raw_context
         FROM business_profiles
         WHERE organization_id = ?
         ORDER BY version DESC LIMIT 1`
      )
      .get(organizationId) as any;

    const newVersion = (current?.version || 0) + 1;
    const newProfileId = crypto.randomUUID();

    const merged = {
      businessName: data.businessName ?? current?.business_name ?? 'My Business',
      industry: data.industry ?? current?.industry ?? null,
      mission: data.mission ?? current?.mission ?? null,
      brandVoice: data.brandVoice ?? current?.brand_voice ?? null,
      positioning: data.positioning ?? current?.positioning ?? null,
      targetAudience: data.targetAudience ?? current?.target_audience ?? null,
      budgetConstraints: data.budgetConstraints ?? current?.budget_constraints ?? null,
      preferredChannels: JSON.stringify(data.preferredChannels ?? JSON.parse(current?.preferred_channels || '[]')),
      rawContext: data.rawContext ?? current?.raw_context ?? null,
    };

    runTransaction(db, () => {
      // Create new versioned profile record
      db.prepare(
        `INSERT INTO business_profiles 
         (id, organization_id, version, business_name, industry, mission, brand_voice, positioning, target_audience, budget_constraints, preferred_channels, raw_context, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        newProfileId,
        organizationId,
        newVersion,
        merged.businessName,
        merged.industry,
        merged.mission,
        merged.brandVoice,
        merged.positioning,
        merged.targetAudience,
        merged.budgetConstraints,
        merged.preferredChannels,
        merged.rawContext,
        userId
      );

      // Record profile history snapshot
      db.prepare(
        `INSERT INTO profile_history 
         (id, organization_id, profile_id, version, delta_summary, snapshot_json, changed_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        organizationId,
        newProfileId,
        newVersion,
        `Profile updated to version ${newVersion}`,
        JSON.stringify(merged),
        userId
      );
    });

    AuditService.log({
      organizationId,
      userId,
      action: 'BUSINESS_PROFILE_UPDATED',
      entityType: 'business_profile',
      entityId: newProfileId,
      details: { version: newVersion },
    });

    return this.getCanonicalProfile(organizationId);
  }

  public static addFact(
    organizationId: string,
    profileId: string,
    fact: {
      category: FactCategory;
      statement: string;
      factType: FactType;
      source: FactSource;
      confidence?: number;
    }
  ) {
    const db = getDb();
    const id = crypto.randomUUID();
    const confidence = fact.confidence ?? (fact.factType === 'confirmed_fact' ? 1.0 : 0.8);

    db.prepare(
      `INSERT INTO business_facts 
       (id, organization_id, profile_id, category, statement, fact_type, source, confidence, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
    ).run(id, organizationId, profileId, fact.category, fact.statement, fact.factType, fact.source, confidence);

    return { id, ...fact, confidence, is_active: true };
  }

  public static async processConversationalText(organizationId: string, userId: string, message: string) {
    const profileData = this.getCanonicalProfile(organizationId);

    const prompt = `
Extract business intelligence facts and assumptions from this merchant statement:
"${message}"

Existing Business Context:
${profileData.profile.business_name} (${profileData.profile.industry || 'General'})
Current Confirmed Facts: ${profileData.confirmedFacts.map((f) => f.statement).join('; ')}

Task:
Extract atomic statements into category (identity, product, audience, positioning, competitor, channel, constraint).
Label each as either 'confirmed_fact' (explicitly stated by merchant) or 'working_assumption' (inferred or tentative).
Include confidence between 0.0 and 1.0.
List any critical missing information needed for marketing strategy.
`;

    const extracted = await AIOrchestratorService.meteredCall({
      organizationId,
      kind: 'generateStructured',
      promptChars: prompt.length,
      runWith: (adapter) => adapter.generateStructured(prompt, ExtractedFactsSchema),
    });

    // Save extracted facts to database
    const savedFacts: any[] = [];
    for (const fact of extracted.facts) {
      const saved = this.addFact(organizationId, profileData.profile.id, {
        category: fact.category,
        statement: fact.statement,
        factType: fact.fact_type,
        source: 'text_chat',
        confidence: fact.confidence,
      });
      savedFacts.push(saved);
    }

    AuditService.log({
      organizationId,
      userId,
      action: 'BI_CONVERSATION_FACTS_EXTRACTED',
      entityType: 'business_facts',
      entityId: profileData.profile.id,
      details: { factsCount: savedFacts.length },
    });

    return {
      extractedFacts: savedFacts,
      missingInformation: extracted.missing_information,
    };
  }

  /** 15 MB cap mirrors the multer route limit; belt-and-braces at the service layer. */
  public static readonly MAX_VOICE_BYTES = 15 * 1024 * 1024;

  public static async processVoiceInput(organizationId: string, userId: string, audioBuffer: Buffer, mimeType: string, languageHint?: string) {
    if (!audioBuffer || audioBuffer.length === 0) {
      throw new AppError(400, 'EMPTY_AUDIO', 'No audio data was received. Record a message or choose a file and try again.');
    }
    if (audioBuffer.length > this.MAX_VOICE_BYTES) {
      throw new AppError(413, 'AUDIO_TOO_LARGE', 'Voice input exceeds the 15 MB limit. Send a shorter recording.');
    }
    if (!mimeType.startsWith('audio/')) {
      throw new AppError(415, 'UNSUPPORTED_AUDIO_TYPE', `Voice input must be an audio file (received '${mimeType}').`);
    }

    // Raw audio may leave this server when a remote speech provider is
    // configured, so explicit voice_processing consent is required first.
    // The mock adapter processes nothing externally, but the consent rule is
    // provider-independent: no surprise recordings, ever.
    const consent = entitlementService.getConsentState(organizationId, 'voice_processing');
    if (!consent.granted) {
      throw new AppError(
        403,
        'CONSENT_REQUIRED',
        'Voice processing consent is required before audio can be transcribed. Grant it in Privacy settings, or type your message instead — text input needs no voice consent.'
      );
    }

    // Provider selection is explicit and centralized: Sarvam Saaras when its
    // key is configured, otherwise the orchestrator's default adapter. The
    // metered path is identical either way, so usage accounting cannot skew.
    let explicitAdapter: AIProviderAdapter | undefined;
    let modelLabel: string | undefined;
    if (config.SARVAM_API_KEY) {
      const { SarvamAIAdapter } = await import('../adapters/ai/sarvam.adapter.js');
      explicitAdapter = new SarvamAIAdapter();
      modelLabel = config.SARVAM_MODEL;
    }
    const transcription = await AIOrchestratorService.meteredCall({
      organizationId,
      kind: 'transcribeAudio',
      promptChars: audioBuffer.length,
      feature: 'media_transcription',
      userId,
      adapter: explicitAdapter,
      modelLabel,
      runWith: (adapter) => adapter.transcribeAudio(audioBuffer, mimeType, { languageHint }),
    });

    // The raw buffer is dropped here: Brandzy never retains recordings.
    // Only the (editable) transcript proceeds into the shared pipeline.
    const factResult = await this.processConversationalText(organizationId, userId, transcription.text);

    return {
      transcription: {
        ...transcription,
        // Explicit disclaimer for unverified (mock) output; the UI must render it.
        disclaimer: transcription.verified
          ? null
          : 'Sample transcript — no speech provider is configured, so this text was NOT transcribed from your audio. Connect a provider or type your message instead.',
        editableTranscript: transcription.text,
      },
      ...factResult,
    };
  }

  public static getMissingInformation(organizationId: string) {
    const profile = this.getCanonicalProfile(organizationId);
    const missing: Array<{ field: string; severity: 'high' | 'medium' | 'low'; question: string }> = [];

    if (!profile.profile.target_audience) {
      missing.push({
        field: 'target_audience',
        severity: 'high',
        question: 'Who are your most valuable ideal customers and buyers?',
      });
    }

    if (!profile.profile.positioning) {
      missing.push({
        field: 'positioning',
        severity: 'high',
        question: 'What makes your offering distinctly better or unique compared to alternatives?',
      });
    }

    if (!profile.profile.budget_constraints) {
      missing.push({
        field: 'budget_constraints',
        severity: 'medium',
        question: 'What is your intended monthly marketing spend or target ad budget cap?',
      });
    }

    if (!profile.profile.preferred_channels || profile.profile.preferred_channels.length === 0) {
      missing.push({
        field: 'preferred_channels',
        severity: 'medium',
        question: 'Which marketing channels (e.g. Instagram, Facebook, Email) do you prefer to prioritize?',
      });
    }

    const completenessPercentage = Math.round(((4 - missing.length) / 4) * 100);

    return {
      completenessPercentage,
      missingFields: missing,
    };
  }

  /**
   * Impact Analysis on Profile Changes:
   * "Ensure profile changes can identify affected strategies, campaigns and assets without silently modifying approved content."
   */
  public static detectImpactOnProfileChange(organizationId: string) {
    const db = getDb();

    // Check strategies tied to older profile versions
    const currentProfile = db
      .prepare('SELECT version FROM business_profiles WHERE organization_id = ? ORDER BY version DESC LIMIT 1')
      .get(organizationId) as any;

    const currentVersion = currentProfile?.version || 1;

    const outdatedStrategies = db
      .prepare(
        `SELECT id, title, version, profile_version, status, created_at
         FROM marketing_strategies
         WHERE organization_id = ? AND profile_version < ? AND status IN ('approved', 'active')`
      )
      .all(organizationId, currentVersion) as any[];

    const activeCampaigns = db
      .prepare(
        `SELECT c.id, c.name, c.lifecycle_status, c.target_audience, c.budget_allocated
         FROM campaigns c
         WHERE c.organization_id = ? AND c.lifecycle_status IN ('approved', 'scheduled', 'publishing')`
      )
      .all(organizationId) as any[];

    return {
      currentProfileVersion: currentVersion,
      hasOutdatedArtifacts: outdatedStrategies.length > 0 || activeCampaigns.length > 0,
      outdatedStrategies: outdatedStrategies.map((s) => ({
        id: s.id,
        title: s.title,
        strategyVersion: s.version,
        groundedInProfileVersion: s.profile_version,
        warning: `Grounded in Profile v${s.profile_version}, but current Canonical Profile is v${currentVersion}. Review recommended.`,
      })),
      potentiallyAffectedCampaigns: activeCampaigns.map((c) => ({
        id: c.id,
        name: c.name,
        lifecycleStatus: c.lifecycle_status,
        warning: `Campaign is ${c.lifecycle_status}. Verify that target audience and budget still align with updated profile.`,
      })),
    };
  }
}
