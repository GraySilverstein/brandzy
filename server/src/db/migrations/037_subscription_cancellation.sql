-- 037. End-of-period subscription cancellation.
--
-- Brandzy billing uses one-time Razorpay orders (no gateway recurring
-- subscription to cancel upstream), so cancellation is a local entitlement
-- flag: the subscription keeps status 'active' and full paid access until
-- current_period_end, then lapses naturally. resume clears the flag while
-- the paid period is still current.
ALTER TABLE subscriptions ADD COLUMN cancel_at_period_end INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscriptions ADD COLUMN cancelled_at TEXT;
