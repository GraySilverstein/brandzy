import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { getDatabase } from '../src/db/connection.js';
import type { Express } from 'express';
// Frontend formatter + backend service share the same contract: explicit
// source currency, Intl formatting, no guessing, no silent relabeling.
import { formatMoney, convertForDisplay, isSupportedCurrency } from '../../src/lib/money.js';
import { fxService } from '../src/services/fx.service.js';

describe('Global currency consistency', () => {
  let app: Express;
  let authToken: string;
  let organizationId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const regRes = await request(app).post('/api/auth/register').send({
      email: `currency_test_${Date.now()}@aurabotanicals.com`,
      password: 'Password123!',
      fullName: 'Currency Auditor',
      organizationName: 'Currency Audit Org',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
    });
    expect(regRes.status).toBe(201);
    authToken = regRes.body.token;
    organizationId = regRes.body.organization.id;

    // Deterministic fixture rate (service-level upsert, no role gate here).
    fxService.upsertRate(organizationId, 'test-fixture', {
      base: 'USD',
      quote: 'INR',
      rate: 83.5,
      provider: 'test-fixture',
    });
    fxService.upsertRate(organizationId, 'test-fixture', {
      base: 'INR',
      quote: 'USD',
      rate: 0.011976,
      provider: 'test-fixture',
    });
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  describe('formatting (Intl, locale-correct)', () => {
    it('formats USD with US grouping', () => {
      expect(formatMoney(4820, 'USD')).toBe('$4,820.00');
    });

    it('formats INR with Indian digit grouping', () => {
      expect(formatMoney(402470, 'INR')).toBe('₹4,02,470.00');
    });

    it('accepts only INR and USD as supported display currencies', () => {
      expect(isSupportedCurrency('INR')).toBe(true);
      expect(isSupportedCurrency('USD')).toBe(true);
      expect(isSupportedCurrency('EUR')).toBe(false);
      expect(isSupportedCurrency('')).toBe(false);
      expect(isSupportedCurrency(null)).toBe(false);
    });
  });

  describe('conversion (explicit source, real math)', () => {
    it('converts the demo lift USD → INR with the fixture rate (never relabeled)', () => {
      const v = convertForDisplay(4820, 'USD', 'INR', [{ base: 'USD', quote: 'INR', rate: 83.5 }]);
      expect(v.amount).toBe(402470);
      expect(v.currency).toBe('INR');
      expect(v.sourceAmount).toBe(4820);
      expect(v.sourceCurrency).toBe('USD');
      expect(v.estimated).toBe(true);
      expect(formatMoney(v.amount, v.currency)).toBe('₹4,02,470.00');
    });

    it('converts INR → USD with the inverse fixture rate', () => {
      const v = convertForDisplay(402470, 'INR', 'USD', [{ base: 'INR', quote: 'USD', rate: 0.011976 }]);
      expect(v.currency).toBe('USD');
      expect(v.amount).toBeCloseTo(4819.98, 2);
    });

    it('is identity (not an estimate) when source equals display', () => {
      const v = convertForDisplay(899, 'INR', 'INR', []);
      expect(v.amount).toBe(899);
      expect(v.estimated).toBe(false);
    });

    it('throws on unknown source currency instead of guessing', () => {
      expect(() => convertForDisplay(100, '', 'INR', [])).toThrow();
      expect(() => convertForDisplay(100, null as any, 'INR', [])).toThrow();
    });

    it('throws when no rate exists instead of presenting an unconverted amount', () => {
      expect(() => convertForDisplay(100, 'USD', 'INR', [])).toThrow(/No exchange rate/);
    });

    it('backend service mirrors the same math with rate provenance', () => {
      const v = fxService.convertForDisplay(4820, 'USD', 'INR');
      expect(v.amount).toBe(402470);
      expect(v.rate).toBe(83.5);
      expect(v.rateProvider).toBe('test-fixture');
      expect(v.estimated).toBe(true);
      expect(typeof v.rateAsOf).toBe('string');
    });

    it('backend service refuses unknown sources and unknown pairs', () => {
      expect(() => fxService.convertForDisplay(10, '', 'INR')).toThrow();
      expect(() => fxService.convertForDisplay(10, 'EUR', 'INR')).toThrow();
    });
  });

  describe('preference persistence (org-wide, validated)', () => {
    it('persists the display currency and reads it back', () => {
      fxService.setDisplayCurrency(organizationId, 'test-user', 'INR');
      expect(fxService.getDisplayCurrency(organizationId)).toBe('INR');
      fxService.setDisplayCurrency(organizationId, 'test-user', 'USD');
      expect(fxService.getDisplayCurrency(organizationId)).toBe('USD');
    });

    it('rejects unsupported currency codes', () => {
      expect(() => fxService.setDisplayCurrency(organizationId, 'test-user', 'EUR')).toThrow();
    });

    it('PUT /api/settings/display-currency validates codes (EUR → 400)', async () => {
      const res = await request(app)
        .put('/api/settings/display-currency')
        .set('Authorization', `Bearer ${authToken}`)
        .set('X-Organization-Id', organizationId)
        .send({ currency: 'EUR' });
      expect(res.status).toBe(400);
    });

    it('PUT + GET round-trip the org preference over HTTP', async () => {
      const put = await request(app)
        .put('/api/settings/display-currency')
        .set('Authorization', `Bearer ${authToken}`)
        .set('X-Organization-Id', organizationId)
        .send({ currency: 'INR' });
      expect(put.status).toBe(200);
      expect(put.body.currency).toBe('INR');

      const get = await request(app)
        .get('/api/settings/display-currency')
        .set('Authorization', `Bearer ${authToken}`)
        .set('X-Organization-Id', organizationId);
      expect(get.status).toBe(200);
      expect(get.body.currency).toBe('INR');

      // Restore default for other tests.
      await request(app)
        .put('/api/settings/display-currency')
        .set('Authorization', `Bearer ${authToken}`)
        .set('X-Organization-Id', organizationId)
        .send({ currency: 'USD' });
    });

    it('requires authentication for preference writes (→ 401)', async () => {
      const res = await request(app).put('/api/settings/display-currency').send({ currency: 'INR' });
      expect(res.status).toBe(401);
    });
  });

  describe('pricing integrity (display vs billing)', () => {
    it('publishes per-currency configured plan prices (not converted figures)', async () => {
      const res = await request(app).get('/api/monetization/plans');
      expect(res.status).toBe(200);
      expect(res.body.plans.INR.starter.amountMinorUnits).toBe(89900);
      expect(res.body.plans.INR.starter.currency).toBe('INR');
      expect(res.body.plans.USD.starter.amountMinorUnits).toBe(19900);
      expect(res.body.plans.USD.starter.currency).toBe('USD');
      // A converted figure would be 199 * 83.5 = 16616.5 — must NOT match.
      expect(res.body.plans.INR.starter.amountMinorUnits).not.toBe(199 * 83.5);
    });

    it('serves the public FX rate table with provenance', async () => {
      const res = await request(app).get('/api/fx/rates');
      expect(res.status).toBe(200);
      const usdInr = (res.body.rates as any[]).find((r) => r.base === 'USD' && r.quote === 'INR');
      expect(usdInr).toBeDefined();
      expect(usdInr.rate).toBe(83.5);
      expect(typeof usdInr.asOf).toBe('string');
      expect(typeof usdInr.provider).toBe('string');
    });
  });

  describe('workspace reporting honesty', () => {
    it('analytics summary declares its reporting currency explicitly (or null)', async () => {
      const res = await request(app)
        .get('/api/analytics/summary')
        .set('Authorization', `Bearer ${authToken}`)
        .set('X-Organization-Id', organizationId);
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('currency');
      // Fresh org: no canonical context yet → null (frontend shows
      // "source currency unrecorded" instead of guessing USD).
      expect(res.body.currency).toBeNull();
      expect(res.body).toHaveProperty('rawTelemetry');
    });

    it('historical records are untouched by display preference changes', async () => {
      // Flip the display preference to USD, then confirm the subscription
      // still reports its own original INR price (no mutation by display).
      fxService.setDisplayCurrency(organizationId, 'test-user', 'USD');
      const res = await request(app)
        .get('/api/monetization/subscription')
        .set('Authorization', `Bearer ${authToken}`)
        .set('X-Organization-Id', organizationId);
      expect(res.status).toBe(200);
      expect(res.body.currency).toBe('INR');
      expect(res.body.amount_minor_units).toBe(89900);
      const db = getDatabase();
      const row = db
        .prepare(`SELECT currency, amount_minor_units FROM subscriptions WHERE organization_id = ?`)
        .get(organizationId) as any;
      if (row) {
        expect(row.currency).toBe('INR');
        expect(row.amount_minor_units).toBe(89900);
      }
    });
  });
});
