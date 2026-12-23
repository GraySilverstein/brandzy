import { items } from "@wix/data";
import { members } from "@wix/members";
import { secrets } from "@wix/secrets";
import { auth } from "@wix/essentials";

/**
 * Data-layer abstraction for elevated Wix Data access.
 * Can be injected with an in-memory adapter inside Vitest integration tests.
 */
export interface ElevatedDataClient {
  query: typeof items.query;
  get: typeof items.get;
  insert: typeof items.insert;
  update: typeof items.update;
  remove: typeof items.remove;
}

export const elevatedData: ElevatedDataClient = {
  query: auth.elevate(items.query),
  get: auth.elevate(items.get),
  insert: auth.elevate(items.insert),
  update: auth.elevate(items.update),
  remove: auth.elevate(items.remove),
};

export interface ServerMember {
  id: string;
  loginEmail: string;
  displayName: string;
  contactId: string;
}

export async function getCurrentMemberSafe(): Promise<ServerMember | null> {
  try {
    const res = await members.getCurrentMember({ fieldsets: ["FULL"] });
    const m = res?.member;
    if (!m?._id) return null;
    const contact = (m as { contactDetails?: { firstName?: string | null; lastName?: string | null } }).contactDetails;
    const nameParts = [contact?.firstName, contact?.lastName].filter(Boolean).join(" ").trim();
    const displayName =
      m.profile?.nickname ||
      nameParts ||
      (m.loginEmail ? m.loginEmail.split("@")[0] : "") ||
      "Member";
    return {
      id: m._id,
      loginEmail: m.loginEmail || "",
      displayName,
      contactId: m.contactId || "",
    };
  } catch {
    return null;
  }
}

/**
 * Reads confidential secrets strictly on the server:
 * 1) Wix Secrets Manager (elevated)
 * 2) process.env fallback (for local dev / CI tests only)
 * Never return secret values to clients.
 */
export async function getBrandzySecret(name: string): Promise<string | null> {
  try {
    const elevatedGetSecretValue = auth.elevate(secrets.getSecretValue);
    const res = await elevatedGetSecretValue(name);
    if (res?.value) return res.value;
  } catch {
    // Secret not configured in Secrets Manager
  }
  try {
    const val = typeof process !== "undefined" ? process.env?.[name] : undefined;
    if (val) return val;
  } catch {
    // ignore
  }
  return null;
}

/** Web Crypto SHA-256 hex digest (Cloudflare Workers compatible). */
export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Timing-safe string equality check. */
export function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** Web Crypto HMAC-SHA256 hex verifier (Razorpay webhooks). */
export async function verifyHmacSha256(
  rawBody: string,
  secret: string,
  providedHex: string
): Promise<boolean> {
  if (!secret || !providedHex) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const computedHex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return timingSafeEqualStr(computedHex, providedHex.toLowerCase());
}

/** Web Crypto HMAC-SHA256 base64 verifier (Shopify webhooks). */
export async function verifyHmacSha256Base64(
  rawBody: string,
  secret: string,
  providedBase64: string
): Promise<boolean> {
  if (!secret || !providedBase64) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const bytes = new Uint8Array(sig);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  const computed = btoa(binary);
  return timingSafeEqualStr(computed, providedBase64);
}

/** Computes HMAC-SHA256 hex (used in tests and outbound signatures). */
export async function computeHmacSha256Hex(rawBody: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Computes HMAC-SHA256 base64 (used in Shopify tests). */
export async function computeHmacSha256Base64(rawBody: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const bytes = new Uint8Array(sig);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    },
  });
}

export function getOrgIdForMember(member: ServerMember | null): string {
  return member ? `org_${member.id}` : "public_preview";
}

/**
 * Exact JobType union mirroring original `server/src/types/index.ts` (14 types).
 */
export const BRANDZY_JOB_TYPES = [
  "csv_product_import",
  "shopify_sync",
  "shopify_webhook",
  "shopify_webhook_health",
  "razorpay_webhook",
  "paddle_webhook",
  "governance_freshness",
  "scheduled_publication",
  "reasoning_scheduled_scan",
  "store_audit",
  "ai_generation",
  "growth_brief",
  "dpdp_erasure",
  "email_send",
] as const;

export type BrandzyJobType = (typeof BRANDZY_JOB_TYPES)[number];

