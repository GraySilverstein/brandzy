import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { FirestoreService } from '../src/services/firestore.service.js';
import {
  isFirebaseAdminConfigured,
  getFirebaseAdminApp,
  describeFirebaseAdminConfig,
  isPlaceholderCredentialValue,
} from '../src/lib/firebase-admin.js';
import type { Express } from 'express';

describe('Firebase Foundation & Tenant Security Architecture', () => {
  let app: Express;

  beforeAll(() => {
    const env = setupTestEnvironment();
    app = env.app;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('1. Correctly detects unconfigured Firebase Admin state without crashing', () => {
    // In local test environment without credentials, should report false safely
    const isConfigured = isFirebaseAdminConfigured();
    expect(typeof isConfigured).toBe('boolean');
    // Service methods should safely handle unconfigured state
    expect(FirestoreService.isAvailable()).toBe(isConfigured);
  });

  it('2. Public endpoints remain accessible without authentication', async () => {
    // Health check
    const healthRes = await request(app).get('/api/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.status).toBe('ok');

    // Early access lead capture (from landing page preview modal)
    const leadRes = await request(app)
      .post('/api/auth/early-access')
      .send({
        email: 'founder@luxurybotanicals.com',
        company: 'Luxury Botanicals',
      });

    expect(leadRes.status).toBe(201);
    expect(leadRes.body.success).toBe(true);
    expect(leadRes.body.lead.email).toBe('founder@luxurybotanicals.com');
  });

  it('3. Protected business routes reject unauthenticated requests', async () => {
    const protectedRes = await request(app).get('/api/bi/profile');
    expect(protectedRes.status).toBe(401);
    expect(protectedRes.body.success).toBe(false);
    expect(protectedRes.body.error.code).toBe('UNAUTHORIZED');
  });

  it('4. Rejects forged or malformed Bearer tokens with structured 401', async () => {
    const forgedRes = await request(app)
      .get('/api/bi/profile')
      .set('Authorization', 'Bearer invalid_forged_firebase_token_xyz');

    expect(forgedRes.status).toBe(401);
    expect(forgedRes.body.success).toBe(false);
    expect(forgedRes.body.error.code).toBe('INVALID_TOKEN');
  });

  it('5. FirestoreService early access lead capture handles offline/demo mode cleanly', async () => {
    const result = await FirestoreService.recordEarlyAccessLead({
      id: 'test_lead_offline_1',
      businessName: 'Offline Test Merchant',
      email: 'offline@merchant.com',
    });

    // When Firebase credentials are not active in test environment, recorded is false without throwing
    expect(result).toHaveProperty('id', 'test_lead_offline_1');
    expect(typeof result.recorded).toBe('boolean');
  });

  it('6. Admin SDK bootstrap fails closed on placeholder/missing credentials', () => {
    // Regression: the server must never half-initialize Firebase Admin from
    // placeholder values copied out of .env.example. Diagnostics must name
    // the missing inputs without leaking any secret material.
    const status = describeFirebaseAdminConfig();
    expect(status.configured).toBe(isFirebaseAdminConfigured());
    if (!status.configured) {
      expect(status.missing.length).toBeGreaterThan(0);
      expect(JSON.stringify(status)).not.toMatch(/PRIVATE KEY|BEGIN|xxxxx/i);
      expect(getFirebaseAdminApp()).toBeNull();
    }
  });

  it('7b. Documentation placeholder projects never count as configured Admin', () => {
    // Regression: `.env.example` historically used `talos-platform-example`.
    // That string contains neither `YOUR_` nor `xxxxx`, so the old guard
    // would have reported Admin as configured from documentation values.
    expect(isPlaceholderCredentialValue('talos-platform-example')).toBe(true);
    expect(isPlaceholderCredentialValue('TALOS-PLATFORM-EXAMPLE')).toBe(true);
    expect(
      isPlaceholderCredentialValue('firebase-adminsdk-xxxxx@talos-platform-example.iam.gserviceaccount.com')
    ).toBe(true);
    expect(isPlaceholderCredentialValue('YOUR_PROJECT_ID')).toBe(true);
    expect(isPlaceholderCredentialValue(undefined)).toBe(true);
    expect(isPlaceholderCredentialValue('')).toBe(true);
    // The real project carries none of the placeholder markers.
    expect(isPlaceholderCredentialValue('talos-login')).toBe(false);
    expect(isPlaceholderCredentialValue('firebase-adminsdk@talos-login.iam.gserviceaccount.com')).toBe(false);
  });

  it('7. A token minted for the configured client project is not honored without Admin', async () => {
    // Project-mismatch invariant: even a well-formed RS256 token whose iss/aud
    // name the real client project must never yield a session while the Admin
    // SDK cannot verify it. It fails closed (503 unconfigured, or 401 on a
    // signature failure where Admin exists) — never 200, never a cookie.
    const fakePrivateKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    const projectToken = jwt.sign(
      {
        uid: 'brandzy_login_user_1',
        email: 'projectuser@example.com',
        iss: 'https://securetoken.google.com/talos-login',
        aud: 'talos-login',
        auth_time: Math.floor(Date.now() / 1000),
      },
      fakePrivateKey,
      { algorithm: 'RS256' }
    );

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${projectToken}`);

    expect([401, 503]).toContain(res.status);
    if (res.status === 503) {
      expect(res.body.error.code).toBe('FIREBASE_AUTH_UNAVAILABLE');
    }
    expect(res.headers['set-cookie'] || []).toEqual([]);
  });
});
