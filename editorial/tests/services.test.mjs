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
import {
  REFERENCE_EMPTY_PAGES,
  REFERENCE_MISSING_SERVICES,
  REFERENCE_SERVICES,
} from '../shared/reference-inventory.mjs';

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

/**
 * Counts after the 28 December 2026 exhaustive reference re-audit.
 * Total 162 types: 104 reference-sourced type entries, 58 Brandzy additions.
 * Two more reference entries (Video Marketing, Influencer Marketing) are
 * represented as dedicated services 09 and 12 and shown as mapped links on
 * the Social Media Marketing page.
 */
const EXPECTED_TYPE_COUNTS = {
  seo: 19,
  'analytics-reporting': 35,
  'content-marketing': 15,
  'branding-creative-design': 10,
  'website-design-development': 9,
  'social-media-marketing': 21,
  'performance-marketing': 9,
  'affiliate-marketing': 6,
  'video-marketing': 8,
  'email-marketing': 8,
  'search-engine-marketing': 15,
  'influencer-marketing': 7,
};

const EXPECTED_REFERENCE_TYPE_COUNTS = {
  seo: 19,
  'analytics-reporting': 35,
  'content-marketing': 15,
  'branding-creative-design': 0,
  'website-design-development': 0,
  'social-media-marketing': 21,
  'performance-marketing': 0,
  'affiliate-marketing': 0,
  'video-marketing': 0,
  'email-marketing': 0,
  'search-engine-marketing': 14,
  'influencer-marketing': 0,
};

const byId = Object.fromEntries(SERVICE_REGISTRY.map((service) => [service.id, service]));
const allTypes = SERVICE_REGISTRY.flatMap((service) =>
  service.taxonomy.categories.flatMap((category) => category.types.map((item) => ({ service, category, type: item }))),
);
const typeNamesIn = (service) => service.taxonomy.categories.flatMap((group) => group.types.map((item) => item.name));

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
    } else {
      assert.equal(taxonomy.referencePages.length, 0, `${service.id} is Brandzy-defined and has no reference page`);
    }
    counts[service.id] = 0;
    for (const category of taxonomy.categories) {
      assert.ok(category.id && category.name, `${service.id} category has id and name`);
      assert.ok(category.summary.length >= 40, `${service.id}/${category.id} has a useful category summary`);
      assert.ok(category.types.length >= 1, `${service.id}/${category.id} has types`);
      assert.ok(['expanded', 'brandzy'].includes(category.source), `${service.id}/${category.id} records its source`);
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
  assert.equal(allTypes.length, 162);
});

