import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ADDITIONAL_SERVICES,
  BRANDZY_SERVICES,
  CORE_SERVICES,
  getRelatedServices,
  getServiceBySlug,
} from '../src/lib/services-catalog';

describe('Brandzy Digital Marketing Services Catalog & Pages', () => {
  it('defines exactly 8 core and 4 additional services with unique slugs and illustrations', () => {
    expect(CORE_SERVICES).toHaveLength(8);
    expect(ADDITIONAL_SERVICES).toHaveLength(4);
    expect(BRANDZY_SERVICES).toHaveLength(12);

    const slugs = new Set(BRANDZY_SERVICES.map((s) => s.slug));
    const illustrations = new Set(BRANDZY_SERVICES.map((s) => s.illustration));
    expect(slugs.size).toBe(12);
    expect(illustrations.size).toBe(12);
  });

  it('includes all required core and additional service titles', () => {
    const titles = BRANDZY_SERVICES.map((s) => s.title);
    for (const required of [
      'Search Engine Optimization (SEO)',
      'Affiliate Marketing',
      'Social Media Marketing',
      'Video Marketing',
      'Analytics and Reporting',
      'Content Marketing',
      'Email Marketing',
      'Search Engine Marketing (SEM)',
      'Branding and Creative Design',
      'Website Design and Development',
      'Influencer Marketing',
      'Performance Marketing',
    ]) {
      expect(titles).toContain(required);
    }
  });

  it('provides complete, honest content on every service without fabricated guarantees', () => {
    for (const svc of BRANDZY_SERVICES) {
      expect(svc.summary.length).toBeGreaterThan(30);
      expect(svc.overview.length).toBeGreaterThan(60);
      expect(svc.deliverables.length).toBeGreaterThanOrEqual(4);
      expect(svc.problems.length).toBeGreaterThanOrEqual(3);
      expect(svc.outcomes.length).toBeGreaterThanOrEqual(3);
      expect(svc.brandzyBacking.length).toBeGreaterThan(20);
      expect(svc.limitationNote.length).toBeGreaterThan(20);
      expect(svc.relatedFeatureHref.startsWith('/')).toBe(true);
      expect(['available', 'key_pending', 'planned']).toContain(svc.status);

      const combined = [...svc.outcomes, svc.summary, svc.overview].join(' ');
      expect(combined).not.toMatch(/\b\d+% (increase|growth|boost|lift|roi|roas)\b/i);
      expect(combined).not.toMatch(/(?<!no\s)(?<!not\s)(?<!without\s)\b(guaranteed #1|guaranteed ranking)\b/i);
    }
  });

  it('resolves valid slugs, returns undefined for missing slugs, and computes related services', () => {
    const seo = getServiceBySlug('search-engine-optimization');
    expect(seo?.status).toBe('available');
    expect(getServiceBySlug('nonexistent-service')).toBeUndefined();

    const related = getRelatedServices('search-engine-optimization', 3);
    expect(related).toHaveLength(3);
    expect(related.every((r) => r.slug !== 'search-engine-optimization')).toBe(true);
  });

  it('wires Services into main navigation, footer, and real POST /api/leads enquiry form', () => {
    const layout = readFileSync(resolve(process.cwd(), 'src/layouts/SiteLayout.astro'), 'utf8');
    const enquiry = readFileSync(resolve(process.cwd(), 'src/components/services/ServiceEnquiryForm.tsx'), 'utf8');
    const catalog = readFileSync(resolve(process.cwd(), 'src/components/services/ServicesCatalogView.tsx'), 'utf8');

    expect(layout).toContain('href: "/services", label: "Services"');
    expect(layout).toContain('href="/services"');
    expect(enquiry).toContain('fetch("/api/leads"');
    expect(enquiry).toContain('inFlightRef.current');
    expect(enquiry).toContain('!res.ok || !data?.success');
    expect(catalog).not.toContain('href="#"');
    expect(catalog).toContain('className=');
  });
});
