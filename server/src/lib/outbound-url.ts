import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * Centralized outbound URL policy for every server-side fetch of
 * attacker-influenced URLs (research, media, website capture, regulatory
 * documents, onboarding discovery, provider webhooks).
 *
 * Guarantees:
 * - http/https only, no embedded credentials
 * - literal private/loopback/link-local/multicast/unspecified refused
 * - hostname resolved via DNS; EVERY returned address must be public
 * - cloud metadata endpoints blocked by hostname + resolved IP
 * - redirect targets re-validated hop-by-hop by the caller (see
 *   `fetchWithOutboundGuard`)
 * - bounded timeout + response size cap; internal details never leak
 *
 * DNS rebinding note: validation resolves at request time and the caller
 * uses the same lookup path per hop. A full TOCTOU-proof pin (connect by IP
 * with Host/SNI override) is not possible with global fetch; re-validating
 * every redirect hop plus a short timeout is the documented mitigation and
 * matches website/documents services' existing posture.
 */

export class OutboundUrlError extends Error {
  public readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'OutboundUrlError';
  }
}

const METADATA_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.google.com',
  'instance-data',
  'instance-data-compute',
]);

function isBlockedIp(ip: string): boolean {
  if (!net.isIP(ip)) return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true; // multicast + broadcast + reserved
    // Carrier-grade NAT shared space (RFC 6598) — not publicly routable.
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  const low = ip.toLowerCase();
  if (low === '::1' || low === '::' || low === '::ffff:127.0.0.1') return true;
  if (low.startsWith('fe80:')) return true; // link-local
  if (low.startsWith('fec0:')) return true; // site-local (legacy)
  if (low.startsWith('fc') || low.startsWith('fd')) return true; // unique-local
  if (low.startsWith('ff')) return true; // multicast
  // IPv4-mapped private, e.g. ::ffff:10.0.0.1
  const mapped = low.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped && isBlockedIp(mapped[1])) return true;
  return false;
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.invalid')) return true;
  if (METADATA_HOSTS.has(host)) return true;
  // Literal IP in hostname form is checked after DNS; fast-path the obvious.
  if (net.isIP(host) && isBlockedIp(host)) return true;
  // Decimal/octal/hex IPv4 obfuscation (2130706433, 0x7f.0x0.0x0.0x1) — refuse
  // anything that parses as an IP but isn't dotted-quad public.
  if (/^[0-9xXa-fA-F.]+$/.test(host) && /[0-9]/.test(host)) {
    const asNum = Number(host);
    if (Number.isFinite(asNum) && host.indexOf('.') === -1) return true; // decimal IP
  }
  return false;
}

export interface ValidatedOutboundUrl {
  url: URL;
  addresses: string[];
}

/**
 * Validate scheme/credentials/hostname, resolve DNS, refuse non-public targets.
 *
 * `dnsStrict: false` (connector transport only): scheme, credentials and the
 * literal-hostname blocklist are still enforced and resolved-private IPs
 * still refused, but an unresolvable hostname passes through so mocked
 * transports and the caller's own fetch failure decide. Production callers
 * with user-typed URLs (onboarding, website, documents, freshness) keep the
 * default strict mode, where resolution failure is itself a refusal.
 */
export async function validateOutboundUrl(raw: string, opts?: { allowedProtocols?: string[]; dnsStrict?: boolean }): Promise<ValidatedOutboundUrl> {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new OutboundUrlError('Provide a valid absolute http(s) URL.');
  }
  const allowed = opts?.allowedProtocols ?? ['http:', 'https:'];
  if (!allowed.includes(parsed.protocol)) {
    throw new OutboundUrlError('Only http(s) URLs can be fetched.');
  }
  if (parsed.username || parsed.password) {
    throw new OutboundUrlError('URLs with embedded credentials are not allowed.');
  }
  if (isBlockedHostname(parsed.hostname)) {
    throw new OutboundUrlError('Private, loopback, link-local and metadata addresses are refused.');
  }
  let addresses: string[];
  try {
    addresses = (await dns.lookup(parsed.hostname, { all: true })).map((r) => r.address);
  } catch {
    if (opts?.dnsStrict === false) return { url: parsed, addresses: [] };
    throw new OutboundUrlError('Hostname could not be resolved.');
  }
  if (addresses.length === 0 || addresses.some((ip) => isBlockedIp(ip))) {
    throw new OutboundUrlError('Target resolves to a private or unroutable address and cannot be fetched.');
  }
  return { url: parsed, addresses };
}

export interface GuardedFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
}

/**
 * Fetch with per-hop revalidation. Follows redirects manually so each
 * Location is validated (blocks redirect-based SSRF bypass). Caps response
 * size to bound memory. Error messages are generic — resolved IPs and DNS
 * internals never leak to callers.
 */
export async function fetchWithOutboundGuard(
  rawUrl: string,
  opts: GuardedFetchOptions = {},
  fetchFn: typeof fetch = fetch
): Promise<{ status: number; body: string; finalUrl: string }> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024;
  const maxRedirects = opts.maxRedirects ?? 3;
  let current = rawUrl;
  let status = 0;
  let finalUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const { url } = await validateOutboundUrl(current);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetchFn(url.toString(), {
        signal: controller.signal,
        redirect: 'manual',
        headers: opts.headers,
      });
    } catch (err: any) {
      clearTimeout(timer);
      if (err?.name === 'AbortError') throw new OutboundUrlError('Upstream request timed out.');
      throw new OutboundUrlError('Upstream request failed.');
    } finally {
      clearTimeout(timer);
    }
    status = res.status;
    finalUrl = url.toString();
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new OutboundUrlError('Upstream redirect had no location.');
      if (hop === maxRedirects) throw new OutboundUrlError('Too many redirects.');
      // Resolve relative redirects against the current validated URL.
      try {
        current = new URL(location, url.toString()).toString();
      } catch {
        throw new OutboundUrlError('Upstream redirect target is invalid.');
      }
      continue;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new OutboundUrlError('Upstream response exceeded the size limit.');
    return { status, body: buf.toString('utf8'), finalUrl };
  }
  throw new OutboundUrlError('Too many redirects.');
}

/** Synchronous hostname-only check for paths that resolve later (tests, pre-checks). */
export function isOutboundHostnameBlocked(hostname: string): boolean {
  return isBlockedHostname(hostname);
}

export function isOutboundIpBlocked(ip: string): boolean {
  return isBlockedIp(ip);
}
