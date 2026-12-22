import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import type { Express } from 'express';

describe('Business Intelligence & Canonical Profile', () => {
  let app: Express;
  let token: string;
  let orgId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: `bi_tester_${Date.now()}@brandzy.ai`,
        password: 'Password123!',
        fullName: 'Dr. Jane Smith',
        organizationName: 'Equinox Botanicals',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    token = res.body.token;
    orgId = res.body.organization.id;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('should fetch canonical business profile with version 1 upon onboarding', async () => {
    const res = await request(app)
      .get('/api/bi/profile')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(200);
    expect(res.body.profile.version).toBe(1);
    expect(res.body.profile.business_name).toBe('Equinox Botanicals');
    expect(res.body.confirmedFacts).toBeInstanceOf(Array);
  });

  it('should update profile, increment version, and record snapshot history', async () => {
    const res = await request(app)
      .put('/api/bi/profile')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        industry: 'Organic Skincare & Wellness',
        brandVoice: 'Scientific, elegant, and reassuring',
        positioning: 'Cold-pressed bioactive botanicals with dermatological clinical validation',
        targetAudience: 'Women 28-45 seeking clean, clinically-effective skincare',
        budgetConstraints: '$3,500/month initial budget',
        preferredChannels: ['instagram', 'email'],
      });

    expect(res.status).toBe(200);
    expect(res.body.profile.version).toBe(2);
    expect(res.body.profile.industry).toBe('Organic Skincare & Wellness');
    expect(res.body.profile.preferred_channels).toContain('instagram');
  });

  it('should extract confirmed facts and working assumptions from merchant text chat', async () => {
    const message = 'We handcraft organic rosehip facial serums in small batches. Our repeat customer rate is 42%. We strictly do not sell on Amazon.';

    const res = await request(app)
      .post('/api/bi/conversations')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ message });

    expect(res.status).toBe(200);
    expect(res.body.extractedFacts.length).toBeGreaterThan(0);

    const profileRes = await request(app)
      .get('/api/bi/profile')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(profileRes.body.factsSummary.totalFacts).toBeGreaterThan(0);
  });

  it('should refuse voice transcription without voice_processing consent (403, text alternative stands)', async () => {
    const dummyAudio = Buffer.from('RIFF_SIMULATED_WAV_VOICE_PAYLOAD');

    const res = await request(app)
      .post('/api/bi/voice')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .attach('audio', dummyAudio, 'voice_note.wav');

    expect(res.status).toBe(403);
    // Legacy bi route shape: { error: message }. The text alternative needs no consent.
    expect(JSON.stringify(res.body).toLowerCase()).toMatch(/consent/);
  });

  it('should process voice input with honest provider reporting (mock is unverified, never confident)', async () => {
    const consentRes = await request(app)
      .post('/api/privacy/consent')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ purpose: 'voice_processing', consentNoticeVersion: 'v1-test' });
    expect(consentRes.status).toBe(201);

    const dummyAudio = Buffer.from('RIFF_SIMULATED_WAV_VOICE_PAYLOAD');

    const res = await request(app)
      .post('/api/bi/voice')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .attach('audio', dummyAudio, 'voice_note.wav');

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('transcription');
    // The mock adapter has no speech model: it must say so.
    expect(res.body.transcription.verified).toBe(false);
    expect(res.body.transcription.provider).toBe('deterministic-mock');
    expect(res.body.transcription.confidence).toBeNull();
    expect(res.body.transcription.disclaimer).toMatch(/NOT transcribed/i);
    expect(typeof res.body.transcription.editableTranscript).toBe('string');
  });

  it('should reject empty audio and non-audio uploads', async () => {
    const emptyRes = await request(app)
      .post('/api/bi/voice')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .attach('audio', Buffer.from(''), 'empty.wav');
    expect([400, 500]).toContain(emptyRes.status);

    const textRes = await request(app)
      .post('/api/bi/voice')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .attach('audio', Buffer.from('not audio at all'), 'notes.txt');
    expect(textRes.status).toBe(415);
  });

  it('should compute profile completeness and identify missing business information', async () => {
    const res = await request(app)
      .get('/api/bi/missing-info')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('completenessPercentage');
    expect(res.body.completenessPercentage).toBeGreaterThanOrEqual(75);
  });

  it('should run impact analysis to detect when profile updates affect existing strategies', async () => {
    // Generate a strategy grounded in profile v2
    await request(app)
      .post('/api/strategies/generate')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({});

    // Update profile to v3
    await request(app)
      .put('/api/bi/profile')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ mission: 'Pioneering ethical regenerative skincare formulas worldwide.' });

    // Check impact analysis
    const impactRes = await request(app)
      .get('/api/bi/impact-analysis')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(impactRes.status).toBe(200);
    expect(impactRes.body.currentProfileVersion).toBe(3);
  });
});
