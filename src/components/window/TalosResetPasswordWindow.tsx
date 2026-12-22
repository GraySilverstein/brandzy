import React, { useMemo, useState } from 'react';
import { apiClient } from '../../lib/api';
import { TalosFloatingWindow, TalosWindowContent, TalosWindowFooter, TalosWindowNote } from './TalosWindow';

/**
 * `/reset-password?token=…` — the page a recovery email links to.
 *
 * Before this window existed the backend mailed a link to a route the app did
 * not serve, so recovery could never be completed even with email configured.
 * The token is read from the URL, never logged, and the server remains the only
 * thing that decides whether it is valid: this surface only carries it.
 */
export const TalosResetPasswordWindow: React.FC<{
  token: string;
  onClose: () => void;
  onGoToSignIn: () => void;
}> = ({ token, onClose, onGoToSignIn }) => {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // A token that is missing or obviously malformed is reported without a round
  // trip. The length matches the server schema (min 16).
  const tokenProblem = useMemo(() => {
    if (!token) return 'This link is incomplete: it carries no reset token. Request a new recovery email.';
    if (token.length < 16) return 'This reset link is not valid. Request a new recovery email.';
    return null;
  }, [token]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSubmitting) return;

    if (password.length < 8) {
      setErrorMessage('Choose a password of at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage('The two passwords do not match.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      await apiClient('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword: password }),
      });
      setDone(true);
      setPassword('');
      setConfirmPassword('');
      // The token is spent, so it must not stay in the address bar or in browser
      // history where a shared screen or a sync could copy it.
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', '/reset-password');
      }
    } catch (err: any) {
      // The server never returns the token, and its message distinguishes an
      // invalid, expired or already-used link without naming an account.
      setErrorMessage(err?.message || 'This reset link could not be used. Request a new one.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (done) {
    return (
      <TalosFloatingWindow
        title="Password updated"
        description="Every session on this account was signed out, so the new password is the only way back in."
        eyebrow="Account recovery"
        size="compact"
        onClose={onGoToSignIn}
      >
        <TalosWindowContent>
          <TalosWindowNote tone="neutral">
            Sign in again with the password you just set. Other devices will need it too.
          </TalosWindowNote>
        </TalosWindowContent>
        <TalosWindowFooter>
          <button type="button" className="talos-window-button talos-window-button--primary" onClick={onGoToSignIn}>
            Go to sign in
          </button>
        </TalosWindowFooter>
      </TalosFloatingWindow>
    );
  }

  return (
    <TalosFloatingWindow
      title="Choose a new password"
      description="This link can be used once and expires an hour after it was requested."
      eyebrow="Account recovery"
      size="standard"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} noValidate>
        <TalosWindowContent>
          {(errorMessage || tokenProblem) && (
            <p className="talos-window-error" role="alert">
              {tokenProblem ?? errorMessage}
            </p>
          )}

          <div className="talos-window-field">
            <label className="talos-window-label" htmlFor="reset-password">
              New password
            </label>
            <input
              id="reset-password"
              name="reset-password"
              className="talos-window-input"
              type="password"
              autoComplete="new-password"
              placeholder="At least 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={isSubmitting || Boolean(tokenProblem)}
              required
            />
          </div>

          <div className="talos-window-field">
            <label className="talos-window-label" htmlFor="reset-password-confirm">
              Confirm new password
            </label>
            <input
              id="reset-password-confirm"
              name="reset-password-confirm"
              className="talos-window-input"
              type="password"
              autoComplete="new-password"
              placeholder="Re-enter the password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              disabled={isSubmitting || Boolean(tokenProblem)}
              required
            />
          </div>
        </TalosWindowContent>

        <TalosWindowFooter layout="split">
          <button type="button" className="talos-window-button" onClick={onGoToSignIn} disabled={isSubmitting}>
            Back to sign in
          </button>
          <button
            type="submit"
            className="talos-window-button talos-window-button--primary"
            disabled={isSubmitting || Boolean(tokenProblem)}
          >
            {isSubmitting ? 'Updating…' : 'Set new password'}
          </button>
        </TalosWindowFooter>
      </form>
    </TalosFloatingWindow>
  );
};
