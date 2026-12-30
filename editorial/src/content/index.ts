import siteData from './site.json';
import serviceDetailsData from './services.json';
import resourcesData from './resources.json';
import { SERVICE_REGISTRY, getServiceSlug, getTypeRoute } from '../../shared/service-registry.mjs';
import type {
  ServiceAccent,
  ServiceArtVariant,
  ServiceCategory,
  ServiceOffering,
  ServiceRegistryEntry,
  ServiceStatus,
  ServiceTaxonomy,
  ServiceType,
} from '../../shared/service-registry.mjs';

export type {
  ServiceAccent,
  ServiceArtVariant,
  ServiceCategory,
  ServiceOffering,
  ServiceRegistryEntry,
  ServiceStatus,
  ServiceTaxonomy,
  ServiceType,
};

export interface ProcessStep {
  title: string;
  detail: string;
}

interface ServiceDetail {
  id: string;
  whatItIs: string;
  whoItIsFor: string[];
  problems: string[];
  deliverables: string[];
  process: ProcessStep[];
  outcomes: string[];
  limitations: string[];
  ctaLabel: string;
  seoTitle: string;
  seoDescription: string;
}

/**
 * A service combines its canonical registry entry (order, number, name,
 * route, status, summary, accent) with its long-form page copy.
 * `slug` is derived from the registry route, so URL routing never depends
 * on display order or display numbers.
 */
export interface Service extends ServiceRegistryEntry {
  slug: string;
  whatItIs: string;
  whoItIsFor: string[];
  problems: string[];
  deliverables: string[];
  process: ProcessStep[];
  outcomes: string[];
  limitations: string[];
  ctaLabel: string;
  seoTitle: string;
  seoDescription: string;
}

export interface Resource {
  slug: string;
  title: string;
  category: string;
  excerpt: string;
  body: string;
  published: boolean;
}

export const site = siteData;
export const resources = (resourcesData as Resource[]).filter((resource) => resource.published);

const serviceDetails = serviceDetailsData as ServiceDetail[];
const detailsById = new Map<string, ServiceDetail>();
for (const detail of serviceDetails) {
  if (detailsById.has(detail.id)) {
    throw new Error(`Duplicate service detail record for "${detail.id}".`);
  }
  detailsById.set(detail.id, detail);
}

if (SERVICE_REGISTRY.length !== serviceDetails.length) {
  throw new Error('The canonical service registry and service detail records do not match.');
}

/** Canonical service list. Order comes only from shared/service-registry.mjs. */
export const services: Service[] = SERVICE_REGISTRY.map((entry, index) => {
  const detail = detailsById.get(entry.id);
  if (!detail) {
    throw new Error(`Missing service detail record for "${entry.id}".`);
  }
  if (entry.num !== String(index + 1).padStart(2, '0')) {
    throw new Error(`Service "${entry.id}" has non-sequential display number "${entry.num}".`);
  }
  return {
    ...entry,
    ...detail,
    slug: getServiceSlug(entry),
  };
});

export const issue = {
  number: '01',
  label: 'Issue 01',
  year: '2026',
  title: 'The Building Brands Issue',
  journal: 'The Studio Journal',
  descriptor: 'Independent Creative Studio',
};

export interface EcosystemCapability {
  id: string;
  label: string;
  accent: ServiceAccent;
  role: string;
}

/** The nine connected capabilities shown in the homepage ecosystem diagram. */
export const ecosystemCapabilities: EcosystemCapability[] = [
  { id: 'strategy', label: 'Strategy', accent: 'blue', role: 'Goals, audience and priorities' },
  { id: 'brand-identity', label: 'Brand identity', accent: 'orange', role: 'Voice, design and recognition' },
  { id: 'content', label: 'Content', accent: 'cyan', role: 'Stories that answer real questions' },
  { id: 'social-media', label: 'Social media', accent: 'yellow', role: 'Consistent publishing and community' },
  { id: 'websites', label: 'Websites', accent: 'green', role: 'Fast, accessible digital experiences' },
  { id: 'search', label: 'Search', accent: 'blue', role: 'Be found when people look' },
  { id: 'performance', label: 'Performance', accent: 'red', role: 'Paid growth with clear measurement' },
  { id: 'analytics', label: 'Analytics', accent: 'cyan', role: 'Tracking that answers questions' },
  { id: 'growth', label: 'Growth', accent: 'green', role: 'A plan that keeps improving' },
];

