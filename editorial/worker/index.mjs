/**
 * Brandzy production Worker for Freebuff Sites (Cloudflare Workers).
 *
 * Serves the built Vite SPA from env.ASSETS and handles the contact API on
 * /api/health and /api/enquiry. Enquiries are stored in the D1 binding DB.
 * Optional Brevo delivery uses Worker secrets; with no secrets configured the
 * health endpoint reports "not_configured" and no email is sent.
 */

import {
  validateEnquiry,
  buildDedupeKey,
  buildRateLimitKey,
  escapeHtml,
  CONSENT_VERSION,
  DEDUPE_WINDOW_MS,
  RATE_MAX_PER_WINDOW,
  RATE_WINDOW_MS,
} from '../shared/lead-validation.mjs';

const SUCCESS_MESSAGE = 'Thank you. Your enquiry has been received.';
const DUPLICATE_MESSAGE = 'Thank you. We already have your enquiry and will be in touch.';
const ERROR_MESSAGE = 'We could not save your enquiry. Please try again in a moment.';
const RATE_LIMIT_MESSAGE = 'Too many enquiries were sent from this email address. Please wait a few minutes and try again.';
const MAX_BODY_BYTES = 32 * 1024;

const FRAME_ANCESTORS = "'self' https://smartyadnan686.wixsite.com";
// Freebuff Sites injects the Cloudflare Web Analytics beacon at the edge.
// Allow only that exact script host and its report endpoint so the browser
// does not log CSP errors; no other third-party origins are allowed.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https://cloudflareinsights.com",
  `frame-ancestors ${FRAME_ANCESTORS}`,
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "frame-src 'none'",
].join('; ');

function applySecurityHeaders(headers) {
  headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  headers.delete('X-Frame-Options');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  headers.set('Strict-Transport-Security', 'max-age=31536000');
}

function jsonResponse(request, statusCode, payload) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  applySecurityHeaders(headers);
  const body = request.method === 'HEAD' ? null : JSON.stringify(payload);
  return new Response(body, { status: statusCode, headers });
}

function withHeaders(response, extraHeaders) {
  const headers = new Headers(response.headers);
  applySecurityHeaders(headers);
  for (const [name, value] of Object.entries(extraHeaders)) headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function getBrevoConfig(env) {
  const apiKey = (env.BREVO_API_KEY || '').trim();
  if (!apiKey) return null;
  return {
    apiKey,
    senderEmail: (env.BREVO_SENDER_EMAIL || '').trim(),
    internalEmail: (env.BREVO_INTERNAL_EMAIL || '').trim(),
    senderName: (env.BREVO_SENDER_NAME || '').trim() || 'Brandzy Studio',
  };
}

async function sendBrevoEmail(apiKey, message) {
  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': apiKey,
      },
      body: JSON.stringify(message),
    });
    if (response.ok) return { status: 'sent' };
    console.error('[brandzy-contact] Brevo request failed', response.status);
    return { status: 'failed', code: `http_${response.status}` };
  } catch (error) {
    console.error('[brandzy-contact] Brevo network error', error && error.name ? error.name : 'Error');
    return { status: 'failed', code: 'network_error' };
  }
}