test('every reference entry is implemented under its reference service, with honest source labels', () => {
  let referenceListedEntries = 0;
  let mappedEntries = 0;
  for (const inventory of REFERENCE_SERVICES) {
    const service = byId[inventory.serviceId];
    assert.ok(service, `missing implemented service for ${inventory.key}`);
    assert.equal(service.taxonomy.basis, 'reference', `${service.id} is reference-based`);
    assert.ok(service.taxonomy.referencePages.includes(inventory.page), `${service.id} records reference page ${inventory.page}`);
    for (const group of inventory.groups) {
      if (group.page) assert.ok(service.taxonomy.referencePages.includes(group.page), `${service.id} records reference page ${group.page}`);
    }

    const inventoryItems = inventory.groups.flatMap((group) => group.items.map((item) => ({ ...item, group })));
    referenceListedEntries += inventoryItems.length;
    const mapped = service.taxonomy.referenceMappings || [];

    for (const item of inventoryItems) {
      if (item.mappedServiceId) {
        // Listed on the reference chart under this service, delivered as a dedicated Brandzy service.
        mappedEntries += 1;
        assert.ok(!typeNamesIn(service).includes(item.name), `${item.name} must not be duplicated as a type under ${service.id}`);
        const mapping = mapped.find((entry) => entry.referenceName === item.name);
        assert.ok(mapping, `${service.id} must record the reference mapping for ${item.name}`);
        assert.equal(mapping.serviceId, item.mappedServiceId, `${item.name} maps to the recorded service`);
        assert.equal(byId[item.mappedServiceId].name, item.name, `${item.name} is the name of dedicated service ${item.mappedServiceId}`);
        continue;
      }
      const type = allTypes.find(({ service: owner, type: entry }) => owner.id === service.id && entry.name === item.name)?.type;
      assert.ok(type, `${service.id} is missing reference entry "${item.name}"`);
      assert.equal(type.source, 'reference', `${service.id}/${type.id} must be marked source reference`);
      assert.equal(type.detailSource, 'expanded', `${service.id}/${type.id} must be marked detailSource expanded`);
      if (item.group.kind === 'platforms') {
        assert.equal(type.referenceContext, 'PLATFORMS WE HANDLE', `${type.id} records the reference platform strip`);
        assert.equal(type.referencePage, inventory.page, `${type.id} records its reference page`);
      }
    }

    // Reverse check: every type that claims to be a reference entry must be in the extracted inventory.
    const referenceNames = new Set(inventoryItems.filter((item) => !item.mappedServiceId).map((item) => item.name));
    for (const type of service.taxonomy.categories.flatMap((group) => group.types)) {
      if (type.source === 'reference') {
        assert.ok(referenceNames.has(type.name), `${service.id}/${type.id} claims reference source but is not in the inventory`);
      }
    }
    if (inventory.unlabelledBubbles) {
      // The SEM chart has 15 bubbles but only 14 labelled names. The 15th implemented type is a Brandzy addition.
      const brandzyAdditions = service.taxonomy.categories.flatMap((group) => group.types).filter((type) => type.source === 'brandzy');
      assert.equal(brandzyAdditions.length, 1, 'SEM has one Brandzy addition for the unlabelled duplicate bubble');
      assert.equal(brandzyAdditions[0].name, 'Voice Search Advertising');
      assert.equal(brandzyAdditions[0].detailSource, 'brandzy');
      assert.match(brandzyAdditions[0].note, /unlabelled duplicate 09/);
      assert.equal(service.typeCount, 15, 'SEM keeps all 15 chart slots');
    }
  }
  assert.equal(referenceListedEntries, 106, 'exact reference-listed entry count (including 8 platforms)');
  assert.equal(mappedEntries, 2, 'Influencer Marketing and Video Marketing map to dedicated services');
  assert.equal(SERVICE_REGISTRY.reduce((total, service) => total + service.typeCount, 0), 162);
});

test('Service, Brandzy-only and empty-page services record their source and reference gaps honestly', () => {
  for (const empty of REFERENCE_EMPTY_PAGES) {
    const service = byId[empty.serviceId];
    assert.ok(service, `${empty.page} maps to a Brandzy service`);
    assert.equal(service.taxonomy.basis, 'brandzy', `${service.id} is Brandzy-authored because ${empty.page} is empty`);
    assert.deepEqual(service.taxonomy.referencePages, []);
    assert.ok(service.taxonomy.categories.every((group) => group.types.every((type) => type.source === 'brandzy' && type.detailSource === 'brandzy')));
  }
  for (const missing of REFERENCE_MISSING_SERVICES) {
    const service = byId[missing.serviceId];
    assert.ok(service, `${missing.name} exists in the registry`);
    assert.equal(service.taxonomy.basis, 'brandzy', `${service.id} is Brandzy-defined`);
    assert.deepEqual(service.taxonomy.referencePages, []);
    assert.ok(service.taxonomy.categories.every((group) => group.types.every((type) => type.source === 'brandzy' && type.detailSource === 'brandzy')));
  }

  // Social Media Marketing lists all 15 reference sub-services: 13 types plus 2 mapped dedicated services, and 8 platforms.
  const social = byId['social-media-marketing'];
  assert.equal(social.typeCount, 21);
  assert.equal(social.taxonomy.referenceMappings.length, 2);
  assert.match(social.taxonomy.relatedServiceNote, /Influencer Marketing/);
  assert.match(social.taxonomy.relatedServiceNote, /Video Marketing/);
  const platformCategory = social.taxonomy.categories.find((group) => group.id === 'platforms-we-handle');
  assert.ok(platformCategory, 'Social has a Platforms we handle category');
  assert.equal(platformCategory.referenceSection, 'PLATFORMS WE HANDLE');
  assert.deepEqual(
    platformCategory.types.map((type) => type.name),
    ['Facebook', 'Instagram', 'LinkedIn', 'YouTube', 'X (Twitter)', 'Pinterest', 'Snapchat', 'WhatsApp'],
  );

  // All 14 labelled SEM items live under SEM; Performance Marketing has no reference items.
  const sem = byId['search-engine-marketing'];
  const performance = byId['performance-marketing'];
  assert.equal(sem.typeCount, 15);
  assert.equal(sem.taxonomy.categories.flatMap((group) => group.types).filter((type) => type.source === 'reference').length, 14);
  for (const name of ['Display Advertising', 'Remarketing / Retargeting Ads', 'Shopping Ads', 'Video Search Advertising', 'Performance-Based SEM']) {
    assert.ok(typeNamesIn(sem).includes(name), `SEM must contain ${name}`);
    assert.ok(!typeNamesIn(performance).includes(name), `Performance Marketing must not duplicate ${name}`);
  }
  assert.equal(performance.taxonomy.basis, 'brandzy');
  assert.ok(performance.taxonomy.categories.every((group) => group.types.every((type) => type.source === 'brandzy')));

  // Every service-level reference count matches the reviewed numbers.
  for (const service of SERVICE_REGISTRY) {
    const count = service.taxonomy.categories.flatMap((group) => group.types).filter((type) => type.source === 'reference').length;
    assert.equal(count, EXPECTED_REFERENCE_TYPE_COUNTS[service.id], `${service.id} reference type count`);
  }
  const referenceTypes = allTypes.filter(({ type }) => type.source === 'reference').length;
  const brandzyTypes = allTypes.filter(({ type }) => type.source === 'brandzy').length;
  assert.equal(referenceTypes, 104, 'reference-sourced type entries');
  assert.equal(brandzyTypes, 58, 'Brandzy-authored type entries');
  assert.equal(referenceTypes + brandzyTypes, 162);
  assert.equal(referenceTypes + 2, 106, 'reference-listed entries = reference types + 2 mapped dedicated services');

  const normalized = allTypes.map(({ type }) => type.name.toLowerCase());
  assert.equal(new Set(normalized).size, normalized.length, 'no duplicate type names across the taxonomy');
  assert.equal(new Set(SERVICE_REGISTRY.map((service) => service.name)).size, SERVICE_REGISTRY.length);
});

