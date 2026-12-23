/**
 * Secure HTML & iframe embed validation, sandboxing, and postMessage helpers
 * for Brandzy's Wix Headless (EDITORLESS, Astro 7 + React 19) environment.
 *
 * Security model:
 * - Wix Custom Embeds API (`embeds/v1/custom-embeds`) injects site-wide code directly
 *   into the parent DOM (NOT sandboxed) and cannot target individual pages.
 * - For page-specific HTML blocks and third-party widgets, Brandzy uses isolated
 *   sandboxed iframes via <SafeEmbed />:
 *     1. `mode: "html"` -> static/styled markup rendered via `srcDoc` inside
 *        `sandbox=""` with a strict inline CSP (`default-src 'none'; script-src 'none'`).
 *        Zero JS execution, zero network beacons, zero same-origin access.
 *     2. `mode: "url"`  -> strictly HTTPS, SSRF-checked, host-allowlisted cross-origin
 *        iframe WITHOUT `allow-top-navigation`, and refusing `allow-same-origin`
 *        whenever target origin matches the parent origin.
 * - Zero authentication tokens, cookies, Wix secrets, or privileged data are ever
 *   forwarded into embedded frames.
 */

import { normalizeAndValidateUrl, SsrfGuardError } from "./ssrf";

export type EmbedMode = "url" | "html";
export type EmbedAspectRatio = "16/9" | "4/3" | "1/1" | "auto";

export const EMBED_MAX_HTML_BYTES = 32 * 1024; // 32 KB
export const EMBED_MIN_HEIGHT_PX = 120;
export const EMBED_MAX_HEIGHT_PX = 2400;
export const EMBED_MESSAGE_CHANNEL = "brandzy:embed";
export const EMBED_MESSAGE_VERSION = 1;

/** Default approved third-party iframe hosts for `mode: "url"`. */
export const APPROVED_EMBED_HOSTS: readonly string[] = [
  "www.youtube-nocookie.com",
  "player.vimeo.com",
  "calendly.com",
  "cal.com",
  "typeform.com",
  "form.typeform.com",
  "tally.so",
  "airtable.com",
  "www.loom.com",
  "www.google.com", // restricted further to /maps/embed path prefix
  "codepen.io",
  "codesandbox.io",
  "docs.google.com",
];

/** Restricted paths per host when the origin hosts mixed content. */
const HOST_PATH_PREFIXES: Readonly<Record<string, readonly string[]>> = {
  "www.google.com": ["/maps/embed"],
};

export interface UrlValidationResult {
  ok: true;
  normalizedUrl: string;
  origin: string;
  hostname: string;
}

export interface ValidationErrorResult {
  ok: false;
  code: string;
  reason: string;
}

export type EmbedValidationResult = UrlValidationResult | ValidationErrorResult;

export interface HtmlValidationResult {
  ok: true;
  sanitizedHtml: string;
  bytes: number;
  removedCount: number;
}

export type EmbedHtmlResult = HtmlValidationResult | ValidationErrorResult;

function isHostAllowed(hostname: string, allowlist: readonly string[]): boolean {
  const lower = hostname.toLowerCase();
  return allowlist.some((entry) => {
    const allowed = entry.toLowerCase().trim();
    if (!allowed) return false;
    // Exact host match or dot-bounded subdomain match only (never suffix spoofing)
    return lower === allowed || lower.endsWith(`.${allowed}`);
  });
}

/**
 * Validates an external embed URL:
 * - Requires HTTPS (blocks http, javascript, data, blob, file, vbscript, etc.)
 * - Runs existing SSRF guard (blocks localhost, private/RFC1918/link-local IPs, credentials)
 * - Checks exact/subdomain allowlist
 * - Enforces path restrictions for mixed-purpose hosts (e.g. www.google.com -> /maps/embed)
 */
