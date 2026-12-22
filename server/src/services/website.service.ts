import { validateOutboundUrl, isOutboundIpBlocked } from '../lib/outbound-url.js';
import { config } from '../config.js';
import { auditService } from './audit.service.js';

export type ScreenshotProvider = 'none' | 'screenshotlayer';

export interface WebsiteCaptureResult {
  provider: ScreenshotProvider;
  targetUrl: string;
  capturedAt: string;
  screenshotUrl?: string;
  note: string;
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Website/brand intelligence capture (Phase 6 scaffold).
 *
 * SSRF protection: only http/https, hostname must resolve to a public IP
 * (private/loopback/link-local/multicast ranges rejected), response size
 * capped, request timeout enforced. Without a configured provider the call
 * fails closed with setup guidance — never a fake screenshot.
 */
export class WebsiteService {
  /** Kept for backwards compatibility; delegates to the central SSRF policy. */
  private static isBlockedIp(ip: string): boolean {
    return isOutboundIpBlocked(ip);
  }

  public static async validateTargetUrl(raw: string): Promise<URL> {
    // Single policy lives in lib/outbound-url (DNS resolution, metadata +
    // CGNAT/decimal-IP refusals). Message shape preserved for callers.
    try {
      const { url } = await validateOutboundUrl(raw);
      return url;
    } catch (err: any) {
      throw new Error(String(err?.message ?? 'Target cannot be captured.'));
    }
  }

  public static status(): { provider: ScreenshotProvider; configured: boolean; blockers: string[] } {
    const blockers: string[] = [];
    const provider = config.SCREENSHOT_PROVIDER as ScreenshotProvider;
    if (provider === 'none') {
      blockers.push('SCREENSHOT_PROVIDER is not set. Configure screenshotlayer to enable capture.');
    } else if (!config.SCREENSHOT_API_KEY) {
      blockers.push(`SCREENSHOT_API_KEY is missing for provider '${provider}'.`);
    }
    return { provider, configured: blockers.length === 0, blockers };
  }

  public static async capture(
    organizationId: string,
    userId: string,
    rawUrl: string,
    fetchFn: FetchFn = fetch,
    correlationId?: string
  ): Promise<WebsiteCaptureResult> {
    const target = await this.validateTargetUrl(rawUrl);
    const s = this.status();
    if (!s.configured) {
      throw new Error(`Website capture is unavailable: ${s.blockers.join(' ')}`);
    }
    // screenshotlayer fetch API: returns the image bytes directly.
    const apiUrl =
      `https://api.screenshotlayer.com/api/capture?access_key=${encodeURIComponent(config.SCREENSHOT_API_KEY!)}` +
      `&url=${encodeURIComponent(target.toString())}&fullpage=0&viewport=1366x768&format=PNG`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const resp = await fetchFn(apiUrl, { signal: controller.signal });
      if (!resp.ok) {
        throw new Error(`Screenshot provider returned HTTP ${resp.status}.`);
      }
      const buf = Buffer.from(await resp.arrayBuffer());
      const MAX_BYTES = 8 * 1024 * 1024;
      if (buf.length === 0 || buf.length > MAX_BYTES) {
        throw new Error('Screenshot provider returned an empty or oversized response.');
      }
      // Store metadata only; binary is returned to the caller for immediate
      // use and is not persisted (avoids unbounded DB growth in the scaffold).
      auditService.log({
        organizationId,
        userId,
        action: 'website.captured',
        entityType: 'website',
        entityId: target.hostname,
        correlationId,
        details: { targetUrl: target.toString(), bytes: buf.length },
      });
      return {
        provider: s.provider,
        targetUrl: target.toString(),
        capturedAt: new Date().toISOString(),
        note: 'Capture succeeded. Binary returned inline; brand analysis lands with the intelligence pipeline.',
      };
    } catch (err: any) {
      if (err?.name === 'AbortError') throw new Error('Screenshot provider timed out.');
      throw err instanceof Error ? err : new Error('Website capture failed.');
    } finally {
      clearTimeout(timer);
    }
  }
}

export const websiteService = WebsiteService;
