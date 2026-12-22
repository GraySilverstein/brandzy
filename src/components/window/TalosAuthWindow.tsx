import React, { useState } from 'react';
import {
  TalosFloatingWindow,
  TalosWindowContent,
  TalosWindowFooter,
  TalosWindowNote,
} from './TalosWindow';

/**
 * Signup, sign-in and password recovery, presented as Brandzy floating windows.
 *
 * This file is presentation only. Every rule that protects an account — password
 * length, confirmation matching, terms acknowledgement, CSRF, session handling,
 * the server's signup restrictions — stays where it was, in the auth context and
 * the API. The window renders what those layers decide and nothing more.
 */

export type AuthPaneMode = 'signup' | 'login' | 'forgot_password';

export interface TalosAuthWindowProps {
  mode: AuthPaneMode;
  onClose: () => void;
  onSwitchMode: (mode: AuthPaneMode) => void;
  onOpenLegalModal?: (tab?: string) => void;

  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
  agreedToTerms: boolean;

  onFullNameChange: (value: string) => void;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onConfirmPasswordChange: (value: string) => void;
  onAgreedToTermsChange: (value: boolean) => void;

  onSubmit: (event: React.FormEvent) => void;
  isSubmitting: boolean;
  errorMessage: string | null;
  successNotice: string | null;
}

const COPY: Record<AuthPaneMode, { eyebrow: string; title: string; description: string }> = {
  signup: {
    eyebrow: 'Brandzy access',
    title: 'Create your account',
    description: 'Your business, understood. Start with an account, then tell Brandzy about the business.',
  },
  login: {
    eyebrow: 'Brandzy access',
    title: 'Sign in',
    description: 'Return to your business picture, assessments and objectives.',
  },
  forgot_password: {
    eyebrow: 'Account recovery',
    title: 'Reset your password',
    description: 'Enter the email on your account and we will send recovery instructions.',
  },
};

const PasswordField: React.FC<{
  id: string;
  label: string;
  value: string;
  autoComplete: string;
  placeholder?: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}> = ({ id, label, value, autoComplete, placeholder, onChange, disabled }) => {
  const [visible, setVisible] = useState(false);
  return (
    <div className="talos-window-field">
      <label className="talos-window-label" htmlFor={id}>
        {label}
      </label>
      <div className="talos-window-input-wrap">
        <input
          id={id}
          name={id}
          className="talos-window-input talos-window-input--password"
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          required
        />
        <button
          type="button"
          className="talos-window-pw-toggle"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          aria-pressed={visible}
          disabled={disabled}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
    </div>
  );
};