export function validateEmbedUrl(
  rawUrl: string,
  options?: { allowedHosts?: readonly string[]; parentOrigin?: string }
): EmbedValidationResult {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) {
    return { ok: false, code: "EMPTY_URL", reason: "Embed URL is required." };
  }

  // Explicitly require https:// before normalizeAndValidateUrl (which otherwise defaults bare hosts)
  if (!/^https:\/\//i.test(trimmed)) {
    return {
      ok: false,
      code: "HTTPS_REQUIRED",
      reason: "Only explicit https:// embed URLs are permitted.",
    };
  }

  let parsed: URL;
  try {
    parsed = normalizeAndValidateUrl(trimmed);
  } catch (err) {
    const msg =
      err instanceof SsrfGuardError ? err.message : "Embed URL failed safety validation.";
    return { ok: false, code: "SSRF_BLOCKED", reason: msg };
  }

  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      code: "HTTPS_REQUIRED",
      reason: "Only https:// embed URLs are permitted.",
    };
  }

  if (options?.parentOrigin && parsed.origin.toLowerCase() === options.parentOrigin.toLowerCase()) {
    return {
      ok: false,
      code: "SAME_ORIGIN_BLOCKED",
      reason: "Embedding the parent application origin inside an iframe is blocked.",
    };
  }

  const allowlist = options?.allowedHosts?.length ? options.allowedHosts : APPROVED_EMBED_HOSTS;
  const hostname = parsed.hostname.toLowerCase();

  if (!isHostAllowed(hostname, allowlist)) {
    return {
      ok: false,
      code: "HOST_NOT_APPROVED",
      reason: `Host "${hostname}" is not in the approved embed allowlist.`,
    };
  }

  const requiredPrefixes = HOST_PATH_PREFIXES[hostname];
  if (requiredPrefixes && !requiredPrefixes.some((p) => parsed.pathname.startsWith(p))) {
    return {
      ok: false,
      code: "PATH_NOT_APPROVED",
      reason: `Only approved embed paths (${requiredPrefixes.join(", ")}) are allowed on ${hostname}.`,
    };
  }

  return {
    ok: true,
    normalizedUrl: parsed.href,
    origin: parsed.origin,
    hostname,
  };
}

/**
 * Dangerous tags rejected outright in inline HTML blocks.
 * Inline HTML blocks are rendered in `sandbox=""` with `script-src 'none'`,
 * and we reject active/embedding tags explicitly so unsafe payloads fail loudly.
 */
const FORBIDDEN_TAG_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "<script>", pattern: /<\s*\/?\s*script\b/i },
  { label: "<iframe>", pattern: /<\s*\/?\s*iframe\b/i },
  { label: "<object>", pattern: /<\s*\/?\s*object\b/i },
  { label: "<embed>", pattern: /<\s*\/?\s*embed\b/i },
  { label: "<applet>", pattern: /<\s*\/?\s*applet\b/i },
  { label: "<base>", pattern: /<\s*base\b/i },
  { label: "<meta>", pattern: /<\s*meta\b/i },
  { label: "<link>", pattern: /<\s*link\b/i },
  { label: "<form>", pattern: /<\s*\/?\s*form\b/i },
];

