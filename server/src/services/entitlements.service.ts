import { getDatabase } from '../db/connection.js';
import { config } from '../config.js';
import { AppError } from '../middleware/errorHandler.js';
import type { AuthenticatedRequest } from '../types/index.js';
import type { Response, NextFunction } from 'express';

/**
 * Operational features that process a specific business's own operational data.
 *
 * Brandzy policy: none of these may begin until the backend has verified a real
 * payment for the organization AND the organization has granted the consent
 * each feature depends on. Payment does not imply consent, and a frontend
 * "payment success" redirect is never evidence of payment.
 */
export type OperationalFeature =
  | 'intelligence_run'
  | 'integration_connect'
  | 'integration_sync'
  | 'product_import'
  | 'storefront_audit'
  | 'motion_storyboard'
  | 'motion_generate'
  | 'media_generate'
  | 'website_capture'
  | 'voice_transcription'
  | 'voice_synthesis'
  | 'research_run';

export type ConsentPurpose =
  | 'marketing_planning'
  | 'ai_strategy_generation'
  | 'voice_processing'
  | 'analytics_tracking'
  | 'commerce_integration';

/** Consent purposes each operational feature requires before it may run. */
const FEATURE_CONSENT_REQUIREMENTS: Record<OperationalFeature, ConsentPurpose[]> = {
  intelligence_run: ['ai_strategy_generation', 'marketing_planning'],
  integration_connect: ['commerce_integration'],
  integration_sync: ['commerce_integration'],
  product_import: ['commerce_integration'],
  storefront_audit: ['marketing_planning'],
  motion_storyboard: ['ai_strategy_generation', 'marketing_planning'],
  motion_generate: ['ai_strategy_generation', 'marketing_planning'],
  media_generate: ['ai_strategy_generation', 'marketing_planning'],
  website_capture: ['marketing_planning'],
  voice_transcription: ['voice_processing'],
  voice_synthesis: ['voice_processing'],
  research_run: ['marketing_planning'],
};

export type GateBlockerCode =
  | 'PAYMENT_REQUIRED'
  | 'SUBSCRIPTION_INACTIVE'
  | 'CONSENT_REQUIRED'
  | 'FEATURE_UNKNOWN';

export interface GateBlocker {
  code: GateBlockerCode;
  message: string;
  /** Consent purposes or plan information that would resolve the blocker. */
  details?: Record<string, unknown>;
}

export interface ConsentState {
  purpose: ConsentPurpose;
  granted: boolean;
  noticeVersion?: string;
  grantedAt?: string;
  withdrawnAt?: string;
}

export interface PaymentState {
  /** A verified payment transaction exists and is valid for this environment. */
  verified: boolean;
  paymentTransactionId?: string;
  /** Test-mode payments are only acceptable outside production. */
  isTestMode: boolean;
  verifiedAt?: string;
  lastOrderStatus?: string;
}

export interface SubscriptionState {
  exists: boolean;
  planId: string | null;
  status: string | null;
  currentPeriodEnd: string | null;
  paymentVerifiedAt: string | null;
  active: boolean;
}

export interface OperationalGate {
  organizationId: string;
  feature: OperationalFeature;
  allowed: boolean;
  blockers: GateBlocker[];
  payment: PaymentState;
  subscription: SubscriptionState;
  consents: ConsentState[];
}

export class EntitlementService {
  /**
   * True when a test-mode payment may be treated as payment for gating purposes.
   * Never in production: a sandbox transaction is not revenue.
   */
  private testPaymentsAcceptable(): boolean {
    return config.NODE_ENV !== 'production';
  }

  /**
   * Latest consent decision wins: a newer withdrawal overrides an older grant.
   */
  public getConsentState(organizationId: string, purpose: ConsentPurpose): ConsentState {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT is_granted, consent_notice_version, granted_at, withdrawn_at
         FROM consent_records
         WHERE organization_id = ? AND purpose = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT 1`
      )
      .get(organizationId, purpose) as
      | { is_granted: number; consent_notice_version: string; granted_at: string | null; withdrawn_at: string | null }
      | undefined;

    if (!row) {
      return { purpose, granted: false };
    }

    const granted = row.is_granted === 1 && !row.withdrawn_at;
    return {
      purpose,
      granted,
      noticeVersion: row.consent_notice_version,
      grantedAt: row.granted_at || undefined,
      withdrawnAt: row.withdrawn_at || undefined,
    };
  }

  public getPaymentState(organizationId: string): PaymentState {
    const db = getDatabase();
    const tx = db
      .prepare(
        `SELECT id, is_test_mode, created_at
         FROM payment_transactions
         WHERE organization_id = ? AND status = 'verified'
         ORDER BY created_at DESC
         LIMIT 1`
      )
      .get(organizationId) as { id: string; is_test_mode: number; created_at: string } | undefined;

    if (!tx) {
      const lastOrder = db
        .prepare(`SELECT status FROM billing_orders WHERE organization_id = ? ORDER BY created_at DESC LIMIT 1`)
        .get(organizationId) as { status: string } | undefined;

      return {
        verified: false,
        isTestMode: false,
        lastOrderStatus: lastOrder?.status,
      };
    }

    const isTestMode = tx.is_test_mode === 1;
    const acceptable = !isTestMode || this.testPaymentsAcceptable();

    return {
      verified: acceptable,
      paymentTransactionId: tx.id,
      isTestMode,
      verifiedAt: tx.created_at,
    };
  }

  public getSubscriptionState(organizationId: string): SubscriptionState {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT plan_id, status, current_period_end, payment_verified_at
         FROM subscriptions
         WHERE organization_id = ?
         ORDER BY created_at DESC
         LIMIT 1`
      )
      .get(organizationId) as
      | { plan_id: string; status: string; current_period_end: string; payment_verified_at: string | null }
      | undefined;

