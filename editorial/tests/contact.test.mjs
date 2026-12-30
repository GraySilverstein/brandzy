import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  validateEnquiry,
  normalizeWebsiteUrl,
  buildDedupeKey,
  buildRateLimitKey,
  hashKey,
  SERVICE_SLUGS,
  SERVICE_TITLES,
  RATE_WINDOW_MS,
} from '../shared/lead-validation.mjs';
import { createContactService, getBrevoConfig } from '../server/contact-service.mjs';
import { CONTACT, CONTACT_COLUMNS } from '../shared/contact-config.mjs';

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

async function withTempStore(run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'brandzy-contact-test-'));
  try {
    return await run(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('accepts a valid enquiry and normalises fields', () => {
  const result = validateEnquiry(validPayload);
  assert.equal(result.ok, true);
  assert.equal(result.bot, false);
  assert.deepEqual(result.errors, {});
  assert.equal(result.value.name, 'Asha Rao');
  assert.equal(result.value.email, 'asha@example.com');
  assert.equal(result.value.company, 'Rao Studio');
  assert.equal(result.value.websiteUrl, 'https://example.com/');
  assert.equal(result.value.serviceTitle, 'SEO');
  assert.equal(result.value.consent, true);
});

test('rejects invalid email, missing consent, short fields and unknown services', () => {
  assert.ok(validateEnquiry({ ...validPayload, email: 'not-an-email' }).errors.email);
  assert.ok(validateEnquiry({ ...validPayload, consent: false }).errors.consent);
  const short = validateEnquiry({ ...validPayload, name: 'A', message: 'Too short' });
  assert.ok(short.errors.name);
  assert.ok(short.errors.message);
  assert.ok(validateEnquiry({ ...validPayload, serviceSlug: 'unknown-service' }).errors.serviceSlug);
  assert.equal(validateEnquiry({ ...validPayload, serviceSlug: '' }).ok, true);
});

test('rejects unsafe website URLs and treats honeypot or fast submissions as bots', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://example.com', 'http://localhost']) {
    assert.equal(validateEnquiry({ ...validPayload, websiteUrl: url }).ok, false, url);
  }
  assert.equal(normalizeWebsiteUrl('brandzy.ai'), 'https://brandzy.ai/');
  const hp = validateEnquiry({ ...validPayload, hpField: 'spam' });
  assert.equal(hp.bot, true);
  assert.deepEqual(hp.errors, {});
  const fast = validateEnquiry({ ...validPayload, elapsedMs: 200 });
  assert.equal(fast.bot, true);
});

test('dedupe and rate-limit keys are stable and service slug maps stay in sync', () => {
  const a = { email: 'ASHA@example.com ', serviceSlug: 'content-marketing', message: 'Hello   there,\nneed help.' };
  const b = { email: 'asha@example.com', serviceSlug: 'content-marketing', message: ' hello there, need help. ' };
  assert.equal(buildDedupeKey(a), buildDedupeKey(b));
  assert.notEqual(buildDedupeKey(a), buildDedupeKey({ ...a, serviceSlug: 'search-engine-optimization' }));
  const base = 1_700_000_000_000;
  assert.equal(buildRateLimitKey('A@example.com', base), buildRateLimitKey('a@example.com ', base + 1000));
  assert.notEqual(buildRateLimitKey('a@example.com', base), buildRateLimitKey('a@example.com', base + RATE_WINDOW_MS + 1000));
  assert.match(hashKey('brandzy'), /^[0-9a-f]{16}$/);
  assert.equal(SERVICE_SLUGS.length, 12);
  assert.deepEqual(Object.keys(SERVICE_TITLES).sort(), [...SERVICE_SLUGS].sort());
});

