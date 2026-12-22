-- 031: MFA step-up hardening. Additive only.
-- Binds challenges to the session that performed the step-up and enforces
-- single-use TOTP codes via the last accepted time-step.

ALTER TABLE platform_admin_mfa ADD COLUMN last_used_step INTEGER;
ALTER TABLE platform_admin_mfa_challenges ADD COLUMN session_id TEXT;
CREATE INDEX IF NOT EXISTS idx_platform_mfa_challenges_session ON platform_admin_mfa_challenges(user_id, session_id, expires_at);
