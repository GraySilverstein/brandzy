import type { EnquiryPayload } from '../../shared/lead-validation.mjs';

export interface ContactResult {
  ok: boolean;
  duplicate?: boolean;
  message?: string;
  code?: string;
  errors?: Record<string, string>;
}

export type EmailDeliveryStatus = 'checking' | 'configured' | 'not_configured' | 'unknown';

function enquiryEndpoint(): string {
  return (import.meta.env.VITE_CONTACT_ENDPOINT || '').trim() || '/api/enquiry';
}

/** Derive the health endpoint from the configured contact endpoint. */
export function contactHealthEndpoint(): string {
  const endpoint = enquiryEndpoint();
  if (endpoint === '/api/enquiry') return '/api/health';
  return endpoint.replace(/\/enquiry\/?$/, '/health');
}

/**
 * Read the server's email-provider status. Unknown is returned whenever the
 * status cannot be confirmed, so the UI never claims email delivery.
 */
export async function getEmailDeliveryStatus(): Promise<EmailDeliveryStatus> {
  try {
    const response = await fetch(contactHealthEndpoint(), {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return 'unknown';
    const data: unknown = await response.json();
    if (data && typeof data === 'object') {
      const email = (data as Record<string, unknown>).email;
      if (email === 'configured') return 'configured';
      if (email === 'not_configured') return 'not_configured';
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function sendEnquiry(payload: EnquiryPayload): Promise<ContactResult> {
  const endpoint = enquiryEndpoint();
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    return {
      ok: false,
      errors: {
        form: 'We could not reach the enquiry service. Please check your connection and try again.',
      },
      message: 'We could not submit your enquiry.',
    };
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    const errors =
      record.errors && typeof record.errors === 'object' && !Array.isArray(record.errors)
        ? (record.errors as Record<string, string>)
        : {};
    const message = typeof record.message === 'string' ? record.message : undefined;
    if (response.ok && record.ok === true) {
      return {
        ok: true,
        duplicate: record.duplicate === true,
        message,
      };
    }
    return {
      ok: false,
      code: typeof record.code === 'string' ? record.code : undefined,
      errors,
      message,
    };
  }

  return {
    ok: false,
    errors: {
      form: 'We could not submit your enquiry. Please try again in a moment.',
    },
    message: 'We could not submit your enquiry.',
  };
}
