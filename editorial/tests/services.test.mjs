import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';

import {
  SERVICE_REGISTRY,
  SERVICE_SLUGS,
  SERVICE_TITLES,
  SERVICE_TYPE_ROUTES,
  getServiceSlug,
  getTypeRoute,
} from '../shared/service-registry.mjs';

const CANONICAL_SERVICES = [
  { num: '01', name: 'SEO', status: 'available', statusLabel: 'Available', route: '/services/search-engine-optimization' },
  { num: '02', name: 'Analytics and Reporting', status: 'available', statusLabel: 'Available', route: '/services/analytics-and-reporting' },
  { num: '03', name: 'Content Marketing', status: 'available', statusLabel: 'Available', route: '/services/content-marketing' },
  { num: '04', name: 'Branding and Creative Design', status: 'available', statusLabel: 'Available', route: '/services/branding-and-creative-design' },
  { num: '05', name: 'Website Design and Development', status: 'available', statusLabel: 'Available', route: '/services/website-design-and-development' },
  { num: '06', name: 'Social Media Marketing', status: 'key_pending', statusLabel: 'Ready · Key Pending', route: '/services/social-media-marketing' },
  { num: '07', name: 'Performance Marketing', status: 'key_pending', statusLabel: 'Ready · Key Pending', route: '/services/performance-marketing' },
  { num: '08', name: 'Affiliate Marketing', status: 'planned', statusLabel: 'Planned', route: '/services/affiliate-marketing' },
  { num: '09', name: 'Video Marketing', status: 'planned', statusLabel: 'Planned', route: '/services/video-marketing' },
  { num: '10', name: 'Email Marketing', status: 'planned', statusLabel: 'Planned', route: '/services/email-marketing' },
  { num: '11', name: 'Search Engine Marketing', status: 'planned', statusLabel: 'Planned', route: '/services/search-engine-marketing' },
  { num: '12', name: 'Influencer Marketing', status: 'planned', statusLabel: 'Planned', route: '/services/influencer-marketing' },
];

test('canonical service registry keeps the exact 01–12 order, names, statuses and routes', () => {
  assert.deepEqual(
    SERVICE_REGISTRY.map(({ num, name, status, statusLabel, route }) => ({
      num,
      name,
      status,
      statusLabel,
      route,
    })),
    CANONICAL_SERVICES,
  );

  assert.deepEqual(
    SERVICE_REGISTRY.map((service) => service.num),
    ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'],
  );

  assert.equal(SERVICE_REGISTRY.length, 12);
  assert.equal(new Set(SERVICE_REGISTRY.map((service) => service.id)).size, 12, 'service IDs must be unique');
  assert.equal(new Set(SERVICE_REGISTRY.map((service) => service.route)).size, 12, 'service routes must be unique');
  assert.equal(new Set(SERVICE_REGISTRY.map((service) => service.name)).size, 12, 'service names must be unique');
  assert.equal(new Set(SERVICE_SLUGS).size, 12, 'service slugs must be unique');
});

test('registry metadata is complete and route mappings stay attached to their service', () => {
  for (const [index, service] of SERVICE_REGISTRY.entries()) {
    const slug = getServiceSlug(service);
    assert.equal(service.num, String(index + 1).padStart(2, '0'));
    assert.match(service.id, /^[a-z0-9-]+$/);
    assert.equal(service.route, `/services/${slug}`);
    assert.ok(service.name.length > 0);
    assert.ok(service.summary.length > 20);
    assert.ok(service.statusLabel.length > 0);
    assert.ok(service.accent.length > 0);
    assert.equal(SERVICE_TITLES[slug], service.name);
  }

  assert.deepEqual([...SERVICE_SLUGS], SERVICE_REGISTRY.map((service) => getServiceSlug(service)));
  assert.deepEqual(Object.keys(SERVICE_TITLES).sort(), [...SERVICE_SLUGS].sort());

  // A reordered copy must keep each route and name together.
  const reversed = [...SERVICE_REGISTRY].reverse();
  const reversedSeo = reversed.find((service) => service.name === 'SEO');
  assert.equal(getServiceSlug(reversedSeo), 'search-engine-optimization');
  assert.equal(reversedSeo.route, '/services/search-engine-optimization');
  assert.equal(reversedSeo.id, 'seo');
});