test('type routes are unique, inherit availability and stay attached to their parent service', () => {
  assert.equal(SERVICE_TYPE_ROUTES.length, 162);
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
  assert.ok(SERVICE_TYPE_ROUTES.every((entry) => ['reference', 'brandzy'].includes(entry.source)));
  assert.equal(SERVICE_TYPE_ROUTES.filter((entry) => entry.serviceId === 'seo').length, 19);
  assert.equal(SERVICE_TYPE_ROUTES.filter((entry) => entry.serviceId === 'analytics-reporting').length, 35);
  assert.equal(SERVICE_TYPE_ROUTES.filter((entry) => entry.serviceId === 'search-engine-marketing').length, 15);
  assert.equal(SERVICE_TYPE_ROUTES.filter((entry) => entry.serviceId === 'social-media-marketing').length, 21);
});

test('every service has its own artwork with responsive WebP variants and a vector fallback', async () => {
  const variants = SERVICE_REGISTRY.map((service) => service.artVariant);
  assert.equal(new Set(variants).size, 12, 'each service must have distinct artwork');
  for (const service of SERVICE_REGISTRY) {
    assert.match(service.artVariant, /^[a-z]+$/);
    for (const file of [
      `art-${service.artVariant}.svg`,
      `art-${service.artVariant}-480.webp`,
      `art-${service.artVariant}-800.webp`,
      `art-${service.artVariant}-1248.webp`,
    ]) {
      const stat = await fs.stat(new URL(`../public/editorial/${file}`, import.meta.url));
      assert.ok(stat.size > 1000, `${file} must exist and not be empty`);
    }
  }
  for (const file of [
    'art-cover.svg',
    'art-cover-480.webp',
    'art-cover-800.webp',
    'art-cover-1200.webp',
    'art-process.svg',
    'art-about.svg',
    'art-contact.svg',
    'art-journal-seo.svg',
    'art-journal-brand.svg',
    'art-journal-strategy.svg',
  ]) {
    const stat = await fs.stat(new URL(`../public/editorial/${file}`, import.meta.url));
    assert.ok(stat.size > 1000, `${file} must exist`);
  }
  const editorialDir = await fs.readdir(new URL('../public/editorial', import.meta.url));
  assert.equal(editorialDir.some((name) => name.endsWith('.jpg')), false, 'legacy generic JPEG art is removed');
});
