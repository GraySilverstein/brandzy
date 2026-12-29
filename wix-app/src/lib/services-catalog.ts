/**
 * Authoritative Brandzy Services Catalog (8 Core + 4 Additional Categories).
 *
 * Reference coverage: Tailored Marketing service taxonomy (SEO, Affiliate,
 * Social Media, Video, Analytics & Reporting, Content, Email, SEM) plus
 * 4 evaluated additional categories (Branding & Creative, Website Design &
 * Dev, Influencer Marketing, Performance Marketing).
 *
 * Availability statuses reflect Brandzy's ACTUAL migrated Wix Headless state:
 * - "available"     : live capability delivered in wix-app today
 * - "key_pending"   : code/adapter implemented, awaiting Wix Secrets / OAuth tokens
 * - "planned"       : not yet migrated or external integration not yet built
 */

export type ServiceGroup = "core" | "additional";
export type ServiceStatus = "available" | "key_pending" | "planned";

export type ServiceIllustrationKey =
  | "seo"
  | "affiliate"
  | "social"
  | "video"
  | "analytics"
  | "content"
  | "email"
  | "sem"
  | "branding"
  | "website"
  | "influencer"
  | "performance";

export interface BrandzyService {
  num: string;
  slug: string;
  title: string;
  shortTitle: string;
  group: ServiceGroup;
  status: ServiceStatus;
  statusLabel: string;
  summary: string;
  overview: string;
  illustration: ServiceIllustrationKey;
  deliverables: string[];
  problems: string[];
  outcomes: string[];
  brandzyBacking: string;
  limitationNote: string;
  relatedFeatureHref: string;
  relatedFeatureLabel: string;
}

