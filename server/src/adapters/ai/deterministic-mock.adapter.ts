import type { ZodSchema } from 'zod';
import type { AIProviderAdapter, AIGenerationOptions, ProviderUsage, TranscriptionResult } from './ai-provider.interface.js';

export class DeterministicMockAIAdapter implements AIProviderAdapter {
  public readonly providerName = 'deterministic-mock';
  public getLastUsage(): ProviderUsage | null {
    return {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      model: 'deterministic-mock',
      thoughtTokens: null,
      cachedTokens: null,
      estimatedCostUsd: null,
    };
  }

  public async generateText(prompt: string, _options?: AIGenerationOptions): Promise<string> {
    if (prompt.includes('caption') || prompt.includes('Instagram')) {
      return 'Scale your marketing operations with clarity. Brandzy empowers growing businesses to turn context into measurable growth. Link in bio to learn more. #MarketingAutomation #Growth';
    }
    if (prompt.includes('ad copy') || prompt.includes('Facebook')) {
      return 'Tired of disconnected marketing tools? Brandzy unifies strategy, campaign creation, and performance in one place. Start scaling with confidence.';
    }
    return `[Brandzy AI Operator]: Analysis grounded in provided business context. Strategy execution ready for owner approval.`;
  }

  public async generateStructured<T>(
    prompt: string,
    schema: ZodSchema<T>,
    _options?: AIGenerationOptions
  ): Promise<T> {
    // If prompt asks for Fact Extraction from conversational text
    if (prompt.includes('extract_facts') || prompt.includes('facts and assumptions')) {
      const mockResult = {
        business_name: 'Brandzy Sample Enterprise',
        facts: [
          {
            category: 'identity',
            statement: 'Specializes in high-efficiency AI marketing software for growth-stage businesses.',
            fact_type: 'confirmed_fact',
            confidence: 0.98,
          },
          {
            category: 'audience',
            statement: 'Primary customers are growth business owners and marketing leaders seeking automation with control.',
            fact_type: 'confirmed_fact',
            confidence: 0.95,
          },
          {
            category: 'channel',
            statement: 'Best customer acquisition channels currently projected as Instagram and Meta Ads.',
            fact_type: 'working_assumption',
            confidence: 0.82,
          },
        ],
        missing_information: [
          'Specific monthly marketing budget cap',
          'Primary competitor list',
          'Key target geographic regions',
        ],
      };
      return schema.parse(mockResult);
    }

    // If prompt asks for Marketing Strategy
    if (prompt.includes('strategy') || prompt.includes('objectives')) {
      const mockStrategy = {
        title: 'Q4 Omnichannel Growth & Acquisition Strategy',
        objectives: [
          'Acquire 150 qualified inbound leads within 60 days',
          'Increase organic brand reach on Instagram by 35%',
          'Optimize ad spend efficiency to reach a minimum 3.2x ROAS',
        ],
        target_audiences: [
          'High-growth digital commerce founders',
          'Solo marketers seeking operational leverage',
        ],
        messaging_pillars: [
          'Turn business understanding into automated marketing execution',
          'Owner in total control: review, approve, and measure',
          'Evidence-backed growth without random vanity metrics',
        ],
        channel_recommendations: [
          { channel: 'instagram', rationale: 'High visual discovery & engagement for business founders', cadence: '4 posts/week' },
          { channel: 'facebook', rationale: 'Targeted demographic reach for decision makers', cadence: '3 posts/week' },
          { channel: 'email', rationale: 'Direct conversion retention & subscriber onboarding', cadence: '1 newsletter/week' },
        ],
        content_themes: [
          'Behind-the-scenes product workflows',
          'Merchant growth case studies & verified ROI',
          'Educational marketing breakdowns',
        ],
        proposed_cadence: '4 posts / week',
        success_metrics: [
          { metric: 'Inbound Qualified Leads', target: '150' },
          { metric: 'Target Blended ROAS', target: '3.2x' },
          { metric: 'Email List Growth', target: '+20%' },
        ],
        assumptions: [
          'Creative assets will be reviewed within 24 hours of generation',
          'Initial ad budget allocated across Instagram & Facebook at 60/40 ratio',
        ],
        rationale: 'Grounded in business positioning, existing product catalogue margins, and verified customer segment interest.',
      };
      return schema.parse(mockStrategy);
    }

    // If prompt asks for Creative Generation
    if (prompt.includes('creatives') || prompt.includes('creative assets')) {
      const mockCreatives = {
        assets: [
          {
            asset_type: 'caption',
            channel: 'instagram',
            title: 'Founders Growth Workflow - Reel Caption',
            content: 'Transform your marketing from guesswork to structured action. Here is how modern growing businesses run omnichannel campaigns with owner control.\n\n✦ Automated strategies\n✦ Verified performance\n✦ You stay in control\n\nLink in bio for access. #marketingstrategy #growth',
            metadata: { tone: 'authoritative yet accessible', hashtags: ['marketingstrategy', 'growth', 'automation'] },
          },
          {
            asset_type: 'ad_copy',
            channel: 'facebook',
            title: 'Direct Response Feed Ad - Headline & Body',
            content: 'Scale your marketing without scaling your stress. Brandzy connects your business context directly into practical campaigns and approved execution. See the interactive walkthrough today.',
            metadata: { cta: 'Sign Up', target_segment: 'ecommerce_founders' },
          },
          {
            asset_type: 'email_copy',
            channel: 'email',
            title: 'Welcome Campaign - Email 1',
            content: 'Subject: Welcome to Brandzy — Where business context becomes marketing action\n\nHi {{first_name}},\n\nMost marketing tools give you blank canvases or generic copy. Brandzy is built differently: it learns your products, constraints, and goals, then constructs actionable campaigns for your review.',
            metadata: { email_type: 'onboarding_sequence', step: 1 },
          },
        ],
      };
      return schema.parse(mockCreatives);
    }

    // If prompt asks for a Motion Studio product storyboard
    if (prompt.includes('storyboard') || prompt.includes('product showcase')) {
      const mockBoard = {
        scenes: [
          { shot: 'Hero establishing shot', angle: 'front 3/4', action: 'Slow push-in on product at rest', durationSec: 3 },
          { shot: 'Detail macro', angle: 'close-up', action: 'Glide across surface texture and finish', durationSec: 3 },
          { shot: 'Lifestyle B-roll', angle: 'over-shoulder', action: 'Product in natural use environment', durationSec: 4 },
          { shot: 'Closing lockup', angle: 'front', action: 'Settle to centered packshot', durationSec: 2 },
        ],
        aspectRatios: ['16:9', '9:16', '1:1'],
      };
      return schema.parse(mockBoard);
    }

    // Fallback: validate empty structure or throw
    return schema.parse({});
  }

