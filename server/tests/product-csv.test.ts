import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { setupTestEnvironment, cleanupTestDatabase } from './setup.js';
import { establishPaidAccess } from './helpers/paid-access.js';
import type { Express } from 'express';

describe('Products & Catalogue Management (CSV Ingestion)', () => {
  let app: Express;
  let token: string;
  let orgId: string;

  beforeAll(async () => {
    const env = setupTestEnvironment();
    app = env.app;

    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: `product_tester_${Date.now()}@brandzy.ai`,
        password: 'Password123!',
        fullName: 'Catalog Manager',
        organizationName: 'Artisan Roasters',
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30'
      });

    token = res.body.token;
    orgId = res.body.organization.id;

    // Catalogue ingestion is an operational data action: payment + consent first.
    await establishPaidAccess(app, token, orgId, ['commerce_integration']);
  });

  afterAll(() => {
    cleanupTestDatabase();
  });

  it('should create a manual product within tenant scope', async () => {
    const res = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        title: 'Geisha Pour-Over Special Edition',
        category: 'Single Origin Coffee',
        price: 34.5,
        currency: 'USD',
        availabilityStatus: 'in_stock',
        inventoryQuantity: 25,
      });

    expect(res.status).toBe(201);
    expect(res.body.title).toBe('Geisha Pour-Over Special Edition');
    expect(res.body.handle).toContain('geisha-pour-over');
    expect(res.body.price).toBe(34.5);
  });

  it('should reject duplicate product handles within same organization with 409 Conflict', async () => {
    const res = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({
        title: 'Geisha Pour-Over Special Edition',
        handle: 'geisha-pour-over-special-edition',
        price: 34.5,
      });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_HANDLE');
  });

  it('should validate and import valid CSV catalogue', async () => {
    const csvData = `title,category,price,currency,inventory_quantity,description
Ethiopian Yirgacheffe,Whole Bean,18.00,USD,50,Floral and citrus notes
Sumatra Mandheling,Whole Bean,17.50,USD,40,Full body with earthy profile
Cold Brew Pitcher,Equipment,29.99,USD,15,Borosilicate glass brewer`;

    const res = await request(app)
      .post('/api/products/import')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ csv: csvData });

    expect(res.status).toBe(200);
    expect(res.body.successfulRows).toBe(3);
    expect(res.body.failedRows).toBe(0);
    expect(res.body.status).toBe('completed');

    // Verify products exist in tenant list
    const listRes = await request(app)
      .get('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId);

    expect(listRes.body.length).toBeGreaterThanOrEqual(4);
  });

  it('should report row-level errors for invalid CSV rows without corrupting valid rows', async () => {
    const invalidCsv = `title,category,price,currency,inventory_quantity
Valid Espresso Blend,Whole Bean,16.00,USD,20
,Missing Title,12.00,USD,10
Corrupted Price Item,Equipment,NOT_A_NUMBER,USD,5
Negative Inventory Item,Equipment,25.00,USD,-8`;

    const res = await request(app)
      .post('/api/products/import')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', orgId)
      .send({ csv: invalidCsv });

    // Should succeed on the valid row and report row-level errors for the rest
    expect(res.status).toBe(200);
    expect(res.body.successfulRows).toBe(1);
    expect(res.body.failedRows).toBe(3);
    expect(res.body.errors.length).toBe(3);
    expect(res.body.errors[0]).toHaveProperty('row');
    expect(res.body.errors[0]).toHaveProperty('message');
  });
});
