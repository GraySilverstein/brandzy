/**
 * Workers-compatible SSRF-safe outbound URL validator & brand website extractor.
 *
 * Blocks:
 * - Non-http/https schemes
 * - Embedded credentials (user:pass@host)
 * - Localhost, metadata hosts, decimal/hex IP encodings
 * - RFC1918 private, loopback, link-local, CGNAT (100.64/10), multicast, unspecified IPv4
 * - Loopback/unique-local/link-local IPv6
 * Enforces manual redirect validation (max 3 hops), 4s timeout, and 300KB body cap.
 */

export class SsrfGuardError extends Error {
  public readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = "SsrfGuardError";
  }
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata.google.com",
  "metadata",
  "instance-data",
  "instance-data-compute",
  "0.0.0.0",
]);

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // unspecified, RFC1918, loopback
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isBlockedIpv6(rawHost: string): boolean {
  const h = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "::1" || h === "::") return true;
  if (h.startsWith("fc") || h.startsWith("fd")) return true; // unique local
  if (h.startsWith("fe80")) return true; // link-local
  if (h.startsWith("::ffff:")) {
    return isBlockedIpv4(h.slice(7));
  }
  return false;
}

export function normalizeAndValidateUrl(raw: string): URL {
  const trimmed = (raw || "").trim();
  if (!trimmed) throw new SsrfGuardError("Website URL is required.");

  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    throw new SsrfGuardError("Only http and https URLs are allowed.");
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new SsrfGuardError("Invalid website URL.");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new SsrfGuardError("Only http and https URLs are allowed.");
  }
  if (url.username || url.password) {
    throw new SsrfGuardError("URLs with embedded credentials are not allowed.");
  }

  const host = url.hostname.toLowerCase();
  if (!host || BLOCKED_HOSTNAMES.has(host) || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new SsrfGuardError("Target host is not permitted.");
  }
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    throw new SsrfGuardError("Numeric or hexadecimal IP hostnames are not permitted.");
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) && isBlockedIpv4(host)) {
    throw new SsrfGuardError("Private, loopback, or reserved IP addresses are not permitted.");
  }
  if (host.includes(":") && isBlockedIpv6(host)) {
    throw new SsrfGuardError("Private or loopback IPv6 addresses are not permitted.");
  }

  return url;
}

export interface ExtractedBrandSignals {
  url: string;
  reachable: boolean;
  httpStatus: number | null;
  title: string;
  description: string;
  ogSiteName: string;
  headings: string[];
  hasPricingSignals: boolean;
  hasComplianceLinks: boolean;
  detectedCurrencies: string[];
  socialLinks: string[];
  jsonLdTypes: string[];
  wordCountSample: number;
  extractionError?: string;
}

function decodeHtml(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractBrandSignalsFromHtml(url: string, html: string): ExtractedBrandSignals {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const ogSiteMatch =
    html.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']*)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:site_name["']/i);

  const headings: string[] = [];
  for (const m of html.matchAll(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/gi)) {
    const clean = decodeHtml(m[1].replace(/<[^>]+>/g, " "));
    if (clean && headings.length < 8) headings.push(clean.slice(0, 140));
  }

  const socialLinks: string[] = [];
  for (const m of html.matchAll(/https?:\/\/(?:www\.)?(?:instagram\.com|facebook\.com|linkedin\.com|x\.com|twitter\.com|youtube\.com)\/[^\s"'<>)]+/gi)) {
    if (!socialLinks.includes(m[0]) && socialLinks.length < 10) socialLinks.push(m[0]);
  }

  const jsonLdTypes: string[] = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(m[1]);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (item?.["@type"] && typeof item["@type"] === "string" && !jsonLdTypes.includes(item["@type"])) {
          jsonLdTypes.push(item["@type"]);
        }
      }
    } catch {
      // ignore malformed JSON-LD
    }
  }

  const textOnly = decodeHtml(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  );

  const lower = html.toLowerCase();
  const detectedCurrencies: string[] = [];
  if (html.includes("₹") || /\binr\b/i.test(textOnly) || /\brs\.\s*\d/i.test(textOnly)) detectedCurrencies.push("INR");
  if (/\$\s?\d/.test(textOnly) || /\busd\b/i.test(textOnly)) detectedCurrencies.push("USD");
  if (html.includes("€") || /\beur\b/i.test(textOnly)) detectedCurrencies.push("EUR");

  return {
    url,
    reachable: true,
    httpStatus: 200,
    title: titleMatch ? decodeHtml(titleMatch[1]).slice(0, 160) : "",
    description: descMatch ? decodeHtml(descMatch[1]).slice(0, 320) : "",
    ogSiteName: ogSiteMatch ? decodeHtml(ogSiteMatch[1]).slice(0, 120) : "",
    headings,
    hasPricingSignals: /(pricing|plans|cart|checkout|add to bag|add to cart|shop now)/i.test(textOnly),
    hasComplianceLinks: /(privacy policy|terms of service|terms & conditions|refund policy|dpdp)/i.test(lower),
    detectedCurrencies,
    socialLinks,
    jsonLdTypes,
    wordCountSample: textOnly ? textOnly.split(/\s+/).length : 0,
  };
}

/**
 * Fetches a website safely with manual redirect checking, 4s timeout, and 300KB limit.
 */
export async function fetchBrandSignalsSafe(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<ExtractedBrandSignals> {
  let currentUrl = normalizeAndValidateUrl(rawUrl);
  const MAX_HOPS = 3;
  const MAX_BYTES = 300 * 1024;

  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const resp = await fetchImpl(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent": "BrandzyDiscoveryBot/1.0 (+https://brandzy.ai)",
          Accept: "text/html,application/xhtml+xml",
        },
        signal: controller.signal,
      });

      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get("location");
        if (!loc) break;
        currentUrl = normalizeAndValidateUrl(new URL(loc, currentUrl).toString());
        continue;
      }

      if (!resp.ok) {
        return {
          url: currentUrl.toString(),
          reachable: false,
          httpStatus: resp.status,
          title: "",
          description: "",
          ogSiteName: "",
          headings: [],
          hasPricingSignals: false,
          hasComplianceLinks: false,
          detectedCurrencies: [],
          socialLinks: [],
          jsonLdTypes: [],
          wordCountSample: 0,
          extractionError: `Target returned HTTP ${resp.status}`,
        };
      }

      const rawText = (await resp.text()).slice(0, MAX_BYTES);
      const signals = extractBrandSignalsFromHtml(currentUrl.toString(), rawText);
      signals.httpStatus = resp.status;
      return signals;
    } catch (err) {
      if (err instanceof SsrfGuardError) throw err;
      return {
        url: currentUrl.toString(),
        reachable: false,
        httpStatus: null,
        title: "",
        description: "",
        ogSiteName: "",
        headings: [],
        hasPricingSignals: false,
        hasComplianceLinks: false,
        detectedCurrencies: [],
        socialLinks: [],
        jsonLdTypes: [],
        wordCountSample: 0,
        extractionError: err instanceof Error && err.name === "AbortError" ? "Timed out (4s budget)" : "Website unreachable",
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    url: currentUrl.toString(),
    reachable: false,
    httpStatus: null,
    title: "",
    description: "",
    ogSiteName: "",
    headings: [],
    hasPricingSignals: false,
    hasComplianceLinks: false,
    detectedCurrencies: [],
    socialLinks: [],
    jsonLdTypes: [],
    wordCountSample: 0,
    extractionError: "Too many redirects",
  };
}