  public async generateWithTools(
    prompt: string,
    _tools: Array<{ name: string; description: string; parameters: Record<string, unknown> }>,
    _options?: { maxRounds?: number; execute?: (call: { name: string; args: Record<string, unknown> }) => Promise<unknown> }
  ): Promise<{ text: string; toolCalls: Array<{ name: string; args: Record<string, unknown> }> }> {
    // Deterministic: the mock never proposes tool calls. Tool-aware flows
    // under mock exercise the gateway path with zero calls, honestly labeled.
    void prompt;
    return {
      text: '[Brandzy AI Operator]: Analysis grounded in provided business context. Strategy execution ready for owner approval.',
      toolCalls: [],
    };
  }

  public async transcribeAudio(
    audioBuffer: Buffer,
    _mimeType: string,
    _options?: { correlationId?: string }
  ): Promise<TranscriptionResult> {
    // Honesty contract: the mock has no speech model, so it MUST NOT return a
    // confident "transcription". It returns a clearly-labeled sample for
    // pipeline development; callers must surface `verified: false` and must
    // never display a confidence score for it.
    return {
      text: '[Sample transcript — connect a speech provider for real transcription] Our company builds marketing software for growing brands. Our goal this quarter is to increase customer acquisition via Instagram and email.',
      durationSeconds: Math.max(5, Math.round(audioBuffer.length / 16000)),
      confidence: null,
      language: 'en',
      provider: 'deterministic-mock',
      verified: false,
    };
  }
}
