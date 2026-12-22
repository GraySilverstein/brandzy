-- Migration: 007_razorpay_webhook_lifecycle.sql
-- Razorpay gateway webhook lifecycle: refund ledger, gateway subscription link,
-- and cumulative refund tracking on payment transactions.
--
-- Additive and non-destructive. No existing table is rebuilt or dropped.
-- webhook_events (provider='razorpay') and background_jobs already exist from
-- migration 006; this migration only adds what the Razorpay lifecycle needs.

-- ---------------------------------------------------------------------------
-- 1. Gateway subscription link.
--    Razorpay subscription.* events carry a gateway subscription id (sub_*).
--    Brandzy checkouts are order-based, so a subscription event only applies when
--    this id was previously linked server-side (or the delivery embeds a
--    payment whose order_id resolves to a local order). Unlinked subscription
--    events are recorded in webhook_events and ignored.
-- ---------------------------------------------------------------------------
ALTER TABLE subscriptions ADD COLUMN gateway_subscription_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_gateway_sub
  ON subscriptions(gateway_subscription_id) WHERE gateway_subscription_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. Cumulative refunded amount per verified payment.
--    Lets the service distinguish partial from full refunds without scanning
--    the refund ledger on every gate evaluation.
-- ---------------------------------------------------------------------------
ALTER TABLE payment_transactions ADD COLUMN refunded_amount_minor_units INTEGER NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------------------
-- 3. Gateway refund ledger.
--    One row per Razorpay refund (rfnd_*). Multiple partial refunds against the
--    same payment are supported. Rows are inserted once, keyed by the gateway
--    refund id, so duplicate or retried deliveries cannot double-apply money.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gateway_refunds (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  payment_transaction_id TEXT REFERENCES payment_transactions(id) ON DELETE SET NULL,
  billing_order_id TEXT REFERENCES billing_orders(id) ON DELETE SET NULL,
  gateway_refund_id TEXT NOT NULL,
  gateway_payment_id TEXT NOT NULL,
  amount_minor_units INTEGER NOT NULL,
  currency TEXT NOT NULL CHECK(currency IN ('INR', 'USD')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending', 'processed', 'failed')),
  webhook_event_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(gateway_refund_id)
);
CREATE INDEX IF NOT EXISTS idx_gateway_refunds_org
  ON gateway_refunds(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gateway_refunds_payment
  ON gateway_refunds(gateway_payment_id);
