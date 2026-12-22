import crypto from 'crypto';
import { parse } from 'csv-parse/sync';
import { getDb, runTransaction } from '../db/connection.js';
import { AuditService } from './audit.service.js';
import { AppError } from '../middleware/errorHandler.js';
import type { Product, AvailabilityStatus, ExternalProvider } from '../types/index.js';

export class ProductService {
  public static listProducts(
    organizationId: string,
    options?: { category?: string; availability?: string; search?: string; limit?: number; offset?: number }
  ) {
    const db = getDb();
    let query = `
      SELECT id, organization_id, title, handle, description, category, price, currency, availability_status, image_urls_json, external_provider, external_id, inventory_quantity, metadata_json, created_at, updated_at
      FROM products
      WHERE organization_id = ?
    `;
    const params: any[] = [organizationId];

    if (options?.category) {
      query += ' AND category = ?';
      params.push(options.category);
    }
    if (options?.availability) {
      query += ' AND availability_status = ?';
      params.push(options.availability);
    }
    if (options?.search) {
      query += ' AND (title LIKE ? OR description LIKE ?)';
      params.push(`%${options.search}%`, `%${options.search}%`);
    }

    query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(options?.limit || 50, options?.offset || 0);

    const rows = db.prepare(query).all(...params) as any[];

    return rows.map(this.mapRowToProduct);
  }

  public static getProduct(organizationId: string, productId: string): Product {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, organization_id, title, handle, description, category, price, currency, availability_status, image_urls_json, external_provider, external_id, inventory_quantity, metadata_json, created_at, updated_at
         FROM products
         WHERE organization_id = ? AND id = ?`
      )
      .get(organizationId, productId) as any;

    if (!row) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', `Product with id '${productId}' not found`);
    }

    return this.mapRowToProduct(row);
  }

  public static createProduct(
    organizationId: string,
    userId: string,
    data: {
      title: string;
      handle?: string;
      description?: string;
      category?: string;
      price: number;
      currency?: string;
      availabilityStatus?: AvailabilityStatus;
      imageUrls?: string[];
      externalProvider?: ExternalProvider;
      externalId?: string;
      inventoryQuantity?: number;
      metadata?: Record<string, unknown>;
    }
  ): Product {
    const db = getDb();
    const id = crypto.randomUUID();
    const handle = (data.handle || data.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')) || `prod-${Date.now()}`;

    // Check handle uniqueness within organization
    const existing = db.prepare('SELECT id FROM products WHERE organization_id = ? AND handle = ?').get(organizationId, handle);
    if (existing) {
      throw new AppError(409, 'DUPLICATE_HANDLE', `Product handle '${handle}' already exists in this organization`);
    }

    const currency = data.currency || 'USD';
    const category = data.category || 'General';
    const availability = data.availabilityStatus || 'in_stock';
    const inventory = data.inventoryQuantity ?? 0;
    const provider = data.externalProvider || 'manual';

    db.prepare(
      `INSERT INTO products 
       (id, organization_id, title, handle, description, category, price, currency, availability_status, image_urls_json, external_provider, external_id, inventory_quantity, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      organizationId,
      data.title,
      handle,
      data.description || '',
      category,
      data.price,
      currency,
      availability,
      JSON.stringify(data.imageUrls || []),
      provider,
      data.externalId || null,
      inventory,
      JSON.stringify(data.metadata || {})
    );

    AuditService.log({
      organizationId,
      userId,
      action: 'PRODUCT_CREATED',
      entityType: 'product',
      entityId: id,
      details: { title: data.title, price: data.price },
    });

    return this.getProduct(organizationId, id);
  }

  public static updateProduct(
    organizationId: string,
    userId: string,
    productId: string,
    data: Partial<{
      title: string;
      description: string;
      category: string;
      price: number;
      currency: string;
      availabilityStatus: AvailabilityStatus;
      imageUrls: string[];
      inventoryQuantity: number;
    }>
  ): Product {
    const existing = this.getProduct(organizationId, productId);
    const db = getDb();

    db.prepare(
      `UPDATE products
       SET title = COALESCE(?, title),
           description = COALESCE(?, description),
           category = COALESCE(?, category),
           price = COALESCE(?, price),
           currency = COALESCE(?, currency),
           availability_status = COALESCE(?, availability_status),
           image_urls_json = COALESCE(?, image_urls_json),
           inventory_quantity = COALESCE(?, inventory_quantity),
           updated_at = datetime('now')
       WHERE organization_id = ? AND id = ?`
    ).run(
      data.title ?? null,
      data.description ?? null,
      data.category ?? null,
      data.price ?? null,
      data.currency ?? null,
      data.availabilityStatus ?? null,
      data.imageUrls ? JSON.stringify(data.imageUrls) : null,
      data.inventoryQuantity ?? null,
      organizationId,
      productId
    );

    AuditService.log({
      organizationId,
      userId,
      action: 'PRODUCT_UPDATED',
      entityType: 'product',
      entityId: productId,
      details: data,
    });

    return this.getProduct(organizationId, productId);
  }

  public static deleteProduct(organizationId: string, userId: string, productId: string): void {
    const existing = this.getProduct(organizationId, productId);
    const db = getDb();

    db.prepare('DELETE FROM products WHERE organization_id = ? AND id = ?').run(organizationId, productId);

    AuditService.log({
      organizationId,
      userId,
      action: 'PRODUCT_DELETED',
      entityType: 'product',
      entityId: productId,
      details: { title: existing.title },
    });
  }

