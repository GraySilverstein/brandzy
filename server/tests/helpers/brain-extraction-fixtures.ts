/**
 * Versioned ground-truth fixtures for W7 claim-extraction measurement.
 *
 * FIXTURE_VERSION pins the expected claims. If the extractor changes, update
 * the version AND the expectations deliberately — never silently.
 * Precision = extracted∩expected / extracted; recall = extracted∩expected / expected.
 * Matching is by normalized-text containment of the fixture's `mustContain`.
 */
export const FIXTURE_VERSION = 'p2.2';

export interface ExtractionFixture {
  id: string;
  text: string;
  expected: Array<{
    mustContain: string;
    claimType: 'statistic' | 'fact' | 'sentiment' | 'positioning';
    value?: number;
    unit?: string;
  }>;
  documentedGaps?: string[];
}

export const EXTRACTION_FIXTURES: ExtractionFixture[] = [
  {
    id: 'FX-report-mixed',
    text:
      'Acme Home Goods published its quarterly review for sellers across the western region. ' +
      'Revenue fell 18% compared with the previous quarter, the steepest decline in two years. ' +
      'Customer acquisition costs rose 24% as festival ad inventory sold out early across platforms. ' +
      'Conversion improved 15%, but only for mobile traffic; desktop conversion was flat. ' +
      'The company strictly does not sell on Amazon and has no plans to change that policy. ' +
      'Average order value held steady near 1450 rupees with free shipping over 999 rupees. ' +
      'Management expects growth to recover next quarter once the new fulfillment center opens in Bhiwandi. ' +
      'Review sentiment was broadly positive, with buyers praising fast delivery in major metros. ' +
      'One section of the report discusses packaging vendors, logistics partners, staffing rotations, ' +
      'warehouse lighting upgrades, canteen menus, parking allocations, festival leave calendars, ' +
      'visitor policies, notice-board designs, pantry stocking schedules, and uniform suppliers in detail. ' +
      'A final appendix covers pest-control contracts, fire-drill timetables, and elevator maintenance logs. ' +
      'Industry analysts project category growth of 9 percent next year, though the report cautions ' +
      'that the forecast assumes normal monsoon conditions and stable freight rates. ' +
      'The board approved a discount ceiling of 15% for the Diwali campaign, overriding the usual 25% festival cap. ' +
      'Repeat purchases grew 11 percent in July across the loyalty cohort tracked since January.',
    expected: [
      { mustContain: 'Revenue fell 18%', claimType: 'statistic', value: 18, unit: '%' },
      { mustContain: 'acquisition costs rose 24%', claimType: 'statistic', value: 24, unit: '%' },
      { mustContain: 'Conversion improved 15%, but only for mobile traffic', claimType: 'statistic', value: 15, unit: '%' },
      { mustContain: 'does not sell on Amazon', claimType: 'fact' },
      { mustContain: '1450 rupees', claimType: 'statistic', value: 1450, unit: 'rupees' },
      { mustContain: 'discount ceiling of 15%', claimType: 'fact' },
      { mustContain: 'Repeat purchases grew 11 percent', claimType: 'statistic', value: 11, unit: 'percent' },
    ],
    documentedGaps: [
      'Stage 3 fixed: 16-char figured statements retained (12-char floor for figured sentences).',
      'Stage 3 fixed: multi-stat sentences emit one claim per figure; same-sentence claims never corroborate or contradict each other.',
      'Stage 3 fixed: 20-sentence cap covers this report; the Diwali-cap sentence (13th) is evaluated.',
      'Residual: non-numeric fragments under 30 chars still dropped by design (noise control).',
    ],
  },
  {
    id: 'FX-negation-conditional',
    text:
      'The merchant clarified that the Diwali offer does not apply to gift cards or bulk orders above fifty units. ' +
      'If the monsoon arrives early, delivery timelines will slip by at least a week across rural routes. ' +
      'Unlike last year, the brand will not discount premium cookware below cost under any circumstance. ' +
      'Overall, sellers remain optimistic about the festive season despite higher freight charges.',
    expected: [
      { mustContain: 'does not apply to gift cards', claimType: 'fact' },
      { mustContain: 'will not discount premium cookware below cost', claimType: 'fact' },
    ],
    documentedGaps: ['Conditional slips ("at least a week") carry no formal temporal modeling.'],
  },
];

export function normalizeForMatch(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9₹%.\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
