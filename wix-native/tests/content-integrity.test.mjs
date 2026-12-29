import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const REPO = resolve(KIT, '..');

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

const services = readJson(join(KIT, 'content/services.json'));
const site = readJson(join(KIT, 'content/site.json'));
const resources = readJson(join(KIT, 'content/resources.json'));

const EXPECTED = {
  available: ['search-engine-optimization', 'analytics-and-reporting', 'content-marketing', 'branding-and-creative-design', 'website-design-and-development'],
  key_pending: ['social-media-marketing', 'performance-marketing'],
  planned: ['affiliate-marketing', 'video-marketing', 'email-marketing', 'search-engine-marketing', 'influencer-marketing'],
};

test('catalogue keeps all twelve services with the approved statuses', () => {
  assert.equal(services.length, 12);
  for (const [status, slugs] of Object.entries(EXPECTED)) {
    const actual = services.filter((s) => s.status === status).map((s) => s.slug).sort();
    assert.deepEqual(actual, [...slugs].sort(), status);
  }
  assert.equal(new Set(services.map((s) => s.slug)).size, 12);
  assert.deepEqual(services.map((s) => s.num), ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']);
});

test('every service explains all required sections honestly', () => {
  for (const s of services) {
    assert.ok(s.title && s.shortTitle && s.summary, s.slug);
    assert.ok(s.whatItIs.length > 60, s.slug);
    assert.ok(Array.isArray(s.whoItIsFor) && s.whoItIsFor.length >= 2, s.slug);
    assert.ok(Array.isArray(s.problems) && s.problems.length >= 2, s.slug);
    assert.ok(Array.isArray(s.deliverables) && s.deliverables.length >= 3, s.slug);
    assert.ok(Array.isArray(s.process) && s.process.length >= 4, s.slug);
    assert.ok(Array.isArray(s.outcomes) && s.outcomes.length >= 2, s.slug);
    assert.ok(Array.isArray(s.limitations) && s.limitations.length >= 2, s.slug);
    assert.ok(s.ctaLabel && s.seoTitle && s.seoDescription, s.slug);
    if (s.status === 'planned') {
      assert.match(s.limitations[0], /planned and is not currently delivered/i, s.slug);
      assert.match(s.deliverables[0], /^Planned:/, s.slug);
    }
    if (s.status === 'key_pending') {
      assert.match(s.limitations[0], /access pending/i, s.slug);
    }
  }
});

test('homepage copy and required navigation are exact', () => {
  const nav = site.navigation.primary.map((item) => item.label);
  assert.deepEqual(nav, ['Home', 'About', 'Services', 'Our Work', 'Resources', 'Contact']);
  assert.equal(site.navigation.cta.label, "Let's Talk");
  assert.equal(site.homepage.hero.headline, 'Your brand deserves to be seen.');
  assert.equal(
    site.homepage.hero.supporting,
    'We bring strategy, creativity and digital expertise together to help brands build meaningful connections and grow.'
  );
  assert.equal(site.homepage.hero.primaryCta.label, "Let's Talk");
  assert.equal(site.homepage.hero.secondaryCta.label, 'Explore Services');
  assert.deepEqual(site.homepage.process.steps.map((s) => s.title), ['Discover', 'Plan', 'Create', 'Launch', 'Improve']);
  assert.equal(site.homepage.testimonials.enabled, false);
});

test('featured services and footer links resolve to real catalogue entries', () => {
  const slugs = new Set(services.map((s) => s.slug));
  for (const slug of site.homepage.servicesOverview.featuredSlugs) {
    assert.ok(slugs.has(slug), slug);
  }
  const footerServiceLinks = site.footer.columns.find((c) => c.title === 'Services').links;
  for (const link of footerServiceLinks) {
    if (link.href.startsWith('/services/')) {
      assert.ok(slugs.has(link.href.replace('/services/', '')), link.href);
    }
  }
  for (const item of resources) {
    assert.ok(item.slug && item.title && item.excerpt && item.body, item.slug);
  }
});

test('required docs and brand assets exist', () => {
  const required = [
    'docs/BRANDZY_DESIGN_SYSTEM.md',
    'docs/BRANDZY_AUTOMATION_ARCHITECTURE.md',
    'docs/BRANDZY_ANALYTICS_ARCHITECTURE.md',
    'docs/BRANDZY_WIX_HTML_EMBED_RESEARCH.md',
    'docs/BRANDZY_INTEGRATION_STATUS.md',
    'docs/BRANDZY_RELEASE_REPORT.md',
    'brand-assets/logo/brandzy-logo-original.png',
    'brand-assets/logo/brandzy-logo-primary-transparent.png',
    'brand-assets/logo/brandzy-logo-header.png',
    'brand-assets/logo/brandzy-logo-footer.png',
    'brand-assets/logo/brandzy-logo-symbol.png',
    'brand-assets/icons/favicon.ico',
    'brand-assets/icons/favicon-32x-32.png',
    'brand-assets/icons/apple-touch-icon.png',
    'brand-assets/icons/icon-192.png',
    'brand-assets/icons/icon-512.png',
  ];
  for (const rel of required) {
    assert.ok(existsSync(join(REPO, rel)), rel);
  }
});

test('design tokens use the exact four-colour palette', () => {
  const css = readFileSync(join(KIT, 'design-tokens.css'), 'utf8');
  for (const hex of ['#0C0C0C', '#390007', '#F0F4F5', '#9BA0AB']) {
    assert.ok(css.includes(hex), hex);
  }
  assert.ok(css.includes('Cormorant Garamond'));
  assert.ok(css.includes('Manrope'));
});

test('new native kit and content contain no Talos wording or AI-product claims', () => {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (name === 'node_modules' || name === 'tests') continue;
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(json|js|css|md|html)$/.test(name)) files.push(full);
    }
  };
  walk(KIT);
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!/talos/i.test(text), `Talos wording in ${file}`);
  }
  for (const s of services) {
    const blob = JSON.stringify(s);
    assert.ok(!/AI-powered|autonomous|AI marketing platform/i.test(blob), s.slug);
  }
});
