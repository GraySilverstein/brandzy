import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateEnquiry,
  normalizeWebsiteUrl,
  buildDedupeKey,
  buildRateLimitKey,
  hashKey,
  escapeHtml,
  RATE_MAX_PER_WINDOW,
  RATE_WINDOW_MS,
  SERVICE_SLUGS,
  SERVICE_TITLES,
} from '../velo/backend/lead-validation.js';

const validPayload = {
  name: '  Asha   Rao ',
  email: '  ASHA@Example.COM ',
  company: ' Rao Studio ',
  websiteUrl: 'example.com',
  serviceSlug: 'search-engine-optimization',
  message: 'We need help improving organic traffic for our service pages.',
  consent: true,
  source: 'contact_page',
  pageUrl: 'https://brandzy.ai/contact',
  elapsedMs: 2500,
};

test('accepts a valid enquiry and normalises fields', () => {
  const result = validateEnquiry(validPayload);
  assert.equal(result.ok, true);
  assert.equal(result.bot, false);
  assert.deepEqual(result.errors, {});
  assert.equal(result.value.name, 'Asha Rao');
  assert.equal(result.value.email, 'asha@example.com');
  assert.equal(result.value.company, 'Rao Studio');
  assert.equal(result.value.websiteUrl, 'https://example.com/');
  assert.equal(result.value.serviceTitle, 'Search Engine Optimization');
  assert.equal(result.value.consent, true);
});

test('treats empty payload safely', () => {
  const result = validateEnquiry(null);
  assert.equal(result.ok, false);
  assert.equal(result.value, null);
  assert.ok(result.errors.form);
});

test('rejects invalid email', () => {
  const result = validateEnquiry({ ...validPayload, email: 'not-an-email' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.email);
});

test('rejects missing consent', () => {
  const result = validateEnquiry({ ...validPayload, consent: false });
  assert.equal(result.ok, false);
  assert.ok(result.errors.consent);
});

test('rejects short name and short message', () => {
  const result = validateEnquiry({ ...validPayload, name: 'A', message: 'Too short' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.name);
  assert.ok(result.errors.message);
});

test('rejects unknown service slug', () => {
  const result = validateEnquiry({ ...validPayload, serviceSlug: 'unknown-service' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.serviceSlug);
});

test('allows empty service interest', () => {
  const result = validateEnquiry({ ...validPayload, serviceSlug: '' });
  assert.equal(result.ok, true);
  assert.equal(result.value.serviceTitle, '');
});

test('rejects unsafe or malformed website URLs', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://example.com', 'http://localhost', 'http://user:pass@example.com']) {
    const result = validateEnquiry({ ...validPayload, websiteUrl: url });
    assert.equal(result.ok, false, url);
    assert.ok(result.errors.websiteUrl, url);
  }
  assert.equal(normalizeWebsiteUrl('brandzy.ai'), 'https://brandzy.ai/');
  assert.equal(normalizeWebsiteUrl(''), '');
});

test('honeypot and impossible-fast submissions are treated as bots without error details', () => {
  const hp = validateEnquiry({ ...validPayload, hpField: 'spam' });
  assert.equal(hp.ok, false);
  assert.equal(hp.bot, true);
  assert.deepEqual(hp.errors, {});

  const fast = validateEnquiry({ ...validPayload, elapsedMs: 200 });
  assert.equal(fast.ok, false);
  assert.equal(fast.bot, true);
});

test('dedupe key is stable across case and whitespace, and changes with service or message', () => {
  const a = { email: 'ASHA@example.com ', serviceSlug: 'content-marketing', message: 'Hello   there,\nneed help.' };
  const b = { email: 'asha@example.com', serviceSlug: 'content-marketing', message: ' hello there, need help. ' };
  const c = { ...a, serviceSlug: 'search-engine-optimization' };
  const d = { ...a, message: 'Different message.' };
  assert.equal(buildDedupeKey(a), buildDedupeKey(b));
  assert.notEqual(buildDedupeKey(a), buildDedupeKey(c));
  assert.notEqual(buildDedupeKey(a), buildDedupeKey(d));
});

test('rate limit key is stable within a window and changes in the next window', () => {
  const base = 1_700_000_000_000;
  const within = base + 1000;
  const nextWindow = base + RATE_WINDOW_MS + 1000;
  assert.equal(buildRateLimitKey('A@example.com', base), buildRateLimitKey('a@example.com ', within));
  assert.notEqual(buildRateLimitKey('a@example.com', base), buildRateLimitKey('a@example.com', nextWindow));
  assert.ok(RATE_MAX_PER_WINDOW > 0);
});

test('hashKey is deterministic and returns 16 hex characters', () => {
  assert.equal(hashKey('brandzy'), hashKey('brandzy'));
  assert.match(hashKey('brandzy'), /^[0-9a-f]{16}$/);
  assert.notEqual(hashKey('brandzy'), hashKey('brandzy2'));
});

test('escapeHtml neutralises markup', () => {
  assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
});

test('service slug and title maps stay in sync', () => {
  assert.equal(SERVICE_SLUGS.length, 12);
  assert.deepEqual(Object.keys(SERVICE_TITLES).sort(), [...SERVICE_SLUGS].sort());
});
