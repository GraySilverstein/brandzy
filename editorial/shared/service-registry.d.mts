export type ServiceStatus = 'available' | 'key_pending' | 'planned';
export type ServiceAccent = 'blue' | 'green' | 'orange' | 'cyan' | 'yellow' | 'red' | 'digital';
export type ServiceArtVariant = 'search' | 'process' | 'brand' | 'web' | 'content' | 'journal';

export interface ServiceOffering {
  name: string;
  description: string;
}

export interface ServiceType {
  id: string;
  name: string;
  description: string;
  offerings: ServiceOffering[];
}

export interface ServiceCategory {
  id: string;
  name: string;
  summary: string;
  types: ServiceType[];
}

export interface ServiceTaxonomy {
  basis: 'reference' | 'brandzy';
  referencePages: string[];
  relatedServiceNote?: string;
  platforms?: string[];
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
}

export const SERVICE_REGISTRY: readonly ServiceRegistryEntry[];
export function getServiceSlug(service: ServiceRegistryEntry): string;
export function getTypeRoute(service: ServiceRegistryEntry, typeId: string): string;
export const SERVICE_SLUGS: string[];
export const SERVICE_TYPE_ROUTES: readonly ServiceTypeRoute[];
export const SERVICE_TITLES: Record<string, string>;
export function flattenServiceTypes(taxonomy: ServiceTaxonomy): ServiceType[];
