-- Migration: 005_billing_and_payment_verification.sql
-- Server-Side Billing Orders, Payment Transactions, and Entitlement Persistence

-- 1. Billing Orders (Pre-Checkout & Checkout Intent)
CREATE TABLE IF NOT EXISTS billing_orders (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL CHECK(plan_id IN ('starter', 'premium', 'enterprise')),
  currency TEXT NOT NULL CHECK(currency IN ('INR', 'USD')),
  amount_minor_units INTEGER NOT NULL,
  gateway_provider TEXT NOT NULL DEFAULT 'razorpay' CHECK(gateway_provider IN ('razorpay', 'stripe', 'manual_test')),
  gateway_order_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'completed', 'failed', 'cancelled')),
  verified_at TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_billing_orders_org ON billing_orders(organization_id);
CREATE INDEX IF NOT EXISTS idx_billing_orders_status ON billing_orders(organization_id, status);

-- 2. Verified Payment Transactions (Tamper-Proof Audit Trail)
CREATE TABLE IF NOT EXISTS payment_transactions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  billing_order_id TEXT REFERENCES billing_orders(id),
  gateway_payment_id TEXT NOT NULL,
  gateway_signature TEXT,
  amount_minor_units INTEGER NOT NULL,
  currency TEXT NOT NULL CHECK(currency IN ('INR', 'USD')),
  status TEXT NOT NULL DEFAULT 'verified' CHECK(status IN ('verified', 'failed', 'refunded')),
  receipt_number TEXT NOT NULL,
  is_test_mode INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_payments_org ON payment_transactions(organization_id);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payment_transactions(billing_order_id);
