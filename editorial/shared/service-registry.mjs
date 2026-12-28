/**
 * Brandzy — canonical service registry.
 *
 * This is the single source of truth for service order, identifiers,
 * display names, routes, availability, summaries and accents.
 * Menu columns, homepage index, services overview, detail pages,
 * related services, footer links, sitemap order, form options and
 * server validation all derive from this list.
 *
 * Do not sort this list anywhere else. To change the order, move the
 * entries here. Routes and stable IDs stay attached to their entries.
 * Each entry also carries its nested taxonomy (categories, types,
 * offerings) from service-taxonomy.mjs, keyed by the same stable ID.
 */
import { SERVICE_TAXONOMY, flattenServiceTypes } from './service-taxonomy.mjs';

const BASE_SERVICE_REGISTRY = [
  {
    id: 'seo',
    num: '01',
    name: 'SEO',
    shortName: 'SEO',
    route: '/services/search-engine-optimization',
    status: 'available',
    statusLabel: 'Available',
    summary: 'Technical and editorial search work that helps people find your business when they are looking for what you offer.',
    accent: 'blue',
    artVariant: 'seo',
    group: 'core',
    featured: true,
  },
  {
    id: 'analytics-reporting',
    num: '02',
    name: 'Analytics and Reporting',
    shortName: 'Analytics',
    route: '/services/analytics-and-reporting',
    status: 'available',
    statusLabel: 'Available',
    summary: 'Clear measurement that shows how your website and marketing are performing, and what to do next.',
    accent: 'green',
    artVariant: 'analytics',
    group: 'core',
    featured: false,
  },
  {
    id: 'content-marketing',
    num: '03',
    name: 'Content Marketing',
    shortName: 'Content',
    route: '/services/content-marketing',
    status: 'available',
    statusLabel: 'Available',
    summary: 'Content strategy, editorial planning and writing that answers real customer questions and supports your brand.',
    accent: 'cyan',
    artVariant: 'content',
    group: 'core',
    featured: true,
  },
  {
    id: 'branding-creative-design',
    num: '04',
    name: 'Branding and Creative Design',
    shortName: 'Branding & Design',
    route: '/services/branding-and-creative-design',
    status: 'available',
    statusLabel: 'Available',
    summary: 'Positioning, visual identity and practical brand guidelines that make your business recognisable everywhere.',
    accent: 'orange',
    artVariant: 'branding',
    group: 'additional',
    featured: true,
  },
  {
    id: 'website-design-development',
    num: '05',
    name: 'Website Design and Development',
    shortName: 'Web Design & Dev',
    route: '/services/website-design-and-development',
    status: 'available',
    statusLabel: 'Available',
    summary: 'Responsive, accessible websites designed around clear messaging, easy navigation and real business goals.',
    accent: 'digital',
    artVariant: 'website',
    group: 'additional',
    featured: true,
  },
  {
    id: 'social-media-marketing',
    num: '06',
    name: 'Social Media Marketing',
    shortName: 'Social Media',
    route: '/services/social-media-marketing',
    status: 'key_pending',
    statusLabel: 'Ready · Key Pending',
    summary: 'Channel plans, brand-aligned posts and review workflows, with direct publishing ready once platform access is configured.',
    accent: 'yellow',
    artVariant: 'social',
    group: 'core',
    featured: false,
  },
  {
    id: 'performance-marketing',
    num: '07',
    name: 'Performance Marketing',
    shortName: 'Performance',
    route: '/services/performance-marketing',
    status: 'key_pending',
    statusLabel: 'Ready · Key Pending',
    summary: 'Planning, measurement and continuous improvement across paid channels, ready for live ad-account access.',
    accent: 'red',
    artVariant: 'performance',
    group: 'additional',
    featured: false,
  },
  {
    id: 'affiliate-marketing',
    num: '08',
    name: 'Affiliate Marketing',
    shortName: 'Affiliate',
    route: '/services/affiliate-marketing',
    status: 'planned',
    statusLabel: 'Planned',
    summary: 'A planned service for building and managing partner referral programmes with clear terms and honest tracking.',
    accent: 'green',
    artVariant: 'affiliate',
    group: 'core',
    featured: false,
  },
  {
    id: 'video-marketing',
    num: '09',
    name: 'Video Marketing',
    shortName: 'Video',
    route: '/services/video-marketing',
    status: 'planned',
    statusLabel: 'Planned',
    summary: 'A planned service for short-form and brand video planning, scripting and campaign distribution.',
    accent: 'orange',
    artVariant: 'video',
    group: 'core',
    featured: false,
  },
  {
    id: 'email-marketing',
    num: '10',
    name: 'Email Marketing',
    shortName: 'Email',
    route: '/services/email-marketing',
    status: 'planned',
    statusLabel: 'Planned',
    summary: 'A planned service for lifecycle email strategy, campaign planning and consented newsletter programmes.',
    accent: 'cyan',
    artVariant: 'email',
    group: 'core',
    featured: false,
  },
  {
    id: 'search-engine-marketing',
    num: '11',
    name: 'Search Engine Marketing',
    shortName: 'SEM',
    route: '/services/search-engine-marketing',
    status: 'planned',
    statusLabel: 'Planned',
    summary: 'A planned service for search advertising strategy, campaign structure and landing-page planning.',
    accent: 'blue',
    artVariant: 'sem',
    group: 'core',
    featured: false,
  },
  {
    id: 'influencer-marketing',
    num: '12',
    name: 'Influencer Marketing',
    shortName: 'Influencer',
    route: '/services/influencer-marketing',
    status: 'planned',
    statusLabel: 'Planned',
    summary: 'A planned service for creator partnerships, briefs and compliant disclosure planning.',
    accent: 'yellow',
    artVariant: 'influencer',
    group: 'additional',
    featured: false,
  },
];

const taxonomyIds = Object.keys(SERVICE_TAXONOMY).sort();
const registryIds = BASE_SERVICE_REGISTRY.map((service) => service.id).sort();
if (JSON.stringify(taxonomyIds) !== JSON.stringify(registryIds)) {
  throw new Error('The service taxonomy keys must match the canonical service IDs exactly.');
}

export const SERVICE_REGISTRY = BASE_SERVICE_REGISTRY.map((service) => {
  const taxonomy = SERVICE_TAXONOMY[service.id];
  const typeCount = flattenServiceTypes(taxonomy).length;
  return {
    ...service,
    taxonomy,
    typeCount,
    categoryCount: taxonomy.categories.length,
  };
});

/** Stable URL slug for a registry entry, derived from its canonical route. */
export function getServiceSlug(service) {
  return service.route.split('/').filter(Boolean).pop() || '';
}

/** All canonical service slugs, in registry order. */
export const SERVICE_SLUGS = SERVICE_REGISTRY.map(getServiceSlug);

/** Canonical route for one service type. Type ids are unique across all services. */
export function getTypeRoute(service, typeId) {
  return `${service.route}/${typeId}`;
}

/** Flat list of every type route in canonical service order. */
export const SERVICE_TYPE_ROUTES = SERVICE_REGISTRY.flatMap((service) =>
  flattenServiceTypes(service.taxonomy).map((item) => ({
    serviceId: service.id,
    serviceRoute: service.route,
    typeId: item.id,
    name: item.name,
    route: getTypeRoute(service, item.id),
    source: item.source,
  })),
);

/** Map of route slug to canonical display name, used by enquiry validation. */
export const SERVICE_TITLES = Object.fromEntries(
  SERVICE_REGISTRY.map((service) => [getServiceSlug(service), service.name]),
);