export const BRANDZY_SERVICES: BrandzyService[] = [
  {
    num: "01",
    slug: "search-engine-optimization",
    title: "Search Engine Optimization (SEO)",
    shortTitle: "SEO",
    group: "core",
    status: "available",
    statusLabel: "Available",
    summary:
      "Audit storefront metadata, structure, structured-data signals, and content opportunities to strengthen organic discoverability.",
    overview:
      "Brandzy approaches SEO from structured business evidence rather than generic checklists. Our live SSRF-safe Business Discovery crawler inspects page titles, heading hierarchy, OpenGraph tags, JSON-LD types, pricing signals, and policy links, turning technical observations into prioritized growth briefs.",
    illustration: "seo",
    deliverables: [
      "SSRF-safe storefront HTML, title, meta description & heading structure audit",
      "OpenGraph, JSON-LD schema type, and currency signal inspection",
      "Keyword positioning and search-intent topic clusters in Growth Briefs",
      "Technical SEO & compliance link readiness checklist (Privacy, Terms, Refund)",
      "Prioritized 90-day organic content roadmap linked to product catalog",
    ],
    problems: [
      "Missing or inconsistent titles, headings, and structured data across product pages",
      "Organic content plans disconnected from actual catalog and revenue priorities",
      "Difficulty distinguishing technical crawlability gaps from messaging gaps",
    ],
    outcomes: [
      "Clear, prioritized visibility into technical and structural SEO gaps",
      "Search-aligned editorial briefs anchored to real product positioning",
      "Documented baseline for tracking organic progress over time (no guaranteed ranking positions)",
    ],
    brandzyBacking:
      "Live via POST /api/discovery (SSRF-safe extraction), GET/PUT /api/profile, and POST /api/strategy (90-day brief).",
    limitationNote:
      "Automated Google Search Console & live backlink crawling integrations are not yet connected; audits currently analyze publicly reachable HTML and owner-supplied inputs.",
    relatedFeatureHref: "/features/business-discovery",
    relatedFeatureLabel: "Explore Business Discovery",
  },
  {
    num: "02",
    slug: "affiliate-marketing",
    title: "Affiliate Marketing",
    shortTitle: "Affiliate",
    group: "core",
    status: "planned",
    statusLabel: "Planned",
    summary:
      "Structured partner referral workflows, attribution guardrails, and suppression rules for scaling through trusted affiliates.",
    overview:
      "Brandzy's original Express codebase defined affiliate referral and suppression schemas, which are scheduled for a later Wix Data migration phase. While automated tracking links and payout ledgers are not yet live on Wix Headless, brands can enquire to join early scoping.",
    illustration: "affiliate",
    deliverables: [
      "Planned partner program structure and commission policy framework",
      "Planned referral attribution and suppression-list architecture",
      "ASCI-aligned partner disclosure review checklist (available via Governance)",
      "Campaign brief templates for partner launch windows",
    ],
    problems: [
      "Unstructured referral agreements with unclear disclosure obligations",
      "Risk of double-counting conversions across paid, organic, and partner channels",
      "Lack of documented partner approval and suppression workflows",
    ],
    outcomes: [
      "Readiness blueprint for launching a compliant partner program once live tracking is built",
      "Reduced compliance risk through documented disclosure expectations",
      "Clear integration criteria before committing partner budget",
    ],
    brandzyBacking:
      "Legacy reference: server/src/routes/affiliate.routes.ts (4 endpoints, not yet migrated to wix-app). Governance disclosure tracking is live.",
    limitationNote:
      "Planned offering: live affiliate referral tracking, link generation, and automated commission payouts are NOT yet operational in Brandzy.",
    relatedFeatureHref: "/features/governance-compliance",
    relatedFeatureLabel: "Explore Governance Controls",
  },
  {
    num: "03",
    slug: "social-media-marketing",
    title: "Social Media Marketing",
    shortTitle: "Social Media",
    group: "core",
    status: "key_pending",
    statusLabel: "Ready · Key Pending",
    summary:
      "Plan channel campaigns, draft brand-aligned posts, enforce owner sign-off, and prepare Meta publishing workflows.",
    overview:
      "Brandzy connects strategy, creative assets, and approval-controlled publishing in one workflow. Campaigns remain locked in pending_review until explicitly approved by the owner, and material edits automatically invalidate prior approval before Meta Graph v21.0 publishing eligibility is evaluated.",
    illustration: "social",
    deliverables: [
      "Channel campaign planning and 90-day content cadence briefs",
      "Brand-context social copy drafts (OpenRouter optional; deterministic fallback)",
      "Creative asset organization via Wix Media Manager (HTTPS-only references)",
      "Owner-gated pending_review approval workflow with version invalidation",
      "Meta Graph v21.0 OAuth & publishing eligibility validation adapter",
    ],
    problems: [
      "Off-brand or unreviewed social posts going live without owner oversight",
      "Disconnected copy docs, media folders, and campaign calendars",
      "No audit trail documenting who approved which campaign version",
    ],
    outcomes: [
      "Consistent, strategy-aligned social campaigns across connected channels",
      "Protected publishing workflow ensuring nothing ships without owner approval",
      "Clear visibility into campaign versions and approval history",
    ],
    brandzyBacking:
      "Live campaigns/approval workflow (/api/campaigns) + Meta Graph v21.0 adapter (/api/social/meta) enforcing HTTPS media and owner approval.",
    limitationNote:
      "Live publication to Instagram/Facebook requires META_APP_ID, META_APP_SECRET, META_PAGE_ACCESS_TOKEN in Wix Secrets Manager and Meta App Review permissions.",
    relatedFeatureHref: "/features/campaign-studio",
    relatedFeatureLabel: "Explore Campaign Studio",
  },
  {
    num: "04",
    slug: "video-marketing",
    title: "Video Marketing",
    shortTitle: "Video",
    group: "core",
    status: "planned",
    statusLabel: "Planned",
    summary:
      "Structured video storytelling concepts, short-form scripts, and motion campaign planning aligned with brand strategy.",
    overview:
      "Automated video rendering and legacy motion specification endpoints are planned for a future phase and are not yet migrated into Brandzy's Wix Headless runtime. Strategy briefs and creative script concepts can still be scoped and stored in Creative Studio.",
    illustration: "video",
    deliverables: [
      "Planned motion specification & storyboard generation workflows",
      "Short-form hook, pacing, and script brief structuring (via Growth Briefs)",
      "Direct video asset storage & metadata tracking in Wix Media Manager (size-capped)",
      "ASCI disclosure checklists for creator/sponsored video reels",
    ],
    problems: [
      "Ad-hoc video production lacking clear strategic positioning or hook hypotheses",
      "Difficulty tracking approved scripts and compliance notes alongside media assets",
      "Fragmented storage of campaign video drafts across external drives",
    ],
    outcomes: [
      "Disciplined pre-production scripting tied to campaign objectives",
      "Centralized metadata and review states for video creative assets",
      "Honest scoping prior to investing in production tooling",
    ],
    brandzyBacking:
      "Legacy reference: server/src/routes/motion.routes.ts (3 endpoints, not yet migrated). Creative asset metadata & briefs are live.",
    limitationNote:
      "Planned offering: automated AI video editing, rendering, and direct video hosting pipelines are NOT yet implemented in Brandzy.",
    relatedFeatureHref: "/features/campaign-studio",
    relatedFeatureLabel: "Explore Campaign Studio",
  },
  {
    num: "05",
    slug: "analytics-and-reporting",
    title: "Analytics and Reporting",
    shortTitle: "Analytics",
    group: "core",
    status: "available",
    statusLabel: "Available",
    summary:
      "Unify source-tagged product, order, campaign, and opportunity observations in one transparent reporting workspace.",
    overview:
      "Brandzy keeps reporting honest by explicitly separating imported provider data from calculated metrics and AI observations. Every metric stored in BrandzyAnalyticsObservations stays tenant-scoped and traceable to its underlying source rather than presenting opaque blended scores.",
    illustration: "analytics",
    deliverables: [
      "Tenant-scoped product, order, and campaign analytics summaries (/api/analytics)",
      "Explicit source tagging distinguishing provider imports vs derived observations",
      "Actionable opportunity queue linked to observed gaps (/api/opportunities)",
      "Audit-ready governance & AI credit usage telemetry (BrandzyAiUsage)",
      "Idempotent webhook ingestion scaffolding for commerce events",
    ],
    problems: [
      "Blended dashboards that obscure where metrics originated",
      "Disconnected catalog, order, and campaign data across separate spreadsheets",
      "Reports that summarize past numbers without identifying next actions",
    ],
    outcomes: [
      "Trustworthy, tenant-isolated reporting grounded in recorded workspace data",
      "Faster prioritization of opportunities backed by verifiable inputs",
      "Elimination of fabricated ROAS or unattributed headline metrics",
    ],
    brandzyBacking:
      "Live via /api/analytics, /api/opportunities, /api/products, /api/intelligence, BrandzyOrders, and BrandzyAnalyticsObservations.",
    limitationNote:
      "Live GA4 and paid ad-platform spend connectors are not yet configured; external commerce sync awaits Shopify OAuth secrets.",
    relatedFeatureHref: "/workspace",
    relatedFeatureLabel: "Open Analytics Workspace",
  },
  {
    num: "06",
    slug: "content-marketing",
    title: "Content Marketing",
    shortTitle: "Content",
    group: "core",
    status: "available",
    statusLabel: "Available",
    summary:
      "Turn business intelligence into brand-consistent editorial briefs, messaging pillars, and conversion-focused copy.",
    overview:
      "Content created in isolation rarely reflects what makes a brand distinct. Brandzy links saved Business Profiles, Discovery findings, and product records directly into 90-day Growth Briefs and multi-turn Business Brain conversations.",
    illustration: "content",
    deliverables: [
      "90-day editorial & messaging strategy briefs (/api/strategy)",
      "Audience positioning and voice alignment grounded in BrandzyBusinessProfiles",
      "Multi-turn Business Brain planning threads persisted in BrandzyConversations",
      "Creative copy drafting via OpenRouter (when configured) with deterministic fallbacks",
      "Multilingual voice-note capture pipeline via Sarvam AI Saaras (key pending)",
    ],
    problems: [
      "Repetitive, generic content detached from actual products and audiences",
      "Scattered planning notes across chat threads and documents",
      "Lack of multilingual founder input capture for regional markets",
    ],
    outcomes: [
      "Consistent editorial themes aligned to documented 90-day goals",
      "Persistent context that compounds across future campaigns",
      "Clear attribution showing whether copy used a live AI provider or deterministic draft",
    ],
    brandzyBacking:
      "Live via /api/strategy, /api/brief, /api/conversations, /api/creative, and /api/profile on Wix Data CMS.",
    limitationNote:
      "Live generative responses require GEMINI_API_KEY and/or OPENROUTER_API_KEY; voice transcription requires SARVAM_API_KEY in Wix Secrets Manager.",
    relatedFeatureHref: "/features/growth-briefs",
    relatedFeatureLabel: "Explore Growth Briefs",
  },
  {
    num: "07",
    slug: "email-marketing",
    title: "Email Marketing",
    shortTitle: "Email",
    group: "core",
    status: "planned",
    statusLabel: "Planned",
    summary:
      "Lifecycle messaging strategy, retention campaign planning, and queued transactional email architecture.",
    overview:
      "Brandzy's background job engine already defines the email_send job type and retains DPDP consent records in governance tables. However, the live Brevo transactional REST adapter and automated newsletter list management are not yet connected.",
    illustration: "email",
    deliverables: [
      "Lifecycle flow architecture (welcome, post-purchase, win-back briefs)",
      "Consent-aware governance planning aligned with DPDP expectations",
      "Email copy drafting inside Growth Briefs & Creative Studio",
      "Queued email_send job lifecycle scaffold inside BrandzyJobs",
    ],
    problems: [
      "One-size-fits-all blasts ignoring purchase history and consent state",
      "No durable retry/dead-letter handling for critical outreach jobs",
      "Missing documentation of opt-in and erasure request workflows",
    ],
    outcomes: [
      "Structured retention messaging roadmap ready for provider connection",
      "Clear separation of transactional sends from consented promotional flows",
      "Reduced operational surprises when rolling out automated delivery",
    ],
    brandzyBacking:
      "email_send job type registered in wix-app/src/lib/jobs-engine.ts; DPDP privacy export/erasure queue live at /api/privacy.",
    limitationNote:
      "Planned offering: live email dispatch, open/click telemetry, and list automation require connecting BREVO_API_KEY and completing the Brevo REST adapter.",
    relatedFeatureHref: "/features/background-jobs-queue",
    relatedFeatureLabel: "Explore Jobs Engine",
  },
  {
    num: "08",
    slug: "search-engine-marketing",
    title: "Search Engine Marketing (SEM)",
    shortTitle: "SEM",
    group: "core",
    status: "planned",
    statusLabel: "Planned",
    summary:
      "Structured search-ad campaign planning, landing-page readiness checks, and disciplined budget governance.",
    overview:
      "Direct Google Ads campaign creation and live bid/spend API synchronization are planned for a later phase and are not yet available in Brandzy. Today, teams can plan search objectives, draft ad copy, audit landing-page signals, and govern approval gates before external launch.",
    illustration: "sem",
    deliverables: [
      "Landing-page readiness & messaging audit via Business Discovery",
      "Campaign objective, channel budget, and ad-copy planning records",
      "Owner approval gate before any paid launch window",
      "Planned Google Ads / search-spend ingestion schema",
    ],
    problems: [
      "Paid search clicks landing on poorly structured or unclear offer pages",
      "Budget plans approved without linked business context or compliance checks",
      "No centralized record of historical campaign assumptions and versions",
    ],
    outcomes: [
      "Tighter alignment between paid-search briefs and landing-page messaging",
      "Documented budget assumptions and versioned review trails",
      "Honest separation between planning readiness and live ad-platform execution",
    ],
    brandzyBacking:
      "Campaign planning, budget tracking, and owner approval gates are live in /api/campaigns and /api/discovery.",
    limitationNote:
      "Planned offering: live Google Ads API bidding, automated campaign deployment, and real-time CPC/CPA ingestion are NOT yet implemented.",
    relatedFeatureHref: "/features/campaign-studio",
    relatedFeatureLabel: "Explore Campaign Studio",
  },
  {
    num: "09",
    slug: "branding-and-creative-design",
    title: "Branding and Creative Design",
    shortTitle: "Branding & Design",
    group: "additional",
    status: "available",
    statusLabel: "Available",
    summary:
      "Align positioning, visual hierarchy, brand systems, and creative asset management inside one governed studio.",
    overview:
      "Consistent brands compound trust across every touchpoint. Brandzy pairs structured Business Profile positioning fields with a Wix Media Manager-backed Creative Studio, giving teams strict asset validation, HTTPS-only references, and optional OpenRouter copy generation.",
    illustration: "branding",
    deliverables: [
      "Structured brand positioning & target audience records (/api/profile)",
      "Creative asset library backed by Wix Media Manager (@wix/media)",
      "MIME allowlist, 10 MB size cap, and tenant-ownership asset controls",
      "Creative variant briefs aligned to brand context (OpenRouter optional)",
      "Editorial visual system standards suitable for premium D2C brands",
    ],
    problems: [
      "Visual assets and messaging drifting across campaigns and channels",
      "Insecure or unorganized file links shared across ad-hoc drives",
      "Creative requests lacking strategic audience context",
    ],
    outcomes: [
      "Single tenant-isolated repository for brand positioning and creative assets",
      "Faster campaign assembly using verified, properly scoped media",
      "Cohesive visual and verbal identity across public and product surfaces",
    ],
    brandzyBacking:
      "Live via /api/profile, /api/creative, and /api/media/upload-url (@wix/media direct upload) on Wix Headless.",
    limitationNote:
      "Automated AI image generation is not bundled natively; live OpenRouter copy drafting requires OPENROUTER_API_KEY in Wix Secrets Manager.",
    relatedFeatureHref: "/workspace",
    relatedFeatureLabel: "Open Creative Studio",
  },
  {
    num: "10",
    slug: "website-design-and-development",
    title: "Website Design and Development",
    shortTitle: "Web Design & Dev",
    group: "additional",
    status: "available",
    statusLabel: "Available",
    summary:
      "Modern, responsive web architecture built on Wix Headless (Astro + React 19) with strong performance and CMS foundations.",
    overview:
      "This Brandzy application itself demonstrates our approach to web architecture: pure #000000 obsidian aesthetic, semantic HTML, responsive multi-viewport layouts, real WebGL2 interactive backdrops, Wix Data CMS collections, Wix Members auth, and strict TypeScript/test discipline.",
    illustration: "website",
    deliverables: [
      "Wix Headless architecture using Astro 7, React 19, and Tailwind v4",
      "Centralized design-token systems and accessible responsive layouts",
      "Wix Data CMS modeling, Wix Members auth & Wix Pricing Plans V3 wiring",
      "Live SSRF-safe API endpoints, Zod validation, and automated Vitest suites",
      "Performance-minded motion respecting prefers-reduced-motion",
    ],
    problems: [
      "Slow, template-bound storefronts that look generic and fail to convert",
      "Fragile frontends disconnected from CMS, auth, and backend validation",
      "Mobile layouts with horizontal overflow, poor contrast, or dead interactions",
    ],
    outcomes: [
      "Cohesive, high-contrast digital flagship tailored to brand identity",
      "Maintainable component architecture backed by automated checks",
      "Reliable responsiveness across desktop, tablet, and narrow mobile widths",
    ],
    brandzyBacking:
      "Proven live across this Wix Headless Astro + React 19 application (23 CMS collections, 58 passing tests, pure #000000 design system).",
    limitationNote:
      "Production scale above 1,000 CMS items requires upgrading the target Wix site to Business Elite (10M items / 100 GB); custom domains are owner-connected.",
    relatedFeatureHref: "/features",
    relatedFeatureLabel: "Explore Platform Architecture",
  },
  {
    num: "11",
    slug: "influencer-marketing",
    title: "Influencer Marketing",
    shortTitle: "Influencer",
    group: "additional",
    status: "planned",
    statusLabel: "Planned",
    summary:
      "Creator partnership scoping, campaign brief alignment, and ASCI ad-disclosure governance preparation.",
    overview:
      "Creator discovery marketplaces, automated outreach CRMs, and payout integrations are not yet built in Brandzy. However, our Governance ledger already supports recording ASCI disclosure checks and campaign review evidence to prepare brands for compliant creator collaborations.",
    illustration: "influencer",
    deliverables: [
      "ASCI influencer disclosure readiness checklist (via Governance ledger)",
      "Campaign brief & brand-fit positioning guidelines",
      "Planned creator roster and deliverable tracking model",
      "Approval-gated creative review before creator amplification",
    ],
    problems: [
      "Creator sponsorships published without required paid-partnership disclosures",
      "Briefs lacking clear audience fit or campaign goal alignment",
      "No immutable record verifying what creative claims were reviewed",
    ],
    outcomes: [
      "Stronger disclosure hygiene ahead of creator partnerships",
      "Consistent briefs tying creator output back to brand strategy",
      "Transparent scoping before committing to third-party creator platforms",
    ],
    brandzyBacking:
      "Governance disclosure record logging is live (/api/governance with SHA-256 appendOnlyHash). Creator CRM/discovery is not built.",
    limitationNote:
      "Planned offering: automated creator discovery, DM outreach, contract e-sign, and payout workflows are NOT implemented in Brandzy.",
    relatedFeatureHref: "/features/governance-compliance",
    relatedFeatureLabel: "Explore Governance Controls",
  },
  {
    num: "12",
    slug: "performance-marketing",
    title: "Performance Marketing",
    shortTitle: "Performance",
    group: "additional",
    status: "key_pending",
    statusLabel: "Ready · Key Pending",
    summary:
      "Connect structured campaign planning, owner-approved execution, and source-tagged commerce/order measurement.",
    overview:
      "Effective performance marketing requires clean attribution inputs and disciplined change control. Brandzy combines campaign budgeting, mandatory owner approvals, idempotent Razorpay/Shopify webhook handlers, and source-tagged analytics so optimization decisions rely on verified evidence.",
    illustration: "performance",
    deliverables: [
      "Structured campaign objectives, budgets, and versioned plan history",
      "Mandatory owner approval gates before publishing or plan activation",
      "Shopify OAuth init & HMAC-verified product/order webhook handlers",
      "Razorpay Orders REST checkout initiation & HMAC payment verification",
      "Source-tagged analytics separating provider data vs calculated insights",
    ],
    problems: [
      "Ad spend scaled before checkout tracking or product sync is verified",
      "Uncontrolled campaign edits making performance comparisons unreliable",
      "Inflated or unverifiable ROAS claims detached from actual order records",
    ],
    outcomes: [
      "Disciplined experiment loop anchored to versioned campaign records",
      "Verified webhook integrity preventing duplicate or mismatched order counts",
      "Clear readiness visibility before connecting live paid media budgets",
    ],
    brandzyBacking:
      "Live campaigns, approval invalidation, analytics, and fail-closed HMAC webhook processors for Shopify and Razorpay (/api/webhooks/*, /api/billing/*).",
    limitationNote:
      "Live execution requires configuring SHOPIFY_*, RAZORPAY_*, and META_* secrets in Wix Secrets Manager and completing live ad-spend connectors.",
    relatedFeatureHref: "/features/multi-source-connectors",
    relatedFeatureLabel: "Explore Connectors",
  },
];

export const CORE_SERVICES = BRANDZY_SERVICES.filter((s) => s.group === "core");
export const ADDITIONAL_SERVICES = BRANDZY_SERVICES.filter((s) => s.group === "additional");

export function getServiceBySlug(slug: string): BrandzyService | undefined {
  return BRANDZY_SERVICES.find((s) => s.slug === slug);
}

export function getRelatedServices(slug: string, count = 3): BrandzyService[] {
  const current = getServiceBySlug(slug);
  const others = BRANDZY_SERVICES.filter((s) => s.slug !== slug);
  if (!current) return others.slice(0, count);
  const sameStatus = others.filter((s) => s.status === current.status);
  const rest = others.filter((s) => s.status !== current.status);
  return [...sameStatus, ...rest].slice(0, count);
}