test('stores a valid lead, reports duplicate and handles concurrent duplicate submissions', async () => {
  await withTempStore(async (dir) => {
    const storePath = path.join(dir, 'leads.json');
    const service = createContactService({ storePath, now: () => 1_800_000_000_000 });

    const first = await service.submit(validPayload);
    assert.equal(first.statusCode, 201);
    assert.equal(first.body.ok, true);
    assert.equal(first.body.duplicate, false);

    const second = await service.submit({ ...validPayload, name: 'Asha Rao', email: 'asha@example.com' });
    assert.equal(second.statusCode, 200);
    assert.equal(second.body.duplicate, true);

    const store = JSON.parse(await fs.readFile(storePath, 'utf8'));
    assert.equal(store.leads.length, 1);
    assert.equal(store.leads[0].status, 'new');
    assert.equal(store.leads[0].acknowledgementStatus, 'skipped_not_configured');
    assert.equal(store.leads[0].notifyStatus, 'skipped_not_configured');
    assert.equal(store.leads[0].consent, true);

    const concurrentStore = path.join(dir, 'concurrent.json');
    const concurrent = createContactService({ storePath: concurrentStore, now: () => 1_800_000_000_000 });
    const payload = { ...validPayload, message: 'Please review our product pages for search improvements.' };
    const results = await Promise.all([concurrent.submit(payload), concurrent.submit(payload)]);
    const statuses = results.map((item) => item.statusCode).sort();
    assert.deepEqual(statuses, [200, 201]);
    const concurrentData = JSON.parse(await fs.readFile(concurrentStore, 'utf8'));
    assert.equal(concurrentData.leads.length, 1);
  });
});

test('rejects invalid payloads and rate-limits repeated distinct enquiries', async () => {
  await withTempStore(async (dir) => {
    const storePath = path.join(dir, 'leads.json');
    const service = createContactService({ storePath, now: () => 1_800_000_000_000 });

    const invalid = await service.submit({ ...validPayload, email: 'bad' });
    assert.equal(invalid.statusCode, 400);
    assert.ok(invalid.body.errors.email);
    assert.equal(JSON.parse(await fs.readFile(storePath, 'utf8').catch(() => '{"leads":[]}')).leads.length, 0);

    for (let index = 1; index <= 5; index += 1) {
      const result = await service.submit({
        ...validPayload,
        message: `Enquiry number ${index} with enough detail to be valid.`,
      });
      assert.equal(result.statusCode, 201, `enquiry ${index}`);
    }
    const limited = await service.submit({
      ...validPayload,
      message: 'Enquiry number 6 which should be rate limited.',
    });
    assert.equal(limited.statusCode, 429);
    assert.equal(limited.body.code, 'RATE_LIMITED');
  });
});

test('sends Brevo notifications when configured and keeps the lead when email fails', async () => {
  await withTempStore(async (dir) => {
    const calls = [];
    const fetchImpl = async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 201 };
    };
    const storePath = path.join(dir, 'leads.json');
    const service = createContactService({
      storePath,
      now: () => 1_800_000_000_000,
      fetchImpl,
      brevo: {
        apiKey: 'test-key',
        senderEmail: 'studio@example.com',
        internalEmail: 'owner@example.com',
        senderName: 'Brandzy Studio',
      },
    });

    const result = await service.submit(validPayload);
    assert.equal(result.statusCode, 201);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email');
    const store = JSON.parse(await fs.readFile(storePath, 'utf8'));
    assert.equal(store.leads[0].acknowledgementStatus, 'sent');
    assert.equal(store.leads[0].notifyStatus, 'sent');

    const failingStore = path.join(dir, 'failing.json');
    const failing = createContactService({
      storePath: failingStore,
      now: () => 1_800_000_000_000,
      fetchImpl: async () => ({ ok: false, status: 500 }),
      brevo: {
        apiKey: 'test-key',
        senderEmail: 'studio@example.com',
        internalEmail: 'owner@example.com',
        senderName: 'Brandzy Studio',
      },
    });
    const failedEmail = await failing.submit({ ...validPayload, email: 'other@example.com' });
    assert.equal(failedEmail.statusCode, 201);
    const failedData = JSON.parse(await fs.readFile(failingStore, 'utf8'));
    assert.equal(failedData.leads[0].acknowledgementStatus, 'failed');
    assert.equal(failedData.leads[0].status, 'new');
  });
});

