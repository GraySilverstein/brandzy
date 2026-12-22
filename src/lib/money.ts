/**
 * Shared currency-aware money formatting for Brandzy.
 *
 * - `formatMoney` uses Intl.NumberFormat with the explicit ISO 4217 code:
 *   correct symbols, grouping (Indian grouping for INR), and precision.
 * - `convertForDisplay` is the client mirror of the server fx.service math
 *   (same rounding) for logged-out/optimistic use; authenticated flows
 *   should prefer server-converted figures with rate provenance.
 * - Never infer currency: every call takes an explicit source currency.
 */

export type SupportedCurrency = 'INR' | 'USD';

export const SUPPORTED_CURRENCIES: SupportedCurrency[] = ['INR', 'USD'];

export function isSupportedCurrency(code: unknown): code is SupportedCurrency {
  return code === 'INR' || code === 'USD';
}

const LOCALE_FOR: Record<string, string> = {
  INR: 'en-IN',
  USD: 'en-US',
  EUR: 'de-DE',
};

export function formatMoney(amountMajor: number, currency: string): string {
  const code = (currency || 'USD').toUpperCase();
  try {
    return new Intl.NumberFormat(LOCALE_FOR[code] || 'en-US', {
      style: 'currency',
      currency: code,
    }).format(amountMajor);
  } catch {
    return `${code} ${amountMajor.toFixed(2)}`;
  }
}

export function formatMoneyMinor(amountMinor: number, currency: string): string {
  return formatMoney(amountMinor / 100, currency);
}

export interface ConvertedView {
  amount: number;
  currency: SupportedCurrency;
  sourceAmount: number;
  sourceCurrency: string;
  rate: number;
  estimated: boolean;
}

/**
 * Pure client-side conversion with an explicit rate (from GET /api/fx/rates).
 * Throws when no usable rate exists so callers show the original instead.
 */
export function convertForDisplay(
  amountMajor: number,
  sourceCurrency: string,
  displayCurrency: SupportedCurrency,
  rates: Array<{ base: string; quote: string; rate: number }>
): ConvertedView {
  const from = (sourceCurrency || '').toUpperCase();
  if (!from) throw new Error('Source currency is unknown; refusing to guess a denomination.');
  if (from === displayCurrency) {
    return { amount: amountMajor, currency: displayCurrency, sourceAmount: amountMajor, sourceCurrency: from, rate: 1, estimated: false };
  }
  const direct = rates.find((r) => r.base === from && r.quote === displayCurrency);
  if (!direct) throw new Error(`No exchange rate available for ${from} → ${displayCurrency}.`);
  return {
    amount: Math.round(amountMajor * direct.rate * 100) / 100,
    currency: displayCurrency,
    sourceAmount: amountMajor,
    sourceCurrency: from,
    rate: direct.rate,
    estimated: true,
  };
}
