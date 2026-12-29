/**
 * Brandzy — canonical service taxonomy.
 *
 * One hierarchy for every primary service:
 *   primary service (service-registry.mjs)
 *     -> category (Brandzy editorial group)
 *       -> service type / sub-service (reference item or Brandzy addition)
 *         -> specific offering + description
 *
 * Every type records its source:
 *   source: 'reference' | 'brandzy'
 *   detailSource: 'expanded' | 'brandzy'
 * Categories record source 'expanded' (a Brandzy grouping of reference items)
 * or 'brandzy' (a grouping in a Brandzy-defined service).
 *
 * The registry attaches this taxonomy by stable service ID. Menus, the
 * services overview, detail pages, type pages and tests all read from here.
 */
import { REFERENCE_TAXONOMY } from './taxonomy-reference.mjs';
import { BRANDZY_TAXONOMY } from './taxonomy-brandzy.mjs';

const TYPE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function normalizeTaxonomy(taxonomy) {
  const defaultSource = taxonomy.basis === 'reference' ? 'reference' : 'brandzy';
  return {
    ...taxonomy,
    categories: taxonomy.categories.map((group) => ({
      ...group,
      source: group.source || (taxonomy.basis === 'reference' ? 'expanded' : 'brandzy'),
      types: group.types.map((item) => {
        const source = item.source || defaultSource;
        return {
          ...item,
          source,
          detailSource: item.detailSource || (source === 'brandzy' ? 'brandzy' : 'expanded'),
        };
      }),
    })),
  };
}

export const SERVICE_TAXONOMY = Object.fromEntries(
  Object.entries({ ...REFERENCE_TAXONOMY, ...BRANDZY_TAXONOMY }).map(([serviceId, taxonomy]) => [
    serviceId,
    normalizeTaxonomy(taxonomy),
  ]),
);

/** Return all types of one service in reading order. */
export function flattenServiceTypes(taxonomy) {
  return taxonomy.categories.flatMap((group) =>
    group.types.map((item) => ({ ...item, categoryId: group.id, categoryName: group.name })),
  );
}

/**
 * Validate the taxonomy shape at module load. Any broken hierarchy fails the
 * build and the tests instead of producing partial navigation.
 */
function validateTaxonomy() {
  const seenTypeIds = new Set();
  for (const [serviceId, taxonomy] of Object.entries(SERVICE_TAXONOMY)) {
    if (!taxonomy || !Array.isArray(taxonomy.categories) || taxonomy.categories.length === 0) {
      throw new Error(`Service taxonomy "${serviceId}" must have at least one category.`);
    }
    const categoryIds = new Set();
    if (taxonomy.referenceMappings !== undefined) {
      if (!Array.isArray(taxonomy.referenceMappings)) {
        throw new Error(`Service "${serviceId}" referenceMappings must be an array.`);
      }
      for (const mapping of taxonomy.referenceMappings) {
        if (!mapping.referenceName || !mapping.serviceId) {
          throw new Error(`Service "${serviceId}" has an incomplete reference mapping.`);
        }
      }
    }
    for (const group of taxonomy.categories) {
      if (!TYPE_ID_PATTERN.test(group.id) || categoryIds.has(group.id)) {
        throw new Error(`Invalid or duplicate category id "${group.id}" in "${serviceId}".`);
      }
      categoryIds.add(group.id);
      if (!group.name || !group.summary) {
        throw new Error(`Category "${serviceId}/${group.id}" needs a name and summary.`);
      }
      if (!['expanded', 'brandzy'].includes(group.source)) {
        throw new Error(`Category "${serviceId}/${group.id}" needs a valid source.`);
      }
      if (!Array.isArray(group.types) || group.types.length === 0) {
        throw new Error(`Category "${serviceId}/${group.id}" must contain at least one type.`);
      }
      for (const item of group.types) {
        if (!TYPE_ID_PATTERN.test(item.id)) {
          throw new Error(`Invalid type id "${item.id}" in "${serviceId}".`);
        }
        if (seenTypeIds.has(item.id)) {
          throw new Error(`Duplicate type id "${item.id}". Type ids must be unique across all services.`);
        }
        seenTypeIds.add(item.id);
        if (!item.name || !item.description || item.description.length < 40) {
          throw new Error(`Type "${serviceId}/${item.id}" needs a name and a useful description.`);
        }
        if (!['reference', 'brandzy'].includes(item.source)) {
          throw new Error(`Type "${serviceId}/${item.id}" needs source "reference" or "brandzy".`);
        }
        if (!['expanded', 'brandzy'].includes(item.detailSource)) {
          throw new Error(`Type "${serviceId}/${item.id}" needs detailSource "expanded" or "brandzy".`);
        }
        if (taxonomy.basis === 'brandzy' && item.source === 'reference') {
          throw new Error(`Type "${serviceId}/${item.id}" cannot claim a reference source in a Brandzy-defined service.`);
        }
        if (!Array.isArray(item.offerings) || item.offerings.length === 0) {
          throw new Error(`Type "${serviceId}/${item.id}" must list at least one specific offering.`);
        }
        for (const offering of item.offerings) {
          if (!offering.name || !offering.description) {
            throw new Error(`Offering in "${serviceId}/${item.id}" needs a name and description.`);
          }
        }
      }
    }
  }
}

validateTaxonomy();

/** Aggregate counts for labels and overview cards. */
export function getTaxonomyStats(taxonomy) {
  const types = flattenServiceTypes(taxonomy);
  return {
    categoryCount: taxonomy.categories.length,
    typeCount: types.length,
    offeringCount: types.reduce((total, item) => total + item.offerings.length, 0),
  };
}
