import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateLeadInput } from '../src/lib/lead-validation';

describe('Brandzy Redesigned Homepage Integrity, Hover Glow & Interaction Audit', () => {
  const indexAstro = readFileSync(resolve(process.cwd(), 'src/pages/index.astro'), 'utf8');
  const layoutAstro = readFileSync(resolve(process.cwd(), 'src/layouts/SiteLayout.astro'), 'utf8');
  const effectsCss = readFileSync(resolve(process.cwd(), 'src/styles/effects.css'), 'utf8');
  const globalCss = readFileSync(resolve(process.cwd(), 'src/styles/global.css'), 'utf8');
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

  it('validates homepage lead-capture input strictly (required, email, URL scheme)', () => {
    expect(validateLeadInput({ name: 'A', email: 'a@b.co', websiteUrl: '' })).toMatch(/full name/i);
    expect(validateLeadInput({ name: 'Aarav', email: 'invalid-email', websiteUrl: '' })).toMatch(/valid email/i);
    expect(validateLeadInput({ name: 'Aarav', email: 'a@brand.com', websiteUrl: 'ftp://bad.test' })).toMatch(/https?:\/\//i);
    expect(validateLeadInput({ name: 'Aarav', email: 'a@brand.com', websiteUrl: 'not-a-url' })).toMatch(/valid website URL/i);
    expect(validateLeadInput({ name: 'Aarav Mehta', email: 'a@brand.com', websiteUrl: '' })).toBeNull();
    expect(validateLeadInput({ name: 'Aarav Mehta', email: 'a@brand.com', websiteUrl: 'https://brand.com' })).toBeNull();
  });

  it('wires homepage lead form to live POST /api/leads with dedupe lock and accessible labels', () => {
    expect(leadFormTsx).toContain('fetch("/api/leads"');
    expect(leadFormTsx).toContain('inFlightRef.current');
    expect(leadFormTsx).toContain('!res.ok || !data?.success');
    expect(leadFormTsx).toContain('htmlFor="home-lead-name"');
    expect(leadFormTsx).toContain('htmlFor="home-lead-email"');
    expect(leadFormTsx).toContain('htmlFor="home-lead-url"');
    expect(leadFormTsx).toContain('role="alert"');
  });

  it('defines touch-safe neutral ambient hover glow utilities and fixed-header scroll offsets', () => {
    expect(effectsCss).toContain('.bz-glow-card');
    expect(effectsCss).toContain('.bz-glow-panel');
    expect(effectsCss).toContain('.bz-glow-icon');
    expect(effectsCss).toContain('@media (hover: hover) and (pointer: fine)');
    const effectsCode = effectsCss.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(effectsCode).not.toMatch(/purple|pink|magenta|#00f|#ff00/i);
    expect(globalCss).toContain('scroll-padding-top:');
    expect(globalCss).toContain('scroll-margin-top:');
    expect(globalCss).toContain('@media (hover: hover) and (pointer: fine)');
  });

  it('keeps zero placeholder links, supports arrow-key tabs, and preserves pure #000000 ground', () => {
    expect(layoutAstro).not.toContain('href="#"');
    expect(indexAstro).not.toContain('href="#"');
    expect(previewTsx).toContain('ArrowRight');
    expect(walkthroughTsx).toContain('ArrowRight');
    expect(layoutAstro).toContain('revealHashTarget');
    expect(layoutAstro).toContain('bg-black');
    expect(layoutAstro).toContain('content="#000000"');
    expect(layoutAstro).toContain('<BrandzyBackdrop');
    expect(layoutAstro).not.toContain('bz-ambient');
    expect(layoutAstro).not.toContain('#050407');
  });
});
