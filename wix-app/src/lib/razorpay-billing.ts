import { computeHmacSha256Hex, timingSafeEqualStr } from "./wix-server";

export interface RazorpayOrderRequest {
  amountMinor: number;
  currency: "INR" | "USD";
  receipt: string;
  notes?: Record<string, string>;
}

/**
 * Initiates a real Razorpay Order via REST API (fail-closed if credentials missing).
 */
export async function createRazorpayOrder(params: {
  keyId: string | null;
  keySecret: string | null;
  order: RazorpayOrderRequest;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; order: { id: string; amount: number; currency: string; status: string } } | { ok: false; httpStatus: number; error: string }> {
  if (!params.keyId || !params.keySecret) {
    return {
      ok: false,
      httpStatus: 503,
      error: "Razorpay checkout is not configured (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET unset in Wix Secrets Manager).",
    };
  }
  const fetchImpl = params.fetchImpl || fetch;
  const authHeader = "Basic " + btoa(`${params.keyId}:${params.keySecret}`);
  const resp = await fetchImpl("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      Authorization: authHeader,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: params.order.amountMinor,
      currency: params.order.currency,
      receipt: params.order.receipt,
      notes: params.order.notes || {},
    }),
  });
  if (!resp.ok) {
    return { ok: false, httpStatus: 502, error: `Razorpay API returned HTTP ${resp.status}.` };
  }
  const json: any = await resp.json();
  return {
    ok: true,
    order: {
      id: String(json.id),
      amount: Number(json.amount),
      currency: String(json.currency),
      status: String(json.status),
    },
  };
}

/**
 * Verifies Razorpay Checkout signature: HMAC-SHA256(orderId + "|" + paymentId, keySecret).
 */
export async function verifyRazorpayCheckoutSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}): Promise<boolean> {
  if (!params.orderId || !params.paymentId || !params.signature || !params.keySecret) {
    return false;
  }
  const expected = await computeHmacSha256Hex(`${params.orderId}|${params.paymentId}`, params.keySecret);
  return timingSafeEqualStr(expected, params.signature.toLowerCase());
}