test('central contact config preserves exact details, four footer columns and link schemes', () => {
  assert.equal(CONTACT.email.label, 'brandzy26@gmail.com');
  assert.equal(CONTACT.email.href, 'mailto:brandzy26@gmail.com');
  assert.equal(CONTACT.phone.label, '+91 9573749378');
  assert.equal(CONTACT.phone.href, 'tel:+919573749378');
  assert.equal(CONTACT.whatsapp.label, 'WhatsApp');
  assert.equal(CONTACT.whatsapp.href, 'https://wa.me/919573749378');
  assert.equal(CONTACT.instagram.label, 'Instagram');
  assert.equal(CONTACT.instagram.href, 'https://www.instagram.com/brandzy_marketingagency/');
  assert.equal(CONTACT.instagram.profileVerified, true);
  assert.equal(CONTACT.email.external, false);
  assert.equal(CONTACT.phone.external, false);
  assert.equal(CONTACT.instagram.external, true);
  assert.equal(CONTACT.whatsapp.external, true);
  assert.deepEqual(
    CONTACT_COLUMNS.map(({ heading, label, href }) => ({ heading, label, href })),
    [
      { heading: 'Inquiries', label: 'brandzy26@gmail.com', href: 'mailto:brandzy26@gmail.com' },
      { heading: 'Connect', label: 'Instagram', href: 'https://www.instagram.com/brandzy_marketingagency/' },
      { heading: 'Studio', label: 'WhatsApp', href: 'https://wa.me/919573749378' },
      { heading: 'Reach Out', label: '+91 9573749378', href: 'tel:+919573749378' },
    ],
  );
});

test('editorial source has no conflicting email, phone, WhatsApp or Instagram destinations', async () => {
  const roots = ['src', 'shared', 'server'];
  const allowedExtensions = new Set(['.ts', '.tsx', '.mjs', '.json', '.html']);
  const sourceFiles = [];

  async function collect(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await collect(full);
      else if (allowedExtensions.has(path.extname(entry.name))) sourceFiles.push(full);
    }
  }

  for (const root of roots) await collect(path.resolve(process.cwd(), root));
  const entries = await Promise.all(
    sourceFiles.map(async (file) => ({ file, text: await fs.readFile(file, 'utf8') })),
  );
  const combined = entries.map((entry) => entry.text).join('\n');

  const emails = new Set(
    Array.from(combined.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g), (match) => match[0].toLowerCase()),
  );
  emails.delete('you@yourcompany.com'); // form placeholder, not a contact destination
  assert.deepEqual([...emails], ['brandzy26@gmail.com']);

  const resolvePhoneToken = (value) => value.replace(/\$\{PHONE_E164\}/g, '919573749378');
  const whatsappLinks = Array.from(
    combined.matchAll(/https:\/\/wa\.me\/[A-Za-z0-9_${}]+/g),
    (match) => resolvePhoneToken(match[0]),
  );
  assert.deepEqual([...new Set(whatsappLinks)], ['https://wa.me/919573749378']);
  const phoneLinks = Array.from(
    combined.matchAll(/tel:\+?[A-Za-z0-9_${}]+/g),
    (match) => resolvePhoneToken(match[0]),
  );
  assert.deepEqual([...new Set(phoneLinks)], ['tel:+919573749378']);

  const instagramCode = entries
    .flatMap((entry) => entry.text.split('\n'))
    .filter((line) => line.includes('instagram.com') && !line.trim().startsWith('//'));
  const instagramLinks = Array.from(instagramCode.join('\n').matchAll(/https:\/\/[^\s'"`)]*instagram\.com[^\s'"`)]*/g), (match) => match[0]);
  assert.deepEqual([...new Set(instagramLinks)], ['https://www.instagram.com/brandzy_marketingagency/']);

  for (const stale of ['contact@brandzy.com', 'contact@brandzy.ai', 'brandzyoff', 'brandzycreatives']) {
    assert.equal(combined.toLowerCase().includes(stale), false, `stale or unverified contact value present: ${stale}`);
  }
});

test('Brevo config is only enabled when an API key exists', () => {
  assert.equal(getBrevoConfig({}), null);
  const config = getBrevoConfig({
    BREVO_API_KEY: ' key ',
    BREVO_SENDER_EMAIL: 'studio@example.com',
    BREVO_INTERNAL_EMAIL: 'owner@example.com',
  });
  assert.equal(config.apiKey, 'key');
  assert.equal(config.senderName, 'Brandzy Studio');
});
