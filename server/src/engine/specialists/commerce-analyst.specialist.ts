import type { ISpecialist } from './specialist.interface.js';
import type {
  CanonicalBusinessContext,
  IntentUnderstanding,
  SpecialistFinding,
  SpecialistResult,
} from '../types.js';

export class CommerceAnalystSpecialist implements ISpecialist {
  public readonly specialistName = 'CommerceAnalyst';
  public readonly layer = 'specialist_core';
  public readonly defaultPrerequisites: string[] = []; // Tier 0, independent

  public async analyze(
    context: CanonicalBusinessContext,
    _intent: IntentUnderstanding
  ): Promise<SpecialistResult> {
    const startTime = Date.now();

    const inStockProducts = context.productsSummary.filter((p) => p.inventory > 0);
    const outOfStockProducts = context.productsSummary.filter((p) => p.inventory <= 0);
    const highStockProducts = context.productsSummary.filter((p) => p.inventory >= 30);

    const findings: SpecialistFinding[] = [
      {
        title: 'Inventory Availability Overview',
        statement: `Catalog has ${inStockProducts.length} in-stock SKUs and ${outOfStockProducts.length} out-of-stock SKUs.`,
        findingType: 'observation' as const,
        evidenceRefs: [],
        confidence: 1.0,
        assumptions: ['Inventory quantities are synced with store state.'],
      },
    ];

    if (highStockProducts.length > 0) {
      findings.push({
        title: 'High-Inventory Sell-Through Opportunity',
        statement: `${highStockProducts.length} products have over 30 units available (e.g. ${highStockProducts[0].title}), representing unmonetized working capital.`,
        findingType: 'opportunity' as const,
        evidenceRefs: [],
        confidence: 0.95,
        assumptions: ['Product pricing is competitive with market.'],
      });
    }

    if (outOfStockProducts.length > 0) {
      findings.push({
        title: 'Stockout Advertising Risk Protection',
        statement: `Deterministic rule: ${outOfStockProducts.length} products are out of stock and MUST NOT be featured in active paid campaigns.`,
        findingType: 'constraint_violation' as const,
        evidenceRefs: [],
        confidence: 1.0,
        assumptions: ['Out-of-stock items will not be replenished within 48 hours.'],
      });
    }

    const proposedActions: SpecialistResult['proposedActions'] = [];
    if (highStockProducts.length > 0) {
      proposedActions.push({
        actionType: 'prioritize_inventory_campaign',
        targetResource: highStockProducts[0].id,
        description: `Prioritize ${highStockProducts[0].title} in next scheduled promotional campaign flight to accelerate inventory velocity.`,
        payload: {
          productId: highStockProducts[0].id,
          productTitle: highStockProducts[0].title,
          inventoryUnits: highStockProducts[0].inventory,
        },
        reversibility: 'instant_rollback',
      });
    }

    return {
      specialistName: this.specialistName,
      status: 'completed',
      findings,
      evidenceRefs: [],
      assumptions: ['Inventory data was retrieved via authenticated store sync.'],
      unresolvedQuestions:
        context.productsSummary.length === 0 ? ['Has product catalog been imported or synced from store?'] : [],
      proposedActions,
      executionTimeMs: Date.now() - startTime,
    };
  }
}
