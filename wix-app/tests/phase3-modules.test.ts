import { describe, it, expect } from "vitest";
import {
  SsrfGuardError,
  extractBrandSignalsFromHtml,
  fetchBrandSignalsSafe,
  normalizeAndValidateUrl,
} from "../src/lib/ssrf";
import { transcribeWithSarvam, validateAudioBytes } from "../src/lib/sarvam-voice";
import {
  buildShopifyAuthUrl,
  generateOAuthState,
  hasRequiredShopifyScopes,
  verifyShopifyCallbackHmac,
} from "../src/lib/shopify-oauth";
import { createRazorpayOrder, verifyRazorpayCheckoutSignature } from "../src/lib/razorpay-billing";
import { buildMetaOAuthUrl, validatePublishEligibility } from "../src/lib/meta-publishing";
import { computeHmacSha256Hex } from "../src/lib/wix-server";

describe("SSRF Guard & Website Brand Extractor (ssrf.ts)", () => {
  it.each([
    "http://localhost:4000",
    "http://127.0.0.1/secret",
    "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.5/internal",
    "http://192.168.1.10",
    "http://172.16.0.1",
    "http://100.64.0.1",
    "http://[::1]/",
    "http://2130706433/",
    "http://user:pass@example.com",
    "file:///etc/passwd",
    "http://metadata.google.internal/computeMetadata/v1/",
  ])("blocks unsafe target %s", (bad) => {
    expect(() => normalizeAndValidateUrl(bad)).toThrow(SsrfGuardError);
  });

  it("extracts title, description, currency, social links, JSON-LD, and compliance hints", () => {
    const html = `
      <html><head>
        <title>Solace Botanics — Skincare</title>
        <meta name="description" content="Ayurvedic skincare made in India" />
        <meta property="og:site_name" content="Solace" />
        <script type="application/ld+json">{"@type":"Organization","name":"Solace"}</script>
      </head><body>
        <h1>Clean Botanicals</h1>
        <p>Shop now for ₹799. Read our Privacy Policy.</p>
        <a href="https://instagram.com/solacebotanics">Instagram</a>
      </body></html>
    `;
    const s = extractBrandSignalsFromHtml("https://solace.example", html);
    expect(s.title).toContain("Solace Botanics");
    expect(s.ogSiteName).toBe("Solace");
    expect(s.hasPricingSignals).toBe(true);
    expect(s.hasComplianceLinks).toBe(true);
    expect(s.detectedCurrencies).toContain("INR");
    expect(s.socialLinks[0]).toContain("instagram.com/solacebotanics");
    expect(s.jsonLdTypes).toContain("Organization");
  });

  it("rejects redirect to private metadata IP during fetchBrandSignalsSafe", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data" },
      });
    await expect(fetchBrandSignalsSafe("https://public.example", mockFetch)).rejects.toThrow(SsrfGuardError);
  });
});

describe("Sarvam AI Voice Pipeline (sarvam-voice.ts)", () => {
  function makeValidWav(): Uint8Array {
    const b = new Uint8Array(300);
    // RIFF....WAVEfmt 
    const head = "RIFF\x24\x01\x00\x00WAVEfmt ";
    for (let i = 0; i < head.length; i++) b[i] = head.charCodeAt(i);
    return b;
  }

  it("validates WAV structural magic bytes and rejects junk buffers", () => {
    expect(validateAudioBytes(makeValidWav())).toEqual({ ok: true, container: "wav" });
    expect(validateAudioBytes(new Uint8Array(300))).toMatchObject({ ok: false, reason: "unrecognized_container" });
    expect(validateAudioBytes(new Uint8Array(10))).toMatchObject({ ok: false, reason: "too_small" });
  });

  it("follows strict validation order: empty 400 -> unconfigured 501 -> container 415 -> duration 413 -> consent 403", async () => {
    expect((await transcribeWithSarvam({ bytes: new Uint8Array(0), fileName: "a.wav", consentGranted: false, apiKey: "k" })).httpStatus).toBe(400);
    expect((await transcribeWithSarvam({ bytes: new Uint8Array(300), fileName: "a.wav", consentGranted: false, apiKey: null })).httpStatus).toBe(501);
    expect((await transcribeWithSarvam({ bytes: new Uint8Array(300), fileName: "a.wav", consentGranted: true, apiKey: "k" })).httpStatus).toBe(415);
    expect((await transcribeWithSarvam({ bytes: makeValidWav(), fileName: "a.wav", consentGranted: true, durationSeconds: 900, apiKey: "k" })).httpStatus).toBe(413);
    expect((await transcribeWithSarvam({ bytes: makeValidWav(), fileName: "a.wav", consentGranted: false, apiKey: "k" })).httpStatus).toBe(403);
  });

  it("transcribes valid audio with auto language detection when Sarvam key is set", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ transcript: "Namaste Brandzy team", language_code: "hi-IN" }), { status: 200 });
    const res = await transcribeWithSarvam({
      bytes: makeValidWav(),
      fileName: "note.wav",
      consentGranted: true,
      apiKey: "sarvam_test",
      fetchImpl: mockFetch,
    });
    expect(res.httpStatus).toBe(200);
    expect(res.body.verified).toBe(true);
    expect(res.body.languageCode).toBe("hi-IN");
  });
});

