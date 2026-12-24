export type ServiceStatus = 'available' | 'key_pending' | 'planned';
export type ServiceAccent = 'blue' | 'green' | 'orange' | 'cyan' | 'yellow' | 'digital';
export type ServiceArtVariant = 'search' | 'process' | 'brand' | 'web' | 'content' | 'journal';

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
}

export const SERVICE_REGISTRY: readonly ServiceRegistryEntry[];
export function getServiceSlug(service: ServiceRegistryEntry): string;
export const SERVICE_SLUGS: string[];
export const SERVICE_TITLES: Record<string, string>;
