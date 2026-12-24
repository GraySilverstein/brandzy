import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { createContactService, getBrevoConfig } from './contact-service.mjs';

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number.parseInt(process.env.PORT || '4173', 10);
const DIST_DIR = path.resolve(process.env.DIST_DIR || path.join(process.cwd(), 'dist'));
const STORE_PATH = path.resolve(process.env.LEAD_STORE_PATH || path.join(process.cwd(), 'data', 'leads.json'));
const MAX_BODY_BYTES = 32 * 1024;

const DEFAULT_FRAME_ANCESTORS =
  "'self' https://*.wixsite.com https://*.wixstudio.com https://*.wixstudio.io https://*.editorx.io";

const FRAME_ANCESTORS = (process.env.FRAME_ANCESTORS || DEFAULT_FRAME_ANCESTORS).trim();
if (FRAME_ANCESTORS.split(/\s+/).includes('*')) {
  throw new Error('FRAME_ANCESTORS must not contain a wildcard origin.');
}

const EXTRA_CONNECT_SRC = (process.env.CSP_CONNECT_SRC || '')
  .split(/\s+/)
  .map((part) => part.trim())
  .filter(Boolean)
  .join(' ');

const CORS_ORIGINS = new Set(
  (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
);

const FORCE_HTTPS = process.env.FORCE_HTTPS === '1';
const ENABLE_HSTS = process.env.ENABLE_HSTS === '1';

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self'${EXTRA_CONNECT_SRC ? ` ${EXTRA_CONNECT_SRC}` : ''}`,
  `frame-ancestors ${FRAME_ANCESTORS}`,
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "frame-src 'none'",
].join('; ');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.map': 'application/json; charset=utf-8',
};

const contactService = createContactService({
  storePath: STORE_PATH,
  brevo: getBrevoConfig(process.env),
});

function baseHeaders() {
  const headers = {
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  };
  if (ENABLE_HSTS) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (origin && CORS_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
}

function sendJson(req, res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    ...baseHeaders(),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

function redirectToHttps(req, res) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto !== 'https') {
    const host = req.headers.host || 'localhost';
    res.writeHead(308, { Location: `https://${host}${req.url || '/'}` });
    res.end();
    return true;
  }
  return false;
}

async function readJsonBody(req) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return { error: 'UNSUPPORTED_MEDIA_TYPE', statusCode: 415 };
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      return { error: 'PAYLOAD_TOO_LARGE', statusCode: 413 };
    }
    chunks.push(chunk);
  }

  try {
    return { value: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return { error: 'INVALID_JSON', statusCode: 400 };
  }
}

async function handleApi(req, res, pathname) {
  applyCors(req, res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, baseHeaders());
    res.end();
    return;
  }

  if (pathname === '/api/health' && (req.method === 'GET' || req.method === 'HEAD')) {
    sendJson(req, res, 200, {
      ok: true,
      service: 'brandzy-contact',
      email: getBrevoConfig(process.env) ? 'configured' : 'not_configured',
    });
    return;
  }

  if (pathname === '/api/enquiry' && req.method === 'POST') {
    const body = await readJsonBody(req);
    if (body.error) {
      const message =
        body.error === 'PAYLOAD_TOO_LARGE'
          ? 'The enquiry is too large.'
          : body.error === 'UNSUPPORTED_MEDIA_TYPE'
            ? 'Content-Type must be application/json.'
            : 'The enquiry payload is not valid JSON.';
      sendJson(req, res, body.statusCode, { ok: false, code: body.error, errors: {}, message });
      return;
    }
    const result = await contactService.submit(body.value);
    sendJson(req, res, result.statusCode, result.body);
    return;
  }

  sendJson(req, res, 404, { ok: false, code: 'NOT_FOUND', message: 'API route not found.' });
}

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { ...baseHeaders(), 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
    res.end('Method not allowed');
    return;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { ...baseHeaders(), 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }

  const relative = decoded.replace(/^\/+/, '');
  let filePath = path.resolve(DIST_DIR, relative);
  if (!filePath.startsWith(DIST_DIR + path.sep) && filePath !== DIST_DIR) {
    res.writeHead(403, { ...baseHeaders(), 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let stat = null;
  try {
    stat = await fs.stat(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      stat = await fs.stat(filePath);
    }
  } catch {
    stat = null;
  }

  // SPA fallback for direct route access and refresh (no file extension).
  if (!stat && path.extname(decoded) === '') {
    filePath = path.join(DIST_DIR, 'index.html');
    try {
      stat = await fs.stat(filePath);
    } catch {
      stat = null;
    }
  }

  if (!stat) {
    res.writeHead(404, { ...baseHeaders(), 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const isHashedAsset = filePath.includes(`${path.sep}assets${path.sep}`);
  const cacheControl = isHashedAsset
    ? 'public, max-age=31536000, immutable'
    : ext === '.html'
      ? 'no-cache'
      : 'public, max-age=3600';

  const headers = {
    ...baseHeaders(),
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
  };

  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const data = await fs.readFile(filePath);
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  try {
    if (FORCE_HTTPS && redirectToHttps(req, res)) return;

    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url.pathname);
      return;
    }
    await serveStatic(req, res, url.pathname);
  } catch (error) {
    console.error('[brandzy-server] request error', error && error.name ? error.name : 'Error');
    if (!res.headersSent) {
      res.writeHead(500, { ...baseHeaders(), 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Server error');
    } else {
      res.end();
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[brandzy-editorial] serving ${DIST_DIR} at http://${HOST}:${PORT}`);
  console.log(`[brandzy-editorial] lead store: ${STORE_PATH}`);
  console.log(`[brandzy-editorial] Brevo: ${getBrevoConfig(process.env) ? 'configured' : 'not configured (leads stored only)'}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
