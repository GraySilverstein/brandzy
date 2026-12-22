import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { createTierAccount } from './helpers/tier-accounts.js';

/**
 * POST /api/voice/transcribe (canonical Sarvam surface, Stage 9) — hermetic.
 *
 * No live Sarvam calls: the provider transport (`fetch` to
 * api.sarvam.ai/speech-to-text) is stubbed at the global so the exact
 * request shape (api-subscription-key header, file/model/language_code
 * fields) and the transcript mapping can be asserted offline. A dummy key
 * is set where the pipeline must reach the container check; it is never a
 * real credential and never leaves this process.
 */

let app: any;
beforeAll(() => {
  ({ app } = setupTestEnvironment());
});
afterAll(() => {
  cleanupTestDatabase();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function auth(account: { token: string; organizationId: string }) {
  return {
    Authorization: `Bearer ${account.token}`,
    'X-Organization-Id': account.organizationId,
  };
}

async function grantVoiceConsent(account: { token: string; organizationId: string }) {
  const res = await request(app)
    .post('/api/privacy/consent')
    .set(auth(account))
    .send({ purpose: 'voice_processing', consentNoticeVersion: 'v1.0-test' });
  expect(res.status).toBe(201);
}

/** 300-byte WAV passing validateAudioUpload: RIFF + WAVE + fmt chunk. */
function wavFixture(): Buffer {
  const buf = Buffer.alloc(300);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(236, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  return buf;
}

async function withSarvamKey(key: string | undefined, fn: () => Promise<void>) {
  const { config } = await import('../src/config.js');
  const savedKey = (config as any).SARVAM_API_KEY;
  (config as any).SARVAM_API_KEY = key;
  try {
    await fn();
  } finally {
    (config as any).SARVAM_API_KEY = savedKey;
  }
}

describe('POST /api/voice/transcribe (Sarvam STT gateway)', () => {
  it('rejects unauthenticated uploads with 401', async () => {
    // No Authorization header: authenticateUser must refuse before any
    // validation, consent check, or provider call.
    const res = await request(app)
      .post('/api/voice/transcribe')
      .attach('audio', wavFixture(), { filename: 'voice.wav', contentType: 'audio/wav' });
    expect(res.status).toBe(401);
  });

  it('requires voice_processing consent before audio leaves the server (403 CONSENT_REQUIRED)', async () => {
    const account = await createTierAccount(app, 'Starter');
    await withSarvamKey('test-dummy-key', async () => {
      const res = await request(app)
        .post('/api/voice/transcribe')
        .set(auth(account))
        .attach('audio', wavFixture(), { filename: 'voice.wav', contentType: 'audio/wav' });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('CONSENT_REQUIRED');
    });
  });

  it('rejects empty audio with 400 EMPTY_AUDIO', async () => {
    const account = await createTierAccount(app, 'Starter');
    await grantVoiceConsent(account);
    await withSarvamKey('test-dummy-key', async () => {
      const res = await request(app)
        .post('/api/voice/transcribe')
        .set(auth(account))
        .attach('audio', Buffer.alloc(0), { filename: 'voice.wav', contentType: 'audio/wav' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('EMPTY_AUDIO');
    });
  });

  it('rejects non-audio bytes with 415 UNSUPPORTED_AUDIO_TYPE even when a key is set', async () => {
    const account = await createTierAccount(app, 'Starter');
    await grantVoiceConsent(account);
    await withSarvamKey('test-dummy-key', async () => {
      const res = await request(app)
        .post('/api/voice/transcribe')
        .set(auth(account))
        .attach('audio', Buffer.from('RIFF....fake-wav'), { filename: 'voice.wav', contentType: 'audio/wav' });
      expect(res.status).toBe(415);
      expect(res.body.error.code).toBe('UNSUPPORTED_AUDIO_TYPE');
    });
  });

  it('is honest 501 when SARVAM_API_KEY is unset (never sample text)', async () => {
    const account = await createTierAccount(app, 'Starter');
    await grantVoiceConsent(account);
    await withSarvamKey(undefined, async () => {
      const res = await request(app)
        .post('/api/voice/transcribe')
        .set(auth(account))
        .attach('audio', wavFixture(), { filename: 'voice.wav', contentType: 'audio/wav' });
      expect(res.status).toBe(501);
      expect(res.body.error.code).toBe('TRANSCRIBE_UNAVAILABLE');
      expect(res.body.text).toBeUndefined();
    });
  });

  it('transcribes via Sarvam and returns the transcript text (stubbed provider, no live call)', async () => {
    const account = await createTierAccount(app, 'Starter');
    await grantVoiceConsent(account);
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const fetchStub = vi.fn(async (url: string, init?: RequestInit) => {
      seen.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
      return {
        status: 200,
        ok: true,
        text: async () => JSON.stringify({ transcript: 'Namaste Brandzy', language_code: 'te-IN', duration: 2.4, confidence: 0.97 }),
      };
    });
    vi.stubGlobal('fetch', fetchStub);
    await withSarvamKey('test-dummy-key', async () => {
      const res = await request(app)
        .post('/api/voice/transcribe')
        .set(auth(account))
        .field('languageHint', 'te')
        .attach('audio', wavFixture(), { filename: 'voice.wav', contentType: 'audio/wav' });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.text).toBe('Namaste Brandzy');
      expect(res.body.language).toBe('te-IN');
      expect(res.body.verified).toBe(true);
      expect(res.body.durationSeconds).toBe(2);
    });
    // The provider was called exactly once, with the key in the header.
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(seen[0].url).toBe('https://api.sarvam.ai/speech-to-text');
    expect(seen[0].headers['api-subscription-key']).toBe('test-dummy-key');
  });
});
