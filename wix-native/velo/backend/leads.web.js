/**
 * Brandzy — enquiry backend for a native Wix (Velo) site.
 *
 * Flow:
 *   page form -> submitEnquiry (web method)
 *     -> validate + normalise (lead-validation.js)
 *     -> per-email rate limit (BrandzyRateLimits)
 *     -> duplicate window check (BrandzyLeads.dedupeKey)
 *     -> insert lead with status "new" (BrandzyLeads)
 *     -> optional Brevo acknowledgement + internal notification
 *
 * Required CMS collections (read/write: Admin only):
 *   BrandzyLeads, BrandzyRateLimits
 *
 * Optional Wix Secrets Manager entries:
 *   BREVO_API_KEY, BREVO_SENDER_EMAIL, BREVO_INTERNAL_EMAIL, BREVO_SENDER_NAME
 * Without these, the lead is still saved and email status is recorded as
 * "skipped_not_configured". The form never claims an email was sent.
 */
import { webMethod, Permissions } from 'wix-web-module';
import wixData from 'wix-data';
import { getSecret } from 'wix-secrets-backend';

import {
  validateEnquiry,
  buildDedupeKey,
  buildRateLimitKey,
  escapeHtml,
  CONSENT_VERSION,
  DEDUPE_WINDOW_MS,
  RATE_MAX_PER_WINDOW,
  RATE_WINDOW_MS,
} from './lead-validation.js';

const LEADS_COLLECTION = 'BrandzyLeads';
const RATE_COLLECTION = 'BrandzyRateLimits';

const SUCCESS_MESSAGE = 'Thank you. Your enquiry has been received.';
const DUPLICATE_MESSAGE = 'Thank you. We already have your enquiry and will be in touch.';
const ERROR_MESSAGE = 'We could not save your enquiry. Please try again in a moment.';

const elevated = { suppressAuth: true };

async function getOptionalSecret(name) {
  try {
    const value = await getSecret(name);
    return typeof value === 'string' && value.trim() ? value.trim() : '';
  } catch {
    return '';
  }
}

async function getBrevoConfig() {
  const apiKey = await getOptionalSecret('BREVO_API_KEY');
  if (!apiKey) return null;
  const [senderEmail, internalEmail, senderName] = await Promise.all([
    getOptionalSecret('BREVO_SENDER_EMAIL'),
    getOptionalSecret('BREVO_INTERNAL_EMAIL'),
    getOptionalSecret('BREVO_SENDER_NAME'),
  ]);
  return {
    apiKey,
    senderEmail,
    internalEmail,
    senderName: senderName || 'Brandzy Studio',
  };
}

async function sendBrevoEmail(apiKey, message) {
  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'post',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': apiKey,
      },
      body: JSON.stringify(message),
    });
    if (response.ok) return { status: 'sent' };
    console.error('[brandzy-leads] Brevo request failed', response.status);
    return { status: 'failed', code: `http_${response.status}` };
  } catch (error) {
    console.error('[brandzy-leads] Brevo network error', error && error.name ? error.name : 'Error');
    return { status: 'failed', code: 'network_error' };
  }
}

