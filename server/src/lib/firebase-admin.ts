import {
  initializeApp,
  getApps,
  cert,
  applicationDefault,
  type App,
} from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { config } from '../config.js';

/**
 * Firebase Admin SDK bootstrap.
 *
 * Uses the modular subpath imports from firebase-admin v14 rather than the
 * legacy default export, which is not typed under NodeNext module resolution.
 *
 * Absence of credentials is a supported state: callers must handle `null` and
 * degrade explicitly instead of assuming identity verification is available.
 */

let appInstance: App | null = null;
let firestoreInstance: Firestore | null = null;
let authInstance: Auth | null = null;

/**
 * True for documentation placeholder values (`.env.example` uses
 * `talos-platform-example` / `xxxxx` / `YOUR_*`). Matching is
 * case-insensitive so `TALOS-PLATFORM-EXAMPLE` cannot slip through either.
 * The real project (`talos-login`) contains none of these markers.
 */
export function isPlaceholderCredentialValue(value: string | undefined): boolean {
  if (!value || value.trim().length === 0) return true;
  const lowered = value.toLowerCase();
  return (
    lowered.includes('your_') ||
    lowered.includes('example') ||
    lowered.includes('xxxxx') ||
    lowered.includes('placeholder')
  );
}

/** True when a service-account credential is present and plausibly usable. */
export function isFirebaseAdminConfigured(): boolean {
  if (config.GOOGLE_APPLICATION_CREDENTIALS) {
    return true;
  }

  return Boolean(
    config.FIREBASE_PROJECT_ID &&
      config.FIREBASE_CLIENT_EMAIL &&
      config.FIREBASE_PRIVATE_KEY &&
      !isPlaceholderCredentialValue(config.FIREBASE_PROJECT_ID) &&
      !isPlaceholderCredentialValue(config.FIREBASE_CLIENT_EMAIL)
  );
}

export function getFirebaseAdminApp(): App | null {
  if (appInstance) {
    return appInstance;
  }

  if (!isFirebaseAdminConfigured()) {
    return null;
  }

  try {
    const existing = getApps();
    if (existing.length > 0) {
      appInstance = existing[0];
      return appInstance;
    }

    if (config.FIREBASE_PROJECT_ID && config.FIREBASE_CLIENT_EMAIL && config.FIREBASE_PRIVATE_KEY) {
      // Service-account credentials supplied through environment variables.
      // Escaped newlines must be restored before the key can be parsed.
      const privateKey = config.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n');

      appInstance = initializeApp({
        credential: cert({
          projectId: config.FIREBASE_PROJECT_ID,
          clientEmail: config.FIREBASE_CLIENT_EMAIL,
          privateKey,
        }),
        storageBucket: config.FIREBASE_STORAGE_BUCKET,
      });
    } else {
      // Application Default Credentials (Cloud Run, GCF, local gcloud auth).
      appInstance = initializeApp({
        credential: applicationDefault(),
        projectId: config.FIREBASE_PROJECT_ID,
      });
    }

    return appInstance;
  } catch (error) {
    console.warn('[Brandzy Firebase Admin] Failed to initialize Firebase Admin SDK:', error);
    return null;
  }
}

export function getAdminAuth(): Auth | null {
  if (authInstance) return authInstance;
  const app = getFirebaseAdminApp();
  if (!app) return null;
  authInstance = getAuth(app);
  return authInstance;
}

export function getAdminFirestore(): Firestore | null {
  if (firestoreInstance) return firestoreInstance;
  const app = getFirebaseAdminApp();
  if (!app) return null;
  firestoreInstance = getFirestore(app);
  return firestoreInstance;
}

/**
 * Canonical Firebase project Brandzy operates against. The web client
 * (`VITE_FIREBASE_PROJECT_ID`) and the Admin SDK (`FIREBASE_PROJECT_ID`)
 * must agree; a skew fails closed (Firebase token paths answer 503/401)
 * and the app stays on native sessions. Never silently fall back to another
 * project. Email/Password is NOT required: Brandzy authenticates via native
 * sessions + Firebase ID tokens where configured. Enable it in the Firebase
 * console only if the product needs password login through Firebase.
 */
export const CANONICAL_FIREBASE_PROJECT_ID = 'talos-login';

/**
 * Explicit project-alignment check. Returns blockers (empty = aligned).
 * `webProjectId` is the frontend `VITE_FIREBASE_PROJECT_ID` when known;
 * server config cannot read Vite build-time vars at runtime, so callers
 * pass it from deployment metadata or status probes.
 */
export function firebaseProjectAlignmentProblems(webProjectId?: string): string[] {
  const problems: string[] = [];
  const serverProject = (config.FIREBASE_PROJECT_ID || '').trim();
  if (!serverProject || isPlaceholderCredentialValue(serverProject)) return problems;
  if (serverProject !== CANONICAL_FIREBASE_PROJECT_ID) {
    problems.push(
      `FIREBASE_PROJECT_ID '${serverProject}' does not match the intended Brandzy project '${CANONICAL_FIREBASE_PROJECT_ID}'. Fix the value from Firebase Console > Project Settings; no silent fallback is applied.`
    );
  }
  if (webProjectId && webProjectId.trim() && webProjectId.trim() !== serverProject) {
    problems.push(
      `Server FIREBASE_PROJECT_ID '${serverProject}' mismatches web project '${webProjectId.trim()}'. Admin verifies tokens against its own project, so the skew fails closed until both point at '${CANONICAL_FIREBASE_PROJECT_ID}'.`
    );
  }
  return problems;
}

/** Fail-fast for production: partial Admin credentials must never boot silently. */
export function firebaseProductionProblems(): string[] {
  if (config.NODE_ENV !== 'production') return [];
  const problems: string[] = [];
  const anySet = Boolean(
    (config.FIREBASE_PROJECT_ID && !isPlaceholderCredentialValue(config.FIREBASE_PROJECT_ID)) ||
      config.FIREBASE_CLIENT_EMAIL ||
      config.FIREBASE_PRIVATE_KEY ||
      config.GOOGLE_APPLICATION_CREDENTIALS
  );
  if (anySet && !isFirebaseAdminConfigured()) {
    problems.push(
      'Partial Firebase Admin credentials in production: set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY (or GOOGLE_APPLICATION_CREDENTIALS), or unset all three to run native sessions only.'
    );
  }
  problems.push(...firebaseProjectAlignmentProblems());
  return problems;
}

/**
 * Firebase Admin configuration diagnostics for operator-facing status endpoints.
 * Reports which inputs are missing without ever returning secret values.
 */
export function describeFirebaseAdminConfig(): {
  configured: boolean;
  missing: string[];
  usingApplicationDefault: boolean;
} {
  const missing: string[] = [];

  if (config.GOOGLE_APPLICATION_CREDENTIALS) {
    return { configured: true, missing: [], usingApplicationDefault: true };
  }

  if (isPlaceholderCredentialValue(config.FIREBASE_PROJECT_ID)) {
    missing.push('FIREBASE_PROJECT_ID');
  }
  if (isPlaceholderCredentialValue(config.FIREBASE_CLIENT_EMAIL)) {
    missing.push('FIREBASE_CLIENT_EMAIL');
  }
  if (!config.FIREBASE_PRIVATE_KEY) {
    missing.push('FIREBASE_PRIVATE_KEY');
  }

  return { configured: missing.length === 0, missing, usingApplicationDefault: false };
}
