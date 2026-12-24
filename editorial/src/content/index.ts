import siteData from './site.json';
import servicesData from './services.json';
import resourcesData from './resources.json';

export interface ProcessStep {
  title: string;
  detail: string;
}

export interface Service {
  num: string;
  slug: string;
  title: string;
  shortTitle: string;
  group: string;
  status: 'available' | 'key_pending' | 'planned';
  statusLabel: string;
  featured: boolean;
  sortOrder: number;
  summary: string;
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
export const services = (servicesData as Service[]).slice().sort((a, b) => a.sortOrder - b.sortOrder);
export const resources = (resourcesData as Resource[]).filter((resource) => resource.published);

export const issue = {
  number: '01',
  label: 'Issue 01',
  year: '2026',
  title: 'The Building Brands Issue',
  journal: 'The Studio Journal',
  descriptor: 'Digital marketing studio',
};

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

export type ServiceAccent = 'blue' | 'green' | 'orange' | 'cyan' | 'yellow' | 'digital';
export type ServiceArtVariant = 'search' | 'process' | 'brand' | 'web' | 'content' | 'journal';

export interface FeatureStory {
  slug: string;
  label: string;
  displayTitle: string;
  accent: ServiceAccent;
  visual: ServiceArtVariant;
}

export const featureStories: FeatureStory[] = [
  {
    slug: 'search-engine-optimization',
    label: 'Feature 01 · Search',
    displayTitle: 'Be found when it matters.',
    accent: 'blue',
    visual: 'search',
  },
  {
    slug: 'branding-and-creative-design',
    label: 'Feature 02 · Brand',
    displayTitle: 'A brand is a system, not a logo.',
    accent: 'orange',
    visual: 'brand',
  },
  {
    slug: 'website-design-and-development',
    label: 'Feature 03 · Web',
    displayTitle: 'Your website is the first conversation.',
    accent: 'digital',
    visual: 'web',
  },
  {
    slug: 'content-marketing',
    label: 'Feature 04 · Content',
    displayTitle: 'Publish with a purpose.',
    accent: 'cyan',
    visual: 'content',
  },
];

const serviceAccents: Record<string, ServiceAccent> = {
  'search-engine-optimization': 'blue',
  'search-engine-marketing': 'blue',
  'analytics-and-reporting': 'green',
  'performance-marketing': 'green',
  'affiliate-marketing': 'green',
  'branding-and-creative-design': 'orange',
  'content-marketing': 'cyan',
  'email-marketing': 'cyan',
  'social-media-marketing': 'yellow',
  'influencer-marketing': 'yellow',
  'website-design-and-development': 'digital',
  'video-marketing': 'digital',
};

const serviceArt: Record<string, ServiceArtVariant> = {
  'search-engine-optimization': 'search',
  'search-engine-marketing': 'search',
  'affiliate-marketing': 'search',
  'analytics-and-reporting': 'process',
  'performance-marketing': 'process',
  'branding-and-creative-design': 'brand',
  'content-marketing': 'content',
  'email-marketing': 'content',
  'video-marketing': 'content',
  'social-media-marketing': 'journal',
  'influencer-marketing': 'journal',
  'website-design-and-development': 'web',
};

export function getServiceAccent(slug: string): ServiceAccent {
  return serviceAccents[slug] || 'blue';
}

export function getServiceArtVariant(slug: string): ServiceArtVariant {
  return serviceArt[slug] || 'search';
}

export function getService(slug: string | undefined): Service | undefined {
  return services.find((service) => service.slug === slug);
}

export function getResource(slug: string | undefined): Resource | undefined {
  return resources.find((resource) => resource.slug === slug);
}

export function getFeaturedServices(): Service[] {
  const order: string[] = site.homepage.servicesOverview.featuredSlugs;
  return order
    .map((slug) => getService(slug))
    .filter((service): service is Service => Boolean(service));
}

export function getRemainingServices(): Service[] {
  const featured = new Set(site.homepage.servicesOverview.featuredSlugs);
  return services.filter((service) => !featured.has(service.slug));
}

export function getRelatedServices(service: Service, count = 3): Service[] {
  const sameGroup = services.filter((item) => item.slug !== service.slug && item.group === service.group);
  const others = services.filter((item) => item.slug !== service.slug && item.group !== service.group);
  return [...sameGroup, ...others].slice(0, count);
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