async function sendNotifications(lead, config) {
  if (!config) {
    return { acknowledgementStatus: 'skipped_not_configured', notifyStatus: 'skipped_not_configured' };
  }

  let acknowledgementStatus = 'skipped_not_configured';
  let notifyStatus = 'skipped_not_configured';

  if (config.senderEmail) {
    const ack = await sendBrevoEmail(config.apiKey, {
      sender: { email: config.senderEmail, name: config.senderName },
      to: [{ email: lead.email, name: lead.name }],
      subject: 'Thank you for contacting Brandzy',
      htmlContent:
        `<p>Hello ${escapeHtml(lead.name)},</p>` +
        '<p>Thank you for contacting Brandzy. We have received your enquiry and will reply to this email address.</p>' +
        `<p><strong>What you sent us</strong><br>${lead.serviceTitle ? `Service interest: ${escapeHtml(lead.serviceTitle)}<br>` : ''}` +
        `${escapeHtml(lead.message).replace(/\n/g, '<br>')}</p>` +
        '<p>This message is a response to your enquiry. You have not been added to a marketing list.</p>' +
        '<p>Brandzy — Building Brands</p>',
    });
    acknowledgementStatus = ack.status;
  }

  if (config.senderEmail && config.internalEmail) {
    const notify = await sendBrevoEmail(config.apiKey, {
      sender: { email: config.senderEmail, name: config.senderName },
      to: [{ email: config.internalEmail }],
      replyTo: { email: lead.email, name: lead.name },
      subject: `New website enquiry — ${lead.serviceTitle || 'General'}`,
      htmlContent:
        `<p><strong>Name:</strong> ${escapeHtml(lead.name)}</p>` +
        `<p><strong>Email:</strong> ${escapeHtml(lead.email)}</p>` +
        `<p><strong>Company:</strong> ${escapeHtml(lead.company || '—')}</p>` +
        `<p><strong>Website:</strong> ${escapeHtml(lead.websiteUrl || '—')}</p>` +
        `<p><strong>Service interest:</strong> ${escapeHtml(lead.serviceTitle || 'Not sure yet')}</p>` +
        `<p><strong>Source:</strong> ${escapeHtml(lead.source)}</p>` +
        `<p><strong>Message:</strong><br>${escapeHtml(lead.message).replace(/\n/g, '<br>')}</p>` +
        '<p>Lead status: new. Reply to this email to contact the enquirer.</p>',
    });
    notifyStatus = notify.status;
  }

  return { acknowledgementStatus, notifyStatus };
}

let schemaPromise = null;

async function ensureSchema(env) {
  if (!env.DB) throw new Error('D1 binding DB is missing');
  if (!schemaPromise) {
    schemaPromise = env.DB.batch([
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS leads (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL,
          company TEXT NOT NULL DEFAULT '',
          website_url TEXT NOT NULL DEFAULT '',
          service_slug TEXT NOT NULL DEFAULT '',
          service_title TEXT NOT NULL DEFAULT '',
          message TEXT NOT NULL,
          consent INTEGER NOT NULL,
          consent_version TEXT NOT NULL,
          source TEXT NOT NULL,
          page_url TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'new',
          created_at TEXT NOT NULL,
          dedupe_key TEXT NOT NULL,
          acknowledgement_status TEXT NOT NULL DEFAULT 'skipped_not_configured',
          notify_status TEXT NOT NULL DEFAULT 'skipped_not_configured'
        )`,
      ),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_leads_dedupe ON leads (dedupe_key, created_at)'),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS rate_limits (
          key TEXT PRIMARY KEY,
          count INTEGER NOT NULL,
          window_start INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        )`,
      ),
    ]).catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  await schemaPromise;
}

