/**
 * Brandzy — canonical service taxonomy.
 *
 * One hierarchy for every primary service:
 *   primary service (service-registry.mjs)
 *     -> category
 *       -> service type
 *         -> specific offering + description
 *
 * The registry attaches this taxonomy by stable service ID. Menus, the
 * services overview, detail pages, type pages and tests all read from here.
 */
import { REFERENCE_TAXONOMY } from './taxonomy-reference.mjs';
import { BRANDZY_TAXONOMY } from './taxonomy-brandzy.mjs';

export const SERVICE_TAXONOMY = {
  ...REFERENCE_TAXONOMY,
  ...BRANDZY_TAXONOMY,
};

const TYPE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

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
    for (const group of taxonomy.categories) {
      if (!TYPE_ID_PATTERN.test(group.id) || categoryIds.has(group.id)) {
        throw new Error(`Invalid or duplicate category id "${group.id}" in "${serviceId}".`);
      }
      categoryIds.add(group.id);
      if (!group.name || !group.summary) {
        throw new Error(`Category "${serviceId}/${group.id}" needs a name and summary.`);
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
