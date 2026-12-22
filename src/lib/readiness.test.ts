import { describe, expect, it } from 'vitest';
import { daypartGreeting, firstActionableStep, nextStepDestination } from './readiness';

describe('readiness helpers', () => {
  it('routes each setup target to a real destination', () => {
    expect(
      nextStepDestination({ id: 'a', label: 'l', detail: 'd', kind: 'answer_question', target: 'brain' })
    ).toEqual({ kind: 'brain' });
    expect(
      nextStepDestination({ id: 'a', label: 'l', detail: 'd', kind: 'connect_source', target: 'sources' })
    ).toEqual({ kind: 'view', view: 'sources' });
    expect(
      nextStepDestination({ id: 'a', label: 'l', detail: 'd', kind: 'complete_checkout', target: 'billing' })
    ).toEqual({ kind: 'view', view: 'settings' });
    expect(
      nextStepDestination({ id: 'a', label: 'l', detail: 'd', kind: 'run_assessment', target: 'discovery' })
    ).toEqual({ kind: 'discovery' });
    expect(
      nextStepDestination({ id: 'a', label: 'l', detail: 'd', kind: 'none', target: 'brain' })
    ).toEqual({ kind: 'none' });
    expect(nextStepDestination(null)).toEqual({ kind: 'none' });
  });

  it('picks the first actionable step', () => {
    const steps = [
      { id: 'x', label: 'l', detail: 'd', kind: 'none' as const, target: 'brain' as const },
      { id: 'y', label: 'l', detail: 'd', kind: 'connect_source' as const, target: 'sources' as const },
    ];
    expect(firstActionableStep(steps)?.id).toBe('y');
    expect(firstActionableStep([])).toBeNull();
    expect(firstActionableStep(null)).toBeNull();
  });

  it('greets by time of day', () => {
    expect(daypartGreeting(new Date(2026, 0, 1, 9))).toBe('Good morning');
    expect(daypartGreeting(new Date(2026, 0, 1, 14))).toBe('Good afternoon');
    expect(daypartGreeting(new Date(2026, 0, 1, 20))).toBe('Good evening');
  });
});
