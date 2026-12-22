import { getDatabase } from '../../db/connection.js';
import type { EvidenceSignal, ObservationPeriod, TemporalContext } from './types.js';

/**
 * Stage B annex — prior-year temporal context.
 *
 * One year of history cannot establish seasonality (a single repetition is
 * coincidence as easily as pattern), and a shifted calendar window is only
 * approximately comparable (leap days, weekday drift, moving festivals). So
 * this module never concludes anything. It reports one of three outcomes:
 *
 *  - the same movement happened in the same window last year (seasonality
 *    becomes a candidate explanation, alongside the others, not instead of
 *    them);
 *  - it did not (a purely seasonal reading gets weaker, but is not ruled
 *    out — one year is not a baseline);
 *  - there is not enough prior-year history to say either way.
 *
 * Both prior-year windows keep the exact length of the investigated windows,
 * so the comparison is equal-length by construction. Correlation is never
 * presented as causation: the wording is always "also moved", never "because".
 */

const DAY_MS = 86_400_000;
const MIN_PRIOR_SAMPLE = 5;

function shiftYear(period: ObservationPeriod): ObservationPeriod {
  const start = new Date(Date.parse(`${period.start}T00:00:00Z`) - 365 * DAY_MS);
  const end = new Date(start.getTime() + (period.days - 1) * DAY_MS);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10), days: period.days };
}

function directionOf(signal: EvidenceSignal | undefined): 'up' | 'down' | 'flat' | 'unknown' {
  if (!signal || !signal.available || signal.current === null || signal.previous === null) return 'unknown';
  if (!signal.material) return 'flat';
  return signal.current > signal.previous ? 'up' : 'down';
}

interface YearSlice {
  completed: number;
  revenue: number;
  rows: number;
}

function sliceTotals(organizationId: string, period: ObservationPeriod): YearSlice | null {
  try {
    const db = getDatabase();
    const row = db
      .prepare(         `SELECT COUNT(*) AS completed,
                COALESCE(SUM(CASE WHEN cancelled_at IS NULL
                                   AND COALESCE(financial_status, '') NOT IN ('refunded','partially_refunded','voided')
                                   THEN total_price ELSE 0 END), 0) AS revenue,
                COUNT(*) AS rows
         FROM commerce_orders_all
         WHERE organization_id = ?
           AND date(COALESCE(provider_updated_at, received_at)) BETWEEN ? AND ?
           AND cancelled_at IS NULL
           AND COALESCE(financial_status, '') NOT IN ('refunded','partially_refunded','voided')`
      )
      .get(organizationId, period.start, period.end) as YearSlice | undefined;
    return row ?? null;
  } catch {
    return null;
  }
}

export function collectTemporalContext(
  organizationId: string,
  periods: { current: ObservationPeriod; previous: ObservationPeriod },
  signals: EvidenceSignal[]
): TemporalContext {
  const incomplete: TemporalContext = {
    available: false,
    basis: null,
    currentDirection: 'unknown',
    priorYearDirection: 'unknown',
    sameDirection: null,
    note: '',
    insufficientReason: 'No comparable prior-year history was found, so seasonality can be neither confirmed nor ruled out.',
  };

  const orders = signals.find((s) => s.id === 'commerce.completed_orders');
  const currentDirection = directionOf(orders);
  if (currentDirection === 'unknown') {
    return {
      ...incomplete,
      insufficientReason:
        'Completed orders are unavailable for the investigated windows, so no prior-year comparison exists.',
    };
  }
  if (currentDirection === 'flat') {
    return {
      ...incomplete,
      currentDirection,
      insufficientReason:
        'Completed orders did not move materially, so there is no movement for prior-year history to contextualise.',
    };
  }

  const priorCurrent = shiftYear(periods.current);
  const priorPrevious = shiftYear(periods.previous);
  const now = sliceTotals(organizationId, priorCurrent);
  const before = sliceTotals(organizationId, priorPrevious);
  if (!now || !before || now.rows + before.rows < MIN_PRIOR_SAMPLE) {
    return { ...incomplete, currentDirection };
  }

  const delta = now.completed - before.completed;
  const base = before.completed;
  const moved = base > 0 ? Math.abs(delta / base) >= 0.05 : now.completed + before.completed >= MIN_PRIOR_SAMPLE && delta !== 0;
  const priorYearDirection = !moved ? 'flat' : delta > 0 ? 'up' : 'down';
  const sameDirection = priorYearDirection === currentDirection;

  return {
    available: true,
    basis: `Completed orders for ${priorCurrent.start}..${priorCurrent.end} vs the equal-length window before it (one calendar year before the investigated windows; weekday drift and moving festivals make this approximate, not exact).`,
    currentDirection,
    priorYearDirection,
    sameDirection,
    note: sameDirection
      ? `Completed orders moved ${currentDirection} in the same window last year too. Seasonality is a candidate explanation alongside the others — one prior year cannot establish a pattern, so this weakens nothing and proves nothing.`
      : `Completed orders did not move ${currentDirection} in the same window last year, which weakens a purely seasonal reading without ruling seasonality out — one year is not a baseline.`,
    insufficientReason: null,
  };
}