async function submitEnquiry(env, payload) {
  const meta =
    payload && typeof payload === 'object' && typeof payload.elapsedMs === 'number'
      ? { elapsedMs: payload.elapsedMs }
      : {};
  const validation = validateEnquiry(payload, meta);
  if (validation.bot) {
    return { statusCode: 200, body: { ok: true, duplicate: false, message: SUCCESS_MESSAGE } };
  }
  if (!validation.ok) {
    return {
      statusCode: 400,
      body: {
        ok: false,
        code: 'VALIDATION_FAILED',
        errors: validation.errors,
        message: 'Please check the highlighted fields.',
      },
    };
  }

  try {
    await ensureSchema(env);
  } catch (error) {
    console.error('[brandzy-contact] schema setup failed', error && error.name ? error.name : 'Error');
    return { statusCode: 500, body: { ok: false, code: 'SAVE_FAILED', errors: {}, message: ERROR_MESSAGE } };
  }

  const value = validation.value;
  const timestamp = Date.now();
  const dedupeKey = buildDedupeKey(value);
  const cutoff = new Date(timestamp - DEDUPE_WINDOW_MS).toISOString();

  try {
    const duplicate = await env.DB.prepare(
      'SELECT id FROM leads WHERE dedupe_key = ? AND created_at > ? LIMIT 1',
    )
      .bind(dedupeKey, cutoff)
      .first();
    if (duplicate) {
      return { statusCode: 200, body: { ok: true, duplicate: true, message: DUPLICATE_MESSAGE } };
    }

    await env.DB.prepare('DELETE FROM rate_limits WHERE expires_at <= ?').bind(timestamp).run();
    const rateKey = buildRateLimitKey(value.email, timestamp);
    const current = await env.DB.prepare('SELECT count FROM rate_limits WHERE key = ?').bind(rateKey).first();
    if (current && Number(current.count) >= RATE_MAX_PER_WINDOW) {
      return {
        statusCode: 429,
        body: {
          ok: false,
          code: 'RATE_LIMITED',
          errors: { form: RATE_LIMIT_MESSAGE },
          message: RATE_LIMIT_MESSAGE,
        },
      };
    }

    const lead = {
      id: crypto.randomUUID(),
      name: value.name,
      email: value.email,
      company: value.company,
      websiteUrl: value.websiteUrl,
      serviceSlug: value.serviceSlug,
      serviceTitle: value.serviceTitle,
      message: value.message,
      consent: value.consent ? 1 : 0,
      consentVersion: CONSENT_VERSION,
      source: value.source,
      pageUrl: value.pageUrl,
      status: 'new',
      createdAt: new Date(timestamp).toISOString(),
      dedupeKey,
      acknowledgementStatus: 'pending',
      notifyStatus: 'pending',
    };

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO leads (
          id, name, email, company, website_url, service_slug, service_title, message,
          consent, consent_version, source, page_url, status, created_at, dedupe_key,
          acknowledgement_status, notify_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        lead.id,
        lead.name,
        lead.email,
        lead.company,
        lead.websiteUrl,
        lead.serviceSlug,
        lead.serviceTitle,
        lead.message,
        lead.consent,
        lead.consentVersion,
        lead.source,
        lead.pageUrl,
        lead.status,
        lead.createdAt,
        lead.dedupeKey,
        lead.acknowledgementStatus,
        lead.notifyStatus,
      ),
      env.DB.prepare(
        `INSERT INTO rate_limits (key, count, window_start, expires_at) VALUES (?, 1, ?, ?)
         ON CONFLICT(key) DO UPDATE SET count = count + 1`,
      ).bind(rateKey, timestamp, timestamp + RATE_WINDOW_MS),
    ]);

    let emailStatus = {
      acknowledgementStatus: 'skipped_not_configured',
      notifyStatus: 'skipped_not_configured',
    };
    const brevo = getBrevoConfig(env);
    if (brevo) {
      try {
        emailStatus = await sendNotifications(lead, brevo);
      } catch (error) {
        console.error('[brandzy-contact] notification error', error && error.name ? error.name : 'Error');
        emailStatus = { acknowledgementStatus: 'failed', notifyStatus: 'failed' };
      }
    }

    if (emailStatus.acknowledgementStatus !== 'skipped_not_configured') {
      try {
        await env.DB.prepare(
          'UPDATE leads SET acknowledgement_status = ?, notify_status = ? WHERE id = ?',
        )
          .bind(emailStatus.acknowledgementStatus, emailStatus.notifyStatus, lead.id)
          .run();
      } catch (error) {
        console.error('[brandzy-contact] status update failed', error && error.name ? error.name : 'Error');
      }
    }

    return { statusCode: 201, body: { ok: true, duplicate: false, message: SUCCESS_MESSAGE } };
  } catch (error) {
    console.error('[brandzy-contact] save failed', error && error.name ? error.name : 'Error');
    return { statusCode: 500, body: { ok: false, code: 'SAVE_FAILED', errors: {}, message: ERROR_MESSAGE } };
  }
}

