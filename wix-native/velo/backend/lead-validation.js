/**
 * Brandzy — pure enquiry validation and helpers.
 *
 * This file has no Wix imports so it can be tested with Node.
 * The Velo backend (leads.web.js) imports it directly in Wix.
 */

export const SERVICE_SLUGS = [
  'search-engine-optimization',
  'affiliate-marketing',
  'social-media-marketing',
  'video-marketing',
  'analytics-and-reporting',
  'content-marketing',
  'email-marketing',
  'search-engine-marketing',
  'branding-and-creative-design',
  'website-design-and-development',
  'influencer-marketing',
  'performance-marketing',
];

export const SERVICE_TITLES = {
  'search-engine-optimization': 'Search Engine Optimization',
  'affiliate-marketing': 'Affiliate Marketing',
  'social-media-marketing': 'Social Media Marketing',
  'video-marketing': 'Video Marketing',
  'analytics-and-reporting': 'Analytics and Reporting',
  'content-marketing': 'Content Marketing',
  'email-marketing': 'Email Marketing',
  'search-engine-marketing': 'Search Engine Marketing',
  'branding-and-creative-design': 'Branding and Creative Design',
  'website-design-and-development': 'Website Design and Development',
  'influencer-marketing': 'Influencer Marketing',
  'performance-marketing': 'Performance Marketing',
};

export const LIMITS = {
  nameMin: 2,
  nameMax: 100,
  emailMax: 180,
  companyMax: 140,
  websiteMax: 240,
  messageMin: 10,
  messageMax: 2000,
  sourceMax: 60,
  pageUrlMax: 300,
};

export const DEDUPE_WINDOW_MS = 15 * 60 * 1000;
export const RATE_WINDOW_MS = 10 * 60 * 1000;
export const RATE_MAX_PER_WINDOW = 5;
export const MIN_FORM_FILL_MS = 800;
export const CONSENT_VERSION = '2026-12-24';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SOURCE_PATTERN = /^[a-z0-9_-]{1,60}$/;

function asString(value) {
  return typeof value === 'string' ? value : '';
}

function collapseWhitespace(value) {
  return value.replace(/\s+/g, ' ').trim();
}

export function normalizeEmail(value) {
  return asString(value).trim().toLowerCase();
}

export function normalizeWebsiteUrl(value) {
  const raw = asString(value).trim();
  if (!raw) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
  if (parsed.username || parsed.password) return null;
  return parsed.toString();
}

/**
 * Validate and normalise a raw enquiry payload.
 * Returns { ok, bot, errors, value }.
 */
export function validateEnquiry(payload, meta = {}) {
  const errors = {};
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, bot: false, errors: { form: 'Invalid submission.' }, value: null };
  }

  // Honeypot: hidden field real visitors never fill.
  if (asString(payload.hpField).trim() !== '') {
    return { ok: false, bot: true, errors: {}, value: null };
  }

  // Optional timing check: a form completed impossibly fast is treated as a bot.
  const elapsedMs = typeof meta.elapsedMs === 'number' ? meta.elapsedMs : payload.elapsedMs;
  if (typeof elapsedMs === 'number' && Number.isFinite(elapsedMs)) {
    if (elapsedMs < MIN_FORM_FILL_MS) {
      return { ok: false, bot: true, errors: {}, value: null };
    }
  }

  const name = collapseWhitespace(asString(payload.name));
  if (name.length < LIMITS.nameMin || name.length > LIMITS.nameMax) {
    errors.name = `Please enter your name (${LIMITS.nameMin}–${LIMITS.nameMax} characters).`;
  }

  const email = normalizeEmail(payload.email);
  if (!email || email.length > LIMITS.emailMax || !EMAIL_PATTERN.test(email)) {
    errors.email = 'Please enter a valid email address.';
  }

  const company = collapseWhitespace(asString(payload.company));
  if (company.length > LIMITS.companyMax) {
    errors.company = `Company name must be ${LIMITS.companyMax} characters or fewer.`;
  }

  let websiteUrl = '';
  const rawWebsite = asString(payload.websiteUrl).trim();
  if (rawWebsite) {
    if (rawWebsite.length > LIMITS.websiteMax) {
      errors.websiteUrl = 'Website address is too long.';
    } else {
      const normalized = normalizeWebsiteUrl(rawWebsite);
      if (!normalized) {
        errors.websiteUrl = 'Please enter a valid website address.';
      } else {
        websiteUrl = normalized;
      }
    }
  }

  const rawService = asString(payload.serviceSlug).trim();
  const serviceSlug = rawService === '' ? '' : rawService;
  if (serviceSlug && !SERVICE_SLUGS.includes(serviceSlug)) {
    errors.serviceSlug = 'Please choose a service from the list.';
  }

  const rawMessage = asString(payload.message).replace(/\r\n/g, '\n').trim();
  const message = rawMessage.replace(/\n{4,}/g, '\n\n\n');
  if (message.length < LIMITS.messageMin) {
    errors.message = `Please tell us a little more about your project (at least ${LIMITS.messageMin} characters).`;
  } else if (message.length > LIMITS.messageMax) {
    errors.message = `Please keep your message to ${LIMITS.messageMax} characters or fewer.`;
  }

  if (payload.consent !== true) {
    errors.consent = 'Please confirm you agree to us storing your details to respond to your enquiry.';
  }

  const rawSource = asString(payload.source).trim().toLowerCase();
  const source = SOURCE_PATTERN.test(rawSource) ? rawSource : 'contact_page';

  const rawPageUrl = asString(payload.pageUrl).trim();
  const pageUrl = rawPageUrl && rawPageUrl.length <= LIMITS.pageUrlMax ? rawPageUrl : '';

  if (Object.keys(errors).length > 0) {
    return { ok: false, bot: false, errors, value: null };
  }

  return {
    ok: true,
    bot: false,
    errors: {},
    value: {
      name,
      email,
      company,
      websiteUrl,
      serviceSlug,
      serviceTitle: serviceSlug ? SERVICE_TITLES[serviceSlug] || '' : '',
      message,
      consent: true,
      source,
      pageUrl,
    },
  };
}

/** Non-cryptographic 64-bit FNV-1a style hash, returned as 16 hex chars. */
export function hashKey(value) {
  const input = asString(value);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return part1 + part2;
}

export function buildDedupeKey(value) {
  const normalizedMessage = asString(value.message).replace(/\s+/g, ' ').trim().toLowerCase();
  return hashKey(`${normalizeEmail(value.email)}|${asString(value.serviceSlug)}|${normalizedMessage}`);
}

export function buildRateLimitKey(email, now = Date.now()) {
  const bucket = Math.floor(now / RATE_WINDOW_MS);
  return `rl_${hashKey(normalizeEmail(email))}_${bucket}`;
}

export function escapeHtml(value) {
  return asString(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