const FORBIDDEN_ATTR_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "inline event handler (on*=)", pattern: /\bon[a-z]+\s*=/i },
  { label: "javascript: URL", pattern: /\bjavascript\s*:/i },
  { label: "vbscript: URL", pattern: /\bvbscript\s*:/i },
  { label: "data:text/html URL", pattern: /\bdata\s*:\s*text\/html/i },
  { label: "srcdoc attribute", pattern: /\bsrcdoc\s*=/i },
  { label: "top/parent frame target", pattern: /\btarget\s*=\s*["']?_(?:top|parent)\b/i },
  { label: "CSS expression()", pattern: /expression\s*\(/i },
  { label: "external CSS @import", pattern: /@import\b/i },
];

export function validateAndSanitizeEmbedHtml(rawHtml: string): EmbedHtmlResult {
  const html = (rawHtml || "").trim();
  if (!html) {
    return { ok: false, code: "EMPTY_HTML", reason: "Custom HTML content is empty." };
  }

  const bytes = new TextEncoder().encode(html).byteLength;
  if (bytes > EMBED_MAX_HTML_BYTES) {
    return {
      ok: false,
      code: "HTML_TOO_LARGE",
      reason: `HTML block exceeds the ${EMBED_MAX_HTML_BYTES / 1024} KB limit (${bytes} bytes).`,
    };
  }

  for (const rule of FORBIDDEN_TAG_PATTERNS) {
    if (rule.pattern.test(html)) {
      return {
        ok: false,
        code: "FORBIDDEN_TAG",
        reason: `Disallowed element ${rule.label} detected in custom HTML block.`,
      };
    }
  }

  for (const rule of FORBIDDEN_ATTR_PATTERNS) {
    if (rule.pattern.test(html)) {
      return {
        ok: false,
        code: "FORBIDDEN_ATTR",
        reason: `Disallowed construct (${rule.label}) detected in custom HTML block.`,
      };
    }
  }

  return {
    ok: true,
    sanitizedHtml: html,
    bytes,
    removedCount: 0,
  };
}

/**
 * Strict inline Content-Security-Policy injected into `srcDoc` custom HTML frames:
 * - No JavaScript (`script-src 'none'`)
 * - No outbound fetch/XHR/WebSocket (`connect-src 'none'`)
 * - No nested iframes (`frame-src 'none'`)
 * - No form submissions or base hijacking (`form-action 'none'; base-uri 'none'`)
 */
export const SRCDOC_CSP =
  "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https: data:; media-src https:; frame-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none';";

/** Wraps validated static HTML markup inside a pure-black Brandzy-compatible srcDoc shell. */
export function buildSanitizedSrcDoc(sanitizedHtml: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${SRCDOC_CSP}" />
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #000000;
    color: #f5f2ec;
    font-family: 'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
  }
  body { padding: 20px; }
  a { color: #ded9d0; text-underline-offset: 3px; }
  img, svg, video { max-width: 100%; height: auto; }
</style>
</head>
<body>${sanitizedHtml}</body>
</html>`;
}

/**
 * Computes a least-privilege iframe `sandbox` attribute.
 * - `mode: "html"` (`srcDoc`): ALWAYS empty `sandbox=""` (maximum isolation).
 * - `mode: "url"`: cross-origin interactive allowlist WITHOUT `allow-top-navigation`.
 *   `allow-same-origin` is only added if explicitly requested AND the target origin
 *   differs from the parent origin.
 */
export function resolveSandboxAttribute(params: {
  mode: EmbedMode;
  targetOrigin?: string;
  parentOrigin?: string;
  allowThirdPartySameOrigin?: boolean;
}): string {
  if (params.mode === "html") {
    return "";
  }

  const tokens = [
    "allow-scripts",
    "allow-forms",
    "allow-popups",
    "allow-popups-to-escape-sandbox",
    "allow-presentation",
  ];

  const isStrictlyCrossOrigin =
    Boolean(params.targetOrigin) &&
    Boolean(params.parentOrigin) &&
    params.targetOrigin!.toLowerCase() !== params.parentOrigin!.toLowerCase();

  if (params.allowThirdPartySameOrigin && isStrictlyCrossOrigin) {
    tokens.push("allow-same-origin");
  }

  return tokens.join(" ");
}

export interface EmbedPostMessagePayload {
  channel: typeof EMBED_MESSAGE_CHANNEL;
  version: typeof EMBED_MESSAGE_VERSION;
  embedId: string;
  type: "ready" | "resize" | "error";
  height?: number;
  message?: string;
}

export function clampEmbedHeight(value: number): number {
  if (!Number.isFinite(value)) return 360;
  return Math.min(EMBED_MAX_HEIGHT_PX, Math.max(EMBED_MIN_HEIGHT_PX, Math.round(value)));
}

/**
 * Strictly validates an incoming `window.postMessage` event from a cross-origin embed.
 * Rejects wildcard origins, mismatched `event.source`, unknown channels/versions,
 * wrong `embedId`, and arbitrary payload types.
 */
export function parseEmbedMessage(params: {
  data: unknown;
  origin: string;
  expectedOrigin: string;
  expectedEmbedId: string;
  sourceMatches: boolean;
}): EmbedPostMessagePayload | null {
  if (!params.sourceMatches) return null;
  if (!params.expectedOrigin || params.expectedOrigin === "*" || params.expectedOrigin === "null") {
    return null;
  }
  if (params.origin !== params.expectedOrigin) return null;

  if (!params.data || typeof params.data !== "object" || Array.isArray(params.data)) {
    return null;
  }

  const rec = params.data as Record<string, unknown>;
  if (rec.channel !== EMBED_MESSAGE_CHANNEL) return null;
  if (rec.version !== EMBED_MESSAGE_VERSION) return null;
  if (rec.embedId !== params.expectedEmbedId) return null;

  const type = rec.type;
  if (type !== "ready" && type !== "resize" && type !== "error") return null;

  if (type === "resize") {
    if (typeof rec.height !== "number" || !Number.isFinite(rec.height)) return null;
    return {
      channel: EMBED_MESSAGE_CHANNEL,
      version: EMBED_MESSAGE_VERSION,
      embedId: params.expectedEmbedId,
      type: "resize",
      height: clampEmbedHeight(rec.height),
    };
  }

  if (type === "error") {
    const safeMsg = typeof rec.message === "string" ? rec.message.slice(0, 180) : "Embedded content reported an error.";
    return {
      channel: EMBED_MESSAGE_CHANNEL,
      version: EMBED_MESSAGE_VERSION,
      embedId: params.expectedEmbedId,
      type: "error",
      message: safeMsg,
    };
  }

  return {
    channel: EMBED_MESSAGE_CHANNEL,
    version: EMBED_MESSAGE_VERSION,
    embedId: params.expectedEmbedId,
    type: "ready",
  };
}
