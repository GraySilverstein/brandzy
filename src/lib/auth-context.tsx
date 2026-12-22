import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  sendPasswordResetEmail,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { auth, isFirebaseConfigured } from './firebase';
import { apiClient } from './api';
import { identifyUser, resetAnalytics, trackEvent } from './analytics';

export interface TalosUser {
  id: string;
  email: string;
  fullName: string;
  organizationId?: string;
  organizationName?: string;
  role?: string;
  provider: 'firebase' | 'native';
}

export interface OrganizationInfo {
  id: string;
  name: string;
  role: string;
}

export interface OnboardingPayload {
  pathType?: 'new_business' | 'existing_business';
  businessName: string;
  businessType: string;
  businessModel?: string;
  stage?: string;
  websiteUrl?: string;
  country?: string;
  currency?: string;
  monthlyBudget?: number;
  goals: string[];
  existingResources?: string[];
  connectedIntegrations?: {
    shopify?: boolean;
    metaAds?: boolean;
    googleAnalytics?: boolean;
  };
  discoveredMetadata?: Record<string, any>;
  triggerInitialAnalysis?: boolean;
}

export interface SavedOnboardingState {
  completed: boolean;
  organizationId: string | null;
  organizationName?: string;
  role?: string;
  profile?: {
    businessName?: string;
    businessType?: string;
    pathType?: 'new_business' | 'existing_business';
    stage?: string;
    currency?: string;
    businessModel?: string;
    monthlyBudget?: string | number;
    websiteUrl?: string;
    country?: string;
    goals?: string[];
    existingResources?: string[];
  };
}

interface AuthContextType {
  currentUser: TalosUser | null;
  firebaseUser: User | null;
  activeOrganization: OrganizationInfo | null;
  loading: boolean;
  isFirebaseReady: boolean;
  onboardingCompleted: boolean;
  savedOnboardingState: SavedOnboardingState | null;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, fullName: string, organizationName?: string) => Promise<void>;
  signOut: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<{ deliveryConfigured: boolean }>;
  getIdToken: () => Promise<string | null>;
  completeOnboarding: (data: OnboardingPayload) => Promise<any>;
  checkOnboardingStatus: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextType>({
  currentUser: null,
  firebaseUser: null,
  activeOrganization: null,
  loading: true,
  isFirebaseReady: false,
  onboardingCompleted: false,
  savedOnboardingState: null,
  signIn: async () => {},
  signUp: async () => {},
  signOut: async () => {},
  sendPasswordReset: async () => ({ deliveryConfigured: false }),
  getIdToken: async () => null,
  completeOnboarding: async () => {},
  checkOnboardingStatus: async () => false,
});

export const useAuth = () => useContext(AuthContext);

function mapFirebaseError(err: any): string {
  if (err?.code === 'FIREBASE_AUTH_UNAVAILABLE' || err?.message?.includes('FIREBASE_AUTH_UNAVAILABLE')) {
    return 'The backend server is not currently configured with Firebase Admin credentials. Please log in with standard credentials or configure Firebase Admin service account keys in .env.';
  }
  if (err?.code === 'INVALID_FIREBASE_TOKEN' || err?.message?.includes('INVALID_FIREBASE_TOKEN')) {
    return 'Firebase identity token could not be verified by the server. Please sign in again.';
  }
  if (err?.code === 'ACCOUNT_PROVIDER_CONFLICT') {
    return 'An account with this email address is already registered under a different identity provider.';
  }

  const code = err?.code || '';
  switch (code) {
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Please log in instead.';
    case 'auth/invalid-email':
      return 'Please enter a valid work email address.';
    case 'auth/weak-password':
      return 'Password must be at least 8 characters long and contain secure characters.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Invalid email or password. Please verify your credentials.';
    case 'auth/user-disabled':
      return 'This operator account has been deactivated.';
    case 'auth/too-many-requests':
      return 'Access temporarily suspended due to consecutive failed attempts. Please try again shortly.';
    case 'auth/network-request-failed':
      return 'Network communication failure. Please verify your internet connection.';
    case 'auth/operation-not-allowed':
    case 'auth/admin-restricted-operation':
      // The identity provider is not enabled for this Firebase project. The raw
      // provider string is not useful to an owner and names our internals, so
      // the surface stays plain and points at the only action that helps.
      return 'Email and password sign-in is not available right now. Please contact support.';
    default:
      return err?.message || 'Authentication failed. Please verify your credentials.';
  }
}

