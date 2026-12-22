import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import type { Express } from 'express';

describe('Authentication & Multi-Tenant Isolation', () => {
  let app: Express;
  let testUserToken: string;
  let testOrgId: string;
  let testUserId: string;

  beforeAll(() => {
    const env = setupTestEnvironment();
    app = env.app;
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('should successfully register a new organization and owner', async () => {
    const timestamp = Date.now();
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: `founder_${timestamp}@brandzymerchants.com`,
        password: 'SecurePassword123!',
        fullName: 'Alexander Hamilton',
        organizationName: `Hamilton Goods ${timestamp}`,
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('token');
    expect(res.body.user).toHaveProperty('email', `founder_${timestamp}@brandzymerchants.com`);
    expect(res.body.organization).toHaveProperty('role', 'owner');

    testUserToken = res.body.token;
    testOrgId = res.body.organization.id;
    testUserId = res.body.user.id;
  });

  it('should reject registration with duplicate email with 409 Conflict', async () => {
    const timestamp = Date.now();
    const email = `unique_${timestamp}@brandzymerchants.com`;

    // First registration
    await request(app)
      .post('/api/auth/register')
      .send({
        email,
        password: 'SecurePassword123!',
        fullName: 'First Register',
        organizationName: 'First Org',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    // Duplicate registration attempt
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email,
        password: 'AnotherPassword123!',
        fullName: 'Second Register',
        organizationName: 'Second Org',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('USER_EXISTS');
  });

  it('should authenticate valid credentials and issue JWT session', async () => {
    const timestamp = Date.now();
    const email = `login_test_${timestamp}@brandzymerchants.com`;
    const password = 'CorrectPassword456!';

    await request(app)
      .post('/api/auth/register')
      .send({
        email,
        password,
        fullName: 'Login User',
        organizationName: 'Login Org',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email, password });

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('token');
    expect(res.body.user.email).toBe(email);
  });

  it('should reject invalid credentials with 401 Unauthorized', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nonexistent@brandzymerchants.com', password: 'WrongPassword!' });

    expect(res.status).toBe(401);
  });

  it('should enforce strict tenant boundary and reject unauthorized tenant access with 403', async () => {
    // Attempting to access an organization the user does NOT belong to
    const fakeOrgId = 'org_unauthorized_fake_99999';

    const res = await request(app)
      .get('/api/bi/profile')
      .set('Authorization', `Bearer ${testUserToken}`)
      .set('X-Organization-Id', fakeOrgId);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN_TENANT_ACCESS');
  });

  it('should capture early access leads from the approved landing modal', async () => {
    const res = await request(app)
      .post('/api/auth/early-access')
      .send({
        email: `lead_${Date.now()}@shopifymerchant.com`,
        company: 'Artisan Ceramics Co',
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.lead).toHaveProperty('id');
  });

  it('should revoke session on logout and invalidate future requests', async () => {
    const timestamp = Date.now();
    const email = `logout_test_${timestamp}@brandzymerchants.com`;

    const registerRes = await request(app)
      .post('/api/auth/register')
      .send({
        email,
        password: 'Password123!',
        fullName: 'Logout Tester',
        organizationName: 'Logout Org',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    const token = registerRes.body.token;
    const orgId = registerRes.body.organization.id;

    // Verify token works before logout
    const preRes = await request(app)
      .get('/api/bi/profile')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);
    expect(preRes.status).toBe(200);

    // Perform logout
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${token}`);
    expect(logoutRes.status).toBe(200);

    // Verify token is now revoked
    const postRes = await request(app)
      .get('/api/bi/profile')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);
    expect(postRes.status).toBe(401);
  });
});
