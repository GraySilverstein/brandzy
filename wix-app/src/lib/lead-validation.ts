const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface LeadInput {
  name: string;
  email: string;
  websiteUrl: string;
}

/** Shared client-side validation mirroring POST /api/leads server rules. */
export function validateLeadInput(input: LeadInput): string | null {
  const name = input.name.trim();
  const email = input.email.trim();
  const url = input.websiteUrl.trim();
  if (name.length < 2) return "Please enter your full name (at least 2 characters).";
  if (!EMAIL_RE.test(email)) return "Please enter a valid email address.";
  if (url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return "Website URL must start with https:// or http://.";
      }
    } catch {
      return "Please enter a valid website URL (e.g. https://yourbrand.com).";
    }
  }
  return null;
}
