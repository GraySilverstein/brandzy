import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';

/**
 * Firebase Web Client Configuration
 * Uses Vite environment variables prefixed with VITE_
 */
export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
};

/**
 * Audit and report missing or placeholder Firebase client configuration keys.
 */
export function getFirebaseConfigStatus(): {
  isConfigured: boolean;
  missingKeys: string[];
  projectId?: string;
} {
  const missingKeys: string[] = [];

  const isInvalid = (val: string | undefined, placeholderSnippet: string) =>
    !val || val.trim().length === 0 || val.includes(placeholderSnippet);

  if (isInvalid(firebaseConfig.apiKey, 'EXAMPLE') || isInvalid(firebaseConfig.apiKey, 'YOUR_')) {
    missingKeys.push('VITE_FIREBASE_API_KEY');
  }
  if (isInvalid(firebaseConfig.projectId, 'example') || isInvalid(firebaseConfig.projectId, 'YOUR_')) {
    missingKeys.push('VITE_FIREBASE_PROJECT_ID');
  }
  if (isInvalid(firebaseConfig.appId, 'abcdef') || isInvalid(firebaseConfig.appId, 'YOUR_')) {
    missingKeys.push('VITE_FIREBASE_APP_ID');
  }

  const isConfigured = missingKeys.length === 0;

  return {
    isConfigured,
    missingKeys,
    projectId: isConfigured ? firebaseConfig.projectId : undefined,
  };
}

/**
 * Checks whether required Firebase client keys are present in the environment.
 */
export function isFirebaseConfigured(): boolean {
  return getFirebaseConfigStatus().isConfigured;
}

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;

if (isFirebaseConfigured()) {
  try {
    app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
    auth = getAuth(app);
    db = getFirestore(app);
  } catch (error) {
    console.warn('[Brandzy Firebase] Failed to initialize Firebase client SDK:', error);
  }
}

export { app, auth, db };
