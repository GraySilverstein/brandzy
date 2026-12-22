import crypto from 'node:crypto';
import { getDatabase, runTransaction } from '../db/connection.js';
import { monetizationService, PLAN_DEFINITIONS, type SubscriptionPlanId, type CurrencyCode } from './monetization.service.js';
import { entitlementService } from './entitlements.service.js';
import { EmailService } from './email.service.js';
import { auditService } from './audit.service.js';
import { config } from '../config.js';
import type { CanonicalBusinessContext } from '../engine/types.js';
import { customerPricingEngine } from '../pricing/engine.js';
import { FEATURE_LABELS, PLAN_FEATURES } from '../pricing/catalog.js';
import type { AssessmentInput } from '../pricing/types.js';

export interface CheckoutOrder {
  id: string;
  organization_id: string;
  user_id: string;
  plan_id: SubscriptionPlanId;
  currency: CurrencyCode;
  amount_minor_units: number;
  gateway_provider: 'razorpay' | 'stripe' | 'manual_test';
  gateway_order_id?: string;
  status: 'pending' | 'completed' | 'failed' | 'cancelled';
  verified_at?: string;
  metadata_json: string;
  created_at: string;
  updated_at: string;
}

export interface VerifyPaymentInput {
  orderId: string;
  gatewayPaymentId: string;
  gatewaySignature?: string;
  isTestMode?: boolean;
}

export interface InvoiceBreakup {
  currency: string;
  totalMinorUnits: number;
  /** Inclusive-tax breakup computed for display; stored records keep the charged total. */
  subtotalMinorUnits: number;
  taxMinorUnits: number;
  taxRate: number;
  taxLabel: string;
  inclusive: true;
}

/**
 * Display-only GST breakup (F-phase 8). INR domestic sales assume 18% GST
 * inclusive in the charged total (CGST 9% + SGST 9%); non-INR has no GST
 * component. Never use for filing — reconcile against gateway settlement and
 * consult tax counsel. Stored transaction rows keep the charged total.
 */
export function invoiceBreakup(totalMinorUnits: number, currency: string): InvoiceBreakup {
  const rate = currency === 'INR' ? 0.18 : 0;
  if (rate === 0) {
    return {
      currency,
      totalMinorUnits,
      subtotalMinorUnits: totalMinorUnits,
      taxMinorUnits: 0,
      taxRate: 0,
      taxLabel: 'No GST component (non-INR billing)',
      inclusive: true,
    };
  }
  const subtotal = Math.round(totalMinorUnits / (1 + rate));
  return {
    currency,
    totalMinorUnits,
    subtotalMinorUnits: subtotal,
    taxMinorUnits: totalMinorUnits - subtotal,
    taxRate: rate,
    taxLabel: 'GST 18% inclusive (CGST 9% + SGST 9%) — display breakup, not a tax filing',
    inclusive: true,
  };
}

export class BillingService {
  /**
   * Evaluates payment gateway credentials in the server environment.
   * Explicitly detects whether live credentials exist or if sandbox/test is active.
   */
  public getGatewayConfigStatus(): {
    isConfigured: boolean;
    provider: 'razorpay' | 'stripe' | 'unconfigured';
    liveProcessingAllowed: boolean;
    blockers: string[];
    allowedModes: string[];
  } {
    const blockers: string[] = [];
    const razorpayKey = process.env.RAZORPAY_KEY_ID;
    const razorpaySecret = process.env.RAZORPAY_KEY_SECRET;
    const stripeKey = process.env.STRIPE_SECRET_KEY;

    let provider: 'razorpay' | 'stripe' | 'unconfigured' = 'unconfigured';

    if (razorpayKey && razorpaySecret && !razorpayKey.includes('placeholder')) {
      provider = 'razorpay';
    } else if (stripeKey && !stripeKey.includes('placeholder')) {
      provider = 'stripe';
    } else {
      blockers.push(
        'Missing live payment gateway credentials. Set RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET or STRIPE_SECRET_KEY in server environment.'
      );
    }

    const isConfigured = blockers.length === 0;
    const isDevelopment = config.NODE_ENV === 'development' || config.NODE_ENV === 'test';

    return {
      isConfigured,
      provider,
      liveProcessingAllowed: isConfigured,
      blockers,
      allowedModes: isDevelopment ? ['test_sandbox_dev', ...(isConfigured ? ['live'] : [])] : ['live'],
    };
  }