test('service detail records map one-to-one to canonical stable IDs in src/content/services.json', async () => {
  const details = JSON.parse(
    await fs.readFile(new URL('../src/content/services.json', import.meta.url), 'utf8'),
  );
  assert.equal(details.length, 12);
  assert.equal(new Set(details.map((detail) => detail.id)).size, 12, 'detail IDs must be unique');
  assert.deepEqual(
    details.map((detail) => detail.id).sort(),
    SERVICE_REGISTRY.map((service) => service.id).sort(),
    'every registry entry must have exactly one detail record and no orphan details',
  );
  for (const detail of details) {
    assert.ok(detail.whatItIs.length > 80, `${detail.id} keeps its existing description`);
    assert.ok(detail.deliverables.length >= 3, `${detail.id} keeps its deliverables`);
    assert.ok(detail.process.length >= 4, `${detail.id} keeps its process`);
    assert.ok(detail.limitations.length >= 2, `${detail.id} keeps its limitations`);
  }
});

// Names present on the reference site charts (checked 28 December 2026).
// Email, Affiliate and Video pages are empty on the reference, so those
// services are Brandzy-defined in shared/taxonomy-brandzy.mjs.
const REFERENCE_INVENTORY = {
  seo: [
    'On-Page SEO', 'Off-Page SEO', 'Technical SEO', 'Local SEO', 'Ecommerce SEO', 'Enterprise SEO',
    'AI SEO', 'Agentic AI SEO', 'LLM Optimization (Large Language Model SEO)', 'Link Building SEO',
    'Hyperlocal SEO / Hyperlocal Marketing', 'Multilingual SEO', 'JavaScript SEO', 'SEO Audit',
    'Google Penalty Recovery SEO', 'Mobile SEO', 'Content SEO', 'Video SEO', 'Image SEO',
  ],
  analytics: [
    'Website Analytics', 'SEO Analytics', 'Social Media Analytics', 'PPC / Paid Ads Analytics',
    'Conversion Rate Analytics', 'Email Marketing Analytics', 'Content Performance Analytics',
    'E-commerce Analytics', 'Customer Behavior Analytics', 'Competitor Analytics', 'ROI & Revenue Analytics',
    'Mobile Analytics', 'Real-Time Analytics', 'Audience & Demographic Analytics',
    'Marketing Funnel Analytics', 'Predictive Analytics',
  ],
  reporting: [
    'Website Traffic Reporting', 'SEO Performance Reporting', 'PPC Advertising Reporting',
    'Social Media Performance Reporting', 'Content Marketing Reporting', 'Email Marketing Reporting',
    'Lead Generation Reporting', 'Conversion Rate Reporting', 'Google Ads Reporting',
    'Social Media Ads Reporting', 'ROI (Return on Investment) Reporting', 'Competitor Analysis Reporting',
    'Brand Awareness Reporting', 'E-commerce Performance Reporting', 'Campaign Performance Reporting',
    'Customer Engagement Reporting', 'Local SEO Reporting', 'Marketing Funnel Reporting',
    'Monthly/Weekly Performance Reporting',
  ],
  content: [
    'Blog Content', 'Social Media Content', 'Video Content Marketing', 'Email Marketing Content',
    'Infographics', 'SEO Content', 'Podcast Content', 'E-books & Guides', 'Case Studies',
    'User-Generated Content (UGC)', 'Webinars & Live Sessions', 'Interactive Content',
    'Memes & Trend-Based Content', 'Whitepapers & Research Reports', 'Landing Page Content',
  ],
  social: [
    'Social Media Strategy', 'Social Media Management', 'Content Creation & Marketing',
    'Paid Social Media Advertising', 'Brand Awareness Campaigns', 'Lead Generation Marketing',
    'Social Media SEO', 'Community Management', 'Analytics & Performance Tracking',
    'Reputation Management', 'E-commerce Social Media Marketing',
    'Local Business Social Media Marketing', 'Personal Branding',
  ],
  // Two reference Social types map to dedicated Brandzy services instead of
  // being duplicated under Social Media Marketing.
  socialMapped: {
    'Influencer Marketing': 'influencer-marketing',
    'Video Marketing': 'video-marketing',
  },
  sem: [
    'Pay-Per-Click (PPC) Advertising', 'Search Ads', 'Display Advertising',
    'Remarketing / Retargeting Ads', 'Shopping Ads', 'Local Search Marketing',
    'Mobile Search Marketing', 'Video Search Advertising', 'Voice Search Marketing',
    'Non-Branded Search Campaigns', 'Geo-Targeted Advertising', 'Competitor Keyword Advertising',
    'Performance-Based SEM', 'E-commerce Search Marketing',
  ],
};

