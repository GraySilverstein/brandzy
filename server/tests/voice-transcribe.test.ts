import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { createTierAccount } from './helpers/tier-accounts.js';

let app: any;
beforeAll(() => {
  ({ app } = setupTestEnvironment());
});
afterAll(() => {
  cleanupTestDatabase();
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

describe('POST /api/conversations/voice/transcribe (transcribe-only, auto-detect)', () => {
  it('rejects unauthenticated uploads', async () => {
    const res = await request(app).post('/api/conversations/voice/transcribe').send({});
    expect(res.status).toBe(401);
  });

  it('requires voice_processing consent before audio leaves the server', async () => {
    const account = await createTierAccount(app, 'Starter');
    const res = await request(app)
      .post('/api/conversations/voice/transcribe')
      .set(auth(account))
      .attach('audio', Buffer.from('RIFF....fake-wav'), { filename: 'voice.wav', contentType: 'audio/wav' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CONSENT_REQUIRED');
  });

  it('rejects unsupported language hints without spending provider budget', async () => {
    const account = await createTierAccount(app, 'Starter');
    await grantVoiceConsent(account);
    const res = await request(app)
      .post('/api/conversations/voice/transcribe')
      .set(auth(account))
      .field('languageHint', 'xx-not-a-language')
      .attach('audio', Buffer.from('RIFF....fake-wav'), { filename: 'voice.wav', contentType: 'audio/wav' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('UNSUPPORTED_LANGUAGE');
  });

  it('rejects empty audio', async () => {
    const account = await createTierAccount(app, 'Starter');
    await grantVoiceConsent(account);
    const res = await request(app)
      .post('/api/conversations/voice/transcribe')
      .set(auth(account))
      .attach('audio', Buffer.alloc(0), { filename: 'voice.wav', contentType: 'audio/wav' });
    expect(res.status).toBe(400);
  });

  it('never returns mock sample text: without a speech key the failure is honest (501)', async () => {
    const account = await createTierAccount(app, 'Starter');
    await grantVoiceConsent(account);
    // Hermetic key control: the workspace .env may carry a real SARVAM key,
    // so clear it at runtime to exercise the unconfigured path, then restore.
    const { config } = await import('../src/config.js');
    const savedKey = (config as any).SARVAM_API_KEY;
    (config as any).SARVAM_API_KEY = undefined;
    try {
      // Empty inputLanguage means auto-detect: omit the hint entirely.
      const res = await request(app)
        .post('/api/conversations/voice/transcribe')
        .set(auth(account))
        .attach('audio', Buffer.from('RIFF....fake-wav-payload'), { filename: 'voice.wav', contentType: 'audio/wav' });
      // No SARVAM_API_KEY ⇒ honest 501, never an unverified sample
      // presented as transcription.
      expect(res.status).toBe(501);
      expect(res.body.error.code).toBe('TRANSCRIBE_UNAVAILABLE');
    } finally {
      (config as any).SARVAM_API_KEY = savedKey;
    }
  });

  it('garbage audio never reaches the provider even when a speech key is set', async () => {
    const account = await createTierAccount(app, 'Starter');
    await grantVoiceConsent(account);
    // Pin a dummy key so the unconfigured-501 short-circuit cannot mask the
    // validation verdict; structural rejection happens before any fetch.
    const { config } = await import('../src/config.js');
    const savedKey = (config as any).SARVAM_API_KEY;
    (config as any).SARVAM_API_KEY = 'test_dummy_key';
    try {
      const res = await request(app)
        .post('/api/conversations/voice/transcribe')
        .set(auth(account))
        .attach('audio', Buffer.from('RIFF....fake-wav-payload'), { filename: 'voice.wav', contentType: 'audio/wav' });
      // 22-byte fake: structurally invalid, so 415 with a key configured.
      // (Without any key the same upload answers 501 first — covered above.)
      // No provider spend, no fabricated transcript either way.
      expect(res.status).toBe(415);
      expect(res.body.error.code).toBe('UNSUPPORTED_AUDIO_TYPE');
    } finally {
      (config as any).SARVAM_API_KEY = savedKey;
    }
  });

  it('preferences accept empty inputLanguage (auto-detect)', async () => {
    const account = await createTierAccount(app, 'Starter');
    const putRes = await request(app)
      .put('/api/conversations/voice/preferences')
      .set(auth(account))
      .send({ inputLanguage: '' });
    expect(putRes.status).toBe(200);
    expect(putRes.body.preferences.inputLanguage).toBe('');
    const getRes = await request(app).get('/api/conversations/voice/preferences').set(auth(account));
    expect(getRes.status).toBe(200);
    expect(getRes.body.preferences.inputLanguage).toBe('');
  });
});