/**
 * Establishes a Brandzy cookie session from a Firebase ID token.
 * The Firebase token is verified server-side; the browser keeps only the
 * HttpOnly Brandzy session cookie afterwards — never the Firebase token.
 * Returns the exchange payload, or null when the backend has no Admin SDK
 * (caller falls back to direct Bearer verification).
 */
async function exchangeFirebaseIdToken(idToken: string): Promise<{
  user: { id: string; email: string; fullName: string };
  organization: OrganizationInfo;
} | null> {
  try {
    const result = await apiClient<{
      user: { id: string; email: string; fullName: string };
      organization: OrganizationInfo;
    }>('/api/auth/firebase/exchange', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    });
    return result;
  } catch (err: any) {
    if (err?.code === 'FIREBASE_AUTH_UNAVAILABLE') return null;
    throw err;
  }
}

async function ensureCsrfCookie(): Promise<void> {
  try {
    await apiClient('/api/auth/csrf');
  } catch {
    // Anonymous CSRF mint is best-effort; login sets it anyway.
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<TalosUser | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [activeOrganization, setActiveOrganization] = useState<OrganizationInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [onboardingCompleted, setOnboardingCompleted] = useState<boolean>(false);
  const [savedOnboardingState, setSavedOnboardingState] = useState<SavedOnboardingState | null>(null);
  const isFirebaseReady = isFirebaseConfigured();

  const checkOnboardingStatus = useCallback(async (): Promise<boolean> => {
    try {
      const res = await apiClient<{
        completed: boolean;
        organizationId: string | null;
        organizationName?: string;
        role?: string;
        profile?: any;
      }>('/api/onboarding/status');

      const isDone = Boolean(res?.completed);
      setOnboardingCompleted(isDone);
      setSavedOnboardingState(res);

      if (res?.organizationId) {
        const org: OrganizationInfo = {
          id: res.organizationId,
          name: res.organizationName || 'My Business',
          role: res.role || 'owner',
        };
        setActiveOrganization(org);
        if (typeof window !== 'undefined') {
          localStorage.setItem('brandzy_active_org_id', res.organizationId);
        }
      }
      return isDone;
    } catch {
      return false;
    }
  }, []);

  // Keep product analytics linked to the signed-in user (stable internal id
  // + tenant group). PostHog ignores repeat identical identifies, so this is
  // safe across restores and StrictMode re-effects; it never sends email.
  useEffect(() => {
    if (currentUser) {
      identifyUser(currentUser.id, activeOrganization?.id ?? currentUser.organizationId);
    }
  }, [currentUser, activeOrganization]);

  // Restore session on mount — cookie-based. No bearer token is read.
  useEffect(() => {
    let isMounted = true;

    const restoreSession = async () => {
      await ensureCsrfCookie();
      // 1. If Firebase Auth is configured and available
      if (isFirebaseReady && auth) {
        const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
          if (!isMounted) return;
          setFirebaseUser(fbUser);
          if (fbUser) {
            try {
              const idToken = await fbUser.getIdToken();
              // Prefer the cookie exchange; fall back to direct verification
              // when the backend has no Admin SDK.
              const exchanged = await exchangeFirebaseIdToken(idToken).catch(() => null);
              if (exchanged && isMounted) {
                const userObj: TalosUser = {
                  id: exchanged.user.id,
                  email: exchanged.user.email || fbUser.email || '',
                  fullName: exchanged.user.fullName || fbUser.displayName || fbUser.email?.split('@')[0] || 'Brandzy Operator',
                  organizationId: exchanged.organization?.id,
                  organizationName: exchanged.organization?.name,
                  role: exchanged.organization?.role,
                  provider: 'firebase',
                };
                setCurrentUser(userObj);
                if (exchanged.organization) {
                  setActiveOrganization(exchanged.organization);
                  if (typeof window !== 'undefined') {
                    localStorage.setItem('brandzy_active_org_id', exchanged.organization.id);
                  }
                }
                await checkOnboardingStatus();
              } else {
                // Direct Bearer verification (backend without Admin SDK cannot
                // mint a cookie session; session stays Firebase-header based).
                const profileRes = await apiClient<{
                  user: any;
                  currentOrganization?: OrganizationInfo;
                  currentRole?: string;
                }>('/api/auth/me', { token: idToken });

                if (isMounted) {
                  const userObj: TalosUser = {
                    id: fbUser.uid,
                    email: fbUser.email || '',
                    fullName: fbUser.displayName || profileRes?.user?.fullName || fbUser.email?.split('@')[0] || 'Brandzy Operator',
                    organizationId: profileRes?.currentOrganization?.id,
                    organizationName: profileRes?.currentOrganization?.name,
                    role: profileRes?.currentRole,
                    provider: 'firebase',
                  };
                  setCurrentUser(userObj);

                  if (profileRes?.currentOrganization) {
                    setActiveOrganization(profileRes.currentOrganization);
                    if (typeof window !== 'undefined') {
                      localStorage.setItem('brandzy_active_org_id', profileRes.currentOrganization.id);
                    }
                  }

                  await checkOnboardingStatus();
                }
              }
            } catch (err) {
              console.warn('[Brandzy Auth] Firebase session restoration warning:', err);
            }
          } else {
            // Check fallback native cookie session
            await checkNativeSession();
          }
          if (isMounted) setLoading(false);
        });
        return unsubscribe;
      } else {
        // 2. Native cookie session restoration
        await checkNativeSession();
        if (isMounted) setLoading(false);
      }
    };

    const checkNativeSession = async () => {
      try {
        const res = await apiClient<{
          user: any;
          currentOrganization?: OrganizationInfo;
          currentRole?: string;
        }>('/api/auth/me');

        if (res?.user && isMounted) {
          const userObj: TalosUser = {
            id: res.user.id || res.user.userId,
            email: res.user.email,
            fullName: res.user.fullName || res.user.email.split('@')[0],
            organizationId: res.currentOrganization?.id,
            organizationName: res.currentOrganization?.name,
            role: res.currentRole,
            provider: 'native',
          };
          setCurrentUser(userObj);

          if (res.currentOrganization) {
            setActiveOrganization(res.currentOrganization);
            if (typeof window !== 'undefined') {
              localStorage.setItem('brandzy_active_org_id', res.currentOrganization.id);
            }
          }

          await checkOnboardingStatus();
        }
      } catch {
        // Session expired or revoked — server cleared the cookie.
        if (typeof window !== 'undefined') {
          localStorage.removeItem('brandzy_active_org_id');
          localStorage.removeItem('brandzy_user');
        }
        if (isMounted) {
          setCurrentUser(null);
          setActiveOrganization(null);
        }
      }
    };

    restoreSession();

    return () => {
      isMounted = false;
    };
  }, [isFirebaseReady, checkOnboardingStatus]);

  const signIn = async (email: string, password: string) => {
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      throw new Error('Please enter both email and password.');
    }

    // A. If Firebase Auth is configured, use Firebase client SDK
    if (isFirebaseReady && auth) {
      try {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
        const idToken = await cred.user.getIdToken();

        setFirebaseUser(cred.user);

        // Establish the Brandzy cookie session server-side.
        const exchanged = await exchangeFirebaseIdToken(idToken).catch(() => null);
        let meRes: { user: any; currentOrganization?: OrganizationInfo; currentRole?: string } | null = null;
        if (!exchanged) {
          meRes = await apiClient<{
            user: any;
            currentOrganization?: OrganizationInfo;
            currentRole?: string;
          }>('/api/auth/me', { token: idToken });
        }

        const org = exchanged?.organization ?? meRes?.currentOrganization;
        const userObj: TalosUser = {
          id: cred.user.uid,
          email: cred.user.email || cleanEmail,
          fullName: cred.user.displayName || exchanged?.user?.fullName || meRes?.user?.fullName || cleanEmail.split('@')[0],
          organizationId: org?.id,
          organizationName: org?.name,
          role: (exchanged?.organization as any)?.role ?? meRes?.currentRole,
          provider: 'firebase',
        };
        setCurrentUser(userObj);

        if (org) {
          setActiveOrganization(org as OrganizationInfo);
          if (typeof window !== 'undefined') {
            localStorage.setItem('brandzy_active_org_id', org.id);
          }
        }

        await checkOnboardingStatus();
        trackEvent('user_logged_in', { provider: 'firebase' });
        return;
      } catch (firebaseErr: any) {
        // Any Firebase-side failure falls through to native verification
        // below, which checks the same email against the same Brandzy user
        // records server-side with native bcrypt as the arbiter. This
        // covers a disabled Email/Password provider
        // (auth/operation-not-allowed) as well as Firebase's
        // email-enumeration protection, which collapses several distinct
        // failures into auth/invalid-credential. A wrong password stays a
        // wrong password: native verification rejects it with the same
        // invalid-credentials outcome. The Firebase error is logged for
        // diagnostics but never shown, so users never see raw SDK codes.
        if (typeof console !== 'undefined' && console.debug) {
          console.debug('[brandzy-auth] Firebase sign-in failed, trying native login:', firebaseErr?.code || firebaseErr?.message);
        }
      }
    }

    // B. Native cookie-session authentication (server sets HttpOnly cookies).
    // Reached when Firebase is unconfigured, or when its Email/Password
    // provider is disabled for this project. Identity resolves to the same
    // Brandzy user and organization records — there is one account system,
    // not a separate development login.
    const result = await apiClient<{
      user: { id: string; email: string; fullName: string };
      organization: OrganizationInfo;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: cleanEmail, password }),
    });

    if (result?.user) {
      if (typeof window !== 'undefined') {
        if (result.organization?.id) {
          localStorage.setItem('brandzy_active_org_id', result.organization.id);
        }
        localStorage.setItem('brandzy_user', JSON.stringify({ user: result.user, organization: result.organization }));
      }

      setActiveOrganization(result.organization);

      const userObj: TalosUser = {
        id: result.user.id,
        email: result.user.email,
        fullName: result.user.fullName,
        organizationId: result.organization?.id,
        organizationName: result.organization?.name,
        role: result.organization?.role,
        provider: 'native',
      };
      setCurrentUser(userObj);
      await checkOnboardingStatus();
      trackEvent('user_logged_in', { provider: 'native' });
    }
  };

  const signUp = async (
    email: string,
    password: string,
    fullName: string,
    organizationName?: string
  ) => {
    const cleanEmail = email.trim();
    const cleanName = fullName.trim();
    const orgName = (organizationName || `${cleanName}'s Business`).trim();

    if (!cleanEmail || !password || !cleanName) {
      throw new Error('Please fill in all required fields.');
    }

    if (password.length < 8) {
      throw new Error('Password must be at least 8 characters long.');
    }

    // A. If Firebase Auth is configured
    if (isFirebaseReady && auth) {
      try {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        if (cred.user && cleanName) {
          await updateProfile(cred.user, { displayName: cleanName });
        }
        const idToken = await cred.user.getIdToken();
        // Establish the Brandzy cookie session server-side (best-effort).
        await exchangeFirebaseIdToken(idToken).catch(() => null);

        const userObj: TalosUser = {
          id: cred.user.uid,
          email: cred.user.email || cleanEmail,
          fullName: cleanName,
          provider: 'firebase',
        };
        setCurrentUser(userObj);
        setFirebaseUser(cred.user);
        setOnboardingCompleted(false);
        trackEvent('user_signed_up', { provider: 'firebase' });
        return;
      } catch (err: any) {
        // Same provider-disabled fallback as sign-in: fall through to
        // native registration. Any other Firebase error is terminal.
        if (err?.code !== 'auth/operation-not-allowed' && err?.code !== 'auth/admin-restricted-operation') {
          throw new Error(mapFirebaseError(err));
        }
      }
    }

    // B. Native cookie-session registration (server records terms version).
    const result = await apiClient<{
      user: { id: string; email: string; fullName: string };
      organization: OrganizationInfo;
    }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: cleanEmail,
        password,
        fullName: cleanName,
        organizationName: orgName,
        termsAccepted: true,
        termsVersion: 'v1.0-2026-10-30',
      }),
    });

    if (result?.user) {
      if (typeof window !== 'undefined') {
        if (result.organization?.id) {
          localStorage.setItem('brandzy_active_org_id', result.organization.id);
        }
        localStorage.setItem('brandzy_user', JSON.stringify({ user: result.user, organization: result.organization }));
      }

      setActiveOrganization(result.organization);

      const userObj: TalosUser = {
        id: result.user.id,
        email: result.user.email,
        fullName: result.user.fullName,
        organizationId: result.organization?.id,
        organizationName: result.organization?.name,
        role: result.organization?.role,
        provider: 'native',
      };
      setCurrentUser(userObj);
      setOnboardingCompleted(false);
      trackEvent('user_signed_up', { provider: 'native' });
    }
  };

  const signOut = async () => {
    try {
      if (isFirebaseReady && auth) {
        await firebaseSignOut(auth).catch(() => {});
      }
      await apiClient('/api/auth/logout', { method: 'POST' }).catch(() => {});
    } finally {
      if (typeof window !== 'undefined') {
        localStorage.removeItem('brandzy_active_org_id');
        localStorage.removeItem('brandzy_user');
      }
      // Record the logout against the current identity, then sever the link
      // so the next anonymous session cannot inherit it.
      trackEvent('user_logged_out');
      resetAnalytics();
      setCurrentUser(null);
      setFirebaseUser(null);
      setActiveOrganization(null);
      setOnboardingCompleted(false);
      setSavedOnboardingState(null);
    }
  };

  const sendPasswordReset = async (email: string): Promise<{ deliveryConfigured: boolean }> => {
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      throw new Error('Please enter your registered email address.');
    }

    if (isFirebaseReady && auth) {
      try {
        await sendPasswordResetEmail(auth, cleanEmail);
      } catch (err: any) {
        throw new Error(mapFirebaseError(err));
      }
      // The identity provider owns delivery in this mode.
      return { deliveryConfigured: true };
    }

    // Native provider: the backend mints the single-use token, writes the audit
    // row and queues delivery. It also reports whether this deployment can
    // deliver email at all, so the surface never claims a message was sent when
    // no provider is configured.
    const result = await apiClient<{ success: boolean; deliveryConfigured?: boolean }>(
      '/api/auth/forgot-password',
      { method: 'POST', body: JSON.stringify({ email: cleanEmail }) }
    );
    // Only an explicit `true` from the server counts as deliverable. A missing
    // field must never be read as "configured", or the surface would claim a
    // message is on its way while nothing was sent.
    return { deliveryConfigured: result?.deliveryConfigured === true };
  };

  const completeOnboarding = async (data: OnboardingPayload) => {
    const res = await apiClient<{
      success: boolean;
      organizationId: string;
      businessName: string;
      profileVersion: number;
    }>('/api/onboarding/complete', {
      method: 'POST',
      body: JSON.stringify(data),
    });

    if (res?.success) {
      setOnboardingCompleted(true);
      if (res.organizationId) {
        if (typeof window !== 'undefined') {
          localStorage.setItem('brandzy_active_org_id', res.organizationId);
        }
        setActiveOrganization({
          id: res.organizationId,
          name: res.businessName,
          role: 'owner',
        });
      }
    }
    return res;
  };

  const getIdToken = async (): Promise<string | null> => {
    // Native sessions use HttpOnly cookies — there is no token to return.
    if (firebaseUser) {
      return firebaseUser.getIdToken();
    }
    return null;
  };

  const value: AuthContextType = {
    currentUser,
    firebaseUser,
    activeOrganization,
    loading,
    isFirebaseReady,
    onboardingCompleted,
    savedOnboardingState,
    signIn,
    signUp,
    signOut,
    sendPasswordReset,
    getIdToken,
    completeOnboarding,
    checkOnboardingStatus,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
