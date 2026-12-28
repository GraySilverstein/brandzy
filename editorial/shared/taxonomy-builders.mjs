/**
 * Small builders for the Brandzy service taxonomy.
 * Keeping the records compact makes the hierarchy easy to read and edit.
 * A type is a category-level offering with a clear explanation and at least
 * one concrete deliverable under it.
 */
export const type = (id, name, description, offerings) => ({
  id,
  name,
  description,
  offerings: offerings.map(([offerName, offerDescription]) => ({
    name: offerName,
    description: offerDescription,
  })),
});

export const category = (id, name, summary, types) => ({
  id,
  name,
  summary,
  types,
});
