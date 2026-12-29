/**
 * Small builders for the Brandzy service taxonomy.
 * Keeping the records compact makes the hierarchy easy to read and edit.
 *
 * Each type records where it came from. The defaults are filled in by
 * service-taxonomy.mjs from the service basis, so only exceptions need a
 * source in meta:
 *   source:       'reference' — the name is listed on the reference website
 *                 'brandzy'  — added by Brandzy because the reference lacks it
 *   detailSource: 'expanded'  — Brandzy-written explanation of a reference item
 *                 'brandzy'  — Brandzy-written explanation of a Brandzy item
 */
export const type = (id, name, description, offerings, meta = {}) => ({
  id,
  name,
  description,
  offerings: offerings.map(([offerName, offerDescription]) => ({
    name: offerName,
    description: offerDescription,
  })),
  ...(meta.source ? { source: meta.source } : {}),
  ...(meta.detailSource ? { detailSource: meta.detailSource } : {}),
  ...(meta.referencePage ? { referencePage: meta.referencePage } : {}),
  ...(meta.referenceContext ? { referenceContext: meta.referenceContext } : {}),
  ...(meta.note ? { note: meta.note } : {}),
});

export const category = (id, name, summary, types, meta = {}) => ({
  id,
  name,
  summary,
  types,
  source: meta.source || (meta.referenceSection ? 'expanded' : undefined),
  ...(meta.referenceSection ? { referenceSection: meta.referenceSection } : {}),
});
