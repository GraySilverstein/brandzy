import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Brandzy Redesigned Homepage Integrity', () => {
  const indexAstro = readFileSync(resolve(process.cwd(), 'src/pages/index.astro'), 'utf8');
  const layoutAstro = readFileSync(resolve(process.cwd(), 'src/layouts/SiteLayout.astro'), 'utf8');
  const previewTsx = readFileSync(resolve(process.cwd(), 'src/components/homepage/HeroProductPreview.tsx'), 'utf8');
  const walkthroughTsx = readFileSync(resolve(process.cwd(), 'src/components/homepage/ProductWalkthroughs.tsx'), 'utf8');
  const leadFormTsx = readFileSync(resolve(process.cwd(), 'src/components/homepage/HomepageLeadForm.tsx'), 'utf8');

  it('contains all required homepage section anchors matching SiteLayout navigation', () => {
    for (const id of ['platform', 'capabilities', 'how-it-works', 'proof', 'principles', 'lead-capture']) {
      expect(indexAstro).toContain(`id="${id}"`);
    }
    for (const href of ['/#platform', '/#capabilities', '/#how-it-works', '/#proof', '/features', '/plans', '/discovery']) {
      expect(layoutAstro).toContain(href);
    }
  });

  it('clearly labels illustrative product previews and walkthroughs without fake testimonials', () => {
    expect(previewTsx).toContain('Illustrative Preview');
    expect(walkthroughTsx).toContain('Illustrative Demonstration Data');
    expect(indexAstro).toContain('Nothing publishes without your approval.');
    expect(indexAstro).toContain('Designed around better business decisions.');
    expect(indexAstro).not.toMatch(/lorem ipsum|john doe|jane doe|acme corp|google partner|meta business partner/i);
  });

  it('wires homepage lead form to live POST /api/leads endpoint with accessible labels', () => {
    expect(leadFormTsx).toContain('fetch("/api/leads"');
    expect(leadFormTsx).toContain('htmlFor="home-lead-name"');
    expect(leadFormTsx).toContain('htmlFor="home-lead-email"');
    expect(leadFormTsx).toContain('htmlFor="home-lead-url"');
    expect(leadFormTsx).toContain('role="alert"');
  });

  it('keeps pure #000000 ground and live FluxLines backdrop intact', () => {
    expect(layoutAstro).toContain('bg-black');
    expect(layoutAstro).toContain('content="#000000"');
    expect(layoutAstro).toContain('<BrandzyBackdrop');
    expect(layoutAstro).not.toContain('bz-ambient');
    expect(layoutAstro).not.toContain('#050407');
  });
});