export interface CapabilityLink {
  id: string;
  label: string;
  accent: ServiceAccent;
  detail: string;
}

/** Five capabilities for the interactive brand introduction composition. */
export const capabilityLinks: CapabilityLink[] = [
  {
    id: 'strategy',
    label: 'Strategy',
    accent: 'blue',
    detail: 'Clear goals, audience and priorities agreed before anything is produced.',
  },
  {
    id: 'creative',
    label: 'Creative',
    accent: 'orange',
    detail: 'Brand identity, design and art direction that make the work recognisable.',
  },
  {
    id: 'content',
    label: 'Content',
    accent: 'cyan',
    detail: 'Pages, stories and campaigns written around real customer questions.',
  },
  {
    id: 'digital',
    label: 'Digital experiences',
    accent: 'green',
    detail: 'Fast, accessible websites and journeys designed to turn interest into action.',
  },
  {
    id: 'performance',
    label: 'Performance marketing',
    accent: 'red',
    detail: 'Search, social and paid media measured against business outcomes.',
  },
];

export interface ConceptStudy {
  id: string;
  chapter: string;
  title: string;
  discipline: string;
  accent: ServiceAccent;
  artVariant: ServiceArtVariant | 'journal-seo' | 'journal-brand' | 'journal-strategy';
  summary: string;
}

/**
 * Clearly labelled conceptual studies. These are illustrative compositions,
 * not client projects, and they carry no invented names, numbers or logos.
 */
export const conceptStudies: ConceptStudy[] = [
  {
    id: 'concept-brand-system',
    chapter: '01',
    title: 'A brand system for a category newcomer',
    discipline: 'Brand identity · Strategy',
    accent: 'orange',
    artVariant: 'journal-brand',
    summary:
      'Conceptual study: how positioning, colour roles and typography can make a new brand feel established from day one.',
  },
  {
    id: 'concept-growth-campaign',
    chapter: '02',
    title: 'A measured growth campaign for a service launch',
    discipline: 'Performance · Analytics',
    accent: 'red',
    artVariant: 'performance',
    summary:
      'Conceptual study: a launch plan that pairs paid channels with tracking and plain-language reporting from the first week.',
  },
  {
    id: 'concept-content-platform',
    chapter: '03',
    title: 'A content platform built around real questions',
    discipline: 'Content · SEO',
    accent: 'cyan',
    artVariant: 'journal-seo',
    summary:
      'Conceptual study: an editorial structure that turns common customer questions into findable, useful pages.',
  },
];

export const editorsNote = {
  kicker: "Editor's Note",
  title: 'Good work should not stay quiet.',
  paragraphs: [
    'Brandzy began with a simple frustration: too many good businesses do quiet work and then wait to be noticed. We think the opposite is possible. A brand can be clear about what it offers, findable when people look and memorable after they leave.',
    'This first issue is our point of view on that work. It is not a catalogue of promises. It is a record of how we think: start with the problem, design with purpose, measure what matters and say plainly what is still unfinished.',
    'We are building this studio in the open, service by service. Some things are ready today. Some are not yet, and we have said so on every page.',
  ],
  signature: 'The Brandzy Studio',
};

export interface FeatureStory {
  slug: string;
  label: string;
  displayTitle: string;
}

const featureStoryConfig: { id: string; theme: string; displayTitle: string }[] = [
  { id: 'seo', theme: 'Search', displayTitle: 'Be found when it matters.' },
  { id: 'branding-creative-design', theme: 'Brand', displayTitle: 'A brand is a system, not a logo.' },
  { id: 'website-design-development', theme: 'Web', displayTitle: 'Your website is the first conversation.' },
  { id: 'content-marketing', theme: 'Content', displayTitle: 'Publish with a purpose.' },
];

/**
 * Editorial feature cards. Each card points at a canonical service by stable
 * ID; numbering, accent and artwork come from the registry, not from card order.
 */
export const featureStories: FeatureStory[] = featureStoryConfig.map((config) => {
  const service = services.find((item) => item.id === config.id);
  if (!service) {
    throw new Error(`Feature story references unknown service "${config.id}".`);
  }
  return {
    slug: service.slug,
    label: `Feature · ${config.theme}`,
    displayTitle: config.displayTitle,
  };
});

export function getService(slug: string | undefined): Service | undefined {
  return services.find((service) => service.slug === slug);
}

