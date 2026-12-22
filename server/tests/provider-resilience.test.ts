import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { SarvamAIAdapter, toSarvamLanguageCode } from '../src/adapters/ai/sarvam.adapter.js';
import { QwenImageAdapter } from '../src/adapters/media/qwen-image.adapter.js';
import { HeyGenVideoAdapter } from '../src/adapters/media/heygen.adapter.js';
import { WanVideoAdapter } from '../src/adapters/media/wan.adapter.js';

/**
 * Provider failure-mode contracts (transport mocked).
 *
 * Every adapter must: time out instead of hanging, mark rate limits and
 * transport failures retryable, fail closed on auth/malformed responses
 * without pricing anything, and never substitute a different model. Live
 * provider accuracy is NOT covered here — see the final phase report.
 */

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/**
 * A hanging provider that aborts like real fetch when the signal fires.
 * A stub that ignores the signal would hang forever — exactly as a
 * signal-ignoring transport would hang production.
 */
function abortAwareHang(_url: any, init: any): Promise<Response> {
  return new Promise((_resolve, reject) => {
    if (init?.signal?.aborted) {
      const err = new Error('This operation was aborted');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    init?.signal?.addEventListener('abort', () => {
      const err = new Error('This operation was aborted');
      err.name = 'AbortError';
      reject(err);
    });
  });
}

describe('Provider failure-mode contracts', () => {
  beforeAll(() => {
    setupTestEnvironment();
  });

  afterAll(() => {
    cleanupTestDatabase();
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('Qwen: 429 is retryable, 500 is retryable, malformed 200 fails closed', async () => {
    const adapter = new QwenImageAdapter('test-key');
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'slow down' }, 429)));
    await expect(adapter.generateImage('red kurti', { tier: 'draft' })).rejects.toMatchObject({
      name: 'MediaProviderError',
      retryable: true,
    });

    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'boom' }, 500)));
    await expect(adapter.generateImage('red kurti', { tier: 'draft' })).rejects.toMatchObject({ retryable: true });

    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ data: [{ nope: 1 }] }, 200)));
    await expect(adapter.generateImage('red kurti', { tier: 'draft' })).rejects.toMatchObject({
      retryable: false,
    });
  });

  it('Qwen: hung provider aborts on timeout instead of hanging the request', async () => {
    const adapter = new QwenImageAdapter('test-key');
    vi.stubGlobal('fetch', vi.fn(abortAwareHang));
    await expect(adapter.generateImage('red kurti', { tier: 'draft', timeoutMs: 50 })).rejects.toMatchObject({
      name: 'MediaProviderError',
      retryable: true,
    });
  });

  it('Qwen: connection refusal maps to a retryable provider error', async () => {
    const adapter = new QwenImageAdapter('test-key');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('fetch failed');
      })
    );
    await expect(adapter.generateImage('red kurti', { tier: 'draft' })).rejects.toMatchObject({ retryable: true });
  });

  it('HeyGen: auth failure fails closed; malformed poll fails closed', async () => {
    const adapter = new HeyGenVideoAdapter('test-key');
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ message: 'unauthorized' }, 401)));
    await expect(adapter.generateVideo({ mode: 'text_to_video', prompt: 'spin the kurti' })).rejects.toMatchObject({
      name: 'MediaProviderError',
    });

    // Submit succeeds but polling reports completion without a video URL:
    // malformed terminal state fails closed immediately (no 2s poll loop).
    vi.stubGlobal('fetch', vi.fn(async (url: any) => {
      if (String(url).endsWith('/videos')) return jsonResponse({ video_id: 'vid_1' });
      return jsonResponse({ data: { status: 'completed' } });
    }));
    await expect(
      adapter.generateVideo({ mode: 'text_to_video', prompt: 'spin the kurti', pollIntervalMs: 1, timeoutMs: 500 })
    ).rejects.toMatchObject({ name: 'MediaProviderError' });
  });

  it('Wan: submit failure is retryable on 500 and fatal on 400', async () => {
    const adapter = new WanVideoAdapter('test-key');
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ message: 'overloaded' }, 500)));
    await expect(
      adapter.generateVideo({ mode: 'image_to_video', prompt: 'x', firstFrame: { base64: 'ZnJhbWU=', mimeType: 'image/png' } })
    ).rejects.toMatchObject({ retryable: true });

    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ message: 'bad request' }, 400)));
    await expect(
      adapter.generateVideo({ mode: 'image_to_video', prompt: 'x', firstFrame: { base64: 'ZnJhbWU=', mimeType: 'image/png' } })
    ).rejects.toMatchObject({ retryable: false });
  });

  it('Sarvam: Brandzy language codes normalise to provider BCP-47 (live-verified 2026-11-10)', () => {
    // Bare `hi` is rejected by Sarvam with provider HTTP 400; `hi-IN` succeeds.
    // The adapter translates so the voice route can keep accepting Brandzy codes.
    expect(toSarvamLanguageCode('hi')).toBe('hi-IN');
    expect(toSarvamLanguageCode('te')).toBe('te-IN');
    expect(toSarvamLanguageCode('en')).toBe('en-IN');
    expect(toSarvamLanguageCode('en-IN')).toBe('en-IN');
    expect(toSarvamLanguageCode('hi-IN')).toBe('hi-IN');
  });

  it('Sarvam: timeout, auth failure and malformed responses fail closed', async () => {
    const timed = new SarvamAIAdapter('test-key', 'saaras:v4', 50);
    vi.stubGlobal('fetch', vi.fn(abortAwareHang));
    await expect(timed.transcribeAudio(Buffer.from('audio'), 'audio/wav')).rejects.toMatchObject({
      statusCode: 504,
      retryable: true,
    });

    const authed = new SarvamAIAdapter('bad-key');
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ message: 'forbidden' }, 403)));
    await expect(authed.transcribeAudio(Buffer.from('audio'), 'audio/wav')).rejects.toMatchObject({ statusCode: 502 });

    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ no_transcript: true }, 200)));
    await expect(authed.transcribeAudio(Buffer.from('audio'), 'audio/wav')).rejects.toMatchObject({ statusCode: 502 });

    expect(() => new SarvamAIAdapter('')).toThrow(/API key is missing/);
    await expect(authed.transcribeAudio(Buffer.alloc(0), 'audio/wav')).rejects.toMatchObject({ statusCode: 400 });
  });
});