async function sendNotifications(lead) {
  const config = await getBrevoConfig();
  if (!config) {
    return { acknowledgementStatus: 'skipped_not_configured', notifyStatus: 'skipped_not_configured' };
  }

  let acknowledgementStatus = 'skipped_not_configured';
  let notifyStatus = 'skipped_not_configured';

  // Acknowledgement to the person who enquired (transactional response).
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

  // Internal notification to the studio.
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

async function checkRateLimit(email, now) {
  const key = buildRateLimitKey(email, now);
  const windowStart = new Date(now - RATE_WINDOW_MS);
  try {
    const existing = await wixData.query(RATE_COLLECTION).eq('key', key).limit(1).find(elevated);
    const item = existing.items[0];
    if (!item) {
      await wixData.insert(
        RATE_COLLECTION,
        {
          key,
          count: 1,
          windowStart: new Date(now),
          expiresAt: new Date(now + RATE_WINDOW_MS),
        },
        elevated
      );
      return { allowed: true };
    }
    if (Number(item.count) >= RATE_MAX_PER_WINDOW) {
      return { allowed: false };
    }
    await wixData.update(RATE_COLLECTION, { ...item, count: Number(item.count) + 1 }, elevated);
    return { allowed: true };
  } catch (error) {
    // Fail open for rate-limit storage errors: Wix edge protection and
    // validation still apply, and a real enquiry should not be lost.
    console.error('[brandzy-leads] rate limit check failed', error && error.name ? error.name : 'Error');
    return { allowed: true };
  }
}

async function findRecentDuplicate(dedupeKey, now) {
  try {
    const since = new Date(now - DEDUPE_WINDOW_MS);
    const result = await wixData
      .query(LEADS_COLLECTION)
      .eq('dedupeKey', dedupeKey)
      .gt('createdAt', since)
      .limit(1)
      .find(elevated);
    return result.items[0] || null;
  } catch (error) {
    console.error('[brandzy-leads] duplicate check failed', error && error.name ? error.name : 'Error');
    return null;
  }
}

export const submitEnquiry = webMethod(Permissions.Anyone, async (payload) => {
  const meta = payload && typeof payload === 'object' && typeof payload.elapsedMs === 'number'
    ? { elapsedMs: payload.elapsedMs }
    : {};

  const validation = validateEnquiry(payload, meta);
  if (validation.bot) {
    return { ok: true, leadId: '', duplicate: false, message: SUCCESS_MESSAGE };
  }
  if (!validation.ok) {
    return { ok: false, code: 'VALIDATION_FAILED', errors: validation.errors, message: 'Please check the highlighted fields.' };
  }

  const value = validation.value;
  const now = Date.now();
  const dedupeKey = buildDedupeKey(value);

  const duplicate = await findRecentDuplicate(dedupeKey, now);
  if (duplicate) {
    return { ok: true, leadId: duplicate._id || '', duplicate: true, message: DUPLICATE_MESSAGE };
  }

  const rate = await checkRateLimit(value.email, now);
  if (!rate.allowed) {
    return {
      ok: false,
      code: 'RATE_LIMITED',
      errors: { form: 'Too many enquiries were sent from this email address. Please wait a few minutes and try again.' },
      message: 'Please wait a few minutes before sending another enquiry.',
    };
  }

  let lead;
  try {
    lead = await wixData.insert(
      LEADS_COLLECTION,
      {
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
        createdAt: new Date(now),
        dedupeKey,
        acknowledgementStatus: 'pending',
        notifyStatus: 'pending',
      },
      elevated
    );
  } catch (error) {
    console.error('[brandzy-leads] save failed', error && error.name ? error.name : 'Error');
    return { ok: false, code: 'SAVE_FAILED', errors: {}, message: ERROR_MESSAGE };
  }

  // Email delivery must never block or invalidate a saved lead.
  let emailStatus = { acknowledgementStatus: 'pending', notifyStatus: 'pending' };
  try {
    emailStatus = await sendNotifications(lead);
  } catch (error) {
    console.error('[brandzy-leads] notification error', error && error.name ? error.name : 'Error');
    emailStatus = { acknowledgementStatus: 'failed', notifyStatus: 'failed' };
  }

  if (emailStatus.acknowledgementStatus !== 'pending') {
    try {
      await wixData.update(
        LEADS_COLLECTION,
        {
          ...lead,
          acknowledgementStatus: emailStatus.acknowledgementStatus,
          notifyStatus: emailStatus.notifyStatus,
        },
        elevated
      );
    } catch (error) {
      console.error('[brandzy-leads] status update failed', error && error.name ? error.name : 'Error');
    }
  }

  return { ok: true, leadId: lead._id || '', duplicate: false, message: SUCCESS_MESSAGE };
});
