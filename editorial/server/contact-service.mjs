import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';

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

export function getBrevoConfig(env = process.env) {
  const apiKey = (env.BREVO_API_KEY || '').trim();
  if (!apiKey) return null;
  return {
    apiKey,
    senderEmail: (env.BREVO_SENDER_EMAIL || '').trim(),
    internalEmail: (env.BREVO_INTERNAL_EMAIL || '').trim(),
    senderName: (env.BREVO_SENDER_NAME || '').trim() || 'Brandzy Studio',
  };
}

async function sendBrevoEmail(apiKey, message, fetchImpl) {
  try {
    const response = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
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

async function sendNotifications(lead, config, fetchImpl) {
  if (!config) {
    return { acknowledgementStatus: 'skipped_not_configured', notifyStatus: 'skipped_not_configured' };
  }

  let acknowledgementStatus = 'skipped_not_configured';
  let notifyStatus = 'skipped_not_configured';

  if (config.senderEmail) {
    const ack = await sendBrevoEmail(
      config.apiKey,
      {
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
      },
      fetchImpl,
    );
    acknowledgementStatus = ack.status;
  }

  if (config.senderEmail && config.internalEmail) {
    const notify = await sendBrevoEmail(
      config.apiKey,
      {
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
      },
      fetchImpl,
    );
    notifyStatus = notify.status;
  }

  return { acknowledgementStatus, notifyStatus };
}

/**
 * Create a lead service backed by a JSON store.
 * Options exist so tests can inject a clock, a temporary store and a fake Brevo transport.
 */
export function createContactService(options = {}) {
  const {
    storePath,
    brevo = null,
    now = () => Date.now(),
    fetchImpl = globalThis.fetch,
    dedupeWindowMs = DEDUPE_WINDOW_MS,
    rateWindowMs = RATE_WINDOW_MS,
    rateMax = RATE_MAX_PER_WINDOW,
  } = options;

  if (!storePath) throw new Error('storePath is required');

  let queue = Promise.resolve();

  async function readStore() {
    try {
      const raw = await fs.readFile(storePath, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        leads: Array.isArray(parsed.leads) ? parsed.leads : [],
        rateLimits:
          parsed.rateLimits && typeof parsed.rateLimits === 'object' && !Array.isArray(parsed.rateLimits)
            ? parsed.rateLimits
            : {},
      };
    } catch (error) {
      if (error && error.code === 'ENOENT') return { leads: [], rateLimits: {} };
      throw error;
    }
  }

  async function writeStore(store) {
    await fs.mkdir(path.dirname(storePath), { recursive: true });
    const temp = `${storePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(temp, JSON.stringify(store, null, 2), 'utf8');
    await fs.rename(temp, storePath);
  }

  async function handle(payload) {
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

    const value = validation.value;
    const timestamp = now();
    const dedupeKey = buildDedupeKey(value);
    const store = await readStore();

    const duplicate = store.leads.find(
      (lead) => lead.dedupeKey === dedupeKey && Date.parse(lead.createdAt) > timestamp - dedupeWindowMs,
    );
    if (duplicate) {
      return { statusCode: 200, body: { ok: true, duplicate: true, message: DUPLICATE_MESSAGE } };
    }

    // Remove expired counters before applying the limit for this email bucket.
    for (const [key, entry] of Object.entries(store.rateLimits)) {
      if (!entry || typeof entry.expiresAt !== 'number' || entry.expiresAt <= timestamp) {
        delete store.rateLimits[key];
      }
    }

    const rateKey = buildRateLimitKey(value.email, timestamp);
    const current = store.rateLimits[rateKey];
    if (current && Number(current.count) >= rateMax) {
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
    store.rateLimits[rateKey] = {
      count: current ? Number(current.count) + 1 : 1,
      windowStart: current ? current.windowStart : timestamp,
      expiresAt: timestamp + rateWindowMs,
    };

    const lead = {
      id: randomUUID(),
      name: value.name,
      email: value.email,
      company: value.company,
      websiteUrl: value.websiteUrl,
      serviceSlug: value.serviceSlug,
      serviceTitle: value.serviceTitle,
      message: value.message,
      consent: value.consent,
      consentVersion: CONSENT_VERSION,
      source: value.source,
      pageUrl: value.pageUrl,
      status: 'new',
      createdAt: new Date(timestamp).toISOString(),
      dedupeKey,
      acknowledgementStatus: 'pending',
      notifyStatus: 'pending',
    };
    store.leads.push(lead);

    try {
      await writeStore(store);
    } catch (error) {
      console.error('[brandzy-contact] save failed', error && error.name ? error.name : 'Error');
      return { statusCode: 500, body: { ok: false, code: 'SAVE_FAILED', errors: {}, message: ERROR_MESSAGE } };
    }

    // Email delivery never blocks or invalidates a saved lead.
    let emailStatus = { acknowledgementStatus: 'skipped_not_configured', notifyStatus: 'skipped_not_configured' };
    if (brevo) {
      try {
        emailStatus = await sendNotifications(lead, brevo, fetchImpl);
      } catch (error) {
        console.error('[brandzy-contact] notification error', error && error.name ? error.name : 'Error');
        emailStatus = { acknowledgementStatus: 'failed', notifyStatus: 'failed' };
      }
    }

    if (emailStatus.acknowledgementStatus !== 'pending') {
      lead.acknowledgementStatus = emailStatus.acknowledgementStatus;
      lead.notifyStatus = emailStatus.notifyStatus;
      try {
        await writeStore(store);
      } catch (error) {
        console.error('[brandzy-contact] status update failed', error && error.name ? error.name : 'Error');
      }
    }

    return { statusCode: 201, body: { ok: true, duplicate: false, message: SUCCESS_MESSAGE } };
  }

  return {
    submit(payload) {
      const task = queue.then(() => handle(payload)).catch((error) => {
        console.error('[brandzy-contact] request failed', error && error.name ? error.name : 'Error');
        return { statusCode: 500, body: { ok: false, code: 'SERVER_ERROR', errors: {}, message: ERROR_MESSAGE } };
      });
      queue = task.catch(() => {});
      return task;
    },
  };
}
