import { getDatabase } from '../../db/connection.js';
import type { AssessmentFinding } from '../types.js';
import { redactForTelemetry } from '../../services/error-reporter.service.js';

/**
 * Business evidence catalogue for one assessment.
 *
 * The critic must reason about the content Brandzy actually examined — not about
 * a tenant's whole database. Everything here is scoped to a single
 * organization, and the assessment's own supplied text is surfaced as the
 * primary item so the critic can check whether the finding matches what was
 * screened. Excerpts are truncated and redacted; identifiers are synthetic,
 * stable references (`product:<id>`, `evidence:<id>`) that the tool layer
 * validates before any of them may support criticism.
 */

export const EVIDENCE_CATEGORIES = [
  'product',
  'advertising',
  'disclosure',
  'business_profile',
  'website',
  'marketing_campaign',
  'uploaded_document',
  'connected_data',
] as const;

export type EvidenceCategory = (typeof EVIDENCE_CATEGORIES)[number];

export interface EvidenceItem {
  evidenceId: string;
  category: EvidenceCategory;
  title: string;
  contentExcerpt: string;
  source: string;
  capturedAt: string | null;
  relevance: string | null;
}

const MAX_EXCERPT = 600;

function excerpt(value: unknown, max = MAX_EXCERPT): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return redactForTelemetry(text.replace(/\s+/g, ' ').trim(), max);
}

function categoryForRecord(entityType: string, source: string): EvidenceCategory {
  const haystack = `${entityType} ${source}`.toLowerCase();
  if (haystack.includes('disclos')) return 'disclosure';
  if (haystack.includes('advert') || haystack.includes('creative')) return 'advertising';
  if (haystack.includes('campaign')) return 'marketing_campaign';
  if (haystack.includes('website') || haystack.includes('store_audit') || haystack.includes('page')) return 'website';
  if (haystack.includes('product') || haystack.includes('catalog')) return 'product';
  if (haystack.includes('profile')) return 'business_profile';
  return 'connected_data';
}

/** Everything the critic is allowed to see for this assessment. */
export function buildEvidenceCatalog(organizationId: string, assessment: AssessmentFinding): EvidenceItem[] {
  const db = getDatabase();
  const items: EvidenceItem[] = [];

  const examined = assessment.businessEvidence.examinedText;
  if (examined && examined.trim()) {
    items.push({
      evidenceId: `assessment_input:${assessment.id}`,
      category: 'uploaded_document',
      title: `Content screened by ${assessment.checkTitle}`,
      contentExcerpt: excerpt(examined),
      source: `governance_assessment:${assessment.businessEvidence.submittedBy}`,
      capturedAt: assessment.createdAt,
      relevance: assessment.businessEvidence.activityRef
        ? `activity ref ${assessment.businessEvidence.activityRef}`
        : assessment.businessEvidence.activityType,
    });
  }

  const profile = db
    .prepare(
      `SELECT version, business_name, industry, mission, positioning, target_audience, preferred_channels
         FROM business_profiles WHERE organization_id = ? ORDER BY version DESC LIMIT 1`
    )
    .get(organizationId) as any;
  if (profile) {
    items.push({
      evidenceId: `profile:${organizationId}:${profile.version}`,
      category: 'business_profile',
      title: profile.business_name || 'Business profile',
      contentExcerpt: excerpt(
        [
          profile.industry ? `Industry: ${profile.industry}` : null,
          profile.mission ? `Mission: ${profile.mission}` : null,
          profile.positioning ? `Positioning: ${profile.positioning}` : null,
          profile.target_audience ? `Audience: ${profile.target_audience}` : null,
          profile.preferred_channels ? `Channels: ${profile.preferred_channels}` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      ),
      source: 'business_profiles',
      capturedAt: null,
      relevance: 'Merchant-declared business context',
    });
  }

  const products = db
    .prepare(
      `SELECT id, title, category, price, currency, description, availability_status
         FROM products WHERE organization_id = ? ORDER BY updated_at DESC LIMIT 15`
    )
    .all(organizationId) as any[];
  for (const product of products) {
    items.push({
      evidenceId: `product:${product.id}`,
      category: 'product',
      title: product.title,
      contentExcerpt: excerpt(
        [
          product.category ? `Category: ${product.category}` : null,
          Number.isFinite(product.price) ? `Price: ${product.currency} ${product.price}` : null,
          `Availability: ${product.availability_status}`,
          product.description ? `Description: ${product.description}` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      ),
      source: 'products',
      capturedAt: null,
      relevance: 'Catalogue record',
    });
  }

  const campaigns = db
    .prepare(
      `SELECT id, name, objective, target_audience, lifecycle_status, created_at
         FROM campaigns WHERE organization_id = ? ORDER BY created_at DESC LIMIT 10`
    )
    .all(organizationId) as any[];
  for (const campaign of campaigns) {
    items.push({
      evidenceId: `campaign:${campaign.id}`,
      category: 'marketing_campaign',
      title: campaign.name,
      contentExcerpt: excerpt(
        `Objective: ${campaign.objective} · Audience: ${campaign.target_audience} · Status: ${campaign.lifecycle_status}`
      ),
      source: 'campaigns',
      capturedAt: campaign.created_at ?? null,
      relevance: 'Campaign record',
    });
  }

  const audits = db
    .prepare(`SELECT id, store_url, overall_score, created_at FROM store_audits WHERE organization_id = ? ORDER BY created_at DESC LIMIT 5`)
    .all(organizationId) as any[];
  for (const audit of audits) {
    items.push({
      evidenceId: `website:${audit.id}`,
      category: 'website',
      title: audit.store_url,
      contentExcerpt: excerpt(`Stored website audit score: ${audit.overall_score}`),
      source: 'store_audits',
      capturedAt: audit.created_at ?? null,
      relevance: 'Website audit record',
    });
  }

  const records = db
    .prepare(
      `SELECT id, entity_type, entity_id, source, observation_text, observed_at, reliability
         FROM evidence_records WHERE organization_id = ? ORDER BY observed_at DESC LIMIT 40`
    )
    .all(organizationId) as any[];
  for (const record of records) {
    items.push({
      evidenceId: `evidence:${record.id}`,
      category: categoryForRecord(record.entity_type, record.source),
      title: `${record.entity_type} · ${record.source}`,
      contentExcerpt: excerpt(record.observation_text),
      source: `evidence_records:${record.source}`,
      capturedAt: record.observed_at ?? null,
      relevance: `reliability ${record.reliability}; entity ${record.entity_id}`,
    });
  }

  return items;
}