  /**
   * Customer-centric package recommendation (Brandzy Dynamic Pricing).
   *
   * The recommendation follows the merchant's stated requirements and is priced
   * by the deterministic pricing engine. Internal cost-to-serve and margin
   * floors are operator safeguards — they are never returned to the customer and
   * never used to explain a price.
   */
  public recommendPackage(
    organizationId: string,
    params: {
      businessCategory?: string;
      stage?: string;
      currency?: CurrencyCode;
      scale?: string;
      expectedCampaigns?: number;
    },
    options: { userId?: string; context?: CanonicalBusinessContext | null } = {}
  ) {
    const currency: CurrencyCode = params.currency === 'USD' ? 'USD' : 'INR';
    const campaigns =
      typeof params.expectedCampaigns === 'number' && params.expectedCampaigns > 0
        ? Math.ceil(params.expectedCampaigns)
        : this.campaignsForScale(params.scale);
    const category = (params.businessCategory || '').toLowerCase();
    const commerce = category.includes('commerce') || category.includes('shopify') || category.includes('dtc');

    const input: AssessmentInput = {
      currency,
      businessStage: this.stageForAssessment(params.stage),
      campaignsPerMonth: campaigns,
      channels: campaigns > 3 ? ['instagram', 'facebook', 'email'] : ['instagram'],
      integrations: commerce ? ['shopify', 'instagram'] : ['instagram'],
      advertising: campaigns > 3,
      aiNeeds:
        campaigns > 3
          ? ['content_generation', 'business_intelligence', 'performance_analysis']
          : ['content_generation'],
    };

    const recommendation = customerPricingEngine.assess(input, {
      organizationId,
      actorUserId: options.userId ?? null,
      context: options.context ?? null,
    });

    const standardPlans = PLAN_DEFINITIONS[currency];
    const describe = (planId: 'starter' | 'premium') => {
      const plan = standardPlans[planId];
      return {
        planId: plan.planId,
        name: plan.name,
        currency: plan.currency,
        priceMinorUnits: plan.amountMinorUnits,
        formattedPrice: `${currency === 'INR' ? '₹' : '$'}${plan.amountMinorUnits / 100}/mo`,
        sellable: plan.pricingStatus === 'approved',
        activeCampaignLimit: plan.activeCampaignLimit,
        connectedChannelsLimit: plan.connectedChannelsLimit,
        features: PLAN_FEATURES[planId].map((feature) => FEATURE_LABELS[feature]),
      };
    };

    return {
      success: true,
      currency,
      recommendedPlanId: recommendation.configuration.planId ?? 'starter',
      recommendation,
      standardPlans: {
        starter: describe('starter'),
        premium: describe('premium'),
      },
      pricingSource: 'deterministic_rules' as const,
    };
  }

  /** Map an onboarding scale answer onto a monthly campaign volume. */
  private campaignsForScale(scale?: string): number {
    switch ((scale || '').toLowerCase()) {
      case 'up_to_3_campaigns':
      case 'starting':
      case 'solo':
        return 3;
      case 'scaling_campaigns':
      case 'scaling':
        return 12;
      case 'high_volume':
      case 'agency':
        return 30;
      default:
        return 6;
    }
  }

  private stageForAssessment(stage?: string): AssessmentInput['businessStage'] {
    switch ((stage || '').toLowerCase()) {
      case 'idea':
      case 'starting':
      case 'just_starting':
        return 'just_starting';
      case 'early_growth':
      case 'early_stage':
        return 'early_stage';
      case 'growth':
      case 'growing':
      case 'growing_brand':
        return 'growing_brand';
      case 'established':
        return 'established';
      case 'scaling':
      case 'enterprise':
        return 'enterprise';
      default:
        return null;
    }
  }

