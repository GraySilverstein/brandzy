import crypto from 'node:crypto';
import { getDatabase, runTransaction } from '../db/connection.js';
import { auditService } from './audit.service.js';

export type CreditKind = 'ai_call' | 'video_credit';

/**
 * Derived-balance credit ledger. Grants come from paid subscriptions;
 * consumption is enforced at the point of use (AI orchestrator, video jobs).
 * Mock/dry-run work never consumes. Balances are SUM(delta) — no stored
 * balance to drift out of sync with history.
 */
export class CreditService {
  public static balance(organizationId: string, kind: CreditKind): number {
    const db = getDatabase();
    const row = db
      .prepare(`SELECT COALESCE(SUM(delta), 0) AS b FROM credit_ledger WHERE organization_id = ? AND kind = ?`)
      .get(organizationId, kind) as { b: number };
    return row.b;
  }

  public static grant(
    organizationId: string,
    kind: CreditKind,
    amount: number,
    reason: string,
    userId?: string,
    refId?: string
  ): number {
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new Error('Grant amount must be a positive integer.');
    }
    const db = getDatabase();
    db.prepare(
      `INSERT INTO credit_ledger (id, organization_id, kind, delta, reason, ref_id)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(`cr_${crypto.randomUUID()}`, organizationId, kind, amount, reason, refId || null);
    auditService.log({
      organizationId,
      userId,
      action: 'credit.granted',
      entityType: 'credit_ledger',
      entityId: organizationId,
      details: { kind, amount, reason },
    });
    return this.balance(organizationId, kind);
  }

  /**
   * Consume credits atomically. Throws on insufficient balance — callers
   * translate this into a 402/429 with an upsell path, never silent failure.
   */
  public static consume(
    organizationId: string,
    kind: CreditKind,
    amount: number,
    reason: string,
    userId?: string,
    refId?: string
  ): number {
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new Error('Consume amount must be a positive integer.');
    }
    const db = getDatabase();
    return runTransaction(db, () => {
      const row = db
        .prepare(`SELECT COALESCE(SUM(delta), 0) AS b FROM credit_ledger WHERE organization_id = ? AND kind = ?`)
        .get(organizationId, kind) as { b: number };
      if (row.b < amount) {
        throw new Error(
          `Insufficient ${kind} balance (${row.b} available, ${amount} required). Upgrade the plan or purchase a credit pack.`
        );
      }
      db.prepare(
        `INSERT INTO credit_ledger (id, organization_id, kind, delta, reason, ref_id)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(`cr_${crypto.randomUUID()}`, organizationId, kind, -amount, reason, refId || null);
      auditService.log({
        organizationId,
        userId,
        action: 'credit.consumed',
        entityType: 'credit_ledger',
        entityId: organizationId,
        details: { kind, amount, reason },
      });
      return row.b - amount;
    });
  }
}

export const creditService = CreditService;