/** Safe URL validator (https only for external media/websites). */
export function isSafeHttpsUrl(value: string): boolean {
  if (!value) return true;
  try {
    const u = new URL(value);
    return u.protocol === "https:";
  } catch {
    return false;
  }
}

export const BRANDZY_FALLBACK_PRICES = {
  INR: {
    discovery: { planId: "discovery", name: "Brandzy Discovery", currency: "INR", amountMinorUnits: 0 },
    starter: { planId: "starter", name: "Brandzy Starter", currency: "INR", amountMinorUnits: 89900 },
    premium: { planId: "premium", name: "Brandzy Premium", currency: "INR", amountMinorUnits: 299900 },
    enterprise: { planId: "enterprise", name: "Brandzy Enterprise", currency: "INR", amountMinorUnits: 799900 },
  },
  USD: {
    discovery: { planId: "discovery", name: "Brandzy Discovery", currency: "USD", amountMinorUnits: 0 },
    starter: { planId: "starter", name: "Brandzy Starter", currency: "USD", amountMinorUnits: 19900 },
    premium: { planId: "premium", name: "Brandzy Premium", currency: "USD", amountMinorUnits: 49900 },
    enterprise: { planId: "enterprise", name: "Brandzy Enterprise", currency: "USD", amountMinorUnits: 89900 },
  },
} as const;

export const BRANDZY_REGIONAL_PLANS = {
  IN: [
    {
      planKey: "discovery",
      displayName: "Brandzy Discovery",
      productCategory: "business_brain",
      currency: "INR",
      monthlyMinorUnits: 0,
      custom: false,
      designedFor: "Founders benchmarking brand readiness before spending on acquisition.",
      exclusions: ["Live ad publishing", "Multi-source store sync"],
      upgradePath: "starter",
    },
    {
      planKey: "starter",
      displayName: "Brandzy Starter",
      productCategory: "marketing",
      currency: "INR",
      monthlyMinorUnits: 89900,
      custom: false,
      designedFor: "Growing D2C brands planning evidence-backed campaigns with owner approval gates.",
      exclusions: ["Custom regulatory rulesets", "Multi-brand RBAC"],
      upgradePath: "premium",
    },
    {
      planKey: "premium",
      displayName: "Brandzy Premium",
      productCategory: "combined",
      currency: "INR",
      monthlyMinorUnits: 299900,
      custom: false,
      designedFor: "Scaling teams combining Business Brain, Shopify/Razorpay connectors, and compliance.",
      exclusions: ["Dedicated SLA"],
      upgradePath: "enterprise",
    },
    {
      planKey: "enterprise",
      displayName: "Brandzy Enterprise",
      productCategory: "combined",
      currency: "INR",
      monthlyMinorUnits: 799900,
      custom: false,
      designedFor: "Multi-brand operators requiring custom evidence governance and onboarding.",
      exclusions: [],
      upgradePath: null,
    },
  ],
  INTL: [
    {
      planKey: "discovery",
      displayName: "Brandzy Discovery",
      productCategory: "business_brain",
      currency: "USD",
      monthlyMinorUnits: 0,
      custom: false,
      designedFor: "Global e-commerce teams running initial brand diagnostics.",
      exclusions: ["Live ad publishing", "Multi-source store sync"],
      upgradePath: "starter",
    },
    {
      planKey: "starter",
      displayName: "Brandzy Starter",
      productCategory: "marketing",
      currency: "USD",
      monthlyMinorUnits: 19900,
      custom: false,
      designedFor: "Emerging brands orchestrating campaign planning with approval gates.",
      exclusions: ["Custom compliance policies", "Multi-brand RBAC"],
      upgradePath: "premium",
    },
    {
      planKey: "premium",
      displayName: "Brandzy Premium",
      productCategory: "combined",
      currency: "USD",
      monthlyMinorUnits: 49900,
      custom: false,
      designedFor: "Growth teams uniting intelligence, dynamic pricing, and governance.",
      exclusions: ["Dedicated SLA"],
      upgradePath: "enterprise",
    },
    {
      planKey: "enterprise",
      displayName: "Brandzy Enterprise",
      productCategory: "combined",
      currency: "USD",
      monthlyMinorUnits: 89900,
      custom: false,
      designedFor: "Multi-brand operations requiring bespoke governance and SLAs.",
      exclusions: [],
      upgradePath: null,
    },
  ],
} as const;
