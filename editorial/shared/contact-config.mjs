// Central source of truth for Brandzy's published contact details.
// Change contact details here only. Components and footer columns import this file.
//
// Instagram: verified from the official Brandzy Wix site
// (https://smartyadnan686.wixsite.com/brandzy), which links to this profile.

const EMAIL_ADDRESS = 'brandzy26@gmail.com';
const PHONE_DISPLAY = '+91 9573749378';
const PHONE_E164 = '919573749378';
const INSTAGRAM_URL = 'https://www.instagram.com/brandzy_marketingagency/';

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
    ariaLabel: 'Open Brandzy on Instagram (opens in a new tab)',
    profileVerified: true,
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
