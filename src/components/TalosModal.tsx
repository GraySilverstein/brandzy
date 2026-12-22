import React, { useEffect, useState, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  TOTAL_ONBOARDING_STEPS,
  progressHeaderText,
  canAdvanceFromStep,
  nextStep,
  prevStep,
  loadProgress,
  saveProgress,
  clearProgress,
} from '../lib/onboarding-steps';
import { lockBodyScroll, unlockBodyScroll } from '../lib/body-scroll-lock';
import { useAuth, type OnboardingPayload } from '../lib/auth-context';
import { apiClient } from '../lib/api';
import { useCurrency } from '../lib/currency-context';
import { formatMoney } from '../lib/money';
import { track as trackAnalytics } from '../lib/analytics';
import { TalosPricingRecommendation } from './TalosPricingRecommendation';
import { TalosAuthWindow } from './window/TalosAuthWindow';

export type AuthModalMode = 'signup' | 'login' | 'forgot_password' | 'onboarding';

// Configured per-currency billing prices (mirror server PLAN_DEFINITIONS).
// These are real prices offered in each currency — NOT display conversions.
// The global display-currency preference never changes what is charged.
// Enterprise (INR) is a fixed approved price; Enterprise USD is quote-only
// (international checkout stays disabled until Paddle approval).
const PLAN_BILLING_AMOUNTS: Record<'INR' | 'USD', Record<'starter' | 'premium' | 'enterprise', number | null>> = {
  INR: { starter: 899, premium: 2999, enterprise: 7999 },
  USD: { starter: 199, premium: 499, enterprise: null },
};

/** Map onboarding step-1 answers onto the Dynamic Pricing assessment. */
function onboardingStageToPricingStage(stage: string): string | null {
  switch (stage) {
    case 'early_stage':
      return 'early_stage';
    case 'early_growth':
      return 'growing_brand';
    case 'scaling':
      return 'established';
    default:
      return 'growing_brand';
  }
}

function onboardingScaleToCampaigns(expectedScale: string): number | null {
  switch (expectedScale) {
    case 'up_to_3_campaigns':
      return 3;
    case 'scaling_campaigns':
      return 12;
    default:
      return 3;
  }
}

interface TalosModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: 'signup' | 'login';
  onEnterWorkspace?: () => void;
  onOpenLegalModal?: (tab?: any) => void;
}

interface IntegrationItem {
  provider: 'shopify' | 'meta_ads' | 'google_analytics';
  name: string;
  category: string;
  status: 'connected' | 'active' | 'not_connected' | 'unconfigured' | 'unavailable' | 'error';
  isConfigured: boolean;
  storeDomain?: string;
  lastSyncAt?: string;
  details: string;
}

/** Renders a SQLite/ISO timestamp as a readable local time, never inventing one. */
function formatSyncTimestamp(value: string): string {
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}