  /**
   * Section 4: Validated CSV import with row-level error reporting, duplicate detection, and import job tracking
   */
  public static async importCsv(
    organizationId: string,
    userId: string,
    csvContent: string,
    filename: string
  ) {
    const db = getDb();
    const jobId = crypto.randomUUID();

    let records: any[] = [];
    try {
      records = parse(csvContent, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
      });
    } catch (err: any) {
      throw new AppError(400, 'INVALID_CSV_SYNTAX', `Could not parse CSV: ${err.message}`);
    }

    if (!records.length) {
      throw new AppError(400, 'EMPTY_CSV', 'CSV file contains no rows');
    }

    // Initialize job record
    db.prepare(
      `INSERT INTO product_import_jobs 
       (id, organization_id, filename, total_rows, status)
       VALUES (?, ?, ?, ?, 'validating')`
    ).run(jobId, organizationId, filename, records.length);

    const errors: Array<{row: number; field: string; issue: string; message: string}> = [];
    const validRowsToInsert: any[] = [];
    const seenHandlesInBatch = new Set<string>();

    const existingHandles = new Set(
      (db.prepare('SELECT handle FROM products WHERE organization_id = ?').all(organizationId) as any[]).map(
        (r) => r.handle
      )
    );

    records.forEach((row, idx) => {
      const rowNum = idx + 2; // account for 1-based index and header row

      if (!row.title || !String(row.title).trim()) {
        errors.push({ row: rowNum, field: 'title', issue: 'Product title is required', message: 'Product title is required' });
        return;
      }

      const rawPrice = row.price ? parseFloat(row.price) : 0;
      if (isNaN(rawPrice) || rawPrice < 0) {
        errors.push({ row: rowNum, field: 'price', issue: 'Price must be a valid positive number', message: 'Price must be a valid positive number' });
        return;
      }

      if (row.inventory_quantity !== undefined && row.inventory_quantity !== '') {
        const inv = parseInt(row.inventory_quantity, 10);
        if (isNaN(inv) || inv < 0) {
          errors.push({ row: rowNum, field: 'inventory_quantity', issue: 'Inventory quantity must be a non-negative integer', message: 'Inventory quantity must be a non-negative integer' });
          return;
        }
      }

      const handle =
        (row.handle || String(row.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')) ||
        `prod-${Date.now()}-${idx}`;

      if (seenHandlesInBatch.has(handle)) {
        errors.push({
          row: rowNum,
          field: 'handle',
          issue: `Duplicate handle '${handle}' found within CSV file`,
          message: `Duplicate handle '${handle}' found within CSV file`,
        });
        return;
      }

      if (existingHandles.has(handle)) {
        errors.push({
          row: rowNum,
          field: 'handle',
          issue: `Product handle '${handle}' already exists in store catalogue`,
          message: `Product handle '${handle}' already exists in store catalogue`,
        });
        return;
      }

      seenHandlesInBatch.add(handle);

      const availability: AvailabilityStatus = ['in_stock', 'out_of_stock', 'discontinued'].includes(row.availability_status)
        ? row.availability_status
        : 'in_stock';

      const inventory = row.inventory_quantity ? parseInt(row.inventory_quantity, 10) : 0;

      validRowsToInsert.push({
        id: crypto.randomUUID(),
        organizationId,
        title: row.title.trim(),
        handle,
        description: row.description || '',
        category: row.category || 'General',
        price: rawPrice,
        currency: row.currency || 'USD',
        availabilityStatus: availability,
        imageUrlsJson: JSON.stringify(row.image_url ? [row.image_url] : []),
        inventoryQuantity: isNaN(inventory) ? 0 : inventory,
      });
    });

    // Transactional commit of validated rows
    let insertedCount = 0;
    if (validRowsToInsert.length > 0) {
      runTransaction(db, () => {
        const stmt = db.prepare(
          `INSERT INTO products 
           (id, organization_id, title, handle, description, category, price, currency, availability_status, image_urls_json, inventory_quantity, external_provider)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual')`
        );
        for (const r of validRowsToInsert) {
          stmt.run(
            r.id,
            r.organizationId,
            r.title,
            r.handle,
            r.description,
            r.category,
            r.price,
            r.currency,
            r.availabilityStatus,
            r.imageUrlsJson,
            r.inventoryQuantity
          );
          insertedCount++;
        }
      });
    }

    const status = errors.length === 0 ? 'completed' : insertedCount > 0 ? 'completed' : 'failed';

    db.prepare(
      `UPDATE product_import_jobs
       SET status = ?,
           processed_rows = ?,
           successful_rows = ?,
           failed_rows = ?,
           errors_json = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(status, records.length, insertedCount, errors.length, JSON.stringify(errors), jobId);

    AuditService.log({
      organizationId,
      userId,
      action: 'PRODUCTS_CSV_IMPORTED',
      entityType: 'product_import_job',
      entityId: jobId,
      details: {
        totalRows: records.length,
        successful: insertedCount,
        failed: errors.length,
      },
    });

    return {
      jobId,
      status,
      totalRows: records.length,
      successfulRows: insertedCount,
      failedRows: errors.length,
      errors,
    };
  }

  private static mapRowToProduct(r: any): Product {
    return {
      id: r.id,
      organization_id: r.organization_id,
      title: r.title,
      handle: r.handle,
      description: r.description,
      category: r.category,
      price: r.price,
      currency: r.currency,
      availability_status: r.availability_status as AvailabilityStatus,
      image_urls: JSON.parse(r.image_urls_json || '[]'),
      external_provider: r.external_provider as ExternalProvider,
      external_id: r.external_id,
      inventory_quantity: r.inventory_quantity,
      metadata: JSON.parse(r.metadata_json || '{}'),
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  }
}