async function handleApi(request, env, url) {
  if (request.method === 'OPTIONS') {
    const headers = new Headers();
    applySecurityHeaders(headers);
    return new Response(null, { status: 204, headers });
  }

  if (url.pathname === '/api/health' && (request.method === 'GET' || request.method === 'HEAD')) {
    return jsonResponse(request, 200, {
      ok: true,
      service: 'brandzy-contact',
      email: getBrevoConfig(env) ? 'configured' : 'not_configured',
    });
  }

  if (url.pathname === '/api/enquiry' && request.method === 'POST') {
    const contentType = (request.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return jsonResponse(request, 415, {
        ok: false,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        errors: {},
        message: 'Content-Type must be application/json.',
      });
    }

    let text;
    try {
      text = await request.text();
    } catch {
      return jsonResponse(request, 400, {
        ok: false,
        code: 'INVALID_JSON',
        errors: {},
        message: 'The enquiry payload is not valid JSON.',
      });
    }
    if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
      return jsonResponse(request, 413, {
        ok: false,
        code: 'PAYLOAD_TOO_LARGE',
        errors: {},
        message: 'The enquiry is too large.',
      });
    }

    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      return jsonResponse(request, 400, {
        ok: false,
        code: 'INVALID_JSON',
        errors: {},
        message: 'The enquiry payload is not valid JSON.',
      });
    }

    const result = await submitEnquiry(env, payload);
    return jsonResponse(request, result.statusCode, result.body);
  }

  return jsonResponse(request, 404, { ok: false, code: 'NOT_FOUND', message: 'API route not found.' });
}

function cacheControlFor(pathname) {
  if (pathname.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  if (pathname.startsWith('/brand/') || pathname.startsWith('/editorial/')) return 'public, max-age=86400';
  if (pathname === '/robots.txt' || pathname === '/sitemap.xml' || pathname === '/site.webmanifest') {
    return 'public, max-age=3600';
  }
  if (pathname === '/_headers' || pathname === '/_redirects') return 'no-store';
  return 'public, max-age=0, must-revalidate';
}

async function handleStatic(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const headers = new Headers({ 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
    applySecurityHeaders(headers);
    return new Response(request.method === 'HEAD' ? null : 'Method not allowed', { status: 405, headers });
  }

  const url = new URL(request.url);
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    const headers = new Headers({ 'Content-Type': 'text/plain; charset=utf-8' });
    applySecurityHeaders(headers);
    return new Response('Bad request', { status: 400, headers });
  }

  if (pathname.length > 1 && pathname.endsWith('/')) {
    const normalized = new URL(url.toString());
    normalized.pathname = pathname.replace(/\/+$/, '');
    const redirect = new Response(null, { status: 308, headers: { Location: normalized.toString() } });
    applySecurityHeaders(redirect.headers);
    return redirect;
  }

  const hasHtmlExtension = /\.html?$/i.test(pathname);
  const hasOtherExtension = /\.[a-zA-Z0-9]+$/.test(pathname) && !hasHtmlExtension;
  const isReservedAsset = pathname.startsWith('/assets/') || pathname.startsWith('/brand/') || pathname.startsWith('/editorial/');
  const expectsAsset = hasOtherExtension || isReservedAsset;

  const assetResponse = await env.ASSETS.fetch(request);
  const assetContentType = (assetResponse.headers.get('content-type') || '').toLowerCase();
  const returnedHtmlFallback = expectsAsset && assetContentType.startsWith('text/html');

  if (assetResponse.status !== 404 && !returnedHtmlFallback) {
    return withHeaders(assetResponse, { 'Cache-Control': cacheControlFor(url.pathname) });
  }

  if (returnedHtmlFallback) {
    const headers = new Headers({ 'Content-Type': 'text/plain; charset=utf-8' });
    applySecurityHeaders(headers);
    return new Response(request.method === 'HEAD' ? null : 'Not found', {
      status: 404,
      headers: { ...Object.fromEntries(headers), 'Cache-Control': 'no-store' },
    });
  }

  if (hasOtherExtension || isReservedAsset) {
    return withHeaders(assetResponse, { 'Cache-Control': 'no-store' });
  }

  const indexUrl = new URL('/index.html', url);
  const indexRequest = new Request(indexUrl.toString(), {
    method: 'GET',
    headers: request.headers,
  });
  const indexResponse = await env.ASSETS.fetch(indexRequest);
  const response = withHeaders(indexResponse, {
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'Content-Type': 'text/html; charset=utf-8',
  });
  if (request.method === 'HEAD') {
    return new Response(null, { status: response.status, statusText: response.statusText, headers: response.headers });
  }
  return response;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return handleApi(request, env, url);
    }
    return handleStatic(request, env);
  },
};
