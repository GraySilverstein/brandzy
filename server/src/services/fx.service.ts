import crypto from 'node:crypto';
import { z } from 'zod';
import { getDatabase } from '../db/connection.js';
import { auditService } from './audit.service.js';

/**
 * Display-currency preference + FX conversion for PRESENTATION ONLY.
 *
 * Integrity rules enforced here:
 * - Only INR/USD are supported display currencies (matches CurrencyCode
 *   used by billing, plans, and the canonical business context).
 * - Conversion never mutates stored amounts; it returns a derived value
 *   with explicit rate provenance (rate, asOf, provider, stale flag).
 * - Static-reference rates are ALWAYS reported as estimates. Rates older
 *   than FX_STALE_AFTER_DAYS are reported stale.
 * - No rate (or unknown source currency) => throw, so callers fall back to
 *   showing the original amount with its true currency instead of guessing.
 */

export const SUPPORTED_DISPLAY_CURRENCIES = ['INR', 'USD'] as const;
export type DisplayCurrency = (typeof SUPPORTED_DISPLAY_CURRENCIES)[number];

export const DisplayCurrencySchema = z.enum(SUPPORTED_DISPLAY_CURRENCIES);

const FX_STALE_AFTER_DAYS = 30;

export interface FxRate {
  base: string;
  quote: string;
  rate: number;
  asOf: string;
  provider: string;
  stale: boolean;
}

export interface ConvertedMoney {
  amount: number;
  currency: DisplayCurrency;
  sourceAmount: number;
  sourceCurrency: string;
  rate: number;
  rateAsOf: string;
  rateProvider: string;
  stale: boolean;
  /** True whenever the figure is a derived estimate, never a recorded fact. */
  estimated: boolean;
}

function isStale(asOf: string): boolean {
  const ms = Date.now() - new Date(asOf).getTime();
  return ms > FX_STALE_AFTER_DAYS * 24 * 3600 * 1000;
}

export class FxService {
  public getDisplayCurrency(organizationId: string): DisplayCurrency {
    const db = getDatabase();
    let row: any = null;
    try {
      row = db
        .prepare(`SELECT value FROM organization_settings WHERE organization_id = ? AND key = 'display_currency'`)
        .get(organizationId) as any;
    } catch {
      return 'INR';
    }
    return row?.value === 'USD' ? 'USD' : 'INR';
  }

  public setDisplayCurrency(
    organizationId: string,
    userId: string,
    currency: string,
    correlationId?: string
  ): DisplayCurrency {
    const parsed = DisplayCurrencySchema.parse(currency);
    const db = getDatabase();
    db.prepare(
      `INSERT INTO organization_settings (id, organization_id, key, value, updated_by, updated_at)
       VALUES (?, ?, 'display_currency', ?, ?, datetime('now'))
       ON CONFLICT(organization_id, key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = datetime('now')`
    ).run(`set_${crypto.randomUUID()}`, organizationId, parsed, userId);

    auditService.log({
      organizationId,
      userId,
      action: 'settings.display_currency_updated',
      entityType: 'organization_settings',
      entityId: `${organizationId}:display_currency`,
      correlationId,
      details: { currency: parsed },
    });
    return parsed;
  }

  public getRate(base: string, quote: string): FxRate {
    if (base === quote) {
      return { base, quote, rate: 1, asOf: new Date().toISOString().slice(0, 10), provider: 'identity', stale: false };
    }
    const db = getDatabase();
    const row = db
      .prepare(`SELECT rate, as_of, provider FROM fx_rates WHERE base_currency = ? AND quote_currency = ?`)
      .get(base, quote) as any;
    if (!row) {
      throw new Error(`No exchange rate available for ${base} → ${quote}. Showing the original ${base} amount instead of guessing.`);
    }
    return { base, quote, rate: row.rate, asOf: row.as_of, provider: row.provider, stale: isStale(row.as_of) };
  }

  public listRates(): FxRate[] {
    const db = getDatabase();
    const rows = db.prepare(`SELECT base_currency, quote_currency, rate, as_of, provider FROM fx_rates`).all() as any[];
    return rows.map((r) => ({
      base: r.base_currency,
      quote: r.quote_currency,
      rate: r.rate,
      asOf: r.as_of,
      provider: r.provider,
      stale: isStale(r.as_of),
    }));
  }

  public upsertRate(
    organizationId: string,
    userId: string,
    input: { base: string; quote: string; rate: number; provider?: string },
    correlationId?: string
  ): FxRate {
    const parsed = z
      .object({
        base: z.string().length(3).regex(/^[A-Z]+$/),
        quote: z.string().length(3).regex(/^[A-Z]+$/),
        rate: z.number().positive().finite(),
        provider: z.string().min(2).max(60).default('operator-configured'),
      })
      .parse(input);
    const db = getDatabase();
    const today = new Date().toISOString().slice(0, 10);
    db.prepare(
      `INSERT INTO fx_rates (id, base_currency, quote_currency, rate, as_of, provider, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(base_currency, quote_currency) DO UPDATE SET rate = excluded.rate, as_of = excluded.as_of, provider = excluded.provider, updated_by = excluded.updated_by, updated_at = datetime('now')`
    ).run(`fx_${crypto.randomUUID()}`, parsed.base, parsed.quote, parsed.rate, today, parsed.provider, userId);

    auditService.log({
      organizationId,
      userId,
      action: 'fx.rate_updated',
      entityType: 'fx_rates',
      entityId: `${parsed.base}_${parsed.quote}`,
      correlationId,
      details: { rate: parsed.rate, provider: parsed.provider },
    });
    return { base: parsed.base, quote: parsed.quote, rate: parsed.rate, asOf: today, provider: parsed.provider, stale: false };
  }

  /**
   * Convert a major-unit amount for display. Throws when no rate exists so
   * the caller must show the unconverted original instead of fabricating.
   */
  public convertForDisplay(amountMajor: number, sourceCurrency: string, displayCurrency: string): ConvertedMoney {
    if (!sourceCurrency || typeof sourceCurrency !== 'string') {
      throw new Error('Source currency is unknown; refusing to guess a denomination.');
    }
    const from = sourceCurrency.toUpperCase();
    const to = DisplayCurrencySchema.parse(displayCurrency);
    if (from === to) {
      return {
        amount: amountMajor,
        currency: to,
        sourceAmount: amountMajor,
        sourceCurrency: from,
        rate: 1,
        rateAsOf: new Date().toISOString().slice(0, 10),
        rateProvider: 'identity',
        stale: false,
        estimated: false,
      };
    }
    const fx = this.getRate(from, to);
    return {
      amount: Math.round(amountMajor * fx.rate * 100) / 100,
      currency: to,
      sourceAmount: amountMajor,
      sourceCurrency: from,
      rate: fx.rate,
      rateAsOf: fx.asOf,
      rateProvider: fx.provider,
      stale: fx.stale,
      estimated: true,
    };
  }
}

export const fxService = new FxService();