    if (!row) {
      return {
        exists: false,
        planId: null,
        status: null,
        currentPeriodEnd: null,
        paymentVerifiedAt: null,
        active: false,
      };
    }

    const inPeriod = new Date(row.current_period_end).getTime() > Date.now();
    const statusActive = row.status === 'active' || row.status === 'trialing';

    return {
      exists: true,
      planId: row.plan_id,
      status: row.status,
      currentPeriodEnd: row.current_period_end,
      paymentVerifiedAt: row.payment_verified_at,
      active: statusActive && inPeriod,
    };
  }

  /**
   * Evaluates the full gate for an operational feature. Pure read: no rows are
   * created as a side effect, so evaluating the gate can never grant access.
   */
  public evaluate(organizationId: string, feature: OperationalFeature): OperationalGate {
    const requiredPurposes = FEATURE_CONSENT_REQUIREMENTS[feature];
    if (!requiredPurposes) {
      return {
        organizationId,
        feature,
        allowed: false,
        blockers: [{ code: 'FEATURE_UNKNOWN', message: `Unknown operational feature '${feature}'.` }],
        payment: this.getPaymentState(organizationId),
        subscription: this.getSubscriptionState(organizationId),
        consents: [],
      };
    }

    const payment = this.getPaymentState(organizationId);
    const subscription = this.getSubscriptionState(organizationId);
    const consents = requiredPurposes.map((purpose) => this.getConsentState(organizationId, purpose));
    const blockers: GateBlocker[] = [];

    if (!payment.verified) {
      blockers.push({
        code: 'PAYMENT_REQUIRED',
        message:
          'A backend-verified payment is required before Brandzy can process this business\'s operational data.',
        details: {
          lastOrderStatus: payment.lastOrderStatus,
          testPaymentRejected: payment.isTestMode && !this.testPaymentsAcceptable(),
        },
      });
    }

    if (!subscription.active) {
      blockers.push({
        code: 'SUBSCRIPTION_INACTIVE',
        message: subscription.exists
          ? `Subscription is '${subscription.status}' and not current. Reactivate to continue.`
          : 'No active subscription exists for this organization.',
      });
    }

    const missing = consents.filter((c) => !c.granted).map((c) => c.purpose);
    if (missing.length > 0) {
      blockers.push({
        code: 'CONSENT_REQUIRED',
        message: `Explicit consent is required for: ${missing.join(', ')}.`,
        details: { missingPurposes: missing },
      });
    }

    return {
      organizationId,
      feature,
      allowed: blockers.length === 0,
      blockers,
      payment,
      subscription,
      consents,
    };
  }

  /**
   * Throws a structured 402/403 when an operational feature is not permitted.
   * Never returns a permissive fallback when configuration is missing.
   */
  public assertAllowed(organizationId: string, feature: OperationalFeature): OperationalGate {
    const gate = this.evaluate(organizationId, feature);
    if (gate.allowed) return gate;

    const paymentBlocked = gate.blockers.some(
      (b) => b.code === 'PAYMENT_REQUIRED' || b.code === 'SUBSCRIPTION_INACTIVE'
    );

    if (paymentBlocked) {
      throw new AppError(
        402,
        'PAYMENT_REQUIRED',
        'Brandzy cannot process this organization\'s operational data until payment is verified. Complete checkout first.',
        { blockers: gate.blockers, feature }
      );
    }

    throw new AppError(
      403,
      'CONSENT_REQUIRED',
      'Explicit data-processing consent is required before this operation can run.',
      { blockers: gate.blockers, feature }
    );
  }
}

export const entitlementService = new EntitlementService();

/**
 * Express guard for operational endpoints. Apply after authenticate + tenant.
 */
export function requireOperationalAccess(feature: OperationalFeature) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const organizationId = req.organizationId;
    if (!organizationId) {
      res.status(403).json({
        success: false,
        error: {
          code: 'TENANT_NOT_SET',
          message: 'Tenant context is missing.',
          correlationId: req.correlationId,
        },
      });
      return;
    }

    const gate = entitlementService.evaluate(organizationId, feature);
    if (gate.allowed) {
      next();
      return;
    }

    const status = gate.blockers.some(
      (b) => b.code === 'PAYMENT_REQUIRED' || b.code === 'SUBSCRIPTION_INACTIVE'
    )
      ? 402
      : 403;

    res.status(status).json({
      success: false,
      error: {
        code: gate.blockers[0].code,
        message: gate.blockers[0].message,
        details: { feature, blockers: gate.blockers },
        correlationId: req.correlationId,
      },
    });
  };
}
