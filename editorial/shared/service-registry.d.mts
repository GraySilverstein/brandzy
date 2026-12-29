export type ServiceStatus = 'available' | 'key_pending' | 'planned';
export type ServiceAccent = 'blue' | 'green' | 'orange' | 'cyan' | 'yellow' | 'red' | 'digital';
export type ServiceArtVariant =
  | 'seo'
  | 'analytics'
  | 'content'
  | 'branding'
  | 'website'
  | 'social'
  | 'performance'
  | 'affiliate'
  | 'video'
  | 'email'
  | 'sem'
  | 'influencer';

export type EntrySource = 'reference' | 'brandzy';
export type DetailSource = 'expanded' | 'brandzy';
export type GroupSource = 'expanded' | 'brandzy';

export interface ServiceOffering {
  name: string;
  description: string;
}

export interface ServiceType {
  id: string;
  name: string;
  description: string;
  offerings: ServiceOffering[];
  source: EntrySource;
  detailSource: DetailSource;
  referencePage?: string;
  referenceContext?: string;
  note?: string;
}

export interface ServiceCategory {
  id: string;
  name: string;
  summary: string;
  types: ServiceType[];
  source: GroupSource;
  referenceSection?: string;
}

export interface ReferenceMapping {
  referenceName: string;
  serviceId: string;
  serviceNum: string;
}

export interface ServiceTaxonomy {
  basis: 'reference' | 'brandzy';
  referencePages: string[];
  relatedServiceNote?: string;
  platforms?: string[];
  referenceMappings?: ReferenceMapping[];
  categories: ServiceCategory[];
}

export interface ServiceRegistryEntry {
  id: string;
  num: string;
  name: string;
  shortName: string;
  route: string;
  status: ServiceStatus;
  statusLabel: string;
  summary: string;
  accent: ServiceAccent;
  artVariant: ServiceArtVariant;
  group: string;
  featured: boolean;
  taxonomy: ServiceTaxonomy;
  typeCount: number;
  categoryCount: number;
}

export interface ServiceTypeRoute {
  serviceId: string;
  serviceRoute: string;
  typeId: string;
  name: string;
  route: string;
  source: EntrySource;
}

export const SERVICE_REGISTRY: readonly ServiceRegistryEntry[];
export function getServiceSlug(service: ServiceRegistryEntry): string;
export function getTypeRoute(service: ServiceRegistryEntry, typeId: string): string;
export const SERVICE_SLUGS: string[];
export const SERVICE_TYPE_ROUTES: readonly ServiceTypeRoute[];
export const SERVICE_TITLES: Record<string, string>;
export function flattenServiceTypes(taxonomy: ServiceTaxonomy): ServiceType[];