const EXPECTED_TYPE_COUNTS = {
  seo: 19,
  'analytics-reporting': 35,
  'content-marketing': 15,
  'branding-creative-design': 10,
  'website-design-development': 9,
  'social-media-marketing': 13,
  'performance-marketing': 9,
  'affiliate-marketing': 6,
  'video-marketing': 8,
  'email-marketing': 8,
  'search-engine-marketing': 9,
  'influencer-marketing': 7,
};

const allTypes = SERVICE_REGISTRY.flatMap((service) =>
  service.taxonomy.categories.flatMap((category) => category.types.map((item) => ({ service, category, type: item }))),
);

test('every primary service has a complete, varied taxonomy with useful descriptions and offerings', () => {
  const counts = {};
  for (const service of SERVICE_REGISTRY) {
    const { taxonomy } = service;
    assert.ok(Array.isArray(taxonomy.categories) && taxonomy.categories.length >= 2, `${service.id} has categories`);
    assert.ok(taxonomy.categories.length <= 6, `${service.id} avoids overcrowded categories`);
    assert.equal(service.categoryCount, taxonomy.categories.length, `${service.id} categoryCount matches`);
    assert.equal(service.typeCount, EXPECTED_TYPE_COUNTS[service.id], `${service.id} type count matches reviewed taxonomy`);
    assert.ok(['reference', 'brandzy'].includes(taxonomy.basis));
    if (taxonomy.basis === 'reference') {
      assert.ok(taxonomy.referencePages.length > 0, `${service.id} records its reference pages`);
    }
    counts[service.id] = 0;
    for (const category of taxonomy.categories) {
      assert.ok(category.id && category.name, `${service.id} category has id and name`);
      assert.ok(category.summary.length >= 40, `${service.id}/${category.id} has a useful category summary`);
      assert.ok(category.types.length >= 1, `${service.id}/${category.id} has types`);
      for (const item of category.types) {
        counts[service.id] += 1;
        assert.match(item.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
        assert.ok(item.name.length >= 3, `${service.id}/${item.id} has a type name`);
        assert.ok(item.description.length >= 60, `${service.id}/${item.id} has a useful explanation`);
        assert.ok(item.offerings.length >= 1, `${service.id}/${item.id} has specific offerings`);
        for (const offering of item.offerings) {
          assert.ok(offering.name.length >= 3 && offering.description.length >= 20, `${service.id}/${item.id} offering is described`);
        }
        assert.equal(item.status, undefined, `${service.id}/${item.id} must not override availability`);
        assert.equal(item.statusLabel, undefined, `${service.id}/${item.id} must not define its own status label`);
      }
    }
    assert.equal(counts[service.id], EXPECTED_TYPE_COUNTS[service.id]);
  }
  // Depth must vary by service, not be padded to an identical count.
  assert.ok(new Set(Object.values(counts)).size >= 6, 'service depth varies naturally');
  assert.equal(allTypes.length, 148);
});

test('reference inventory is fully covered, mapped cleanly and free of duplicate type names', () => {
  const typeNames = new Set(allTypes.map(({ type }) => type.name));
  const serviceNames = new Set(SERVICE_REGISTRY.map((service) => service.name));
  const byId = Object.fromEntries(SERVICE_REGISTRY.map((service) => [service.id, service]));

  for (const name of REFERENCE_INVENTORY.seo) {
    assert.ok(byId.seo.taxonomy.categories.some((group) => group.types.some((item) => item.name === name)), `SEO missing ${name}`);
  }
  for (const name of [...REFERENCE_INVENTORY.analytics, ...REFERENCE_INVENTORY.reporting]) {
    assert.ok(
      byId['analytics-reporting'].taxonomy.categories.some((group) => group.types.some((item) => item.name === name)),
      `Analytics and Reporting missing ${name}`,
    );
  }
  for (const name of REFERENCE_INVENTORY.content) {
    assert.ok(byId['content-marketing'].taxonomy.categories.some((group) => group.types.some((item) => item.name === name)), `Content missing ${name}`);
  }
  for (const name of REFERENCE_INVENTORY.social) {
    assert.ok(byId['social-media-marketing'].taxonomy.categories.some((group) => group.types.some((item) => item.name === name)), `Social missing ${name}`);
  }
  for (const [name, serviceId] of Object.entries(REFERENCE_INVENTORY.socialMapped)) {
    assert.ok(!typeNames.has(name), `${name} must not be duplicated under Social Media Marketing`);
    assert.equal(byId[serviceId].name, name, `${name} is covered by its dedicated service`);
    assert.ok(byId['social-media-marketing'].taxonomy.relatedServiceNote.includes(name));
  }
  for (const name of REFERENCE_INVENTORY.sem) {
    assert.ok(
      typeNames.has(name) &&
        (byId['search-engine-marketing'].taxonomy.categories.some((group) => group.types.some((item) => item.name === name)) ||
          byId['performance-marketing'].taxonomy.categories.some((group) => group.types.some((item) => item.name === name))),
      `SEM reference type missing: ${name}`,
    );
  }
  const normalized = allTypes.map(({ type }) => type.name.toLowerCase());
  assert.equal(new Set(normalized).size, normalized.length, 'no duplicate type names across the taxonomy');
  assert.equal(new Set(SERVICE_REGISTRY.map((service) => service.name)).size, SERVICE_REGISTRY.length);
  assert.ok(serviceNames.has('Influencer Marketing') && serviceNames.has('Video Marketing'));
});

test('type routes are unique, inherit availability and stay attached to their parent service', () => {
  assert.equal(SERVICE_TYPE_ROUTES.length, 148);
  const routes = new Set();
  for (const service of SERVICE_REGISTRY) {
    for (const group of service.taxonomy.categories) {
      for (const item of group.types) {
        const route = getTypeRoute(service, item.id);
        assert.equal(route, `${service.route}/${item.id}`);
        assert.ok(!routes.has(route), `duplicate route ${route}`);
        routes.add(route);
        assert.ok(['available', 'key_pending', 'planned'].includes(service.status));
      }
    }
  }
  assert.equal(routes.size, SERVICE_TYPE_ROUTES.length);
  assert.ok(SERVICE_TYPE_ROUTES.every((entry) => entry.route.startsWith('/services/')));
  assert.equal(SERVICE_TYPE_ROUTES.filter((entry) => entry.serviceId === 'seo').length, 19);
  assert.equal(SERVICE_TYPE_ROUTES.filter((entry) => entry.serviceId === 'analytics-reporting').length, 35);
});