/** A service type with its parent category and canonical route attached. */
export interface ServiceTypeView extends ServiceType {
  categoryId: string;
  categoryName: string;
  route: string;
}

/** All types of a service in canonical order, with routes derived from the registry. */
export function getServiceTypes(service: Service): ServiceTypeView[] {
  return service.taxonomy.categories.flatMap((group) =>
    group.types.map((item) => ({
      ...item,
      categoryId: group.id,
      categoryName: group.name,
      route: getTypeRoute(service, item.id),
    })),
  );
}

export interface ServiceTypeRecord {
  service: Service;
  category: ServiceCategory;
  type: ServiceTypeView;
}

/** Resolve a type route (/services/:slug/:typeId) to its canonical records. */
export function getServiceTypeRecord(
  slug: string | undefined,
  typeId: string | undefined,
): ServiceTypeRecord | undefined {
  const service = getService(slug);
  if (!service || !typeId) return undefined;
  for (const category of service.taxonomy.categories) {
    const type = category.types.find((item) => item.id === typeId);
    if (type) {
      return {
        service,
        category,
        type: {
          ...type,
          categoryId: category.id,
          categoryName: category.name,
          route: getTypeRoute(service, type.id),
        },
      };
    }
  }
  return undefined;
}

/** Nearby types in the same service, starting after the current type. */
export function getRelatedTypes(service: Service, typeId: string, count = 4): ServiceTypeView[] {
  const all = getServiceTypes(service);
  const index = all.findIndex((item) => item.id === typeId);
  if (index === -1) return [];
  const total = Math.min(count, all.length - 1);
  return Array.from({ length: total }, (_, offset) => all[(index + offset + 1) % all.length]);
}

/** Type links for one category, used by menus and overview previews. */
export function getCategoryTypeLinks(service: Service, category: ServiceCategory): ServiceTypeView[] {
  return category.types.map((item) => ({
    ...item,
    categoryId: category.id,
    categoryName: category.name,
    route: getTypeRoute(service, item.id),
  }));
}

export function getResource(slug: string | undefined): Resource | undefined {
  return resources.find((resource) => resource.slug === slug);
}

/** Journal artwork and accent colour per category. */
const resourceArtByCategory: Record<
  string,
  { variant: 'journal-seo' | 'journal-brand' | 'journal-strategy'; accent: ServiceAccent }
> = {
  SEO: { variant: 'journal-seo', accent: 'blue' },
  Branding: { variant: 'journal-brand', accent: 'orange' },
  Strategy: { variant: 'journal-strategy', accent: 'green' },
};

export function getResourceArt(resource: Resource): {
  variant: 'journal-seo' | 'journal-brand' | 'journal-strategy';
  accent: ServiceAccent;
} {
  return resourceArtByCategory[resource.category] || { variant: 'journal-strategy', accent: 'green' };
}

/** Two equal menu columns in canonical sequence: 01–06 and 07–12. */
export function getServiceMenuColumns(): { label: string; items: Service[] }[] {
  const midpoint = Math.ceil(services.length / 2);
  return [services.slice(0, midpoint), services.slice(midpoint)].map((items) => ({
    label: `Services ${items[0].num}–${items[items.length - 1].num}`,
    items,
  }));
}

export function getFeaturedServices(): Service[] {
  return services.filter((service) => service.featured);
}

export function getRemainingServices(): Service[] {
  return services.filter((service) => !service.featured);
}

/** Next services in the canonical sequence, wrapping at the end. */
export function getRelatedServices(service: Service, count = 3): Service[] {
  const index = services.findIndex((item) => item.id === service.id);
  if (index === -1) return [];
  const total = Math.min(count, services.length - 1);
  return Array.from({ length: total }, (_, offset) => services[(index + offset + 1) % services.length]);
}

export function getServiceGroupLabel(group: string): string {
  return group === 'core' ? 'Core service' : 'Brand and growth';
}

export function readMinutes(resource: Resource): number {
  const text = resource.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const words = text ? text.split(' ').length : 0;
  return Math.max(1, Math.ceil(words / 200));
}

export const statusFilterOptions = [
  { key: 'all', label: 'All services' },
  { key: 'available', label: 'Available' },
  { key: 'key_pending', label: 'Ready · Key Pending' },
  { key: 'planned', label: 'Planned' },
] as const;

export type StatusFilter = (typeof statusFilterOptions)[number]['key'];
