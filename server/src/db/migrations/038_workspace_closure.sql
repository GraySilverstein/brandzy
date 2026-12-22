-- 038. Workspace closure state.
--
-- Account deletion, workspace deletion and subscription cancellation are
-- three separate operations. Closing a workspace must not delete the
-- organization row: financial records (billing_orders,
-- payment_transactions, subscriptions) and audit/security rows reference it
-- and are retained under the privacy retention schedule. Instead the
-- workspace is marked closed; tenant middleware rejects closed workspaces
-- and login/org selection prefers active ones.
ALTER TABLE organizations ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'closed'));
ALTER TABLE organizations ADD COLUMN closed_at TEXT;