export const TalosAuthWindow: React.FC<TalosAuthWindowProps> = ({
  mode,
  onClose,
  onSwitchMode,
  onOpenLegalModal,
  fullName,
  email,
  password,
  confirmPassword,
  agreedToTerms,
  onFullNameChange,
  onEmailChange,
  onPasswordChange,
  onConfirmPasswordChange,
  onAgreedToTermsChange,
  onSubmit,
  isSubmitting,
  errorMessage,
  successNotice,
}) => {
  const copy = COPY[mode];

  return (
    <TalosFloatingWindow
      title={copy.title}
      description={copy.description}
      eyebrow={copy.eyebrow}
      size="standard"
      onClose={onClose}
      className="talos-window--auth"
    >
      <form onSubmit={onSubmit} noValidate className="talos-window-form">
        <TalosWindowContent>
          {errorMessage && (
            <p className="talos-window-error" role="alert">
              {errorMessage}
            </p>
          )}
          {successNotice && (
            <p className="talos-window-success" role="status">
              {successNotice}
            </p>
          )}

          {mode === 'signup' && (
            <div className="talos-window-field">
              <label className="talos-window-label" htmlFor="reg-fullname">
                Full name
              </label>
              <input
                id="reg-fullname"
                name="fullname"
                className="talos-window-input"
                type="text"
                autoComplete="name"
                placeholder="Your name"
                value={fullName}
                onChange={(e) => onFullNameChange(e.target.value)}
                disabled={isSubmitting}
                required
              />
            </div>
          )}

          <div className="talos-window-field">
            <label className="talos-window-label" htmlFor={mode === 'signup' ? 'reg-email' : 'login-email'}>
              Work email
            </label>
            <input
              id={mode === 'signup' ? 'reg-email' : 'login-email'}
              name="email"
              className="talos-window-input"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="you@company.com"
              value={email}
              onChange={(e) => onEmailChange(e.target.value)}
              disabled={isSubmitting}
              required
            />
          </div>

          {mode !== 'forgot_password' && (
            <PasswordField
              id={mode === 'signup' ? 'reg-password' : 'login-password'}
              label="Password"
              value={password}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              placeholder={mode === 'signup' ? 'At least 8 characters' : 'Your password'}
              onChange={onPasswordChange}
              disabled={isSubmitting}
            />
          )}

          {mode === 'signup' && (
            <>
              <PasswordField
                id="reg-confirm-password"
                label="Confirm password"
                value={confirmPassword}
                autoComplete="new-password"
                placeholder="Re-enter password"
                onChange={onConfirmPasswordChange}
                disabled={isSubmitting}
              />
              <label className="talos-window-consent" htmlFor="reg-terms">
                <input
                  id="reg-terms"
                  name="terms"
                  type="checkbox"
                  checked={agreedToTerms}
                  onChange={(e) => onAgreedToTermsChange(e.target.checked)}
                  disabled={isSubmitting}
                />
                <span>
                  I agree to the{' '}
                  <button
                    type="button"
                    className="talos-window-link"
                    onClick={() => onOpenLegalModal?.('terms_of_service')}
                  >
                    Terms of Service
                  </button>{' '}
                  and{' '}
                  <button
                    type="button"
                    className="talos-window-link"
                    onClick={() => onOpenLegalModal?.('privacy_policy')}
                  >
                    Privacy Policy
                  </button>
                  .
                </span>
              </label>
            </>
          )}

          {mode === 'login' && (
            <p className="talos-window-hint">
              <button
                type="button"
                className="talos-window-link"
                onClick={() => onSwitchMode('forgot_password')}
              >
                Forgot your password?
              </button>
            </p>
          )}

          {mode === 'forgot_password' && (
            <TalosWindowNote>
              For your security, this message is the same whether or not an account exists for the
              address you enter.
            </TalosWindowNote>
          )}

        </TalosWindowContent>
          <TalosWindowFooter>
            <button
              type="submit"
              className="talos-window-button talos-window-button--primary"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
            >
              {isSubmitting
                ? mode === 'signup'
                  ? 'Creating account…'
                  : mode === 'login'
                    ? 'Signing in…'
                    : 'Sending…'
                : mode === 'signup'
                  ? 'Create account'
                  : mode === 'login'
                    ? 'Sign in'
                    : 'Send recovery instructions'}
            </button>
            <p className="talos-window-switch">
              {mode === 'signup' ? (
                <>
                  <span>Already have an account?</span>
                  <button
                    type="button"
                    className="talos-window-link"
                    onClick={() => onSwitchMode('login')}
                  >
                    Sign in
                  </button>
                </>
              ) : mode === 'login' ? (
                <>
                  <span>New to Brandzy?</span>
                  <button
                    type="button"
                    className="talos-window-link"
                    onClick={() => onSwitchMode('signup')}
                  >
                    Create an account
                  </button>
                </>
              ) : (
                <>
                  <span>Remembered it?</span>
                  <button
                    type="button"
                    className="talos-window-link"
                    onClick={() => onSwitchMode('login')}
                  >
                    Back to sign in
                  </button>
                </>
              )}
            </p>
          </TalosWindowFooter>
      </form>
    </TalosFloatingWindow>
  );
};
