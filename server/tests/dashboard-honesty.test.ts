import { describe, expect, it } from 'vitest';
import {
  classifyCount,
  countConnectedWithSync,
  hasVerifiedBusinessData,
} from '../../src/lib/dashboard-honesty.js';

const emptySignals = {
  confirmedFacts: 0,
  strategies: 0,
  campaigns: 0,
  assets: 0,
  calendarEvents: 0,
  opportunities: 0,
  telemetryObservations: 0,
  insights: 0,
  connectedWithSync: 0,
};

describe('dashboard honesty: zero vs unknown', () => {
  it('empty workspace has no verified business data', () => {
    expect(hasVerifiedBusinessData(emptySignals)).toBe(false);
  });

  it('unverified assumptions alone do not establish data availability', () => {
    // Assumptions are intentionally not an input: callers must not pass them
    // as confirmedFacts. A workspace with only assumptions stays empty.
    expect(hasVerifiedBusinessData(emptySignals)).toBe(false);
  });

  it('a single confirmed fact establishes availability', () => {
    expect(hasVerifiedBusinessData({ ...emptySignals, confirmedFacts: 1 })).toBe(true);
  });

  it('telemetry observations establish availability; bare connection does not', () => {
    expect(hasVerifiedBusinessData({ ...emptySignals, telemetryObservations: 3 })).toBe(true);
    expect(hasVerifiedBusinessData({ ...emptySignals, connectedWithSync: 0 })).toBe(false);
    expect(hasVerifiedBusinessData({ ...emptySignals, connectedWithSync: 1 })).toBe(true);
  });

  it('connected account without sync evidence is not usable data', () => {
    expect(countConnectedWithSync(null)).toBe(0);
    expect(countConnectedWithSync([])).toBe(0);
    // Legacy status shape without a sync timestamp
    expect(countConnectedWithSync([{ status: 'connected' }])).toBe(0);
    expect(countConnectedWithSync([{ status: 'not_connected', lastSyncAt: null }])).toBe(0);
    // Connected WITH a successful sync counts
    expect(countConnectedWithSync([{ status: 'connected', lastSyncAt: '2026-11-01T00:00:00Z' }])).toBe(1);
    // New connector shape: accounts with sync timestamps
    expect(
      countConnectedWithSync([{ status: 'connected', accounts: [{ status: 'connected' }] }]),
    ).toBe(0);
    expect(
      countConnectedWithSync([
        { status: 'connected', accounts: [{ status: 'connected', lastSyncAt: '2026-11-01' }] },
      ]),
    ).toBe(1);
  });

  it('verified zero renders as 0; unknown renders as em dash', () => {
    expect(
      classifyCount({ loaded: true, failed: false, isLoading: false, value: 0 }),
    ).toEqual({ state: 'verified', display: '0' });
    expect(
      classifyCount({ loaded: true, failed: false, isLoading: false, value: 4 }),
    ).toEqual({ state: 'verified', display: '4' });
    // Failed or never-loaded sections are unknown, never zero
    expect(
      classifyCount({ loaded: false, failed: true, isLoading: false, value: 0 }),
    ).toEqual({ state: 'unknown', display: '—' });
    expect(
      classifyCount({ loaded: false, failed: false, isLoading: false, value: null }),
    ).toEqual({ state: 'unknown', display: '—' });
  });

  it('loading renders as ellipsis, not zero and not dash', () => {
    expect(
      classifyCount({ loaded: false, failed: false, isLoading: true, value: null }),
    ).toEqual({ state: 'loading', display: '…' });
  });
});