describe("Shopify OAuth, Razorpay Billing & Meta Publishing Guards", () => {
  it("builds valid Shopify OAuth URL and verifies HMAC + scopes", async () => {
    const state = generateOAuthState();
    expect(state).toHaveLength(64);
    const url = buildShopifyAuthUrl({
      shop: "Solace.myshopify.com",
      clientId: "cid",
      redirectUri: "https://brandzy.example/api/integrations/shopify/callback",
      state,
    });
    expect(url).toContain("https://solace.myshopify.com/admin/oauth/authorize");
    expect(() => buildShopifyAuthUrl({ shop: "evil.com", clientId: "c", redirectUri: "https://x", state })).toThrow();
    expect(hasRequiredShopifyScopes("read_products,read_orders,read_inventory")).toBe(true);
    expect(hasRequiredShopifyScopes("read_products")).toBe(false);

    const secret = "shp_secret";
    const msg = "code=abc&shop=solace.myshopify.com&state=xyz";
    const hmac = await computeHmacSha256Hex(msg, secret);
    const sp = new URLSearchParams(`${msg}&hmac=${hmac}`);
    expect(await verifyShopifyCallbackHmac(sp, secret)).toBe(true);
    expect(await verifyShopifyCallbackHmac(sp, "wrong_secret")).toBe(false);
  });

  it("fails closed on Razorpay checkout without credentials and verifies checkout HMAC", async () => {
    const fail = await createRazorpayOrder({
      keyId: null,
      keySecret: null,
      order: { amountMinor: 89900, currency: "INR", receipt: "r1" },
    });
    expect(fail.ok).toBe(false);
    if (!fail.ok) expect(fail.httpStatus).toBe(503);

    const secret = "rzp_secret";
    const sig = await computeHmacSha256Hex("order_1|pay_1", secret);
    expect(await verifyRazorpayCheckoutSignature({ orderId: "order_1", paymentId: "pay_1", signature: sig, keySecret: secret })).toBe(true);
    expect(await verifyRazorpayCheckoutSignature({ orderId: "order_1", paymentId: "pay_1", signature: "bad", keySecret: secret })).toBe(false);
  });

  it("blocks unapproved campaigns and missing tokens on Meta publishing", () => {
    const authUrl = buildMetaOAuthUrl({ appId: "123", redirectUri: "https://brandzy.example/cb", state: "st" });
    expect(authUrl).toContain("facebook.com/v21.0/dialog/oauth");

    const unapproved = validatePublishEligibility({
      approvalStatus: "pending_review",
      caption: "Launch!",
      platform: "instagram",
      mediaUrl: "https://static.wixstatic.com/a.png",
      hasAccessToken: true,
    });
    expect(unapproved.eligible).toBe(false);
    expect(unapproved.blockers[0]).toContain("approval");

    const noMedia = validatePublishEligibility({
      approvalStatus: "approved",
      caption: "Launch!",
      platform: "instagram",
      mediaUrl: "",
      hasAccessToken: true,
    });
    expect(noMedia.eligible).toBe(false);

    const noToken = validatePublishEligibility({
      approvalStatus: "approved",
      caption: "Launch!",
      platform: "facebook",
      hasAccessToken: false,
    });
    expect(noToken.eligible).toBe(false);

    const ok = validatePublishEligibility({
      approvalStatus: "approved",
      caption: "Launch!",
      platform: "instagram",
      mediaUrl: "https://static.wixstatic.com/a.png",
      hasAccessToken: true,
    });
    expect(ok.eligible).toBe(true);
  });
});