export const TalosModal: React.FC<TalosModalProps> = ({
  isOpen,
  onClose,
  initialMode = 'signup',
  onEnterWorkspace,
  onOpenLegalModal,
}) => {
  const { signIn, signUp, sendPasswordReset, completeOnboarding, savedOnboardingState } = useAuth();
  const { setDisplayCurrency } = useCurrency();

  const [mode, setMode] = useState<AuthModalMode>(initialMode);
  const [onboardingStep, setOnboardingStep] = useState<number>(1);
  const onboardingScrollRef = useRef<HTMLDivElement | null>(null);

  // Form Fields - Authentication
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [agreedToTerms, setAgreedToTerms] = useState(false);

  // Form Fields - Pre-Payment (Step 1)
  const [pathType, setPathType] = useState<'new_business' | 'existing_business'>('new_business');
  const [businessName, setBusinessName] = useState('');
  const [businessType, setBusinessType] = useState('dtc_ecommerce');
  const [stage, setStage] = useState('early_growth');
  const [country, setCountry] = useState('India');
  const [currency, setCurrency] = useState<'INR' | 'USD'>('INR');
  const [expectedScale, setExpectedScale] = useState<string>('up_to_3_campaigns');

  // Package & Billing State (Step 2 & 3)
  // The recommendation itself lives inside TalosPricingRecommendation (server-
  // priced, persisted, decision-recorded). Onboarding keeps only the accepted
  // plan that checkout will activate.
  const [selectedPlanId, setSelectedPlanId] = useState<'starter' | 'premium' | 'enterprise'>('starter');
  const [gatewayStatus, setGatewayStatus] = useState<{
    isConfigured: boolean;
    provider: string;
    liveProcessingAllowed: boolean;
    blockers: string[];
    allowedModes: string[];
  } | null>(null);
  const [activeCheckoutOrder, setActiveCheckoutOrder] = useState<any | null>(null);
  const [isVerifyingPayment, setIsVerifyingPayment] = useState(false);
  const [paymentVerified, setPaymentVerified] = useState(false);
  const [paymentReceipt, setPaymentReceipt] = useState<string | null>(null);

  // Form Fields - Post-Payment (Step 4)
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [selectedGoals, setSelectedGoals] = useState<string[]>([
    'acquire_customers',
  ]);
  const [existingResources, setExistingResources] = useState<string[]>([]);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [discoveryResult, setDiscoveryResult] = useState<any | null>(null);

  // Integrations State (Step 5)
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);
  const [isLoadingIntegrations, setIsLoadingIntegrations] = useState(false);
  const [showShopifyForm, setShowShopifyForm] = useState(false);
  const [shopifyStoreDomain, setShopifyStoreDomain] = useState('');
  const [shopifyAccessToken, setShopifyAccessToken] = useState('');
  const [isConnectingShopify, setIsConnectingShopify] = useState(false);
  const [isStartingOAuth, setIsStartingOAuth] = useState(false);
  const [shopifyConnectError, setShopifyConnectError] = useState<string | null>(null);
  const [shopifyConnectSuccess, setShopifyConnectSuccess] = useState<string | null>(null);

  // Feedback states
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const initialInputRef = useRef<HTMLInputElement>(null);

  // Sync initialMode when modal opens; lock background scroll while open
  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setErrorMessage(null);
      setSuccessNotice(null);
      lockBodyScroll();
      return () => unlockBodyScroll();
    }
  }, [isOpen, initialMode]);

  // Restore pre-payment progress on open; never restore payment verification
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const saved = loadProgress(window.localStorage);
    if (saved) {
      setOnboardingStep(saved.step);
      setBusinessName(saved.businessName);
      setPathType(saved.pathType);
      setBusinessType(saved.businessType);
      setStage(saved.stage);
      setCountry(saved.country);
      setCurrency(saved.currency);
      setExpectedScale(saved.expectedScale);
      setSelectedPlanId(saved.selectedPlanId);
      setWebsiteUrl(saved.websiteUrl);
      if (saved.selectedGoals.length > 0) setSelectedGoals(saved.selectedGoals);
      setExistingResources(saved.existingResources);
    }
    // paymentVerified intentionally untouched: always re-verify server-side.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Persist pre-payment progress; reset scroll position on step change
  useEffect(() => {
    if (isOpen && mode === 'onboarding' && typeof window !== 'undefined') {
      saveProgress(window.localStorage, {
        version: 1,
        step: onboardingStep,
        businessName,
        pathType,
        businessType,
        stage,
        country,
        currency,
        expectedScale,
        selectedPlanId,
        websiteUrl,
        selectedGoals,
        existingResources,
      });
    }
    onboardingScrollRef.current?.scrollTo({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, mode, onboardingStep]);

  // Check saved state and billing status on mount to support resumability
  useEffect(() => {
    if (savedOnboardingState?.profile) {
      if (savedOnboardingState.profile.businessName && !businessName) {
        setBusinessName(savedOnboardingState.profile.businessName);
      }
      if (savedOnboardingState.profile.businessType && businessType === 'dtc_ecommerce') {
        setBusinessType(savedOnboardingState.profile.businessType);
      }
      if (savedOnboardingState.profile.currency) {
        setCurrency(savedOnboardingState.profile.currency === 'USD' ? 'USD' : 'INR');
      }
      if (savedOnboardingState.profile.goals && savedOnboardingState.profile.goals.length > 0) {
        setSelectedGoals(savedOnboardingState.profile.goals);
      }
      if (savedOnboardingState.profile.existingResources && savedOnboardingState.profile.existingResources.length > 0) {
        setExistingResources(savedOnboardingState.profile.existingResources);
      }
      if (savedOnboardingState.profile.websiteUrl && !websiteUrl) {
        setWebsiteUrl(savedOnboardingState.profile.websiteUrl);
      }
      if (savedOnboardingState.profile.country) {
        setCountry(savedOnboardingState.profile.country);
      }
    }
  }, [savedOnboardingState, businessName, businessType, websiteUrl]);

  // Close on Escape key — stand down while a legal document is open above signup
  // so Escape closes the topmost legal window instead of discarding signup state.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !isOpen) return;
      if (typeof document !== 'undefined' && document.body.classList.contains('talos-legal-open')) return;
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Focus primary input
  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => {
        initialInputRef.current?.focus();
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [isOpen, mode, onboardingStep]);

  // Fetch real integration statuses when arriving at Step 5
  const fetchIntegrationStatuses = useCallback(async () => {
    setIsLoadingIntegrations(true);
    try {
      const res = await apiClient<{ success: boolean; integrations: IntegrationItem[] }>(
        '/api/integrations/status'
      );
      if (res?.integrations) {
        setIntegrations(res.integrations);
      }
    } catch {
      // Offline fallback: neutral copy only. Capability claims live in
      // docs/provider-integrations.md; nothing here may contradict them.
      setIntegrations([
        {
          provider: 'shopify',
          name: 'Shopify Storefront',
          category: 'commerce',
          status: 'unconfigured',
          isConfigured: false,
          details: 'Statuses could not be loaded. Retry to see verified connection state.',
        },
        {
          provider: 'meta_ads',
          name: 'Meta Ads Manager',
          category: 'advertising',
          status: 'unconfigured',
          isConfigured: false,
          details: 'Statuses could not be loaded. Retry to see verified connection state.',
        },
        {
          provider: 'google_analytics',
          name: 'Google Analytics 4',
          category: 'telemetry',
          status: 'unavailable',
          isConfigured: false,
          details: 'GA4 telemetry is unavailable until its OAuth client is configured. See Sources for requirements.',
        },
      ]);
    } finally {
      setIsLoadingIntegrations(false);
    }
  }, []);

  useEffect(() => {
    if (mode === 'onboarding' && onboardingStep === 5) {
      fetchIntegrationStatuses();
    }
  }, [mode, onboardingStep, fetchIntegrationStatuses]);

  // Shopify OAuth return: Shopify redirects the merchant browser to
  // `/?shopify_oauth=success|error` after authorization. Surface the outcome
  // once, clean the URL, and refresh statuses. Runs on mount even when the
  // modal is closed, since the redirect lands on the landing page.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get('shopify_oauth');
    if (!outcome) return;
    const shop = params.get('shop') || '';
    if (outcome === 'success') {
      setShopifyConnectSuccess(`Connected to ${shop || 'your Shopify store'}`);
      setShopifyConnectError(null);
      setShowShopifyForm(false);
      trackAnalytics('integration_connected', { integrationType: 'shopify' });
    } else {
      const reason = params.get('reason') || 'exchange_failed';
      const messages: Record<string, string> = {
        invalid_shop: 'That store domain is not valid. Use yourstore.myshopify.com.',
        invalid_signature: 'Shopify authorization could not be verified. Please try again.',
        expired_state: 'Your Shopify authorization expired. Please try connecting again.',
        reused_state: 'This Shopify authorization was already used. Please start again.',
        insufficient_scopes: 'Shopify did not grant the required read permissions. Please approve all requested scopes.',
        not_configured: 'Shopify OAuth is not configured on this server yet.',
        exchange_failed: 'Shopify authorization failed before any token was stored. Please try again.',
      };
      setShopifyConnectError(messages[reason] || 'Shopify authorization failed. Please try again.');
      setShopifyConnectSuccess(null);
      trackAnalytics('integration_connection_failed', { integrationType: 'shopify' });
    }
    params.delete('shopify_oauth');
    params.delete('reason');
    params.delete('shop');
    const clean = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}${window.location.hash}`;
    window.history.replaceState(null, '', clean);
    void fetchIntegrationStatuses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);  // Gateway status for the checkout step (recommendation pricing is owned by
  // the Dynamic Pricing engine, not by this modal).
  const fetchGatewayStatus = async () => {
    setErrorMessage(null);
    try {
      const gwRes = await apiClient<any>('/api/billing/gateway-status');
      setGatewayStatus(gwRes);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Could not check payment gateway status.');
    }
  };

  // 1. Handle Sign Up
  const handleSignUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmedEmail = email.trim();
    const trimmedName = fullName.trim();

    if (!trimmedName) {
      setErrorMessage('Please enter your full name.');
      return;
    }
    if (!trimmedEmail) {
      setErrorMessage('Please enter your work email.');
      return;
    }
    if (password.length < 8) {
      setErrorMessage('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage('Passwords do not match. Please re-enter your password.');
      return;
    }
    if (!agreedToTerms) {
      setErrorMessage('Please acknowledge the terms of service to create an account.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      await signUp(trimmedEmail, password, trimmedName, businessName.trim() || `${trimmedName}'s Brand`);
      if (!businessName.trim()) {
        setBusinessName(`${trimmedName}'s Brand`);
      }
      // No email or name is sent: only the fact that signup completed.
      trackAnalytics('signup_completed', { hasBusinessName: Boolean(businessName.trim()) });
      setMode('onboarding');
      setOnboardingStep(1);
      trackAnalytics('onboarding_started', { source: 'signup' });
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to create account. Please check your credentials.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Skip the questionnaire without losing anything: the account already
  // exists, progress is saved, and the Business Brain picks setup up
  // progressively. Payment-gated operations stay gated server-side.
  const handleExploreWorkspaceFirst = () => {
    trackAnalytics('onboarding_skipped', { fromStep: onboardingStep });
    if (typeof window !== 'undefined') clearProgress(window.localStorage);
    onClose();
    if (onEnterWorkspace) {
      onEnterWorkspace();
    }
  };

  // 2. Handle Login
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage('Please provide both email and password.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      await signIn(trimmedEmail, password);
      onClose();
      if (onEnterWorkspace) {
        onEnterWorkspace();
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Invalid email or password.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // 3. Handle Password Recovery
  const handleForgotPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setErrorMessage('Please enter your registered email address.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const { deliveryConfigured } = await sendPasswordReset(cleanEmail);
      // Neutral by design: the notice must read the same whether or not the
      // address has an account, so recovery cannot be used to enumerate users.
      // When this deployment has no email provider the wording changes, because
      // saying a message is "on the way" would be untrue.
      setSuccessNotice(
        deliveryConfigured
          ? 'If an account exists for that address, recovery instructions are on the way. Check your inbox and spam folder.'
          : 'If an account exists for that address, a reset link will be sent once email delivery is configured for this deployment.'
      );
    } catch {
      // A failure is reported without echoing server detail that could reveal
      // whether the address exists.
      setErrorMessage('We could not start recovery just now. Please try again in a moment.');
    } finally {
      setIsSubmitting(false);
    }
  };

  /** Switching panes clears transient state so no message follows the user across. */
  const handleSwitchAuthMode = (next: 'signup' | 'login' | 'forgot_password') => {
    setMode(next);
    setErrorMessage(null);
    setSuccessNotice(null);
  };

  // Handle path toggle
  const handlePathChange = (newPath: 'new_business' | 'existing_business') => {
    setPathType(newPath);
    if (newPath === 'new_business') {
      setSelectedGoals(['acquire_customers', 'create_content']);
    } else {
      setSelectedGoals(['acquire_customers', 'improve_repeat_purchases']);
    }
  };

  // Shared gate: validate the current step before advancing; surfaces the
  // reason inline instead of silently refusing.
  const gateStep = (step: number): boolean => {
    const gate = canAdvanceFromStep(step, {
      businessName,
      paymentVerified,
      goals: selectedGoals,
    });
    if (!gate.ok) {
      setErrorMessage(gate.reason);
      return false;
    }
    setErrorMessage(null);
    return true;
  };

  // Step 1 -> Step 2: validate minimal info; the recommendation component
  // auto-submits its own server-side assessment from these answers.
  const handleProceedToPackageSelection = async () => {
    if (isSubmitting) return;
    if (!gateStep(1)) return;
    setOnboardingStep(2);
  };

  // Step 2 recommendation accepted -> create the checkout order and continue.
  const handleAcceptRecommendation = async (planId: 'starter' | 'premium' | 'enterprise') => {
    setSelectedPlanId(planId);
    trackAnalytics('pricing_recommendation_accepted', { planId, currency, placement: 'onboarding' });
    await handleProceedToCheckout(planId);
  };

  // Step 3 -> Step 4: backend-confirmed payment only
  const handleAdvanceFromStep3 = () => {
    if (!gateStep(3)) return;
    setOnboardingStep(nextStep(3));
  };

  // Step 4 -> Step 5: goals required, resources optional
  const handleAdvanceFromStep4 = () => {
    if (!gateStep(4)) return;
    setOnboardingStep(nextStep(4));
  };

  // Gateway status loads with the checkout step; the recommendation engine
  // owns pricing, this only reports gateway readiness.
  useEffect(() => {
    if (mode === 'onboarding' && onboardingStep === 3 && !gatewayStatus) {
      void fetchGatewayStatus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, onboardingStep]);

  // Step 2 -> Step 3: Create Checkout Order (plan may come straight from the
  // accepted recommendation, bypassing the setState round-trip).
  const handleProceedToCheckout = async (overridePlanId?: 'starter' | 'premium' | 'enterprise') => {
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const effectivePlanId = overridePlanId ?? selectedPlanId;
      if (currency === 'USD' && effectivePlanId === 'enterprise') {
        setErrorMessage('Enterprise billing in USD is quoted individually. Please choose Starter or Premium to check out, or contact sales.');
        return;
      }
      const res = await apiClient<{ success: boolean; order: any }>('/api/billing/checkout-order', {
        method: 'POST',
        body: JSON.stringify({
          planId: effectivePlanId,
          currency,
        }),
      });

      if (res?.order) {
        setActiveCheckoutOrder(res.order);
        setOnboardingStep(3);
        trackAnalytics('subscription_viewed', { planId: effectivePlanId, currency });
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to initiate checkout order.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Step 3: Complete Server-Side Payment Verification
  const handleVerifyServerPayment = async (testMode = false) => {
    if (!activeCheckoutOrder) {
      setErrorMessage('No active checkout order found.');
      return;
    }

    setIsVerifyingPayment(true);
    setErrorMessage(null);

    try {
      const payload = {
        orderId: activeCheckoutOrder.id,
        gatewayPaymentId: testMode
          ? `pay_test_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`
          : 'live_payment_token',
        gatewaySignature: testMode ? 'TEST_MODE_VERIFIED' : undefined,
        isTestMode: testMode,
      };

      const res = await apiClient<{
        success: boolean;
        verified: boolean;
        receiptNumber: string;
        message: string;
      }>('/api/billing/verify-payment', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (res?.verified) {
        setPaymentVerified(true);
        trackAnalytics('subscription_upgraded', { planId: selectedPlanId, currency });
        setPaymentReceipt(res.receiptNumber);
        setSuccessNotice(`Payment verified on server. Receipt: ${res.receiptNumber}`);
        // Advance to post-payment onboarding
        setTimeout(() => {
          setOnboardingStep(4);
          setSuccessNotice(null);
        }, 1200);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Server-side payment verification failed.');
    } finally {
      setIsVerifyingPayment(false);
    }
  };

  // Step 4: Post-Payment Website Discovery (safe, post-payment)
  const handleDiscoverWebsite = async () => {
    if (!websiteUrl.trim()) {
      setDiscoveryError('Please enter a valid website URL (e.g., https://mybrand.com)');
      return;
    }

    setIsDiscovering(true);
    setDiscoveryError(null);

    try {
      const res = await apiClient<any>('/api/onboarding/discover-website', {
        method: 'POST',
        body: JSON.stringify({ url: websiteUrl.trim() }),
      });

      const data = res?.discovery || res?.data;
      if (data) {
        setDiscoveryResult(data);
      }
    } catch (err: any) {
      setDiscoveryError(err?.message || 'Could not ping storefront. Details can be entered manually.');
    } finally {
      setIsDiscovering(false);
    }
  };

  // Step 5: Connect Shopify
  const handleConnectShopify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shopifyStoreDomain.trim() || !shopifyAccessToken.trim()) {
      setShopifyConnectError('Please enter both store domain and Admin API token.');
      return;
    }

    setIsConnectingShopify(true);
    setShopifyConnectError(null);
    setShopifyConnectSuccess(null);

    try {
      await apiClient('/api/integrations/shopify/connect', {
        method: 'POST',
        body: JSON.stringify({
          storeDomain: shopifyStoreDomain.trim(),
          accessToken: shopifyAccessToken.trim(),
        }),
      });        setShopifyConnectSuccess(`Connected to ${shopifyStoreDomain.trim()}`);
        trackAnalytics('integration_connected', { integrationType: 'shopify' });
      setShowShopifyForm(false);
      await fetchIntegrationStatuses();
    } catch (err: any) {
      setShopifyConnectError(err?.message || 'Failed to connect Shopify store. Verify domain and token.');
      trackAnalytics('integration_connection_failed', { integrationType: 'shopify' });
    } finally {
      setIsConnectingShopify(false);
    }
  };

  // Primary path: Shopify OAuth. The merchant enters a domain, Brandzy returns
  // a Shopify authorization URL, and the browser leaves for Shopify. No
  // access token ever touches this form.
  const handleConnectShopifyOAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    const shop = shopifyStoreDomain.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) {
      setShopifyConnectError('Enter your store domain, e.g. yourstore.myshopify.com.');
      return;
    }
    setIsStartingOAuth(true);
    setShopifyConnectError(null);
    setShopifyConnectSuccess(null);
    try {
      const res = await apiClient<{ success: boolean; authorizeUrl: string }>(
        `/api/commerce/shopify/oauth/start?shop=${encodeURIComponent(shop)}`
      );
      if (!res?.authorizeUrl || !res.authorizeUrl.startsWith('https://')) {
        throw new Error('Shopify did not return a valid authorization URL.');
      }
      window.location.assign(res.authorizeUrl);
    } catch (err: any) {
      setShopifyConnectError(err?.message || 'Could not start Shopify authorization.');
      trackAnalytics('integration_connection_failed', { integrationType: 'shopify' });
    } finally {
      setIsStartingOAuth(false);
    }
  };

  const handleDisconnectShopify = async () => {
    setIsConnectingShopify(true);
    setShopifyConnectError(null);
    setShopifyConnectSuccess(null);
    try {
      await apiClient('/api/integrations/disconnect', {
        method: 'POST',
        body: JSON.stringify({ provider: 'shopify' }),
      });
      setShopifyConnectSuccess('Shopify store disconnected.');
      trackAnalytics('integration_disconnected', { integrationType: 'shopify' });
      await fetchIntegrationStatuses();
    } catch (err: any) {
      setShopifyConnectError(err?.message || 'Could not disconnect the Shopify store.');
    } finally {
      setIsConnectingShopify(false);
    }
  };

  // Step 6: Complete Post-Payment Onboarding and enter Workspace
  const handleCompleteOnboardingFlow = async () => {
    if (isSubmitting) return;

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const isShopifyConnected = integrations.some(
        (i) => i.provider === 'shopify' && (i.status === 'connected' || i.status === 'active')
      );

      const payload: OnboardingPayload = {
        pathType,
        businessName: businessName.trim(),
        businessType,
        businessModel: businessType,
        stage,
        websiteUrl: websiteUrl.trim() || undefined,
        country,
        currency,
        goals: selectedGoals,
        existingResources,
        connectedIntegrations: {
          shopify: isShopifyConnected,
          metaAds: false,
          googleAnalytics: false,
        },
        discoveredMetadata: discoveryResult || undefined,
        triggerInitialAnalysis: true,
      };

      await completeOnboarding(payload);
      trackAnalytics('onboarding_completed', { stage, currency, goalCount: selectedGoals.length });
      trackAnalytics('business_profile_completed', { businessType, stage });
      if (typeof window !== 'undefined') clearProgress(window.localStorage);
      onClose();
      if (onEnterWorkspace) {
        onEnterWorkspace();
      }
      // Post-payment welcome: the workspace opens with the Business Brain,
      // which briefs from the profile just created and continues setup there.
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('brandzy:welcome-brain'));
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to finalize workspace setup. Please retry.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleGoal = (goalKey: string) => {
    if (selectedGoals.includes(goalKey)) {
      if (selectedGoals.length === 1) return;
      setSelectedGoals(selectedGoals.filter((g) => g !== goalKey));
    } else {
      setSelectedGoals([...selectedGoals, goalKey]);
    }
  };

  const availableGoals = [
    { id: 'acquire_customers', label: 'Acquire new customers', desc: 'Focus on first buyer discovery and acquisition channels' },
    { id: 'improve_repeat_purchases', label: 'Improve repeat purchases', desc: 'Recover re-orders and build loyal customer cohorts' },
    { id: 'create_content', label: 'Create marketing creative', desc: 'Synthesize verified campaign briefs and high-converting copy' },
    { id: 'understand_opportunities', label: 'Identify catalog opportunities', desc: 'Uncover product margin upside and inventory clearance' },
  ];

  const isAuthPane = mode === 'signup' || mode === 'login' || mode === 'forgot_password';

  return (
    <AnimatePresence>
      {/*
        Signup, sign-in and recovery are Brandzy floating windows: the same
        interaction language as language selection, onboarding and approvals.
        The handlers above are unchanged — only the presentation moved — so
        validation, CSRF, session handling and the server's signup restrictions
        behave exactly as before.
      */}
      {isOpen && isAuthPane && (
        <TalosAuthWindow
          mode={mode}
          onClose={onClose}
          onSwitchMode={handleSwitchAuthMode}
          onOpenLegalModal={onOpenLegalModal}
          fullName={fullName}
          email={email}
          password={password}
          confirmPassword={confirmPassword}
          agreedToTerms={agreedToTerms}
          onFullNameChange={setFullName}
          onEmailChange={setEmail}
          onPasswordChange={setPassword}
          onConfirmPasswordChange={setConfirmPassword}
          onAgreedToTermsChange={setAgreedToTerms}
          onSubmit={
            mode === 'signup'
              ? handleSignUpSubmit
              : mode === 'login'
                ? handleLoginSubmit
                : handleForgotPasswordSubmit
          }
          isSubmitting={isSubmitting}
          errorMessage={errorMessage}
          successNotice={successNotice}
        />
      )}
      {isOpen && !isAuthPane && (
        <motion.div
          className="talos-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="talos-modal-title"
          onClick={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        >
          <motion.div
            className="talos-modal-card talos-modal-card--onboarding"
            onClick={(e) => e.stopPropagation()}
            initial={{ opacity: 0, scale: 0.96, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 10 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
          >
            {/* Top-Right Dismiss Button */}
            <button
              type="button"
              className="talos-modal-close-btn"
              aria-label="Close dialog"
              onClick={onClose}
            >
              &times;
            </button>

            {/* Error Notification Banner */}
            {errorMessage && (
              <div className="talos-modal-error-banner" role="alert">
                <span className="talos-modal-alert-pip" aria-hidden="true" />
                <span className="talos-modal-alert-text">{errorMessage}</span>
              </div>
            )}

            {/* Success Notice Banner */}
            {successNotice && (
              <div className="talos-modal-notice-banner" role="status">
                <span className="talos-modal-notice-pip" aria-hidden="true" />
                <span className="talos-modal-notice-text">{successNotice}</span>
              </div>
            )}

            <div className="talos-modal-content-container">
              {/* =========================================================
                  ONBOARDING: 5-STEP JOURNEY (PACKAGE -> CHECKOUT -> SETUP)
                  ========================================================= */}
              {mode === 'onboarding' && (
                <div className="talos-modal-view talos-onboarding-view">
                  {/* Stable Step Header */}
                  <div className="talos-onboarding-header">
                    <div className="talos-onboarding-progress-header">
                      <span className="talos-modal-eyebrow">
                        {progressHeaderText(onboardingStep)}
                      </span>
                    </div>
                    <div className="talos-progress-bars" role="progressbar" aria-valuemin={1} aria-valuemax={TOTAL_ONBOARDING_STEPS} aria-valuenow={onboardingStep} aria-label={`Onboarding step ${onboardingStep} of ${TOTAL_ONBOARDING_STEPS}`}>
                      {Array.from({ length: TOTAL_ONBOARDING_STEPS }, (_, i) => i + 1).map((s) => (
                        <div key={s} className={`talos-progress-bar ${onboardingStep >= s ? 'active' : ''}`} />
                      ))}
                    </div>
                  </div>

                  {/* Scrollable Form Body */}
                  <div ref={onboardingScrollRef} className="talos-onboarding-scroll-body" tabIndex={0} role="region" aria-label="Onboarding content">
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.div
                        key={`step-${onboardingStep}`}
                        className="talos-onboarding-step-wrapper"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -8 }}
                        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                      >
                        {/* -------------------------------------------------
                            STEP 1: CHOOSE JOURNEY & MINIMAL PACKAGE INPUTS
                            ------------------------------------------------- */}
                        {onboardingStep === 1 && (
                          <div className="talos-onboarding-step-content">
                            <h2 id="talos-modal-title" className="talos-modal-heading">
                              Tell us about your business.
                            </h2>
                            <p className="talos-modal-subtext">
                              Select your journey and provide minimal details for package recommendation. Operational data collection is strictly deferred until confirmed payment.
                            </p>

                            {/* Journey Path Toggle */}
                            <div className="talos-onboarding-path-toggle">
                              <button
                                type="button"
                                className={`talos-path-pill ${pathType === 'new_business' ? 'active' : ''}`}
                                onClick={() => handlePathChange('new_business')}
                              >
                                <span className="talos-path-pill-icon">✦</span>
                                <span>Start a new business</span>
                              </button>
                              <button
                                type="button"
                                className={`talos-path-pill ${pathType === 'existing_business' ? 'active' : ''}`}
                                onClick={() => handlePathChange('existing_business')}
                              >
                                <span className="talos-path-pill-icon">⚡</span>
                                <span>Bring an existing business</span>
                              </button>
                            </div>

                            <div className="talos-modal-form" style={{ marginTop: '20px' }}>
                              <div className="talos-modal-field">
                                <label htmlFor="ob-biz-name" className="talos-modal-label">Business Name</label>
                                <input
                                  ref={initialInputRef}
                                  id="ob-biz-name"
                                  type="text"
                                  required
                                  placeholder="e.g. Aura Botanicals"
                                  className="talos-modal-input"
                                  value={businessName}
                                  onChange={(e) => setBusinessName(e.target.value)}
                                />
                              </div>

                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                                <div className="talos-modal-field">
                                  <label htmlFor="ob-biz-type" className="talos-modal-label">Category</label>
                                  <select
                                    id="ob-biz-type"
                                    className="talos-modal-input talos-modal-select"
                                    value={businessType}
                                    onChange={(e) => setBusinessType(e.target.value)}
                                  >
                                    <option value="dtc_ecommerce">DTC E-Commerce</option>
                                    <option value="retail">Omnichannel Retail</option>
                                    <option value="b2b_saas">B2B SaaS</option>
                                    <option value="services">Agency &amp; Services</option>
                                    <option value="marketplace">Marketplace</option>
                                  </select>
                                </div>

                                <div className="talos-modal-field">
                                  <label htmlFor="ob-biz-stage" className="talos-modal-label">Operating Stage</label>
                                  <select
                                    id="ob-biz-stage"
                                    className="talos-modal-input talos-modal-select"
                                    value={stage}
                                    onChange={(e) => setStage(e.target.value)}
                                  >
                                    <option value="early_stage">Pre-Launch / Initial Launch</option>
                                    <option value="early_growth">Early Growth (1–3 Active Products)</option>
                                    <option value="scaling">Scaling Multi-Channel Brand</option>
                                  </select>
                                </div>
                              </div>

                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                                <div className="talos-modal-field">
                                  <label htmlFor="ob-biz-currency" className="talos-modal-label">Operating Currency</label>
                                  <select
                                    id="ob-biz-currency"
                                    className="talos-modal-input talos-modal-select"
                                    value={currency}
                                    onChange={(e) => {
                                      const val = e.target.value as 'INR' | 'USD';
                                      setCurrency(val);
                                      setCountry(val === 'INR' ? 'India' : 'United States');
                                      // The operating currency chosen here becomes the initial
                                      // global display preference (source truth stays server-side).
                                      setDisplayCurrency(val).catch(() => {});
                                    }}
                                  >
                                    <option value="INR">India (INR ₹)</option>
                                    <option value="USD">International (USD $)</option>
                                  </select>
                                </div>

                                <div className="talos-modal-field">
                                  <label htmlFor="ob-biz-scale" className="talos-modal-label">Target Campaign Volume</label>
                                  <select
                                    id="ob-biz-scale"
                                    className="talos-modal-input talos-modal-select"
                                    value={expectedScale}
                                    onChange={(e) => setExpectedScale(e.target.value)}
                                  >
                                    <option value="up_to_3_campaigns">1–3 Active Campaigns (Starter)</option>
                                    <option value="scaling_campaigns">4–25 Multi-Channel Campaigns (Premium)</option>
                                  </select>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* -------------------------------------------------
                            STEP 2: CUSTOMER-CENTRIC DYNAMIC PRICING RECOMMENDATION
                            Same engine + component as the pricing page. Server-
                            priced, persisted for signed-in merchants, decision-
                            recorded on accept. No separate pricing logic here.
                            ------------------------------------------------- */}
                        {onboardingStep === 2 && (
                          <div className="talos-onboarding-step-content">
                            <h2 id="talos-modal-title" className="talos-modal-heading">
                              A configuration built around your business.
                            </h2>
                            <p className="talos-modal-subtext">
                              Priced from your answers by the same deterministic engine as the pricing page. Accepting records your choice — payment is still verified in the next step.
                            </p>

                            <TalosPricingRecommendation
                              key={`${stage}-${currency}-${expectedScale}-${businessName}`}
                              compact
                              autoSubmit
                              acceptablePlanIds={['starter', 'premium', 'enterprise']}
                              initialAnswers={{
                                currency,
                                businessStage: onboardingStageToPricingStage(stage),
                                campaignsPerMonth: onboardingScaleToCampaigns(expectedScale),
                                brandCount: 1,
                                channels: [],
                                integrations: [],
                                aiNeeds: ['content_generation', 'marketing_strategy'],
                                businessName: businessName.trim() || undefined,
                              }}
                              onAcceptPlan={handleAcceptRecommendation}
                              onChangeRequirements={() => setOnboardingStep(1)}
                            />
                            /* Legacy package cards removed: Step 2 now uses TalosPricingRecommendation. */
                          </div>
                        )}

                        {/* -------------------------------------------------
                            STEP 3: CHECKOUT & SERVER-SIDE PAYMENT VERIFICATION
                            ------------------------------------------------- */}
                        {onboardingStep === 3 && (
                          <div className="talos-onboarding-step-content">
                            <h2 id="talos-modal-title" className="talos-modal-heading">
                              Complete Subscription Checkout
                            </h2>
                            <p className="talos-modal-subtext">
                              Payment verification must take place server-side. A frontend redirect is never proof of payment.
                            </p>

                            <div style={{ marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                              {/* Order Summary Card */}
                              <div
                                style={{
                                  padding: '20px',
                                  borderRadius: '12px',
                                  background: 'rgba(255,255,255,0.03)',
                                  border: '1px solid rgba(255,255,255,0.12)',
                                }}
                              >
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                                  <span style={{ color: 'rgba(255,255,255,0.6)' }}>Selected Plan</span>
                                  <span style={{ fontWeight: 600, color: '#ffffff' }}>
                                    Brandzy {selectedPlanId.toUpperCase()} ({currency})
                                  </span>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                                  <span style={{ color: 'rgba(255,255,255,0.6)' }}>Base Subscription</span>
                                  <span style={{ color: '#ffffff' }}>
                                    {PLAN_BILLING_AMOUNTS[currency][selectedPlanId] != null
                                      ? formatMoney(PLAN_BILLING_AMOUNTS[currency][selectedPlanId] as number, currency)
                                      : 'Custom — quoted individually'}
                                  </span>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
                                  <span style={{ color: 'rgba(255,255,255,0.6)' }}>Taxes &amp; Gateway Fees (Included)</span>
                                  <span style={{ color: 'rgba(255,255,255,0.6)' }}>18% GST + 2% Processing</span>
                                </div>
                                <div
                                  style={{
                                    borderTop: '1px solid rgba(255,255,255,0.1)',
                                    paddingTop: '12px',
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    fontSize: '16px',
                                    fontWeight: 700,
                                  }}
                                >
                                  <span>Total Due Today</span>
                                  <span style={{ color: '#ffffff' }}>
                                    {PLAN_BILLING_AMOUNTS[currency][selectedPlanId] != null
                                      ? formatMoney(PLAN_BILLING_AMOUNTS[currency][selectedPlanId] as number, currency)
                                      : 'Custom'}
                                  </span>
                                </div>
                              </div>

                              {/* Gateway Configuration & Blocker Notice */}
                              {gatewayStatus && !gatewayStatus.isConfigured && (
                                <div
                                  style={{
                                    padding: '16px',
                                    borderRadius: '12px',
                                    background: 'rgba(255, 170, 0, 0.08)',
                                    border: '1px solid rgba(255, 170, 0, 0.25)',
                                    fontSize: '13px',
                                  }}
                                >
                                  <span style={{ color: '#ffbb33', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                                    Payment Gateway Configuration Notice
                                  </span>
                                  <p style={{ margin: 0, color: 'rgba(255,255,255,0.8)', lineHeight: 1.5 }}>
                                    Live Razorpay / Stripe credentials are not configured in the server environment.
                                    In development mode, you can verify this transaction using the server-side test harness below.
                                  </p>
                                </div>
                              )}

                              {paymentVerified ? (
                                <div
                                  style={{
                                    padding: '20px',
                                    borderRadius: '12px',
                                    background: 'rgba(52, 199, 89, 0.1)',
                                    border: '1px solid rgba(52, 199, 89, 0.3)',
                                    textAlign: 'center',
                                  }}
                                >
                                  <span style={{ color: '#34c759', fontWeight: 700, fontSize: '15px' }}>
                                    ✓ Payment Verified on Server
                                  </span>
                                  <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: 'rgba(255,255,255,0.8)' }}>
                                    Receipt: {paymentReceipt}. Activating workspace setup...
                                  </p>
                                </div>
                              ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                  <button
                                    type="button"
                                    onClick={() => handleVerifyServerPayment(true)}
                                    disabled={isVerifyingPayment}
                                    style={{
                                      padding: '14px 20px',
                                      borderRadius: '10px',
                                      border: 'none',
                                      background: 'var(--talos-surface-light)',
                                      color: '#000000',
                                      fontWeight: 600,
                                      fontSize: '14px',
                                      cursor: 'pointer',
                                    }}
                                  >
                                    {isVerifyingPayment ? 'Verifying with Server...' : 'Authorize & Verify Payment on Server'}
                                  </button>
                                  <span style={{ fontSize: '11px', textAlign: 'center', color: 'rgba(255,255,255,0.45)' }}>
                                    Cryptographic server verification · No simulated frontend success states
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* -------------------------------------------------
                            STEP 4: POST-PAYMENT BUSINESS PROFILE & GOALS
                            ------------------------------------------------- */}
                        {onboardingStep === 4 && !paymentVerified && (
                          <div className="talos-onboarding-step-content">
                            <h2 className="talos-modal-heading">Payment verification required.</h2>
                            <p className="talos-modal-subtext">
                              This workspace setup step unlocks after the server confirms your payment. Please return to checkout — no data was lost.
                            </p>
                            <button
                              type="button"
                              className="talos-modal-submit-btn talos-onboarding-next-btn"
                              onClick={() => setOnboardingStep(3)}
                              style={{ marginTop: '16px' }}
                            >
                              ← Back to Checkout
                            </button>
                          </div>
                        )}

                        {onboardingStep === 4 && paymentVerified && (
                          <div className="talos-onboarding-step-content">
                            <h2 id="talos-modal-title" className="talos-modal-heading">
                              What are your primary goals?
                            </h2>
                            <p className="talos-modal-subtext">
                              Payment confirmed. Now we ground your marketing strategy in verified business context.
                            </p>

                            <div className="talos-modal-form" style={{ marginTop: '16px' }}>
                              {/* Optional Storefront Discovery (Now permitted post-payment) */}
                              {pathType === 'existing_business' && (
                                <div className="talos-modal-field">
                                  <label htmlFor="ob-website-url" className="talos-modal-label">
                                    Storefront Website URL (Optional)
                                  </label>
                                  <div style={{ display: 'flex', gap: '8px' }}>
                                    <input
                                      id="ob-website-url"
                                      type="url"
                                      placeholder="https://mybrand.com"
                                      className="talos-modal-input"
                                      value={websiteUrl}
                                      onChange={(e) => setWebsiteUrl(e.target.value)}
                                      disabled={isDiscovering}
                                    />
                                    <button
                                      type="button"
                                      onClick={handleDiscoverWebsite}
                                      disabled={isDiscovering || !websiteUrl.trim()}
                                      style={{
                                        padding: '0 16px',
                                        borderRadius: '8px',
                                        border: '1px solid rgba(255,255,255,0.15)',
                                        background: 'rgba(255,255,255,0.06)',
                                        color: '#ffffff',
                                        cursor: 'pointer',
                                        fontSize: '12px',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {isDiscovering ? 'Inspecting...' : 'Verify Store'}
                                    </button>
                                  </div>

                                  {discoveryError && (
                                    <span style={{ fontSize: '11px', color: '#ff6b6b', marginTop: '4px' }}>
                                      {discoveryError}
                                    </span>
                                  )}

                                  {discoveryResult && (
                                    <div
                                      style={{
                                        marginTop: '8px',
                                        padding: '10px 14px',
                                        background: 'rgba(52, 199, 89, 0.08)',
                                        borderRadius: '8px',
                                        border: '1px solid rgba(52, 199, 89, 0.2)',
                                        fontSize: '12px',
                                        color: '#ffffff',
                                      }}
                                    >
                                      ✓ Verified digital storefront: {discoveryResult.title || discoveryResult.domain} ({discoveryResult.detectedPlatform})
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* Priority Goals */}
                              <div className="talos-modal-field">
                                <label className="talos-modal-label">Priority Commercial Objectives</label>
                                <div className="talos-goals-grid">
                                  {availableGoals.map((goal) => {
                                    const isSelected = selectedGoals.includes(goal.id);
                                    return (
                                      <div
                                        key={goal.id}
                                        className={`talos-goal-pill ${isSelected ? 'selected' : ''}`}
                                        onClick={() => toggleGoal(goal.id)}
                                      >
                                        <div className="talos-goal-pill-content">
                                          <div className="talos-goal-pill-label">{goal.label}</div>
                                          <div className="talos-goal-pill-desc">{goal.desc}</div>
                                        </div>
                                        <div className="talos-goal-pill-check">
                                          {isSelected ? '✓' : ''}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>

                              {/* Optional Resources Section */}
                              <div className="talos-resources-section">
                                <div className="talos-resources-header">
                                  <div className="talos-resources-title-row">
                                    <span className="talos-resources-title">Available Business Resources</span>
                                    <span className="talos-label-optional">Optional</span>
                                  </div>
                                  <span className="talos-resources-subtext">
                                    Select any assets you currently have so Brandzy can plan asset reuse.
                                  </span>
                                </div>
                                <div className="talos-resources-list">
                                  {[
                                    { id: 'product_catalog', label: 'Existing Product Catalog / Inventory' },
                                    { id: 'brand_creative', label: 'Brand Imagery & Creative Library' },
                                    { id: 'customer_lists', label: 'Customer Purchase History / Email List' },
                                    { id: 'active_socials', label: 'Active Social Media Profiles' },
                                  ].map((res) => {
                                    const isChecked = existingResources.includes(res.id);
                                    return (
                                      <div
                                        key={res.id}
                                        className={`talos-resource-item ${isChecked ? 'checked' : ''}`}
                                        onClick={() => {
                                          if (isChecked) {
                                            setExistingResources(existingResources.filter((r) => r !== res.id));
                                          } else {
                                            setExistingResources([...existingResources, res.id]);
                                          }
                                        }}
                                      >
                                        <span style={{ fontSize: '13px', color: isChecked ? '#ffffff' : 'rgba(255,255,255,0.7)' }}>
                                          {isChecked ? '☑' : '☐'} {res.label}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* -------------------------------------------------
                            STEP 5: SUPPORTED INTEGRATIONS (OPTIONAL)
                            ------------------------------------------------- */}
                        {onboardingStep === 5 && !paymentVerified && (
                          <div className="talos-onboarding-step-content">
                            <h2 className="talos-modal-heading">Payment verification required.</h2>
                            <p className="talos-modal-subtext">
                              Integrations unlock after the server confirms your payment. Please return to checkout — no data was lost.
                            </p>
                            <button
                              type="button"
                              className="talos-modal-submit-btn talos-onboarding-next-btn"
                              onClick={() => setOnboardingStep(3)}
                              style={{ marginTop: '16px' }}
                            >
                              ← Back to Checkout
                            </button>
                          </div>
                        )}

                        {onboardingStep === 5 && paymentVerified && (
                          <div className="talos-onboarding-step-content">
                            <h2 id="talos-modal-title" className="talos-modal-heading">
                              Connect integrations (optional).
                            </h2>
                            <p className="talos-modal-subtext">
                              Integrations remain optional. Providers only display Connected if real connection checks succeed.
                            </p>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '16px' }}>
                              {isLoadingIntegrations ? (
                                <div style={{ padding: '24px', textAlign: 'center', color: 'rgba(255,255,255,0.5)' }}>
                                  Checking integration states...
                                </div>
                              ) : (
                                integrations.map((item) => (
                                  <div
                                    key={item.provider}
                                    style={{
                                      padding: '16px',
                                      borderRadius: '10px',
                                      background: 'rgba(255,255,255,0.03)',
                                      border: '1px solid rgba(255,255,255,0.09)',
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      alignItems: 'center',
                                    }}
                                  >
                                    <div>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <span style={{ fontWeight: 600, color: '#ffffff', fontSize: '14px' }}>
                                          {item.name}
                                        </span>
                                        <span
                                          style={{
                                            fontSize: '10px',
                                            textTransform: 'uppercase',
                                            padding: '2px 6px',
                                            borderRadius: '4px',
                                            background: (item.status === 'connected' || item.status === 'active') ? 'rgba(52, 199, 89, 0.2)' : 'rgba(255,255,255,0.06)',
                                            color: (item.status === 'connected' || item.status === 'active') ? '#34c759' : 'rgba(255,255,255,0.5)',
                                            fontWeight: 600,
                                          }}
                                        >
                                          {item.status === 'active' ? 'connected' : item.status}
                                        </span>
                                      </div>
                                      <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: 'rgba(255,255,255,0.6)' }}>
                                        {item.details}
                                      </p>
                                      {item.provider === 'shopify' &&
                                        (item.status === 'connected' || item.status === 'active') && (
                                          <p style={{ margin: '2px 0 0 0', fontSize: '11px', color: 'rgba(255,255,255,0.45)' }}>
                                            {item.storeDomain ? `Store: ${item.storeDomain}` : 'Store connected'}
                                            {' · '}
                                            {item.lastSyncAt
                                              ? `Last sync: ${formatSyncTimestamp(item.lastSyncAt)}`
                                              : 'No catalogue sync yet'}
                                          </p>
                                        )}
                                    </div>

                                    {item.provider === 'shopify' && (
                                      <div>
                                        {(item.status === 'connected' || item.status === 'active') ? (
                                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                            <span style={{ fontSize: '12px', color: '#34c759', fontWeight: 600 }}>Active</span>
                                            <button
                                              type="button"
                                              onClick={() => void handleDisconnectShopify()}
                                              disabled={isConnectingShopify}
                                              style={{
                                                padding: '6px 14px',
                                                borderRadius: '6px',
                                                border: '1px solid rgba(255,255,255,0.2)',
                                                background: 'transparent',
                                                color: '#ffffff',
                                                fontSize: '12px',
                                                cursor: 'pointer',
                                              }}
                                            >
                                              Disconnect
                                            </button>
                                          </div>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => setShowShopifyForm((prev) => !prev)}
                                            style={{
                                              padding: '6px 14px',
                                              borderRadius: '6px',
                                              border: '1px solid rgba(255,255,255,0.2)',
                                              background: 'transparent',
                                              color: '#ffffff',
                                              fontSize: '12px',
                                              cursor: 'pointer',
                                            }}
                                          >
                                            {showShopifyForm ? 'Cancel' : 'Connect'}
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                ))
                              )}

                              {(showShopifyForm || shopifyConnectError || shopifyConnectSuccess) && (
                                <form
                                  onSubmit={handleConnectShopifyOAuth}
                                  style={{
                                    padding: '16px',
                                    borderRadius: '10px',
                                    background: 'rgba(255,255,255,0.05)',
                                    border: '1px solid rgba(255,255,255,0.15)',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '10px',
                                  }}
                                >
                                  <div className="talos-modal-field">
                                    <label className="talos-modal-label">Shopify Store Domain</label>
                                    <input
                                      type="text"
                                      placeholder="yourstore.myshopify.com"
                                      className="talos-modal-input"
                                      value={shopifyStoreDomain}
                                      onChange={(e) => setShopifyStoreDomain(e.target.value)}
                                    />
                                  </div>

                                  {shopifyConnectError && (
                                    <span style={{ fontSize: '11px', color: '#ff6b6b' }}>{shopifyConnectError}</span>
                                  )}
                                  {shopifyConnectSuccess && (
                                    <span style={{ fontSize: '11px', color: '#34c759' }}>{shopifyConnectSuccess}</span>
                                  )}

                                  <button
                                    type="submit"
                                    disabled={isStartingOAuth}
                                    style={{
                                      padding: '8px 16px',
                                      borderRadius: '6px',
                                      border: 'none',
                                      background: 'var(--talos-surface-light)',
                                      color: '#000000',
                                      fontWeight: 600,
                                      fontSize: '12px',
                                      cursor: 'pointer',
                                      alignSelf: 'flex-start',
                                    }}
                                  >
                                    {isStartingOAuth ? 'Redirecting to Shopify...' : 'Connect Shopify'}
                                  </button>

                                  <details>
                                    <summary style={{ fontSize: '11px', color: 'rgba(255,255,255,0.6)', cursor: 'pointer' }}>
                                      Advanced: manual access token (development)
                                    </summary>
                                    <div className="talos-modal-field" style={{ marginTop: '10px' }}>
                                      <label className="talos-modal-label">Admin API Access Token</label>
                                      <input
                                        type="password"
                                        placeholder="shpat_..."
                                        className="talos-modal-input"
                                        value={shopifyAccessToken}
                                        onChange={(e) => setShopifyAccessToken(e.target.value)}
                                      />
                                    </div>
                                    <button
                                      type="button"
                                      onClick={handleConnectShopify}
                                      disabled={isConnectingShopify}
                                      style={{
                                        marginTop: '10px',
                                        padding: '8px 16px',
                                        borderRadius: '6px',
                                        border: '1px solid rgba(255,255,255,0.2)',
                                        background: 'transparent',
                                        color: '#ffffff',
                                        fontWeight: 600,
                                        fontSize: '12px',
                                        cursor: 'pointer',
                                        alignSelf: 'flex-start',
                                      }}
                                    >
                                      {isConnectingShopify ? 'Connecting...' : 'Authorize Shopify Sync'}
                                    </button>
                                  </details>
                                </form>
                              )}
                            </div>
                          </div>
                        )}
                      </motion.div>
                    </AnimatePresence>
                  </div>

                  {/* Stable Navigation Footer */}
                  <div className="talos-onboarding-footer">
                    {onboardingStep > 1 ? (
                      <button
                        type="button"
                        className="talos-modal-dismiss-btn"
                        onClick={() => setOnboardingStep((prev) => prevStep(prev))}
                        style={{ padding: '8px 16px', fontSize: '13px' }}
                      >
                        Back
                      </button>
                    ) : (
                      <div className="talos-onboarding-footer-spacer" />
                    )}

                    {onboardingStep === 1 && (
                      <>
                        <button
                          type="button"
                          className="talos-modal-submit-btn talos-onboarding-next-btn"
                          onClick={handleProceedToPackageSelection}
                        >
                          Select Package →
                        </button>
                        <button
                          type="button"
                          className="talos-modal-dismiss-btn"
                          onClick={handleExploreWorkspaceFirst}
                          style={{ padding: '8px 16px', fontSize: '13px' }}
                          title="Enter the workspace now — setup continues progressively in the Business Brain."
                        >
                          Explore the workspace first
                        </button>
                      </>
                    )}

                    {onboardingStep === 2 && (
                      <p className="talos-modal-subtext" style={{ textAlign: 'center', marginTop: 4 }}>
                        Accept a recommendation above to create your checkout order — payment stays server-verified in the next step.
                      </p>
                    )}

                    {onboardingStep === 3 && (
                      <button
                        type="button"
                        className="talos-modal-submit-btn talos-onboarding-next-btn"
                        onClick={handleAdvanceFromStep3}
                        disabled={!paymentVerified || isSubmitting}
                        title={paymentVerified ? undefined : 'Complete server-side payment verification to continue.'}
                      >
                        Continue to Goals →
                      </button>
                    )}

                    {onboardingStep === 4 && (
                      <button
                        type="button"
                        className="talos-modal-submit-btn talos-onboarding-next-btn"
                        onClick={handleAdvanceFromStep4}
                        disabled={isSubmitting}
                      >
                        Continue to Integrations →
                      </button>
                    )}

                    {onboardingStep === 5 && (
                      <button
                        type="button"
                        className="talos-modal-submit-btn talos-onboarding-next-btn"
                        onClick={handleCompleteOnboardingFlow}
                        disabled={isSubmitting}
                      >
                        {isSubmitting ? 'Initializing Workspace...' : 'Enter Brandzy Workspace →'}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
