import { describe, expect, it } from 'vitest';
import {
  buildSanitizedSrcDoc,
  clampEmbedHeight,
  EMBED_MAX_HTML_BYTES,
  EMBED_MESSAGE_CHANNEL,
  EMBED_MESSAGE_VERSION,
  parseEmbedMessage,
  resolveSandboxAttribute,
  SRCDOC_CSP,
  validateAndSanitizeEmbedHtml,
  validateEmbedUrl,
} from '../src/lib/embeds';

describe('Brandzy SafeEmbed Security & Validation Layer', () => {
  it('accepts approved HTTPS embed URLs and restricts Google to /maps/embed', () => {
    const yt = validateEmbedUrl('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(yt.ok).toBe(true);
    if (yt.ok) expect(yt.origin).toBe('https://www.youtube-nocookie.com');

    const mapOk = validateEmbedUrl('https://www.google.com/maps/embed?pb=123');
    expect(mapOk.ok).toBe(true);

    const mapBad = validateEmbedUrl('https://www.google.com/search?q=brandzy');
    expect(mapBad.ok).toBe(false);
    if (!mapBad.ok) expect(mapBad.code).toBe('PATH_NOT_APPROVED');
  });

  it('blocks non-HTTPS schemes, SSRF hosts, credentials, same-origin, and spoofed hosts', () => {
    expect(validateEmbedUrl('http://www.youtube-nocookie.com/embed/1').ok).toBe(false);
    expect(validateEmbedUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateEmbedUrl('data:text/html,<script>alert(1)</script>').ok).toBe(false);
    expect(validateEmbedUrl('https://127.0.0.1/admin').ok).toBe(false);
    expect(validateEmbedUrl('https://169.254.169.254/latest/meta-data/').ok).toBe(false);
    expect(validateEmbedUrl('https://localhost/widget').ok).toBe(false);
    expect(validateEmbedUrl('https://user:pass@calendly.com/demo').ok).toBe(false);
    expect(validateEmbedUrl('https://evil-youtube-nocookie.com/embed/1').ok).toBe(false);
    expect(validateEmbedUrl('https://youtube-nocookie.com.evil.test/embed/1').ok).toBe(false);

    const sameOrigin = validateEmbedUrl('https://brandzy.example/page', {
      allowedHosts: ['brandzy.example'],
      parentOrigin: 'https://brandzy.example',
    });
    expect(sameOrigin.ok).toBe(false);
    if (!sameOrigin.ok) expect(sameOrigin.code).toBe('SAME_ORIGIN_BLOCKED');
  });

  it('rejects unsafe tags, inline handlers, javascript URLs, and oversized HTML blocks', () => {
    expect(validateAndSanitizeEmbedHtml('<div><script>alert(1)</script></div>').ok).toBe(false);
    expect(validateAndSanitizeEmbedHtml('<iframe src="https://evil.test"></iframe>').ok).toBe(false);
    expect(validateAndSanitizeEmbedHtml('<form action="https://evil.test"></form>').ok).toBe(false);
    expect(validateAndSanitizeEmbedHtml('<img src="x" onerror="alert(1)">').ok).toBe(false);
    expect(validateAndSanitizeEmbedHtml('<a href="javascript:alert(1)">x</a>').ok).toBe(false);
    expect(validateAndSanitizeEmbedHtml('<a href="https://example.com" target="_top">x</a>').ok).toBe(false);

    const huge = `<p>${'a'.repeat(EMBED_MAX_HTML_BYTES + 10)}</p>`;
    const hugeRes = validateAndSanitizeEmbedHtml(huge);
    expect(hugeRes.ok).toBe(false);
    if (!hugeRes.ok) expect(hugeRes.code).toBe('HTML_TOO_LARGE');

    const ok = validateAndSanitizeEmbedHtml('<div><h3>Clean Notice</h3><p>Static copy.</p></div>');
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      const doc = buildSanitizedSrcDoc(ok.sanitizedHtml);
      expect(doc).toContain(SRCDOC_CSP);
      expect(doc).toContain("default-src 'none'");
      expect(doc).toContain('Clean Notice');
    }
  });

  it('enforces least-privilege sandbox attributes and blocks same-origin escalation', () => {
    expect(resolveSandboxAttribute({ mode: 'html', allowThirdPartySameOrigin: true })).toBe('');

    const urlSandbox = resolveSandboxAttribute({
      mode: 'url',
      targetOrigin: 'https://calendly.com',
      parentOrigin: 'https://headless.wix-site-host.com',
      allowThirdPartySameOrigin: false,
    });
    expect(urlSandbox).toContain('allow-scripts');
    expect(urlSandbox).not.toContain('allow-same-origin');
    expect(urlSandbox).not.toContain('allow-top-navigation');

    const crossOriginOptIn = resolveSandboxAttribute({
      mode: 'url',
      targetOrigin: 'https://calendly.com',
      parentOrigin: 'https://headless.wix-site-host.com',
      allowThirdPartySameOrigin: true,
    });
    expect(crossOriginOptIn).toContain('allow-same-origin');

    const sameOriginRefused = resolveSandboxAttribute({
      mode: 'url',
      targetOrigin: 'https://headless.wix-site-host.com',
      parentOrigin: 'https://headless.wix-site-host.com',
      allowThirdPartySameOrigin: true,
    });
    expect(sameOriginRefused).not.toContain('allow-same-origin');
  });

  it('validates postMessage events strictly by source, exact origin, channel, version, and height bounds', () => {
    const validResize = parseEmbedMessage({
      data: {
        channel: EMBED_MESSAGE_CHANNEL,
        version: EMBED_MESSAGE_VERSION,
        embedId: 'embed-1',
        type: 'resize',
        height: 540,
      },
      origin: 'https://calendly.com',
      expectedOrigin: 'https://calendly.com',
      expectedEmbedId: 'embed-1',
      sourceMatches: true,
    });
    expect(validResize).toEqual({
      channel: EMBED_MESSAGE_CHANNEL,
      version: EMBED_MESSAGE_VERSION,
      embedId: 'embed-1',
      type: 'resize',
      height: 540,
    });

    // Reject wildcard / null / wrong origin / wrong source / wrong embedId
    expect(
      parseEmbedMessage({
        data: { channel: EMBED_MESSAGE_CHANNEL, version: 1, embedId: 'embed-1', type: 'ready' },
        origin: 'https://evil.com',
        expectedOrigin: 'https://calendly.com',
        expectedEmbedId: 'embed-1',
        sourceMatches: true,
      })
    ).toBeNull();
    expect(
      parseEmbedMessage({
        data: { channel: EMBED_MESSAGE_CHANNEL, version: 1, embedId: 'embed-1', type: 'ready' },
        origin: 'https://calendly.com',
        expectedOrigin: '*',
        expectedEmbedId: 'embed-1',
        sourceMatches: true,
      })
    ).toBeNull();
    expect(
      parseEmbedMessage({
        data: { channel: EMBED_MESSAGE_CHANNEL, version: 1, embedId: 'embed-1', type: 'ready' },
        origin: 'https://calendly.com',
        expectedOrigin: 'https://calendly.com',
        expectedEmbedId: 'embed-1',
        sourceMatches: false,
      })
    ).toBeNull();
    expect(
      parseEmbedMessage({
        data: { channel: EMBED_MESSAGE_CHANNEL, version: 1, embedId: 'other', type: 'ready' },
        origin: 'https://calendly.com',
        expectedOrigin: 'https://calendly.com',
        expectedEmbedId: 'embed-1',
        sourceMatches: true,
      })
    ).toBeNull();

    // Clamps extreme resize heights
    expect(clampEmbedHeight(10)).toBe(120);
    expect(clampEmbedHeight(99999)).toBe(2400);
    expect(clampEmbedHeight(Number.NaN)).toBe(360);
  });
});
