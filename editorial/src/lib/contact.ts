import type { EnquiryPayload } from '../../shared/lead-validation.mjs';

export interface ContactResult {
  ok: boolean;
  duplicate?: boolean;
  message?: string;
  code?: string;
  errors?: Record<string, string>;
}

export async function sendEnquiry(payload: EnquiryPayload): Promise<ContactResult> {
  const endpoint = (import.meta.env.VITE_CONTACT_ENDPOINT || '').trim() || '/api/enquiry';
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
      message: 'We could not send your enquiry.',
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
      form: 'We could not send your enquiry. Please try again in a moment.',
    },
    message: 'We could not send your enquiry.',
  };
}