  /**
   * Creates a formal checkout order in the authoritative SQLite store.
   */
  public createCheckoutOrder(
    organizationId: string,
    userId: string,
    planId: SubscriptionPlanId,
    currency: CurrencyCode = 'INR'
  ): CheckoutOrder {
    const db = getDatabase();
    const plans = PLAN_DEFINITIONS[currency];
    const plan = plans[planId];
    if (!plan) {
      throw new Error(`Invalid plan ${planId} or currency ${currency}`);
    }
    // F7/pricing-integrity: only 'approved' plans can reach checkout.
    // 'legacy-review' USD rows stay readable for historic records but are NOT
    // sellable (international pricing is custom and unapproved); pending plans
    // are blocked until unit economics are validated.
    if (plan.pricingStatus !== 'approved') {
      throw new Error(
        `The ${plan.name} plan (${currency}) is not available for purchase yet. ` +
        `International pricing is custom and unapproved; Studio pricing is pending cost validation.`
      );
    }

    const orderId = `ord_${crypto.randomUUID()}`;
    const gatewayStatus = this.getGatewayConfigStatus();

    const provider = gatewayStatus.isConfigured ? gatewayStatus.provider : 'manual_test';
    const gatewayOrderId = `${provider}_${Date.now()}_${orderId.substring(4, 12)}`;

    const metadata = JSON.stringify({
      planName: plan.name,
      interval: 'monthly',
      createdVia: 'onboarding_journey',
      gatewayStatus: gatewayStatus.isConfigured ? 'live_configured' : 'unconfigured_fallback',
    });

    db.prepare(`
      INSERT INTO billing_orders (
        id, organization_id, user_id, plan_id, currency,
        amount_minor_units, gateway_provider, gateway_order_id,
        status, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(
      orderId,
      organizationId,
      userId,
      plan.planId,
      currency,
      plan.amountMinorUnits,
      provider,
      gatewayOrderId,
      metadata
    );

    auditService.log({
      organizationId,
      userId,
      action: 'billing.checkout_order_created',
      entityType: 'billing_order',
      entityId: orderId,
      details: {
        planId,
        currency,
        amountMinorUnits: plan.amountMinorUnits,
        provider,
      },
    });

    return db.prepare(`SELECT * FROM billing_orders WHERE id = ?`).get(orderId) as unknown as CheckoutOrder;
  }

  /**
   * Genuine Server-Side Payment Verification
   * Invariant: Frontend redirect is NEVER treated as proof of payment.
   * If payment configuration is missing in production, fails safely.
   */
  public verifyPayment(
    organizationId: string,
    userId: string,
    input: VerifyPaymentInput,
    correlationId?: string
  ): {
    success: boolean;
    verified: boolean;
    order: CheckoutOrder;
    receiptNumber: string;
    invoice: InvoiceBreakup;
    subscription: any;
    message: string;
  } {
    const db = getDatabase();
    const order = db
      .prepare(`SELECT * FROM billing_orders WHERE id = ? AND organization_id = ?`)
      .get(input.orderId, organizationId) as CheckoutOrder | undefined;

    if (!order) {
      throw new Error(`Billing order '${input.orderId}' not found for this organization.`);
    }

    if (order.status === 'completed') {
      // Idempotent recovery if already verified
      const existingTx = db
        .prepare(`SELECT receipt_number FROM payment_transactions WHERE billing_order_id = ? LIMIT 1`)
        .get(order.id) as { receipt_number: string } | undefined;

      const sub = monetizationService.getSubscription(organizationId);
      return {
        success: true,
        verified: true,
        order,
        receiptNumber: existingTx?.receipt_number || `RCPT-${order.id.substring(4, 12).toUpperCase()}`,
        invoice: invoiceBreakup(order.amount_minor_units, order.currency),
        subscription: sub,
        message: 'Order already verified.',
      };
    }

    if (order.status !== 'pending') {
      throw new Error(`Order '${input.orderId}' is in '${order.status}' state and cannot be verified.`);
    }

    const gatewayStatus = this.getGatewayConfigStatus();
    let isTestMode = false;

    if (gatewayStatus.isConfigured && gatewayStatus.provider === 'razorpay') {
      // Live Razorpay HMAC verification
      const secret = process.env.RAZORPAY_KEY_SECRET!;
      const expectedSignature = crypto
        .createHmac('sha256', secret)
        .update(`${order.gateway_order_id}|${input.gatewayPaymentId}`)
        .digest('hex');
      // Constant-time comparison: a plain !== leaks prefix information
      // through response timing on the payment-verification path.
      const providedSig = Buffer.from(input.gatewaySignature || '', 'utf8');
      const expectedSig = Buffer.from(expectedSignature, 'utf8');
      if (providedSig.length !== expectedSig.length || !crypto.timingSafeEqual(providedSig, expectedSig)) {
        db.prepare(
          `UPDATE billing_orders SET status = 'failed', updated_at = datetime('now') WHERE id = ?`
        ).run(order.id);

        auditService.log({
          organizationId,
          userId,
          action: 'billing.payment_verification_failed',
          entityType: 'billing_order',
          entityId: order.id,
          correlationId,
          details: { reason: 'HMAC signature mismatch' },
        });

        throw new Error('Server-side payment verification failed: cryptographic signature mismatch.');
      }
    } else {
      // Unconfigured Gateway / Development Mode Verification Gate
      const isDev = config.NODE_ENV === 'development' || config.NODE_ENV === 'test';
      if (!isDev) {
        throw new Error(
          'Live payment gateway credentials are not configured on the production server. Live transactions cannot be processed.'
        );
      }

      // In development mode, verify test payment intent token with explicit server-side validation
      if (!input.gatewayPaymentId || !input.gatewayPaymentId.startsWith('pay_test_')) {
        throw new Error(
          'Invalid test payment verification payload. Development verification requires pay_test_ identifier.'
        );
      }
      isTestMode = true;
    }

    // Execute atomic state transition
    const receiptNumber = `BRANDZY-${Date.now().toString().slice(-6)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const transactionId = `txn_${crypto.randomUUID()}`;

    runTransaction(db, () => {
      // 1. Mark order completed
      db.prepare(`
        UPDATE billing_orders 
        SET status = 'completed', verified_at = datetime('now'), updated_at = datetime('now')
        WHERE id = ?
      `).run(order.id);

      // 2. Insert verified payment transaction
      db.prepare(`
        INSERT INTO payment_transactions (
          id, organization_id, billing_order_id, gateway_payment_id,
          gateway_signature, amount_minor_units, currency, status,
          receipt_number, is_test_mode
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'verified', ?, ?)
      `).run(
        transactionId,
        organizationId,
        order.id,
        input.gatewayPaymentId,
        input.gatewaySignature || 'TEST_MODE_VERIFIED',
        order.amount_minor_units,
        order.currency,
        receiptNumber,
        isTestMode ? 1 : 0
      );

      // 3. Update active subscription entitlements, recording the verified
      //    payment as the provenance for the plan change.
      monetizationService.updateSubscriptionPlan(organizationId, order.plan_id, order.currency, {
        sourceOrderId: order.id,
        paymentVerifiedAt: new Date().toISOString(),
      });
    });

    auditService.log({
      organizationId,
      userId,
      action: 'billing.payment_verified',
      entityType: 'payment_transaction',
      entityId: transactionId,
      correlationId,
      details: {
        orderId: order.id,
        amountMinorUnits: order.amount_minor_units,
        currency: order.currency,
        planId: order.plan_id,
        receiptNumber,
        isTestMode,
      },
    });

    const updatedOrder = db.prepare(`SELECT * FROM billing_orders WHERE id = ?`).get(order.id) as unknown as CheckoutOrder;
    const activeSub = monetizationService.getSubscription(organizationId);
    const invoice = invoiceBreakup(order.amount_minor_units, order.currency);

    // Receipt email is best-effort: payment success must never depend on mail
    // delivery. Queue only when configured; log and continue otherwise.
    try {
      const userEmail = (db.prepare(`SELECT email FROM users WHERE id = ?`).get(userId) as any)?.email;
      if (userEmail && EmailService.isConfigured()) {
        EmailService.queueEmail(organizationId, {
          to: userEmail,
          template: 'subscription_receipt',
          vars: {
            planName: order.plan_id,
            amount: (order.amount_minor_units / 100).toFixed(2),
            currency: order.currency,
            receiptNumber,
          },
        }, { userId, correlationId });
      }
    } catch (mailErr: any) {
      console.warn('[BILLING] Receipt email not queued:', mailErr?.message);
    }

    return {
      success: true,
      verified: true,
      order: updatedOrder,
      receiptNumber,
      invoice,
      subscription: activeSub,
      message: isTestMode
        ? 'Payment verified successfully (Development Sandbox Mode). Entitlements active.'
        : 'Payment verified successfully. Subscription activated.',
    };
  }

  private requireOwnerRole(organizationId: string, userId: string): void {
    const db = getDatabase();
    const row = db
      .prepare(`SELECT role FROM memberships WHERE organization_id = ? AND user_id = ? AND status = 'active'`)
      .get(organizationId, userId) as { role: string } | undefined;
    if (!row || row.role !== 'owner') {
      const err: any = new Error('Only the workspace owner can manage the subscription.');
      err.statusCode = 403;
      err.code = 'SUBSCRIPTION_OWNER_ONLY';
      throw err;
    }
  }

  /**
   * Cancels the active subscription at the end of the paid period.
   * Access is preserved until current_period_end; there is no gateway
   * recurring subscription to cancel because Brandzy bills one-time
   * Razorpay orders per plan period. Idempotent.
   */
  public cancelSubscription(organizationId: string, userId: string, correlationId?: string) {
    this.requireOwnerRole(organizationId, userId);
    const sub = monetizationService.getSubscription(organizationId);
    if (sub.is_provisional || !sub.is_paid) {
      const err: any = new Error('There is no active paid subscription to cancel.');
      err.statusCode = 400;
      err.code = 'NO_ACTIVE_SUBSCRIPTION';
      throw err;
    }
    const db = getDatabase();
    db.prepare(
      `UPDATE subscriptions SET cancel_at_period_end = 1, cancelled_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
    ).run(sub.id);
    auditService.log({
      organizationId,
      userId,
      action: 'billing.subscription_cancelled',
      entityType: 'subscription',
      entityId: sub.id,
      correlationId,
      details: { plan_id: sub.plan_id, access_until: sub.current_period_end },
    });
    return { ...monetizationService.getSubscription(organizationId), accessUntil: sub.current_period_end };
  }

  /**
   * Clears a scheduled end-of-period cancellation while the paid period
   * is still current. After expiry the workspace must purchase again.
   */
  public resumeSubscription(organizationId: string, userId: string, correlationId?: string) {
    this.requireOwnerRole(organizationId, userId);
    const sub = monetizationService.getSubscription(organizationId);
    if (sub.is_provisional || !sub.cancel_at_period_end) {
      const err: any = new Error('There is no scheduled cancellation to resume.');
      err.statusCode = 400;
      err.code = 'NO_SCHEDULED_CANCELLATION';
      throw err;
    }
    if (new Date(sub.current_period_end).getTime() <= Date.now()) {
      const err: any = new Error('The paid period has already ended. Purchase a plan to restore paid access.');
      err.statusCode = 400;
      err.code = 'SUBSCRIPTION_PERIOD_ENDED';
      throw err;
    }
    const db = getDatabase();
    db.prepare(
      `UPDATE subscriptions SET cancel_at_period_end = 0, cancelled_at = NULL, updated_at = datetime('now') WHERE id = ?`
    ).run(sub.id);
    auditService.log({
      organizationId,
      userId,
      action: 'billing.subscription_resumed',
      entityType: 'subscription',
      entityId: sub.id,
      correlationId,
      details: { plan_id: sub.plan_id },
    });
    return monetizationService.getSubscription(organizationId);
  }

  /**
   * Retrieves organization billing and payment status.
   */
  public getBillingStatus(organizationId: string) {
    const db = getDatabase();
    const subscription = monetizationService.getSubscription(organizationId);

    const recentOrders = db
      .prepare(`SELECT * FROM billing_orders WHERE organization_id = ? ORDER BY created_at DESC LIMIT 5`)
      .all(organizationId) as unknown as CheckoutOrder[];

    const recentTransactions = db
      .prepare(`SELECT * FROM payment_transactions WHERE organization_id = ? ORDER BY created_at DESC LIMIT 5`)
      .all(organizationId);

    const payment = entitlementService.getPaymentState(organizationId);

    return {
      success: true,
      subscription,
      // Payment truth comes from a verified transaction, never from the local
      // subscription row alone (which can also be a provisional descriptor).
      hasPaidSubscription: payment.verified && subscription.is_paid === true,
      paymentVerified: payment.verified,
      payment,
      recentOrders,
      recentTransactions,
      gatewayConfig: this.getGatewayConfigStatus(),
    };
  }
}

export const billingService = new BillingService();
