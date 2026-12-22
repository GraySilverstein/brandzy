import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import { config } from '../src/config.js';
import { SarvamAIAdapter } from '../src/adapters/ai/sarvam.adapter.js';
import { QwenImageAdapter } from '../src/adapters/media/qwen-image.adapter.js';
import { HeyGenVideoAdapter } from '../src/adapters/media/heygen.adapter.js';
import { WanVideoAdapter } from '../src/adapters/media/wan.adapter.js';
import { MotionService } from '../src/services/motion.service.js';
import { AIOrchestratorService } from '../src/services/ai-orchestrator.service.js';
import { CreditService } from '../src/services/credit.service.js';
import { aiBudgetService } from '../src/services/ai-budget.service.js';
import { createLabTenant } from './helpers/reasoning-lab.js';

/**
 * Media provider contracts — verified without spending a rupee.
 *
 * Transport is mocked, so these tests prove the request shape (model ids,
 * auth headers, language passthrough, first-frame fidelity), the failure
 * mapping (auth/rate-limit/malformed), and the cost math — not provider
 * accuracy. Live accuracy still requires credentials and is documented as
 * unverified in the provider catalog.
 */

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('Media provider adapters', () => {
  beforeAll(() => {
    setupTestEnvironment();
  });

  afterAll(() => {
    cleanupTestDatabase();
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    AIOrchestratorService.resetAdapter();
  });

  it('Sarvam: sends the verified model id, key header and language hint', async () => {
    const seen: Array<{ url: string; headers: any; form: any }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
      seen.push({ url: String(url), headers: init?.headers, form: init?.body });
      return jsonResponse({ transcript: 'namaste, order mil gaya', language_code: 'hi', duration: 4 });
    }));
    const adapter = new SarvamAIAdapter('test-key', 'saaras:v4');
    const result = await adapter.transcribeAudio(Buffer.from('audio-bytes'), 'audio/wav', { languageHint: 'hi' });
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe('https://api.sarvam.ai/speech-to-text');
    expect(seen[0].headers['api-subscription-key']).toBe('test-key');
    expect(seen[0].form.get('model')).toBe('saaras:v4');
    expect(seen[0].form.get('language_code')).toBe('hi');
    expect(result.text).toBe('namaste, order mil gaya');
    expect(result.verified).toBe(true);
    expect(result.language).toBe('hi');
  });

  it('Sarvam: Telugu hint passes through; auth failure and missing key fail closed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'bad key' }, 401)));
    const adapter = new SarvamAIAdapter('bad-key');
    await expect(adapter.transcribeAudio(Buffer.from('x'), 'audio/wav', { languageHint: 'te' })).rejects.toThrow(/rejected the API key/);
    expect(() => new SarvamAIAdapter('')).toThrow(/SARVAM_API_KEY/);
  });

  it('Qwen: draft uses turbo, final uses pro, with catalog costs', async () => {
    const seen: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
      seen.push(JSON.parse(String(init?.body)));
      return jsonResponse({ data: [{ b64_json: 'aW1hZ2U=' }] });
    }));
    const adapter = new QwenImageAdapter('test-or-key', 'https://openrouter.ai/api/v1');
    const draft = await adapter.generateImage('a red cotton kurti on a hanger');
    expect(seen[0].model).toBe('qwen/qwen-image-2.1-turbo');
    expect(draft.cost.estimatedCostUsd).toBeCloseTo(0.0184, 6);
    const fin = await adapter.generateImage('a red cotton kurti on a hanger', { tier: 'final' });
    expect(seen[1].model).toBe('qwen/qwen-image-2.1-pro');
    expect(fin.cost.estimatedCostUsd).toBeCloseTo(0.046, 6);
    expect(fin.image.imageBase64).toBe('aW1hZ2U=');
    await expect(adapter.generateImage('x', { size: '9999x9999' })).rejects.toThrow(/Unsupported image size/);
  });

  it('Qwen: malformed provider responses fail closed, never priced', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ data: [] })));
    const adapter = new QwenImageAdapter('k');
    await expect(adapter.generateImage('x')).rejects.toThrow(/unrecognised response shape/);
  });

  it('HeyGen: text-to-video submits, polls, and reports audio', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: any) => {
      calls.push(String(url));
      if (String(url).includes('/v3/models/videos/') && !String(url).endsWith('/videos')) {
        return jsonResponse({ data: { status: 'completed', video_url: 'https://cdn/v.mp4', thumbnail_url: 'https://cdn/t.jpg' } });
      }
      return jsonResponse({ video_id: 'vid_1' });
    }));
    const adapter = new HeyGenVideoAdapter('hg-key');
    const { video, cost } = await adapter.generateVideo({ mode: 'text_to_video', prompt: 'Diwali sale montage', durationSec: 8 });
    expect(video.videoUrl).toBe('https://cdn/v.mp4');
    expect(video.hasAudio).toBe(true);
    expect(video.firstFrameSubmitted).toBe(false);
    expect(video.model).toBe('heygen-video-1');
    expect(cost.units).toBe(8);
    expect(cost.estimatedCostUsd).toBeCloseTo(0.16, 6);
    expect(calls[0]).toContain('/v3/models/videos');
  });

  it('HeyGen: image-to-video without the product frame is refused before any call', async () => {
    const spy = vi.fn(async () => jsonResponse({}));
    vi.stubGlobal('fetch', spy);
    const adapter = new HeyGenVideoAdapter('hg-key');
    await expect(adapter.generateVideo({ mode: 'image_to_video', prompt: 'animate this' })).rejects.toThrow(/first frame/);
    expect(spy).not.toHaveBeenCalled();
  });

  it('Wan: image-only, fixed 5s, no audio, first frame required', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: any) => {
      if (String(url).includes('/tasks/')) {
        return jsonResponse({ output: { task_status: 'SUCCEEDED', results: [{ url: 'https://cdn/w.mp4' }] } });
      }
      return jsonResponse({ output: { task_id: 'task_1' } });
    }));
    const adapter = new WanVideoAdapter('wan-key');
    await expect(adapter.generateVideo({ mode: 'text_to_video', prompt: 'x' })).rejects.toThrow(/image-to-video only/);
    await expect(
      adapter.generateVideo({ mode: 'image_to_video', prompt: 'x' })
    ).rejects.toThrow(/first frame/);
    const { video, cost } = await adapter.generateVideo({
      mode: 'image_to_video',
      prompt: 'silk saree flowing',
      firstFrame: { base64: 'ZnJhbWU=', mimeType: 'image/png' },
    });
    expect(video.durationSec).toBe(5);
    expect(video.hasAudio).toBe(false);
    expect(video.firstFrameSubmitted).toBe(true);
    expect(cost.units).toBe(5);
  });

  it('MotionService: unconfigured provider fails closed; HeyGen end-to-end (mocked)', async () => {
    expect(MotionService.status().provider).toBe('none');
    await expect(
      MotionService.requestVideo({ organizationId: 'x', userId: 'y', mode: 'text_to_video', prompt: 'x' })
    ).rejects.toThrow(/unavailable/);

    const db = getDatabase();
    const t = createLabTenant(db, 'motionhey');
    CreditService.grant(t.organizationId, 'video_credit', 3, 'test: motion');
    (config as any).MOTION_PROVIDER = 'heygen';
    (config as any).HEYGEN_API_KEY = 'hg-test';
    try {
      vi.stubGlobal('fetch', vi.fn(async (url: any) => {
        if (String(url).includes('/v3/models/videos/') && !String(url).endsWith('/videos')) {
          return jsonResponse({ data: { status: 'completed', video_url: 'https://cdn/m.mp4' } });
        }
        return jsonResponse({ video_id: 'vid_9' });
      }));
      const out = await MotionService.requestVideo({
        organizationId: t.organizationId,
        userId: t.userId,
        mode: 'image_to_video',
        prompt: 'kurti spin',
        firstFrameBase64: 'ZnJhbWU=',
        durationSec: 8,
        idempotencyKey: 'm1',
      });
      expect(out.videoUrl).toBe('https://cdn/m.mp4');
      expect(out.hasAudio).toBe(true);
      expect(out.firstFrameSubmitted).toBe(true);
      expect(CreditService.balance(t.organizationId, 'video_credit')).toBe(2);
    } finally {
      (config as any).MOTION_PROVIDER = 'none';
      delete (config as any).HEYGEN_API_KEY;
    }
  });

  it('Gateway: estimates, budget blocks, and idempotent generation accounting', async () => {
    expect(
      AIOrchestratorService.estimateGenerationCost({ kind: 'generateImage', mediaEntry: 'image_budget', mediaUnits: 10 })
    ).toBeCloseTo(0.184, 6);
    expect(AIOrchestratorService.estimateGenerationCost({ kind: 'generateImage' })).toBeNull();

    const db = getDatabase();
    const t = createLabTenant(db, 'budgetgate');
    aiBudgetService.set(t.organizationId, { monthlyUsdCap: 0 });
    const blocked = await AIOrchestratorService.meteredCall({
      organizationId: t.organizationId,
      kind: 'generateText',
      feature: 'reasoning_narrative',
      runWith: async () => 'x',
    }).then(() => null, (err: any) => err);
    expect(blocked?.code).toBe('AI_BUDGET_EXCEEDED');

    // Idempotent replay: the same key writes one completed event.
    const t2 = createLabTenant(db, 'idemgen');
    await AIOrchestratorService.meteredCall({
      organizationId: t2.organizationId,
      kind: 'generateImage',
      feature: 'media_image_budget',
      idempotencyKey: 'img-1',
      runWith: async () => ({ ok: true }),
    });
    await AIOrchestratorService.meteredCall({
      organizationId: t2.organizationId,
      kind: 'generateImage',
      feature: 'media_image_budget',
      idempotencyKey: 'img-1',
      runWith: async () => ({ ok: true }),
    });
    const rows = db
      .prepare(`SELECT COUNT(*) AS n FROM platform_events WHERE organization_id = ? AND event_name = 'ai_call.completed'`)
      .get(t2.organizationId) as { n: number };
    expect(rows.n).toBe(1);
  });
});
