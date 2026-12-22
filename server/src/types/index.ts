import type { Request } from 'express';

// --- ROLES & PERMISSIONS ---
export type Role = 'owner' | 'admin' | 'marketer' | 'viewer';

export interface User {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  avatar_url?: string;
  created_at: string;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  tier: 'starter' | 'professional' | 'enterprise';
  created_at: string;
  updated_at: string;
}

export interface Membership {
  id: string;
  organization_id: string;
  user_id: string;
  role: Role;
  status: 'active' | 'invited' | 'suspended';
  created_at: string;
}

export interface AuthenticatedUser {
  id: string;
  userId: string;
  email: string;
  fullName: string;
  sessionId?: string;
}

export interface TenantContext {
  organizationId: string;
  role: Role;
  userId: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
  tenant?: TenantContext;
  correlationId?: string;
  organizationId?: string;
}

// --- BUSINESS INTELLIGENCE ---
export interface BusinessProfile {
  id: string;
  organization_id: string;
  version: number;
  business_name: string;
  industry?: string;
  mission?: string;
  brand_voice?: string;
  positioning?: string;
  target_audience?: string;
  budget_constraints?: string;
  preferred_channels?: string; // JSON array string
  raw_context?: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export type FactCategory =
  | 'identity'
  | 'product'
  | 'audience'
  | 'positioning'
  | 'competitor'
  | 'channel'
  | 'constraint';

export type FactType = 'confirmed_fact' | 'working_assumption';
export type FactSource = 'onboarding' | 'text_chat' | 'voice_transcription' | 'csv_import' | 'shopify_sync';

export interface BusinessFact {
  id: string;
  organization_id: string;
  profile_id: string;
  category: FactCategory;
  statement: string;
  fact_type: FactType;
  source: FactSource;
  confidence: number;
  is_active: boolean;
  created_at: string;
}

// --- PRODUCTS & CATALOGUE ---
export type AvailabilityStatus = 'in_stock' | 'out_of_stock' | 'discontinued';
export type ExternalProvider = 'manual' | 'shopify';

export interface Product {
  id: string;
  organization_id: string;
  title: string;
  handle: string;
  description: string;
  category: string;
  price: number;
  currency: string;
  availability_status: AvailabilityStatus;
  image_urls: string[]; // parsed from JSON
  external_provider: ExternalProvider;
  external_id?: string;
  inventory_quantity: number;
  metadata?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface ProductImportJob {
  id: string;
  organization_id: string;
  filename: string;
  total_rows: number;
  processed_rows: number;
  successful_rows: number;
  failed_rows: number;
  status: 'pending' | 'validating' | 'importing' | 'completed' | 'failed';
  errors_json?: string;
  created_at: string;
  updated_at: string;
}

// --- MARKETING STRATEGY ---
export type StrategyStatus = 'draft' | 'review' | 'approved' | 'active' | 'archived';

export interface MarketingStrategy {
  id: string;
  organization_id: string;
  version: number;
  title: string;
  status: StrategyStatus;
  profile_version: number;
  objectives: string[];
  target_audiences: string[];
  messaging_pillars: string[];
  channel_recommendations: { channel: string; rationale: string; cadence: string }[];
  content_themes: string[];
  proposed_cadence: string;
  success_metrics: { metric: string; target: string }[];
  assumptions: string[];
  rationale: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

// --- CAMPAIGNS & CREATIVES ---
export type CampaignLifecycleStatus =
  | 'draft'
  | 'review'
  | 'approved'
  | 'scheduled'
  | 'publishing'
  | 'published'
  | 'rejected'
  | 'cancelled'
  | 'failed';

export interface Campaign {
  id: string;
  organization_id: string;
  strategy_id?: string;
  name: string;
  objective: string;
  target_audience: string;
  target_channels: string[];
  product_ids: string[];
  budget_allocated: number;
  currency: string;
  start_date: string;
  end_date: string;
  lifecycle_status: CampaignLifecycleStatus;
  rejection_reason?: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type AssetType = 'caption' | 'ad_copy' | 'email_copy' | 'graphic_prompt' | 'story_concept';
export type MarketingChannel = 'instagram' | 'facebook' | 'email' | 'general';

export interface CreativeAsset {
  id: string;
  organization_id: string;
  campaign_id: string;
  asset_type: AssetType;
  channel: MarketingChannel;
  title: string;
  current_version: number;
  is_approved: boolean;
  approved_version?: number;
  approved_by?: string;
  approved_at?: string;
  created_at: string;
  updated_at: string;
}

export interface CreativeAssetVersion {
  id: string;
  asset_id: string;
  version: number;
  content: string;
  metadata?: Record<string, unknown>;
  storage_url?: string;
  created_by: string;
  created_at: string;
}

// --- APPROVAL & SCHEDULING ---
export type PublishingJobStatus = 'pending' | 'executing' | 'published' | 'failed' | 'cancelled';

export interface PublishingJob {
  id: string;
  organization_id: string;
  campaign_id: string;
  asset_id: string;
  channel: MarketingChannel;
  scheduled_time: string;
  executed_at?: string;
  status: PublishingJobStatus;
  provider_post_id?: string;
  error_details?: string;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface CalendarEvent {
  id: string;
  organization_id: string;
  campaign_id: string;
  publishing_job_id?: string;
  title: string;
  channel: MarketingChannel;
  event_time: string;
  status: string;
  created_at: string;
}

// --- BRANDZY UPLIFT ---
export type UpliftChangeType =
  | 'meta_description'
  | 'product_copy'
  | 'cta_enhancement'
  | 'schema_markup'
  | 'pricing_clarity';

export interface StoreAudit {
  id: string;
  organization_id: string;
  store_url: string;
  overall_score: number;
  findings: Array<{
    category: string;
    issue: string;
    impact: 'high' | 'medium' | 'low';
    evidence: string;
  }>;
  created_at: string;
}

export interface UpliftProposal {
  id: string;
  organization_id: string;
  audit_id: string;
  change_type: UpliftChangeType;
  target_resource: string;
  title: string;
  reasoning: string;
  before_state: string;
  after_state: string;
  prerequisite_ids: string[];
  status: 'proposed' | 'approved' | 'rejected' | 'executed' | 'rolled_back';
  executed_at?: string;
  rollback_supported: boolean;
  rollback_data?: string;
  created_at: string;
}

// --- ANALYTICS ---
export interface AnalyticsObservation {
  id: string;
  organization_id: string;
  source: 'shopify' | 'instagram' | 'facebook' | 'google_ads';
  metric_name: string;
  value: number;
  unit: string;
  time_window_start: string;
  time_window_end: string;
  campaign_id?: string;
  asset_id?: string;
  product_id?: string;
  retrieved_at: string;
}

// --- PRIVACY & DPDP ---
export type ConsentPurpose =
  | 'marketing_planning'
  | 'ai_strategy_generation'
  | 'voice_processing'
  | 'analytics_tracking'
  | 'commerce_integration';

export interface ConsentRecord {
  id: string;
  organization_id: string;
  user_id: string;
  purpose: ConsentPurpose;
  is_granted: boolean;
  consent_notice_version: string;
  ip_address?: string;
  granted_at?: string;
  withdrawn_at?: string;
  created_at: string;
}

export interface DataSubjectRequest {
  id: string;
  organization_id: string;
  user_id: string;
  request_type: 'access' | 'correction' | 'erasure';
  status: 'submitted' | 'in_review' | 'completed' | 'rejected';
  details_json?: string;
  resolved_at?: string;
  created_at: string;
}

// --- BACKGROUND JOBS ---
export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';
export type JobType =
  | 'csv_product_import'
  | 'shopify_sync'
  | 'shopify_webhook'
  | 'shopify_webhook_health'
  | 'razorpay_webhook'
  | 'paddle_webhook'
  | 'governance_freshness'
  | 'scheduled_publication'
  | 'reasoning_scheduled_scan'
  | 'store_audit'
  | 'ai_generation'
  | 'growth_brief'
  | 'dpdp_erasure'
  | 'email_send';

export interface BackgroundJob {
  id: string;
  organization_id: string;
  type: JobType;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
  next_run_at: string;
  locked_at?: string;
  locked_by?: string;
  last_error?: string;
  result?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

// --- AUDIT LOGS ---
export interface AuditLog {
  id: string;
  organization_id: string;
  user_id?: string;
  action: string;
  entity_type: string;
  entity_id: string;
  correlation_id?: string;
  ip_address?: string;
  details: Record<string, unknown>;
  created_at: string;
}
