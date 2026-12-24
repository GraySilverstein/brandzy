import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';

import {
  SERVICE_REGISTRY,
  SERVICE_SLUGS,
  SERVICE_TITLES,
  getServiceSlug,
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
});
