# Brandzy: AI Marketing Operator Platform

Brandzy connects business understanding to autonomous marketing execution through governed, multi-specialist intelligence.

---

## 1. Architecture & Database Ownership

Brandzy implements an explicit data ownership boundary between SQLite and Cloud Firestore:

| Domain Entity | Authoritative Store | Access Pattern & Purpose |
| :--- | :--- | :--- |
| **User Identity** | **Firebase Auth** (Cloud) & **SQLite** (Dev/Local) | User registration, password verification, ID token issuance, session tracking |
| **Organizations & Tenancy** | **SQLite** | Multi-tenant organization boundaries, team memberships, and roles (`owner`, `admin`, `marketer`, `viewer`) |
| **Canonical Business Profile & Facts** | **SQLite** (Primary) & **Firestore** (Mirror) | Versioned business context, confirmed facts vs. working assumptions, unit economics |
| **Opportunities & Governed Actions** | **SQLite** (Primary) & **Firestore** (Cloud sync) | Cross-functional opportunity scoring, controlled action lifecycle (`proposed` -> `authorized` -> `executing` -> `verified`) |
| **Campaigns & Creative Assets** | **SQLite** | Multi-channel campaigns, copy assets, versioning, and approval states |
| **Publishing Jobs & Calendar** | **SQLite** | Scheduled dispatches, channel integrations, and execution telemetry |
| **Early Access Leads** | **Cloud Firestore** (`early_access_leads`) & SQLite fallback | Public marketing leads submitted via landing page consultation dialog |
| **Audit Logs** | **SQLite** & **Firestore** (`audit_logs`) | Tamper-proof append-only audit trail for all consequential operations |

> **Ownership Principle**: SQLite remains authoritative for existing transactional workflows and complex DAG intelligence processing. Cloud Firestore is introduced selectively for cloud-persisted records (such as early-access leads) and cloud-backed context storage. There is no uncoordinated dual-writing.

---

## 2. Firebase Configuration & Console Setup

### 2.1 Firebase Console Setup Steps
1. **Create Project**:
   - Go to [Firebase Console](https://console.firebase.google.com/) and click **Add project**.
   - Name your project (e.g. `brandzy-marketing-platform`).
2. **Enable Authentication**:
   - In the sidebar, navigate to **Build > Authentication > Sign-in method**.
   - Enable the **Email/Password** provider (email link optional).
3. **Provision Cloud Firestore**:
   - In the sidebar, navigate to **Build > Firestore Database**.
   - Click **Create database** in **Production mode**.
   - Deploy security rules:
     ```bash
     firebase deploy --only firestore:rules
     ```
     *(Uses the pre-authored `firestore.rules` located in the repository root).*
4. **Obtain Web App Credentials (Frontend)**:
   - Navigate to **Project settings > General > Your apps > Web app (</>)**.
   - Copy the configuration object into your frontend `.env` variables (`VITE_FIREBASE_*`).
5. **Generate Admin SDK Service Account (Backend)**:
   - Navigate to **Project settings > Service accounts**.
   - Click **Generate new private key**.
   - Supply `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` in `.env` (or set `GOOGLE_APPLICATION_CREDENTIALS`).

---

## 3. Environment Variables

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

### 3.1 Client Variables (`src/lib/firebase.ts`)
```ini
VITE_FIREBASE_API_KEY=AIzaSy...
VITE_FIREBASE_AUTH_DOMAIN=brandzy-app.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=brandzy-app
VITE_FIREBASE_STORAGE_BUCKET=brandzy-app.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=1234567890
VITE_FIREBASE_APP_ID=1:1234567890:web:abcdef...
```

### 3.2 Server Variables (`server/src/config.ts`)
```ini
NODE_ENV=development
PORT=4000
DATABASE_PATH=./data/talos.db
JWT_SECRET=brandzy_dev_jwt_secret_key_change_in_production_32chars
FIREBASE_PROJECT_ID=brandzy-app
FIREBASE_CLIENT_EMAIL=firebase-adminsdk-xxxxx@brandzy-app.iam.gserviceaccount.com
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
```

---

## 4. Local Development Without Firebase Credentials

Brandzy runs seamlessly without live Firebase credentials during local development and testing:
- **Frontend**: `isFirebaseConfigured()` detects missing keys and informs components cleanly without throwing runtime exceptions.
- **Backend**: `isFirebaseAdminConfigured()` detects missing credentials. The hybrid authentication middleware (`server/src/middleware/auth.ts`) transparently verifies local development sessions and test tokens.
- **Lead Capture**: `POST /api/auth/early-access` saves leads to local SQLite development store and explicitly reports `store: 'sqlite_development'` rather than falsely claiming cloud persistence.

---

## 5. Running the Application & Tests

### 5.1 Development Mode
Start both services concurrently:
```bash
# Terminal 1: Backend API (port 4000)
npm run server

# Terminal 2: Vite Frontend Dev Server (port 3000)
npm run dev
```

### 5.2 Production Build
```bash
npm run build
```

### 5.3 Automated Tests
```bash
npm test
```
Runs the full Vitest suite (21 test suites, 175 tests) covering authentication, tenancy isolation, multi-specialist DAG intelligence, the payment/consent gate, Shopify webhook integrity, governed execution verification, telemetry redaction, privacy compliance, and landing page preview contracts.

Tests run against an isolated database (`data/talos.test.db`) that is deleted before each run, so `npm test` never touches `data/talos.db`.

### 5.4 Backend Documentation

- [docs/backend-audit.md](docs/backend-audit.md) — what was found, defects and root causes, what was fixed, test results, external blockers.
- [docs/backend-architecture.md](docs/backend-architecture.md) — module boundaries, request lifecycle, payment/consent gate, webhook pipeline, action lifecycle, telemetry, local dev.
- [docs/data-model.md](docs/data-model.md) — every entity, its constraints, lifecycle states, ownership and known gaps.

---

## 6. Authentication Transition & Deprecation Path

- **Current Stage (Hybrid Transition)**:
  - Both Firebase ID tokens (`Bearer <firebase_token>`) and local session JWTs are accepted by `server/src/middleware/auth.ts`.
  - When Firebase Admin is configured, incoming tokens are verified against Firebase Auth via `verifyIdToken(token)`.
  - Organization and membership verification remains strictly enforced on the server for all protected business operations.
- **Future Stage (Firebase-Only)**:
  - Once user migration is complete, local JWT signing will be deprecated and restricted to offline emergency recovery.
