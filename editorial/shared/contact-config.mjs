// Central source of truth for Brandzy's published contact details.
// Change contact details here only. Components and footer columns import this file.
//
// Instagram: the repository contains no profile-specific URL. The only existing
// destination is the legacy generic https://instagram.com link from the old
// Talos footer. Keep it unchanged until the studio confirms its actual profile
// URL; do not invent or substitute a handle.

const EMAIL_ADDRESS = 'brandzy26@gmail.com';
const PHONE_DISPLAY = '+91 9573749378';
const PHONE_E164 = '919573749378';
const INSTAGRAM_URL = 'https://instagram.com';

export const CONTACT = Object.freeze({
  email: Object.freeze({
    id: 'email',
    heading: 'Inquiries',
    label: EMAIL_ADDRESS,
    href: `mailto:${EMAIL_ADDRESS}`,
    external: false,
    ariaLabel: `Email Brandzy at ${EMAIL_ADDRESS}`,
  }),
  instagram: Object.freeze({
    id: 'instagram',
    heading: 'Connect',
    label: 'Instagram',
    href: INSTAGRAM_URL,
    external: true,
    ariaLabel: 'Open Instagram (opens in a new tab)',
    profileVerified: false,
  }),
  whatsapp: Object.freeze({
    id: 'whatsapp',
    heading: 'Studio',
    label: 'WhatsApp',
    href: `https://wa.me/${PHONE_E164}`,
    external: true,
    ariaLabel: `Message Brandzy on WhatsApp at ${PHONE_DISPLAY} (opens in a new tab)`,
  }),
  phone: Object.freeze({
    id: 'phone',
    heading: 'Reach Out',
    label: PHONE_DISPLAY,
    href: `tel:+${PHONE_E164}`,
    external: false,
    ariaLabel: `Call Brandzy at ${PHONE_DISPLAY}`,
  }),
});

// Order is fixed: INQUIRIES, CONNECT, STUDIO, REACH OUT.
export const CONTACT_COLUMNS = Object.freeze([
  CONTACT.email,
  CONTACT.instagram,
  CONTACT.whatsapp,
  CONTACT.phone,
]);
