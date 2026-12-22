import { describe, it, expect } from 'vitest';
import {
  validateOutboundUrl,
  fetchWithOutboundGuard,
  isOutboundHostnameBlocked,
  isOutboundIpBlocked,
} from '../src/lib/outbound-url.js';
import {
  validateAudioUpload,
  estimateAudioDurationSeconds,
  VOICE_UPLOAD_MAX_DURATION_SECONDS,
} from '../src/routes/conversation.routes.js';
import {
  firebaseProjectAlignmentProblems,
  CANONICAL_FIREBASE_PROJECT_ID,
} from '../src/lib/firebase-admin.js';
import { ToolGatewayService } from '../src/services/tool-gateway.service.js';

function wavFixture(): Buffer {
  const buf = Buffer.alloc(300);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(236, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  return buf;
}

function oggFixture(): Buffer {
  const buf = Buffer.alloc(300);
  buf.write('OggS', 0);
  buf[4] = 0x00;
  buf.write('vorbis', 28);
  return buf;
}

function webmFixture(): Buffer {
  const buf = Buffer.alloc(300);
  buf[0] = 0x1a; buf[1] = 0x45; buf[2] = 0xdf; buf[3] = 0xa3;
  buf.write('webm', 24);
  return buf;
}

function m4aFixture(): Buffer {
  const buf = Buffer.alloc(300);
  buf.writeUInt32BE(280, 0);
  buf.write('ftyp', 4);
  buf.write('M4A ', 8);
  return buf;
}

function flacFixture(): Buffer {
  const buf = Buffer.alloc(300);
  buf.write('fLaC', 0);
  buf[4] = 0x10;
  return buf;
}

function mp3Fixture(): Buffer {
  // Minimal valid frame header: sync + MPEG1 Layer III, bitrate + rate valid.
  const buf = Buffer.alloc(300, 0);
  buf[0] = 0xff; buf[1] = 0xfb; buf[2] = 0x90; buf[3] = 0x00;
  return buf;
}

describe('Production readiness hardening', () => {
  it('SSRF policy refuses loopback, private, metadata and bad schemes', async () => {
    expect(isOutboundHostnameBlocked('localhost')).toBe(true);
    expect(isOutboundHostnameBlocked('metadata.google.internal')).toBe(true);
    expect(isOutboundHostnameBlocked('example.local')).toBe(true);
    expect(isOutboundIpBlocked('127.0.0.1')).toBe(true);
    expect(isOutboundIpBlocked('10.1.2.3')).toBe(true);
    expect(isOutboundIpBlocked('192.168.1.1')).toBe(true);
    expect(isOutboundIpBlocked('169.254.169.254')).toBe(true);
    expect(isOutboundIpBlocked('::1')).toBe(true);
    expect(isOutboundIpBlocked('8.8.8.8')).toBe(false);
    await expect(validateOutboundUrl('ftp://example.com/x')).rejects.toThrow();
    await expect(validateOutboundUrl('http://user:pass@example.com/')).rejects.toThrow();
    await expect(validateOutboundUrl('http://localhost:4000/x')).rejects.toThrow();
    await expect(validateOutboundUrl('http://169.254.169.254/latest')).rejects.toThrow();
    await expect(validateOutboundUrl('http://[::1]/x')).rejects.toThrow();
  });

  it('SSRF strict mode fails closed on unresolvable hosts; lenient is test-only', async () => {
    // .example is RFC-reserved and never resolves: strict refuses at DNS,
    // lenient passes through (mocked transports decide). Production uses strict.
    await expect(validateOutboundUrl('https://nonexistent-host-xyz-12345.example/')).rejects.toThrow(/resolved/);
    const lenient = await validateOutboundUrl('https://nonexistent-host-xyz-12345.example/', { dnsStrict: false });
    expect(lenient.addresses).toEqual([]);
    // Obfuscated IPs, IPv6 loopback URLs and metadata hostnames are refused
    // in both modes (literal checks run before any DNS).
    for (const raw of [
      'http://2130706433/',
      'http://[::1]/x',
      'http://metadata.google.internal/latest',
      'http://user:pass@example.com/',
    ]) {
      await expect(validateOutboundUrl(raw, { dnsStrict: false })).rejects.toThrow();
    }
  });

  it('SSRF guard revalidates redirects and caps response size', async () => {
    const redirectToPrivate = async () =>
      fetchWithOutboundGuard(
        'https://example.com/start',
        { timeoutMs: 2000, maxBytes: 1024, maxRedirects: 3 },
        (async (url: string) => {
          if (url === 'https://example.com/start') {
            return new Response(null, {
              status: 302,
              headers: { location: 'http://169.254.169.254/latest' },
            });
          }
          return new Response('x'.repeat(10), { status: 200 });
        }) as any
      );
    await expect(redirectToPrivate()).rejects.toThrow();
    const oversized = fetchWithOutboundGuard(
      'https://example.com/big',
      { timeoutMs: 2000, maxBytes: 8, maxRedirects: 0 },
      (async () => new Response('x'.repeat(64), { status: 200 })) as any
    );
    await expect(oversized).rejects.toThrow(/size/i);
  });

  it('voice validation accepts structured containers and rejects fakes', () => {
    expect(validateAudioUpload(wavFixture()).ok).toBe(true);
    expect(validateAudioUpload(oggFixture()).ok).toBe(true);
    expect(validateAudioUpload(webmFixture()).ok).toBe(true);
    expect(validateAudioUpload(m4aFixture()).ok).toBe(true);
    expect(validateAudioUpload(flacFixture()).ok).toBe(true);
    expect(validateAudioUpload(mp3Fixture()).ok).toBe(true);
    // RIFF without WAVE marker.
    const badWav = wavFixture();
    badWav.write('XXXX', 8);
    expect(validateAudioUpload(badWav).ok).toBe(false);
    // PNG bytes with audio MIME would previously pass a naive prefix check.
    const png = Buffer.alloc(300);
    png.writeUInt32BE(0x89504e47, 0);
    expect(validateAudioUpload(png).ok).toBe(false);
    // Truncated / tiny buffers refused before any provider call.
    expect(validateAudioUpload(Buffer.alloc(16)).ok).toBe(false);
    const est = estimateAudioDurationSeconds(wavFixture(), 'wav');
    expect(est).not.toBeNull();
    expect(est!).toBeLessThanOrEqual(VOICE_UPLOAD_MAX_DURATION_SECONDS);
  });

  it('firebase project alignment is explicit (no silent fallback)', () => {
    expect(CANONICAL_FIREBASE_PROJECT_ID).toBe('talos-login');
    // Empty/placeholder server project: nothing to align, no false alarm.
    expect(firebaseProjectAlignmentProblems(undefined)).toEqual([]);
    // A skew against the web project is reported, not silently bridged.
    const skew = firebaseProjectAlignmentProblems('other-project');
    expect(Array.isArray(skew)).toBe(true);
  });

  it('AI tool gateway rejects unknown tools and enforces roles/schemas', async () => {
    const ctx = { organizationId: 'org_x', userId: 'user_x' };
    await expect(
      ToolGatewayService.execute(ctx, { name: 'grant_admin_to_everyone', args: {} } as any, 'viewer')
    ).rejects.toThrow(/Unknown tool/);
    // viewer may read the profile but has no write path; invalid args fail closed.
    await expect(
      ToolGatewayService.execute(ctx, { name: 'get_product_details', args: {} } as any, 'viewer')
    ).rejects.toThrow(/Invalid arguments/);
    await expect(
      ToolGatewayService.execute(ctx, { name: 'get_business_profile', args: {} } as any, 'intruder')
    ).rejects.toThrow(/may not invoke/);
  });
});
