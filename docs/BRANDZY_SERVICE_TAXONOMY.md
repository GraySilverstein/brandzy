# Brandzy Service Taxonomy — Reference Inventory, Mapping and Canonical Model

**Date:** 2026-12-28  
**Branch:** `wix-headless`  
**Reference studied:** https://nikhithareddygurra.wixsite.com/tailored-marketing-1/blank  
**Live app studied before this change:** https://brandzy-owdhuw.freebuff.site  
**Canonical source:** `editorial/shared/service-registry.mjs`, `taxonomy-reference.mjs`, `taxonomy-brandzy.mjs`, `service-taxonomy.mjs`

---

## 1. Reference study: what is actually published there

The reference site publishes its service detail in infographic charts inside six service pages. The other three service pages are empty. Brandzy uses the reference for service structure and information depth only. All descriptions and offerings below are written for Brandzy; the reference visual design, branding, wording and imagery are not copied.

| Reference page | Reference section | What the page contains | How Brandzy uses it |
| --- | --- | --- | --- |
| `blank-4` | SEO | 19 service types in a chart | Mapped to **01 SEO** (19 types, grouped into 5 Brandzy categories) |
| `blank-5` | Analytics Services | 16 service types | Mapped to **02 Analytics and Reporting**, category *Analytics services* (16 types) |
| `blank-11` | Reporting Services | 20 numbered entries with 19 distinct labels; item 19 is missing a label on the chart | Mapped to **02 Analytics and Reporting**, category *Reporting services* (19 usable types; the unlabelled duplicate gap is not invented) |
| `blank-9` | Content Marketing | 15 service types | Mapped to **03 Content Marketing** (15 types, 3 categories) |
| `blank-10` | Social Media Marketing | 15 service types plus named platforms | 13 map to **06 Social Media Marketing**; *Video Marketing* maps to **09 Video Marketing**; *Influencer Marketing* maps to **12 Influencer Marketing** so Brandzy services stay distinct. Platforms named: Facebook, Instagram, LinkedIn, YouTube, X (Twitter), Pinterest, Snapchat, WhatsApp. |
| `blank-3` | Search Engine Marketing | 14 distinct service names | 9 search-only types map to **11 Search Engine Marketing**; 5 wider paid types (*Display Advertising*, *Remarketing / Retargeting Ads*, *Shopping Ads*, *Video Search Advertising*, *Performance-Based SEM*) map to **07 Performance Marketing** |
| `blank-6` | Email Marketing | Empty page | No reference taxonomy. **10 Email Marketing** (8 types) is Brandzy-defined from existing Brandzy copy. |
| `blank-7` | Affiliate Marketing | Empty page | No reference taxonomy. **08 Affiliate Marketing** (6 types) is Brandzy-defined from existing Brandzy copy. |
| `blank-8` | Video Marketing | Empty page | No reference taxonomy. **09 Video Marketing** (8 types) is Brandzy-defined from existing Brandzy copy, plus the reference Social *Video Marketing* type stays in this service, not in 06. |
| — | Branding and Creative Design | No dedicated reference service | **04 Branding and Creative Design** (10 types) is Brandzy-defined from existing Brandzy copy. |
| — | Website Design and Development | No dedicated reference service | **05 Website Design and Development** (9 types) is Brandzy-defined from existing Brandzy copy. |
| — | Performance Marketing | No dedicated reference service | **07 Performance Marketing** (9 types): 5 paid types mapped from the wider reference SEM chart, plus 4 measurement/optimisation types defined by Brandzy. |
| — | Influencer Marketing | No dedicated reference service | **12 Influencer Marketing** (7 types): the reference Social *Influencer Marketing* type anchors the service; remaining types are defined by Brandzy from existing copy. |

Reference-based services carry `basis: 'reference'` and `referencePages` in `taxonomy-reference.mjs`. Types created from existing Brandzy copy carry `basis: 'brandzy'` and empty `referencePages` in `taxonomy-brandzy.mjs`. No taxonomy is presented as reference-derived when it is not.

### Duplicate and overlap decisions

- **Video Marketing** and **Influencer Marketing** are separate Brandzy services (09 and 12), so those two types are not repeated under 06 Social Media Marketing.
- **Performance Marketing (07)** and **Search Engine Marketing (11)** stay distinct: search-only formats remain in 11; display, retargeting, shopping, video search and performance-based SEM sit in 07.
- Each type has one stable ID, one canonical name, one parent service, one category and one route. The unit test checks that all 148 IDs, names and routes are unique.

---

## 2. Mapping of all twelve Brandzy services

| No. | Primary service | Availability | Accent | Taxonomy basis | Reference pages | Categories | Types | Canonical route |
| --- | --- | --- | --- | --- | --- | ---: | ---: | --- |
| 01 | SEO | Available | blue | reference | blank-4 | 5 | 19 | `/services/search-engine-optimization` |
| 02 | Analytics and Reporting | Available | green | reference | blank-5, blank-11 | 2 | 35 | `/services/analytics-and-reporting` |
| 03 | Content Marketing | Available | cyan | reference | blank-9 | 3 | 15 | `/services/content-marketing` |
| 04 | Branding and Creative Design | Available | orange | brandzy | — | 3 | 10 | `/services/branding-and-creative-design` |
| 05 | Website Design and Development | Available | digital | brandzy | — | 3 | 9 | `/services/website-design-and-development` |
| 06 | Social Media Marketing | Ready · Key Pending | yellow | reference | blank-10 | 4 | 13 | `/services/social-media-marketing` |
| 07 | Performance Marketing | Ready · Key Pending | red | reference | blank-3 | 3 | 9 | `/services/performance-marketing` |
| 08 | Affiliate Marketing | Planned | green | brandzy | — | 3 | 6 | `/services/affiliate-marketing` |
| 09 | Video Marketing | Planned | orange | brandzy | — | 3 | 8 | `/services/video-marketing` |
| 10 | Email Marketing | Planned | cyan | brandzy | — | 3 | 8 | `/services/email-marketing` |
| 11 | Search Engine Marketing | Planned | blue | reference | blank-3 | 3 | 9 | `/services/search-engine-marketing` |
| 12 | Influencer Marketing | Planned | yellow | brandzy | — | 3 | 7 | `/services/influencer-marketing` |
| | **Total** | | | **6 reference-based services; 6 Brandzy-defined services** | | **38** | **148** | **148 type routes** |

Reference-inventory coverage: **100** types are grounded in the reference charts across services 01, 02, 03, 06, 07 and 11; **48** types are Brandzy-defined across services 04, 05, 08, 09, 10 and 12. Every type inherits the availability of its parent service. No child type is marked available when its parent is *Ready · Key Pending* or *Planned*.

### Availability rules in the model

| Availability | Services | Child type behaviour |
| --- | --- | --- |
| Available | 01 SEO; 02 Analytics and Reporting; 03 Content Marketing; 04 Branding and Creative Design; 05 Website Design and Development | Every type is delivered as part of the parent service. |
| Ready · Key Pending | 06 Social Media Marketing; 07 Performance Marketing | Types can be planned and scoped while platform access is completed. |
| Planned | 08 Affiliate Marketing; 09 Video Marketing; 10 Email Marketing; 11 Search Engine Marketing; 12 Influencer Marketing | Types are not yet delivered; early scoping enquiries are welcome. |

---

## 3. Complete Brandzy service taxonomy (148 types)

Each entry is `Type name` (`stable-id`) — description. *Offerings:* concrete deliverables under that type. *Type page:* canonical sub-route. The same records generate the mega-menu, mobile drawer, services overview, service detail pages, type pages and sitemap.

### 01 SEO

- **Availability:** Available (inherited by every type)
- **Accent:** blue
- **Reference pages:** blank-4
- **Categories:** 5 · **Types:** 19 · **Service page:** `/services/search-engine-optimization`

#### Strategy and foundations

The core checks and page-level work that give search engines a clear picture of your site.

- **SEO Audit** (`seo-audit`) — A structured review of crawlability, page structure, content and search visibility. It shows what is working and which fixes matter most.
  - *Offerings:* **Technical health review** — A plain-English list of crawl, index, speed and structure issues.; **Prioritised action plan** — Fixes grouped by effort and likely impact, with a clear starting point.
  - *Type page:* `/services/search-engine-optimization/seo-audit`
- **Technical SEO** (`technical-seo`) — The engineering side of search: how search engines crawl, read and store your pages, and what blocks them.
  - *Offerings:* **Crawl and index checks** — Review of robots rules, sitemaps, status codes and index coverage.; **Page speed and markup review** — Practical guidance on loading speed, mobile rendering and structured data.
  - *Type page:* `/services/search-engine-optimization/technical-seo`
- **On-Page SEO** (`on-page-seo`) — The words, titles and links on each page. This work makes a page easier to understand for both visitors and search engines.
  - *Offerings:* **Titles, descriptions and headings** — Rewrite priority page metadata and heading order around real search intent.; **Internal links and page copy** — Recommend links and copy changes that clarify each page and its purpose.
  - *Type page:* `/services/search-engine-optimization/on-page-seo`

#### Content and media search

The content formats that appear in search results and how each one should be prepared.

- **Content SEO** (`content-seo`) — Planning and improving articles, guides and service pages so they answer the questions people actually search for.
  - *Offerings:* **Search-intent content briefs** — Topic, question and structure outlines for writers.; **Page copy and topic reviews** — A review of existing pages with clear update suggestions.
  - *Type page:* `/services/search-engine-optimization/content-seo`
- **Image SEO** (`image-seo`) — Helping images appear in image search and support the page around them, without slowing the site down.
  - *Offerings:* **Image naming and alt-text guide** — Simple rules for useful file names and accessible descriptions.; **Compression and format review** — Checks that images load quickly and keep their quality.
  - *Type page:* `/services/search-engine-optimization/image-seo`
- **Video SEO** (`video-seo`) — Making video pages and embedded videos easier to find, understand and watch in search results.
  - *Offerings:* **Video page structure** — Title, description, thumbnail and surrounding copy guidance.; **Transcript and metadata support** — Clean transcripts, chapters and file details for each video.
  - *Type page:* `/services/search-engine-optimization/video-seo`
- **Mobile SEO** (`mobile-seo`) — Reviewing the phone experience of your site, because most searches and visits now happen on mobile devices.
  - *Offerings:* **Mobile usability review** — Checks for layout, tap targets, text size and loading on phones.; **Mobile content parity checks** — Confirms phones see the same key content and links as desktop.
  - *Type page:* `/services/search-engine-optimization/mobile-seo`

#### Local, commerce and enterprise

Search work shaped by geography, product catalogues or large multi-team websites.

- **Local SEO** (`local-seo`) — Helping nearby customers find your business through local search results, maps and location pages.
  - *Offerings:* **Business profile review** — Checks and recommendations for your local business listing.; **Local page and citation plan** — Location page structure and a consistent directory listing plan.
  - *Type page:* `/services/search-engine-optimization/local-seo`
- **Hyperlocal SEO / Hyperlocal Marketing** (`hyperlocal-seo`) — Focused work for neighbourhoods, service areas or individual branches where searches are very local.
  - *Offerings:* **Neighbourhood page plan** — A page structure for each area you genuinely serve.; **Area landing-page briefs** — Local content, proof points and calls to action for each location.
  - *Type page:* `/services/search-engine-optimization/hyperlocal-seo`
- **Ecommerce SEO** (`ecommerce-seo`) — Improving category, product and filter pages so shoppers can find products through organic search.
  - *Offerings:* **Category and product page review** — Titles, descriptions, structure and internal links for product pages.; **Filter and navigation guidance** — Practical rules for faceted navigation, pagination and duplicate pages.
  - *Type page:* `/services/search-engine-optimization/ecommerce-seo`
- **Enterprise SEO** (`enterprise-seo`) — Search planning for large websites with many pages, stakeholders and publishing teams.
  - *Offerings:* **Large-site architecture review** — A map of templates, sections and where search value is lost.; **Governance and workflow plan** — Clear ownership, publishing checks and reporting rhythm for large teams.
  - *Type page:* `/services/search-engine-optimization/enterprise-seo`

#### Authority and reach

Work that builds trust signals, earns mentions and extends search visibility to new languages and regions.

- **Off-Page SEO** (`off-page-seo`) — The signals about your brand that appear elsewhere online, such as mentions, reviews and links from other sites.
  - *Offerings:* **Backlink profile review** — A review of referring sites, link quality and gaps against competitors.; **Mentions and citation plan** — A practical plan for consistent listings and relevant brand mentions.
  - *Type page:* `/services/search-engine-optimization/off-page-seo`
- **Link Building SEO** (`link-building-seo`) — Earning relevant links from other websites through useful content, relationships and outreach.
  - *Offerings:* **Link prospect research** — A shortlist of relevant sites and pages that could link to your content.; **Outreach briefs and tracking** — Outreach messages, link targets and a simple tracking sheet.
  - *Type page:* `/services/search-engine-optimization/link-building-seo`
- **Multilingual SEO** (`multilingual-seo`) — Serving the same business in several languages or regions without confusing search engines or visitors.
  - *Offerings:* **Market and language map** — Which languages and regions to target, and in what order.; **Language and region page guidance** — URL structure, page tags and translated content checks.
  - *Type page:* `/services/search-engine-optimization/multilingual-seo`
- **JavaScript SEO** (`javascript-seo`) — For websites that build content in the browser. This work checks what search engines can actually see and index.
  - *Offerings:* **Rendered content check** — Compare the raw HTML with what visitors and crawlers see after scripts run.; **Crawl and render issue list** — Ranked fixes for blocked resources, slow rendering and missing content.
  - *Type page:* `/services/search-engine-optimization/javascript-seo`

#### AI search and recovery

Newer search surfaces powered by AI, plus recovery work when rankings or traffic fall unexpectedly.

- **AI SEO** (`ai-seo`) — Making your brand visible in AI-generated answers and AI-assisted search results as well as classic search.
  - *Offerings:* **AI answer presence review** — Checks how your brand appears in AI answers for key questions.; **Content structure for AI summaries** — Clear, citable content blocks that AI tools can quote correctly.
  - *Type page:* `/services/search-engine-optimization/ai-seo`
- **Agentic AI SEO** (`agentic-ai-seo`) — Preparing your site for AI agents that browse, compare and act on a customer's behalf.
  - *Offerings:* **Agent readability review** — Checks that services, prices, policies and contact paths are easy for agents to read.; **Structured service and FAQ content** — A clear content plan that answers common agent queries.
  - *Type page:* `/services/search-engine-optimization/agentic-ai-seo`
- **LLM Optimization (Large Language Model SEO)** (`llm-optimization`) — Shaping your content and brand facts so large language models describe your business accurately.
  - *Offerings:* **Brand fact and entity sheet** — A verified source of names, services, locations and contact details.; **Citation-friendly content review** — Content reviews that make key answers easy to find and quote.
  - *Type page:* `/services/search-engine-optimization/llm-optimization`
- **Google Penalty Recovery SEO** (`google-penalty-recovery-seo`) — Assessment and recovery planning when a site loses visibility after a manual action or major algorithm update.
  - *Offerings:* **Traffic-loss and penalty review** — Diagnose the likely cause and separate technical issues from content or link issues.; **Recovery and clean-up plan** — Steps for removing or disavowing harmful links and improving weak content.
  - *Type page:* `/services/search-engine-optimization/google-penalty-recovery-seo`

### 02 Analytics and Reporting

- **Availability:** Available (inherited by every type)
- **Accent:** green
- **Reference pages:** blank-5, blank-11
- **Categories:** 2 · **Types:** 35 · **Service page:** `/services/analytics-and-reporting`

#### Analytics services

Connecting the right data so you can see what visitors do and which channels create value.

- **Website Analytics** (`website-analytics`) — Understand traffic, page interest and the routes visitors take before they enquire or buy.
  - *Offerings:* **Tracking setup or review** — Check that pages, events and conversions are recorded correctly.; **Traffic and page behaviour summary** — A plain-language report on where visitors come from and what they use.
  - *Type page:* `/services/analytics-and-reporting/website-analytics`
- **SEO Analytics** (`seo-analytics`) — Measure how people find you through organic search, which pages win and where rankings slip.
  - *Offerings:* **Search performance baseline** — Impressions, clicks, queries and ranking trends from available data.; **Organic landing-page report** — A comparison of organic entries, behaviour and enquiries by page.
  - *Type page:* `/services/analytics-and-reporting/seo-analytics`
- **Social Media Analytics** (`social-media-analytics`) — Review reach, engagement and community response across the social platforms you use.
  - *Offerings:* **Channel performance scorecard** — Follower, reach, engagement and click metrics in one view.; **Content format analysis** — See which post formats and topics earn attention.
  - *Type page:* `/services/analytics-and-reporting/social-media-analytics`
- **PPC / Paid Ads Analytics** (`ppc-paid-ads-analytics`) — Track paid campaign spend against clicks, qualified leads and sales so budget goes to what works.
  - *Offerings:* **Campaign cost and conversion review** — Cost per click, lead and acquisition by campaign and channel.; **Waste and opportunity list** — Clear list of spending that is not working and where to test more.
  - *Type page:* `/services/analytics-and-reporting/ppc-paid-ads-analytics`
- **Conversion Rate Analytics** (`conversion-rate-analytics`) — Study each step between landing on your site and completing an enquiry or sale to find friction.
  - *Offerings:* **Conversion path review** — Step-by-step drop-off analysis for forms, carts and checkouts.; **Friction and test priority list** — Ranked ideas for improving conversion, with expected effort.
  - *Type page:* `/services/analytics-and-reporting/conversion-rate-analytics`
- **Email Marketing Analytics** (`email-marketing-analytics`) — Measure how subscribers open, click, unsubscribe and buy from your email messages.
  - *Offerings:* **Campaign performance review** — Open, click and conversion performance by campaign and segment.; **List health and engagement summary** — Active, quiet and at-risk subscriber groups with next steps.
  - *Type page:* `/services/analytics-and-reporting/email-marketing-analytics`
- **Content Performance Analytics** (`content-performance-analytics`) — See which articles, guides and pages attract readers and support later conversions.
  - *Offerings:* **Content scorecard** — Traffic, engagement, assisted conversions and ranking position per piece.; **Update and repurpose shortlist** — A list of content worth refreshing, merging or turning into new formats.
  - *Type page:* `/services/analytics-and-reporting/content-performance-analytics`
- **E-commerce Analytics** (`ecommerce-analytics`) — Connect product views, cart actions and orders so you understand what sells and where shoppers leave.
  - *Offerings:* **Product and checkout funnel review** — Performance from product view to checkout by product and category.; **Revenue-by-channel report** — Which channels and campaigns produce orders and revenue.
  - *Type page:* `/services/analytics-and-reporting/ecommerce-analytics`
- **Customer Behavior Analytics** (`customer-behavior-analytics`) — Study journeys, repeat visits and buying patterns to understand why customers act the way they do.
  - *Offerings:* **Path and drop-off analysis** — Common routes through the site and the points where visitors leave.; **Customer segment insights** — Plain-language profiles of your most valuable visitor groups.
  - *Type page:* `/services/analytics-and-reporting/customer-behavior-analytics`
- **Competitor Analytics** (`competitor-analytics`) — Compare your visibility and audience signals with the businesses you compete against.
  - *Offerings:* **Competitor visibility snapshot** — Share of search and channel presence for named competitors.; **Benchmark comparison report** — Side-by-side measures with honest notes on data limitations.
  - *Type page:* `/services/analytics-and-reporting/competitor-analytics`
- **ROI & Revenue Analytics** (`roi-revenue-analytics`) — Link marketing activity and spend to revenue so you can judge return, not just clicks.
  - *Offerings:* **Channel ROI model** — A simple calculation of return by channel with stated assumptions.; **Revenue attribution summary** — How inquiries and sales are credited across the customer journey.
  - *Type page:* `/services/analytics-and-reporting/roi-revenue-analytics`
- **Mobile Analytics** (`mobile-analytics`) — See how phone and tablet visitors behave differently and where their experience breaks down.
  - *Offerings:* **Mobile experience review** — Speed, layout and drop-off differences on mobile devices.; **Device conversion comparison** — Conversion and engagement rates by device type.
  - *Type page:* `/services/analytics-and-reporting/mobile-analytics`
- **Real-Time Analytics** (`real-time-analytics`) — Watch live traffic, enquiries and campaign activity while they happen.
  - *Offerings:* **Live activity dashboard** — Up-to-the-minute view of visitors, sources and key actions.; **Alert setup for key events** — Notifications for unusual traffic, broken tracking or enquiry spikes.
  - *Type page:* `/services/analytics-and-reporting/real-time-analytics`
- **Audience & Demographic Analytics** (`audience-demographic-analytics`) — Understand who visits, where they are and which audience groups respond.
  - *Offerings:* **Audience profile summary** — Location, device, interest and returning-visitor breakdowns.; **Segment value analysis** — Compare engagement and conversion across audience segments.
  - *Type page:* `/services/analytics-and-reporting/audience-demographic-analytics`
- **Marketing Funnel Analytics** (`marketing-funnel-analytics`) — Map the full journey from first visit to enquiry or sale, and find the weakest stage.
  - *Offerings:* **Funnel stage map** — Visitors, leads, qualified enquiries and customers at each stage.; **Leakage and fix priorities** — Where prospects drop off and the checks most likely to help.
  - *Type page:* `/services/analytics-and-reporting/marketing-funnel-analytics`
- **Predictive Analytics** (`predictive-analytics`) — Use historical data to estimate future demand, leads or churn, with assumptions and limits stated.
  - *Offerings:* **Demand or lead forecast** — A short-term projection based on your own historical data.; **Forecast assumption note** — Plain explanation of the inputs, confidence and limits.
  - *Type page:* `/services/analytics-and-reporting/predictive-analytics`

#### Reporting services

Regular, readable reports that turn the numbers into decisions for your team.

- **Website Traffic Reporting** (`website-traffic-reporting`) — A regular summary of visits, sources, top pages and trends so you know what changed.
  - *Offerings:* **Traffic summary** — Visits, users, sources and top pages compared with the previous period.; **Change notes** — Plain explanation of any rise or fall and the likely cause.
  - *Type page:* `/services/analytics-and-reporting/website-traffic-reporting`
- **SEO Performance Reporting** (`seo-performance-reporting`) — Track organic search visibility, keyword movement and organic leads over time.
  - *Offerings:* **Organic visibility report** — Impressions, clicks, ranking movement and organic conversions.; **Page and query highlights** — Pages that gained or lost visibility, with recommended actions.
  - *Type page:* `/services/analytics-and-reporting/seo-performance-reporting`
- **PPC Advertising Reporting** (`ppc-advertising-reporting`) — Report paid search and display results against spend, leads and cost targets.
  - *Offerings:* **Campaign performance report** — Spend, clicks, conversions and cost per result by campaign.; **Budget and next-step notes** — Where budget should move and what to test next.
  - *Type page:* `/services/analytics-and-reporting/ppc-advertising-reporting`
- **Social Media Performance Reporting** (`social-media-performance-reporting`) — Summarise growth, engagement and traffic from your social channels.
  - *Offerings:* **Channel performance summary** — Reach, engagement, followers and link clicks by platform.; **Best-content recap** — Top posts with notes on format, topic and timing.
  - *Type page:* `/services/analytics-and-reporting/social-media-performance-reporting`
- **Content Marketing Reporting** (`content-marketing-reporting`) — Show which content attracts readers, builds trust and supports enquiries.
  - *Offerings:* **Content performance report** — Views, engagement, ranking and conversions by content piece.; **Content pipeline update** — Published, in-progress and recommended next topics.
  - *Type page:* `/services/analytics-and-reporting/content-marketing-reporting`
- **Email Marketing Reporting** (`email-marketing-reporting`) — Report campaign results, list growth and subscriber engagement.
  - *Offerings:* **Campaign results report** — Sends, opens, clicks, unsubscribes and conversions.; **List growth summary** — New subscribers, churn and engagement by segment.
  - *Type page:* `/services/analytics-and-reporting/email-marketing-reporting`
- **Lead Generation Reporting** (`lead-generation-reporting`) — Track how many leads arrive, where they come from and how many are qualified.
  - *Offerings:* **Lead source report** — Leads and qualified leads by channel, campaign and page.; **Lead quality notes** — Trends in enquiry type and follow-up status where data exists.
  - *Type page:* `/services/analytics-and-reporting/lead-generation-reporting`
- **Conversion Rate Reporting** (`conversion-rate-reporting`) — Report conversion rates at each step of your key journeys and how they change.
  - *Offerings:* **Conversion funnel report** — Page or step conversion rates with period comparisons.; **Test result summary** — Outcomes of recent changes, with confidence limits stated.
  - *Type page:* `/services/analytics-and-reporting/conversion-rate-reporting`
- **Google Ads Reporting** (`google-ads-reporting`) — A focused report on Google Ads campaigns, search terms and return on spend.
  - *Offerings:* **Google Ads performance report** — Impressions, clicks, cost, conversions and cost per conversion.; **Search term and budget review** — Useful search terms, negative keywords and budget guidance.
  - *Type page:* `/services/analytics-and-reporting/google-ads-reporting`
- **Social Media Ads Reporting** (`social-media-ads-reporting`) — Measure paid social campaigns across platforms against reach, leads and cost targets.
  - *Offerings:* **Paid social report** — Spend, reach, clicks, leads and cost per result by platform.; **Creative performance review** — Which ads and audiences performed best and why.
  - *Type page:* `/services/analytics-and-reporting/social-media-ads-reporting`
- **ROI (Return on Investment) Reporting** (`roi-reporting`) — Show the return generated by marketing spend in clear financial terms.
  - *Offerings:* **Return by channel report** — Estimated revenue or pipeline value against spend.; **Assumption and method note** — How returns were calculated and where data is limited.
  - *Type page:* `/services/analytics-and-reporting/roi-reporting`
- **Competitor Analysis Reporting** (`competitor-analysis-reporting`) — A regular view of how your visibility and activity compare with key competitors.
  - *Offerings:* **Competitor benchmark report** — Search, social and paid visibility comparisons.; **Opportunity summary** — Gaps in content, keywords or channels worth addressing.
  - *Type page:* `/services/analytics-and-reporting/competitor-analysis-reporting`
- **Brand Awareness Reporting** (`brand-awareness-reporting`) — Track reach, mentions, branded search and other signals of brand recognition.
  - *Offerings:* **Brand visibility report** — Reach, branded search, mentions and direct traffic trends.; **Audience perception notes** — Qualitative themes from reviews, comments and enquiries.
  - *Type page:* `/services/analytics-and-reporting/brand-awareness-reporting`
- **E-commerce Performance Reporting** (`ecommerce-performance-reporting`) — Report product, order and revenue performance across your online store.
  - *Offerings:* **Sales performance report** — Revenue, orders, average order value and top products.; **Checkout and product page insights** — Drop-off points and product pages that need attention.
  - *Type page:* `/services/analytics-and-reporting/ecommerce-performance-reporting`
- **Campaign Performance Reporting** (`campaign-performance-reporting`) — Report the results of a specific campaign across all channels it used.
  - *Offerings:* **Campaign scorecard** — Reach, engagement, leads and cost by channel within one view.; **What worked and what to change** — Honest summary of results and recommendations for the next campaign.
  - *Type page:* `/services/analytics-and-reporting/campaign-performance-reporting`
- **Customer Engagement Reporting** (`customer-engagement-reporting`) — Track how customers interact with your brand across email, social, site and support.
  - *Offerings:* **Engagement scorecard** — Repeat visits, email activity, social interaction and response times.; **Retention signal review** — Early signs of loyalty or disengagement by customer group.
  - *Type page:* `/services/analytics-and-reporting/customer-engagement-reporting`
- **Local SEO Reporting** (`local-seo-reporting`) — Report local search visibility, map presence and calls or direction requests.
  - *Offerings:* **Local visibility report** — Local search impressions, map actions and review trends.; **Location comparison** — Performance by branch or service area where several exist.
  - *Type page:* `/services/analytics-and-reporting/local-seo-reporting`
- **Marketing Funnel Reporting** (`marketing-funnel-reporting`) — Report visitor, lead and customer numbers at every funnel stage.
  - *Offerings:* **Funnel stage report** — Counts and conversion rates from first visit to sale.; **Stage trend notes** — Which step improved or declined and likely reasons.
  - *Type page:* `/services/analytics-and-reporting/marketing-funnel-reporting`
- **Monthly/Weekly Performance Reporting** (`monthly-weekly-performance-reporting`) — A steady reporting rhythm with a short written summary your team can act on.
  - *Offerings:* **Weekly or monthly report pack** — Key metrics, charts and variance against targets.; **Priority recommendations** — A short list of actions for the next period.
  - *Type page:* `/services/analytics-and-reporting/monthly-weekly-performance-reporting`

### 03 Content Marketing

- **Availability:** Available (inherited by every type)
- **Accent:** cyan
- **Reference pages:** blank-9
- **Categories:** 3 · **Types:** 15 · **Service page:** `/services/content-marketing`

#### Written content

Long-form and editorial formats that explain, teach and build trust over time.

- **Blog Content** (`blog-content`) — Regular articles that answer customer questions and keep your site fresh and useful.
  - *Offerings:* **Monthly article plan** — Topics, keywords, angles and publishing dates.; **Researched and edited articles** — Drafts written for your audience and edited before publication.
  - *Type page:* `/services/content-marketing/blog-content`
- **SEO Content** (`seo-content`) — Articles and pages built around real search demand so people can find your business.
  - *Offerings:* **Search-led briefs** — Structure, questions and terms each page should cover.; **On-page copy optimisation** — Titles, headings, intros and calls to action aligned to intent.
  - *Type page:* `/services/content-marketing/seo-content`
- **Case Studies** (`case-studies`) — Structured stories about real projects that show how you work and what changed.
  - *Offerings:* **Interview and fact gathering** — A guided process to collect the challenge, approach and results.; **Case study write-up** — An approval-ready case study with verified outcomes only.
  - *Type page:* `/services/content-marketing/case-studies`
- **E-books & Guides** (`ebooks-guides`) — Longer downloadable resources that solve a substantial problem for your audience.
  - *Offerings:* **Guide outline and design** — Chapter plan, page layout and visual direction.; **Writing and editing** — A complete guide prepared for download and lead capture.
  - *Type page:* `/services/content-marketing/ebooks-guides`
- **Whitepapers & Research Reports** (`whitepapers-research-reports`) — Evidence-led reports that help decision makers understand a topic and trust your expertise.
  - *Offerings:* **Research and data plan** — Questions, sources and method for the report.; **Report writing and layout** — Clear findings, charts and recommendations in a professional format.
  - *Type page:* `/services/content-marketing/whitepapers-research-reports`

#### Visual and social content

Content designed for feeds, campaigns and sharing, where attention is brief.

- **Social Media Content** (`social-media-content`) — Posts and captions made for your social channels and planned around a clear theme.
  - *Offerings:* **Post concepts and captions** — A monthly set of post ideas with copy ready for review.; **Visual briefs** — Simple design directions that match your brand.
  - *Type page:* `/services/content-marketing/social-media-content`
- **Infographics** (`infographics`) — A visual explanation of a process, comparison or set of facts that is easy to scan.
  - *Offerings:* **Data and story outline** — The key message, order and supporting facts.; **Infographic design brief** — Layout, colour and illustration direction for the final graphic.
  - *Type page:* `/services/content-marketing/infographics`
- **Video Content Marketing** (`video-content-marketing`) — Short videos that explain a topic, answer a question or support a campaign.
  - *Offerings:* **Video topic and hook plan** — Short concepts with a clear opening and takeaway.; **Scripts and caption copy** — Spoken script, on-screen text and supporting caption.
  - *Type page:* `/services/content-marketing/video-content-marketing`
- **User-Generated Content (UGC)** (`user-generated-content`) — Customer photos, reviews and stories gathered and reshaped into useful brand content.
  - *Offerings:* **UGC collection plan** — Simple ways to invite, collect and get permission for customer content.; **Curated content edits** — Selected customer assets prepared for your channels.
  - *Type page:* `/services/content-marketing/user-generated-content`
- **Memes & Trend-Based Content** (`memes-trend-based-content`) — Timely, lightly humorous content that fits your brand voice and joins relevant conversations.
  - *Offerings:* **Trend watch list** — Relevant trends checked against brand fit and risk.; **Fast-turnaround concepts** — Quick ideas with copy and format guidance for approval.
  - *Type page:* `/services/content-marketing/memes-trend-based-content`

#### Campaign and interactive content

Formats that support launches, campaigns and deeper audience participation.

- **Email Marketing Content** (`email-marketing-content`) — Copy for newsletters and campaigns that subscribers can read quickly and act on.
  - *Offerings:* **Email copy and subject lines** — Draft messages with a clear purpose and call to action.; **Newsletter content plan** — A simple schedule of themes and useful sections.
  - *Type page:* `/services/content-marketing/email-marketing-content`
- **Podcast Content** (`podcast-content`) — Planning and supporting copy for an audio series that fits your expertise.
  - *Offerings:* **Episode plan and questions** — Themes, guest questions and episode structure.; **Show notes and promotion copy** — Episode summaries, titles and social snippets.
  - *Type page:* `/services/content-marketing/podcast-content`
- **Webinars & Live Sessions** (`webinars-live-sessions`) — Live online sessions with a clear topic, useful content and a simple follow-up path.
  - *Offerings:* **Session outline and slides** — Talk track, slide structure and audience interaction points.; **Promotion and follow-up copy** — Invitation text, reminders and post-session resources.
  - *Type page:* `/services/content-marketing/webinars-live-sessions`
- **Interactive Content** (`interactive-content`) — Tools such as quizzes, calculators or checklists that give visitors a personalised result.
  - *Offerings:* **Concept and logic plan** — The question flow, result rules and data needed.; **Content and result copy** — Questions, results and calls to action written for clarity.
  - *Type page:* `/services/content-marketing/interactive-content`
- **Landing Page Content** (`landing-page-content`) — Focused page copy that explains one offer and guides visitors to a single action.
  - *Offerings:* **Message and section outline** — Headline, proof points, objections and call to action.; **Page copy and form notes** — Final copy plus guidance for labels and helper text.
  - *Type page:* `/services/content-marketing/landing-page-content`

### 04 Branding and Creative Design

- **Availability:** Available (inherited by every type)
- **Accent:** orange
- **Reference pages:** None — Brandzy-defined from existing copy
- **Categories:** 3 · **Types:** 10 · **Service page:** `/services/branding-and-creative-design`

#### Strategy and identity

The thinking and core design system that make a brand recognisable.

- **Brand Discovery & Positioning** (`brand-discovery-positioning`) — A guided workshop and summary that defines who you serve, what you offer and why you are different.
  - *Offerings:* **Discovery workshop** — Structured session on audience, market, strengths and ambitions.; **Positioning summary** — A clear written statement of positioning, personality and creative direction.
  - *Type page:* `/services/branding-and-creative-design/brand-discovery-positioning`
- **Logo & Visual Identity** (`logo-and-identity`) — Refining an existing logo or creating a new identity direction, with clear rules for everyday use.
  - *Offerings:* **Logo refinement or new direction** — Concepts or refinements with practical lock-ups and clear space rules.; **Identity usage rules** — Guidance on correct sizes, backgrounds and minimum clear space.
  - *Type page:* `/services/branding-and-creative-design/logo-and-identity`
- **Colour & Typography System** (`colour-and-typography`) — A defined palette and type hierarchy that keeps every touchpoint consistent and readable.
  - *Offerings:* **Colour palette specification** — Primary and supporting colours with accessible text pairings.; **Typography scale** — Typeface choices, sizes and spacing for headings, body and labels.
  - *Type page:* `/services/branding-and-creative-design/colour-and-typography`
- **Brand Guidelines** (`brand-guidelines`) — A practical PDF that helps staff and agencies use the brand correctly without guessing.
  - *Offerings:* **Brand rulebook** — Logo, colour, typography, tone of voice and example applications.; **Usage walkthrough** — A short handover session so your team can apply the rules.
  - *Type page:* `/services/branding-and-creative-design/brand-guidelines`

#### Creative system

Ready-to-use templates and assets that carry the identity into daily communication.

- **Social Media Templates** (`social-media-templates`) — Editable post and story layouts that keep your social content consistent and quick to produce.
  - *Offerings:* **Template set** — Reusable layouts for announcements, quotes, offers and stories.; **Editing guide** — Notes on text limits, image crops and safe areas.
  - *Type page:* `/services/branding-and-creative-design/social-media-templates`
- **Presentation Design** (`presentation-design`) — Slide layouts and visual style for pitches, reports and internal presentations.
  - *Offerings:* **Slide master and layouts** — Title, section, content and data slide templates.; **Visual asset pack** — Charts, icons and imagery guidance that fit the brand.
  - *Type page:* `/services/branding-and-creative-design/presentation-design`
- **Stationery & Print Collateral** (`stationery-and-print`) — Consistent printed items such as business cards, letterheads and leaflets.
  - *Offerings:* **Core stationery suite** — Business card, letterhead and envelope layouts.; **Print-ready specifications** — Sizes, bleed, colour and file guidance for your printer.
  - *Type page:* `/services/branding-and-creative-design/stationery-and-print`

#### Campaign creative

Creative direction and assets for specific campaigns and products.

- **Campaign Art Direction** (`campaign-art-direction`) — A clear visual direction for a launch or seasonal campaign across channels.
  - *Offerings:* **Mood board and direction** — Image style, colour use, typography and layout examples.; **Campaign asset brief** — List of required formats and creative rules for production.
  - *Type page:* `/services/branding-and-creative-design/campaign-art-direction`
- **Packaging & Merchandise** (`packaging-and-merchandise`) — Brand design applied to product packaging, labels and branded merchandise.
  - *Offerings:* **Packaging or label concepts** — Design directions that fit the product and shelf context.; **Production artwork guidance** — Practical notes for print suppliers and materials.
  - *Type page:* `/services/branding-and-creative-design/packaging-and-merchandise`
- **Brand Messaging Toolkit** (`brand-messaging-toolkit`) — The words that support your identity, so copy stays clear and consistent everywhere.
  - *Offerings:* **Tone of voice guide** — Voice principles, do and do-not examples.; **Message library** — Short and long descriptions of the business for repeated use.
  - *Type page:* `/services/branding-and-creative-design/brand-messaging-toolkit`

### 05 Website Design and Development

- **Availability:** Available (inherited by every type)
- **Accent:** digital
- **Reference pages:** None — Brandzy-defined from existing copy
- **Categories:** 3 · **Types:** 9 · **Service page:** `/services/website-design-and-development`

#### Plan and design

The structure and visual design that make your website clear to visitors.

- **Website Strategy & Sitemap** (`website-strategy`) — A page-by-page plan tied to your goals, customers and the actions you want visitors to take.
  - *Offerings:* **Sitemap and page goals** — A map of every page with its purpose and primary action.; **Content and feature requirements** — What each page needs to explain, prove and enable.
  - *Type page:* `/services/website-design-and-development/website-strategy`
- **UX & Information Architecture** (`ux-information-architecture`) — The navigation, journeys and grouping of content that help people find what they need quickly.
  - *Offerings:* **User journey map** — Key paths from first visit to enquiry or purchase.; **Navigation and content grouping** — Menu structure, page hierarchy and cross-links.
  - *Type page:* `/services/website-design-and-development/ux-information-architecture`
- **Responsive Web Design** (`responsive-web-design`) — Designs prepared for desktop, tablet and mobile so every screen feels deliberate.
  - *Offerings:* **Key-page designs** — Homepage, service, about and contact layouts at multiple sizes.; **Component and layout guidance** — Reusable sections and spacing rules for consistent pages.
  - *Type page:* `/services/website-design-and-development/responsive-web-design`
- **Website Redesign** (`website-redesign`) — A refresh for an outdated or hard-to-use site that keeps the value of existing content and rankings.
  - *Offerings:* **Current-site review** — What to keep, improve or retire, with reasons.; **Migration checklist** — URL mapping, content transfer and redirect planning.
  - *Type page:* `/services/website-design-and-development/website-redesign`

#### Build and content

Turning the design into a working website and focused campaign pages.

- **Wix Website Development** (`wix-development`) — A responsive Wix build with native content management so your team can update it after launch.
  - *Offerings:* **Wix site build** — Pages, layouts, responsive behaviour and menus built to the agreed design.; **Content-management setup** — Collections and reusable sections for easy updates.
  - *Type page:* `/services/website-design-and-development/wix-development`
- **Landing Page Design** (`landing-page-design`) — A focused single page for a campaign, service or offer with one clear action.
  - *Offerings:* **Landing page layout and copy structure** — Sections, proof points and a single call to action.; **Form and tracking setup guidance** — Enquiry form placement and conversion tracking basics.
  - *Type page:* `/services/website-design-and-development/landing-page-design`
- **E-commerce Website Design** (`ecommerce-website-design`) — Online store design that makes products easy to browse, understand and buy.
  - *Offerings:* **Store structure and product page design** — Category, product, cart and checkout layouts.; **Product content guidance** — Image, description and pricing presentation standards.
  - *Type page:* `/services/website-design-and-development/ecommerce-website-design`

#### Quality and handover

Checks and guidance that keep the site usable, findable and easy to manage.

- **Accessibility & On-Page SEO Foundations** (`accessibility-seo-foundations`) — A practical checklist built into the site for keyboard access, readability and search basics.
  - *Offerings:* **Accessibility checklist** — Contrast, labels, focus states, alt text and keyboard checks.; **On-page SEO basics** — Titles, descriptions, headings, sitemap and robots setup.
  - *Type page:* `/services/website-design-and-development/accessibility-seo-foundations`
- **CMS Setup & Editor Handover** (`cms-editor-handover`) — An editing setup and walkthrough so your team can update content with confidence.
  - *Offerings:* **Editor walkthrough** — A guided session and short guide for everyday updates.; **Pre-launch checks** — Forms, links, devices, page speed and tracking verified before launch.
  - *Type page:* `/services/website-design-and-development/cms-editor-handover`

### 06 Social Media Marketing

- **Availability:** Ready · Key Pending (inherited by every type)
- **Accent:** yellow
- **Reference pages:** blank-10
- **Categories:** 4 · **Types:** 13 · **Service page:** `/services/social-media-marketing`

- **Platforms named in the reference:** Facebook, Instagram, LinkedIn, YouTube, X (Twitter), Pinterest, Snapchat, WhatsApp

- **Boundary note:** Creator partnerships sit in our separate Influencer Marketing service (12). Video production and distribution sit in our separate Video Marketing service (09).

#### Strategy and content

The plan, calendar and creative that keep your social channels consistent.

- **Social Media Strategy** (`social-media-strategy`) — A clear view of which channels matter, who you are speaking to and what each channel should achieve.
  - *Offerings:* **Channel and audience plan** — Platform priorities, audience notes and content themes.; **Goals and measurement plan** — Simple targets and metrics to review each month.
  - *Type page:* `/services/social-media-marketing/social-media-strategy`
- **Social Media Management** (`social-media-management`) — The day-to-day running of your channels, including planning, approvals and publishing.
  - *Offerings:* **Content calendar management** — A shared schedule of posts, formats and owners.; **Approval and publishing workflow** — Review steps before anything is published.
  - *Type page:* `/services/social-media-marketing/social-media-management`
- **Content Creation & Marketing** (`content-creation-marketing`) — Creating posts and assets that look and sound like your brand across each platform.
  - *Offerings:* **Post copy and creative briefs** — Captions, visuals and format guidance for planned posts.; **Brand-aligned design support** — Templates and styling for static and short-form content.
  - *Type page:* `/services/social-media-marketing/content-creation-marketing`
- **Paid Social Media Advertising** (`paid-social-media-advertising`) — Paid posts and campaigns that extend your best organic content to a wider audience.
  - *Offerings:* **Campaign and audience plan** — Objectives, budget and audience structure for paid social.; **Ad creative recommendations** — Copy and format guidance for testing.
  - *Type page:* `/services/social-media-marketing/paid-social-media-advertising`

#### Growth and campaigns

Work focused on reach, discovery and turning interest into enquiries.

- **Brand Awareness Campaigns** (`brand-awareness-campaigns`) — Campaigns that introduce your brand to the right people and make it easier to remember.
  - *Offerings:* **Campaign concept and message** — Core idea, audience and channel mix.; **Content and measurement plan** — Post sequence with reach and recall checks.
  - *Type page:* `/services/social-media-marketing/brand-awareness-campaigns`
- **Lead Generation Marketing** (`lead-generation-marketing`) — Social campaigns designed to start conversations and collect qualified enquiries.
  - *Offerings:* **Offer and funnel plan** — A simple route from post or ad to enquiry.; **Lead capture recommendations** — Form, landing page and follow-up guidance.
  - *Type page:* `/services/social-media-marketing/lead-generation-marketing`
- **Social Media SEO** (`social-media-seo`) — Optimising profiles, captions and content so people can find you through social search.
  - *Offerings:* **Profile discovery review** — Name, bio, keywords and link setup for each profile.; **Search-friendly content guidance** — Caption and hashtag guidance based on real searches.
  - *Type page:* `/services/social-media-marketing/social-media-seo`
- **Community Management** (`community-management`) — Replying to comments and messages and keeping conversations useful and on-brand.
  - *Offerings:* **Response guidance and tone** — Reply examples and escalation rules for your team.; **Community review** — Themes from comments and questions, with content ideas.
  - *Type page:* `/services/social-media-marketing/community-management`

#### Insight and reputation

Listening, measuring and protecting how your brand is seen.

- **Analytics & Performance Tracking** (`analytics-performance-tracking`) — Regular measurement of social results so you know which content and campaigns work.
  - *Offerings:* **Social performance dashboard** — Reach, engagement, clicks and follower trends by channel.; **Monthly insight summary** — What changed, what worked and what to try next.
  - *Type page:* `/services/social-media-marketing/analytics-performance-tracking`
- **Reputation Management** (`reputation-management`) — Monitoring mentions and reviews and responding in a calm, consistent way.
  - *Offerings:* **Mention and review monitoring** — A simple process for finding and sorting brand conversations.; **Response playbook** — Approved replies for common questions, praise and complaints.
  - *Type page:* `/services/social-media-marketing/reputation-management`

#### Specialist social

Social work shaped by a business model, a local area or a personal brand.

- **E-commerce Social Media Marketing** (`ecommerce-social-media-marketing`) — Social content that showcases products and moves shoppers towards purchase.
  - *Offerings:* **Product content plan** — Post ideas, demonstrations and offers for your catalogue.; **Shopping path guidance** — Clear links and next steps from social post to product page.
  - *Type page:* `/services/social-media-marketing/ecommerce-social-media-marketing`
- **Local Business Social Media Marketing** (`local-business-social-media-marketing`) — Social content for businesses that serve a town, city or specific area.
  - *Offerings:* **Local content calendar** — Community stories, offers and local events.; **Local audience guidance** — Area targeting and partnership ideas.
  - *Type page:* `/services/social-media-marketing/local-business-social-media-marketing`
- **Personal Branding** (`personal-branding`) — Clarity and consistency for a founder or expert who is the face of the business.
  - *Offerings:* **Positioning and content pillars** — The topics and tone that fit your expertise.; **Profile and content review** — Practical improvements for your public profiles and posts.
  - *Type page:* `/services/social-media-marketing/personal-branding`

### 07 Performance Marketing

- **Availability:** Ready · Key Pending (inherited by every type)
- **Accent:** red
- **Reference pages:** blank-3
- **Categories:** 3 · **Types:** 9 · **Service page:** `/services/performance-marketing`

- **Boundary note:** Search-only campaign types sit in our separate Search Engine Marketing service (11). Performance Marketing covers the wider paid channel mix and measurement.

#### Paid media

Cross-channel advertising formats that reach people beyond a search results page.

- **Display Advertising** (`display-advertising`) — Banner and visual ads shown across websites and apps to put your brand in front of relevant audiences.
  - *Offerings:* **Audience and placement plan** — Where ads appear and who they should reach.; **Creative and size guidance** — Message and format recommendations for each placement.
  - *Type page:* `/services/performance-marketing/display-advertising`
- **Remarketing / Retargeting Ads** (`remarketing-retargeting-ads`) — Ads shown to people who already visited your site or engaged with your brand, to bring them back.
  - *Offerings:* **Audience segment plan** — Rules for who sees each retargeting message.; **Message and frequency guidance** — Relevant offers and limits that avoid overexposure.
  - *Type page:* `/services/performance-marketing/remarketing-retargeting-ads`
- **Shopping Ads** (`shopping-ads`) — Product ads that show images, prices and store details for shoppers ready to compare and buy.
  - *Offerings:* **Product feed guidance** — Titles, descriptions, images and category checks.; **Campaign structure plan** — Grouping products so budget follows your priorities.
  - *Type page:* `/services/performance-marketing/shopping-ads`
- **Video Search Advertising** (`video-search-advertising`) — Video ads that appear alongside search and browsing contexts to explain a product or offer.
  - *Offerings:* **Video ad concept and script** — Hook, message and call to action written for paid placement.; **Audience and format plan** — Placement, length and targeting recommendations.
  - *Type page:* `/services/performance-marketing/video-search-advertising`

#### Measurement and testing

The tracking and experiments that show which paid activity produces real outcomes.

- **Conversion Tracking & Attribution** (`conversion-tracking-attribution`) — Set up and review the conversion data that tells you which campaigns create leads or sales.
  - *Offerings:* **Conversion event review** — Check that form submits, calls and purchases are recorded correctly.; **Attribution notes** — A clear view of how credit is assigned across campaigns.
  - *Type page:* `/services/performance-marketing/conversion-tracking-attribution`
- **Landing Page & Offer Testing** (`landing-page-offer-testing`) — Test the page and offer behind your ads so clicks have the best chance to convert.
  - *Offerings:* **Landing page alignment review** — Check the page matches the promise in the ad.; **Offer and call-to-action test plan** — Simple changes to test and how to measure them.
  - *Type page:* `/services/performance-marketing/landing-page-offer-testing`
- **Creative & Audience Testing** (`creative-testing`) — Structured experiments with ad copy, creative and audiences instead of constant guesswork.
  - *Offerings:* **Test roadmap** — Which elements to test, in what order and against what baseline.; **Result readout** — What the test showed, with confidence limits stated.
  - *Type page:* `/services/performance-marketing/creative-testing`

#### Optimisation

Ongoing decisions about budget, bids and campaign structure.

- **Performance-Based SEM** (`performance-based-sem`) — Search advertising planned around measurable outcomes such as cost per qualified lead or sale.
  - *Offerings:* **Outcome and target plan** — Define the result that matters and a realistic target range.; **Campaign and budget structure** — Organise campaigns so spend follows verified performance.
  - *Type page:* `/services/performance-marketing/performance-based-sem`
- **Budget & Bid Planning** (`budget-bid-planning`) — A practical plan for how much to spend, where to spend it and how to adjust as results arrive.
  - *Offerings:* **Budget split by channel** — Recommended allocation with assumptions documented.; **Review and adjustment rhythm** — A schedule for checking results and changing bids or budgets.
  - *Type page:* `/services/performance-marketing/budget-bid-planning`

### 08 Affiliate Marketing

- **Availability:** Planned (inherited by every type)
- **Accent:** green
- **Reference pages:** None — Brandzy-defined from existing copy
- **Categories:** 3 · **Types:** 6 · **Service page:** `/services/affiliate-marketing`

#### Programme setup

The rules and structure that make a partner programme clear and fair.

- **Affiliate Programme Design** (`affiliate-programme-design`) — A considered structure for partners who recommend your products or services for an agreed commission.
  - *Offerings:* **Programme structure plan** — Goals, partner types, promotion rules and programme outline.; **Journey and funnel map** — Where partners fit in your customer journey and how referrals are tracked.
  - *Type page:* `/services/affiliate-marketing/affiliate-programme-design`
- **Commission Policy & Terms** (`commission-policy-terms`) — Clear commission rates, payment terms and programme rules that protect both sides.
  - *Offerings:* **Commission policy outline** — Rates, qualifying actions and payment timing.; **Terms and conditions outline** — Partner eligibility, conduct rules and termination terms for legal review.
  - *Type page:* `/services/affiliate-marketing/commission-policy-terms`

#### Partner growth

Finding, onboarding and equipping partners to represent your brand well.

- **Partner Recruitment & Onboarding** (`partner-recruitment-onboarding`) — A repeatable process for inviting, reviewing and welcoming suitable partners.
  - *Offerings:* **Application review checklist** — Criteria and steps for accepting partners.; **Onboarding pack and walkthrough** — Programme guide, tracking link setup and first steps.
  - *Type page:* `/services/affiliate-marketing/partner-recruitment-onboarding`
- **Partner Creative & Disclosure Kit** (`partner-creative-disclosure-kit`) — Banners, copy and clear disclosure rules so partners promote your brand accurately.
  - *Offerings:* **Creative asset kit** — Ready-to-use links, images and messaging examples.; **Disclosure checklist** — Plain reminders so partners label paid recommendations correctly.
  - *Type page:* `/services/affiliate-marketing/partner-creative-disclosure-kit`

#### Tracking and review

Measuring referrals and improving the programme once it is live.

- **Affiliate Tracking & Attribution** (`affiliate-tracking-attribution`) — Guidance for tracking links, clicks and qualifying actions in your chosen affiliate platform.
  - *Offerings:* **Tracking setup guidance** — Link, coupon and conversion rules matched to your platform.; **Attribution review** — Checks that referrals are credited once and reported clearly.
  - *Type page:* `/services/affiliate-marketing/affiliate-tracking-attribution`
- **Programme Performance Review** (`programme-performance-review`) — A regular review of partner activity, referral quality and programme economics.
  - *Offerings:* **Partner performance report** — Referrals, conversions and commission by partner.; **Improvement plan** — Which partners to support, pause or recruit next.
  - *Type page:* `/services/affiliate-marketing/programme-performance-review`

### 09 Video Marketing

- **Availability:** Planned (inherited by every type)
- **Accent:** orange
- **Reference pages:** None — Brandzy-defined from existing copy
- **Categories:** 3 · **Types:** 8 · **Service page:** `/services/video-marketing`

#### Plan and script

Deciding what the videos should say before any production begins.

- **Video Strategy & Content Pillars** (`video-strategy-content-pillars`) — A practical video roadmap tied to your brand, products and campaigns.
  - *Offerings:* **Content pillars and series plan** — Repeatable video themes and a publishing rhythm.; **Channel and format plan** — Which video lengths and placements suit each goal.
  - *Type page:* `/services/video-marketing/video-strategy-content-pillars`
- **Scripts, Hooks & Storyboards** (`scripts-hooks-storyboards`) — Clear scripts and visual outlines so production starts with purpose.
  - *Offerings:* **Script and hook writing** — Opening lines, spoken copy and calls to action.; **Shot list and storyboard** — Scene order, visuals and on-screen text guidance.
  - *Type page:* `/services/video-marketing/scripts-hooks-storyboards`

#### Production

Coordinating the filming and editing work that turns plans into finished videos.

- **Short-Form & Social Video** (`short-form-video`) — Brief vertical videos for social feeds and short-form platforms.
  - *Offerings:* **Concept and format brief** — Length, aspect ratio, style and publishing platform.; **Editing and caption guidance** — Pacing, subtitles and safe areas for mobile viewing.
  - *Type page:* `/services/video-marketing/short-form-video`
- **Brand & Product Video** (`brand-product-video`) — Longer brand stories and product demonstrations that explain what you offer.
  - *Offerings:* **Creative treatment** — Storyline, tone and visual direction for the video.; **Product or service shot plan** — What to show and how to demonstrate the key benefits.
  - *Type page:* `/services/video-marketing/brand-product-video`
- **Production & Editing Coordination** (`production-editing-coordination`) — Planning and oversight of filming and editing with approved production partners.
  - *Offerings:* **Production brief and schedule** — Equipment, locations, people and timing needs.; **Edit review checklist** — Consistent checks for brand, accuracy, captions and formats.
  - *Type page:* `/services/video-marketing/production-editing-coordination`

#### Distribution and reuse

Getting finished videos seen and making each asset work harder.

- **Editing & Repurposing** (`video-editing-repurposing`) — Turning one video into several shorter cuts for different channels and campaigns.
  - *Offerings:* **Multi-format cuts** — Short clips, square versions and longer edits from one shoot.; **Asset library organisation** — Named files, captions and usage notes for easy reuse.
  - *Type page:* `/services/video-marketing/video-editing-repurposing`
- **Distribution & Placement Planning** (`video-distribution-placement`) — A checklist for publishing videos organically and in paid placements.
  - *Offerings:* **Channel publishing plan** — Where and when each video appears.; **Paid placement recommendations** — Which cuts suit paid promotion and how to test them.
  - *Type page:* `/services/video-marketing/video-distribution-placement`
- **Video Performance Review** (`video-performance-review`) — Review views, watch time and responses to see which videos and formats work.
  - *Offerings:* **Video performance summary** — Views, watch time, engagement and click results by video.; **Next-format recommendations** — What to repeat, change or stop based on results.
  - *Type page:* `/services/video-marketing/video-performance-review`

### 10 Email Marketing

- **Availability:** Planned (inherited by every type)
- **Accent:** cyan
- **Reference pages:** None — Brandzy-defined from existing copy
- **Categories:** 3 · **Types:** 8 · **Service page:** `/services/email-marketing`

#### Strategy and flows

The plan for what subscribers receive and when throughout their relationship with you.

- **Email Strategy & Lifecycle Map** (`email-strategy-lifecycle`) — A clear map of the emails customers should receive at each stage, from first sign-up to repeat purchase.
  - *Offerings:* **Lifecycle flow map** — Welcome, browse, purchase and win-back stages.; **Content and timing plan** — Which messages to send, when and to whom.
  - *Type page:* `/services/email-marketing/email-strategy-lifecycle`
- **Welcome & Onboarding Emails** (`welcome-onboarding-emails`) — A friendly first sequence that confirms the sign-up and introduces what you offer.
  - *Offerings:* **Welcome sequence copy** — Two to four short messages with a clear next step.; **Onboarding checklist** — Setup and approval steps before the first send.
  - *Type page:* `/services/email-marketing/welcome-onboarding-emails`
- **Win-Back & Retention Emails** (`win-back-retention-emails`) — Messages that reconnect with quiet customers and support repeat business.
  - *Offerings:* **Win-back sequence plan** — Timing, offer and message for inactive subscribers.; **Retention content ideas** — Useful updates and reminders for existing customers.
  - *Type page:* `/services/email-marketing/win-back-retention-emails`

#### Campaigns and list

Planned messages and clean, consented audience segments.

- **Newsletter Campaigns** (`newsletter-campaigns`) — Regular updates that keep subscribers informed without overwhelming them.
  - *Offerings:* **Newsletter calendar** — Themes, send frequency and section structure.; **Newsletter copy and layout brief** — Draft messages with a clear purpose and action.
  - *Type page:* `/services/email-marketing/newsletter-campaigns`
- **Promotional Campaigns** (`promotional-campaigns`) — Focused campaign emails for launches, offers and seasonal moments.
  - *Offerings:* **Campaign message plan** — Offer, audience, sequence and timing.; **Promotional email copy** — Subject lines, body copy and call to action.
  - *Type page:* `/services/email-marketing/promotional-campaigns`
- **List Segmentation & Consent** (`list-segmentation-consent`) — Organising subscribers by interest or activity and keeping consent records clear.
  - *Offerings:* **Segment plan** — Useful audience groups based on behaviour and interests.; **Consent guidance** — Sign-up language, preference centre and record-keeping checks.
  - *Type page:* `/services/email-marketing/list-segmentation-consent`

#### Delivery and review

Sending setup and measurement that keeps email reliable and useful.

- **Deliverability & Sending Setup** (`deliverability-sending-setup`) — The technical setup that helps your emails reach inboxes and follow the rules.
  - *Offerings:* **Sending domain checklist** — Domain, sender name and authentication setup guidance.; **List hygiene review** — Bounce handling, unsubscribe links and inactive subscriber checks.
  - *Type page:* `/services/email-marketing/deliverability-sending-setup`
- **Email Performance Review** (`email-performance-review`) — A regular review of opens, clicks, unsubscribes and conversions.
  - *Offerings:* **Campaign performance report** — Results by campaign and segment with clear comparisons.; **Improvement recommendations** — Practical changes for subject lines, timing, content and segments.
  - *Type page:* `/services/email-marketing/email-performance-review`

### 11 Search Engine Marketing

- **Availability:** Planned (inherited by every type)
- **Accent:** blue
- **Reference pages:** blank-3
- **Categories:** 3 · **Types:** 9 · **Service page:** `/services/search-engine-marketing`

- **Boundary note:** Display Advertising, Remarketing / Retargeting Ads, Shopping Ads, Video Search Advertising and Performance-Based SEM are grouped under Performance Marketing (07).

#### Search campaigns

Text ads on search engines that reach people while they are actively looking.

- **Pay-Per-Click (PPC) Advertising** (`pay-per-click-advertising`) — Search ads where you pay when someone clicks, letting you test demand and control spend.
  - *Offerings:* **Account and campaign plan** — Structure, goals and budget split for paid search.; **Keyword and negative keyword plan** — Terms to target and terms to exclude.
  - *Type page:* `/services/search-engine-marketing/pay-per-click-advertising`
- **Search Ads** (`search-ads`) — Written search ads and landing-page alignment that turn high-intent queries into enquiries.
  - *Offerings:* **Ad copy sets** — Headlines and descriptions written around search intent.; **Landing-page recommendations** — Page changes that match the ad promise.
  - *Type page:* `/services/search-engine-marketing/search-ads`
- **Non-Branded Search Campaigns** (`non-branded-search-campaigns`) — Ads that reach people searching for the problem or product you solve, not your brand name.
  - *Offerings:* **Problem and category keyword research** — Search terms from real customer language.; **Message and page plan** — Clear offers for first-time audiences.
  - *Type page:* `/services/search-engine-marketing/non-branded-search-campaigns`
- **Competitor Keyword Advertising** (`competitor-keyword-advertising`) — Targeted ads on competitor-related search terms where that is allowed and useful.
  - *Offerings:* **Competitor term review** — Relevant competitor searches and comparisons worth targeting.; **Differentiation messaging** — Honest reasons to choose your business instead.
  - *Type page:* `/services/search-engine-marketing/competitor-keyword-advertising`

#### Local and mobile search

Paid search shaped by where and how people search.

- **Local Search Marketing** (`local-search-marketing`) — Ads that reach people searching for nearby services and locations.
  - *Offerings:* **Location targeting plan** — Service areas, radius and location-specific campaigns.; **Local ad copy and page guidance** — Messages and landing pages that match local searches.
  - *Type page:* `/services/search-engine-marketing/local-search-marketing`
- **Mobile Search Marketing** (`mobile-search-marketing`) — Search campaigns tuned for people on phones, where speed and a clear next step matter.
  - *Offerings:* **Mobile ad and page review** — Checks for speed, tap targets and quick actions.; **Call and message paths** — Clear routes to call, WhatsApp or complete a short form.
  - *Type page:* `/services/search-engine-marketing/mobile-search-marketing`
- **Voice Search Marketing** (`voice-search-marketing`) — Preparing for spoken searches that ask a full question instead of typing a short keyword.
  - *Offerings:* **Question keyword research** — Natural-language queries worth answering.; **Answer-friendly content plan** — Concise answers on pages and listings.
  - *Type page:* `/services/search-engine-marketing/voice-search-marketing`
- **Geo-Targeted Advertising** (`geo-targeted-advertising`) — Ads shown only to defined cities, regions or service areas, so budget reaches the places you actually serve.
  - *Offerings:* **Area priority map** — Locations ranked by opportunity and budget.; **Geo campaign setup plan** — Location groups, exclusions and local offers.
  - *Type page:* `/services/search-engine-marketing/geo-targeted-advertising`

#### Commerce search

Paid search for product-led businesses where purchase intent is high.

- **E-commerce Search Marketing** (`ecommerce-search-marketing`) — Search campaigns that send high-intent shoppers to relevant product and category pages.
  - *Offerings:* **Product and category keyword plan** — Search terms mapped to the right catalogue pages.; **Campaign structure and page alignment** — Budget groups and landing pages that match shopper intent.
  - *Type page:* `/services/search-engine-marketing/ecommerce-search-marketing`

### 12 Influencer Marketing

- **Availability:** Planned (inherited by every type)
- **Accent:** yellow
- **Reference pages:** None — Brandzy-defined from existing copy
- **Categories:** 3 · **Types:** 7 · **Service page:** `/services/influencer-marketing`

#### Creator selection

Finding creators whose audience genuinely trusts them and fits your brand.

- **Creator Criteria & Audience Fit** (`creator-criteria-audience-fit`) — Clear criteria for choosing creators on relevance and audience trust, not follower count alone.
  - *Offerings:* **Selection criteria checklist** — Audience, content style, values and engagement checks.; **Fit and risk review** — Honest notes on brand alignment and possible concerns.
  - *Type page:* `/services/influencer-marketing/creator-criteria-audience-fit`
- **Creator Shortlist & Outreach** (`creator-shortlist-outreach`) — A short list of suitable creators with a clear, respectful approach.
  - *Offerings:* **Creator shortlist template** — Candidate profiles with audience notes and estimated fit.; **Outreach message guidance** — Simple introduction and collaboration outline.
  - *Type page:* `/services/influencer-marketing/creator-shortlist-outreach`

#### Briefs and rights

Clear expectations for content, usage and disclosure before anything is published.

- **Campaign Briefs** (`campaign-briefs`) — A focused brief that tells creators what to show, say and avoid.
  - *Offerings:* **Brief document** — Product facts, key messages, deliverables and deadlines.; **Content review points** — What to check before a creator publishes.
  - *Type page:* `/services/influencer-marketing/campaign-briefs`
- **Deliverables & Usage Rights** (`deliverables-usage-rights`) — Agreed content formats and clear permission for where and how long you can use them.
  - *Offerings:* **Deliverables list** — Number of posts, formats, channels and posting dates.; **Usage rights checklist** — Permission scope, duration and paid-boost terms.
  - *Type page:* `/services/influencer-marketing/deliverables-usage-rights`
- **Disclosure & Approval Workflow** (`disclosure-approval-workflow`) — A simple approval path so paid partnerships are labelled correctly and on time.
  - *Offerings:* **Disclosure checklist** — Correct labels, tags and platform tools for paid partnerships.; **Approval workflow** — Who reviews, what they check and when content is cleared.
  - *Type page:* `/services/influencer-marketing/disclosure-approval-workflow`

#### Delivery and review

Managing the partnership and learning from results.

- **Contract & Payment Coordination** (`contract-payment-coordination`) — Practical coordination of creator contracts, invoices and payment schedules.
  - *Offerings:* **Contract terms outline** — Deliverables, timelines, usage and payment terms for legal review.; **Payment schedule tracker** — Milestones and invoice status in one simple view.
  - *Type page:* `/services/influencer-marketing/contract-payment-coordination`
- **Post-Campaign Review** (`post-campaign-review`) — A structured look at what the creator campaign achieved and what to improve.
  - *Offerings:* **Campaign results summary** — Reach, engagement, clicks and enquiries where data is available.; **Next-campaign recommendations** — Which creators and formats to repeat or change.
  - *Type page:* `/services/influencer-marketing/post-campaign-review`

---

## 4. Routes and navigation generated from this model

- Primary service route: `/services/:slug` (all 12 existing URLs are unchanged).
- Type route: `/services/:slug/:typeId` (148 unique routes).
- Anchors on a service page: `#types` for the taxonomy section and `#category-:categoryId` for each category.
- Taxonomy section on service pages: 2–5 categories per service, accordion categories and expandable types, availability banner, offerings list and an *Open page* link per type.
- Overview and mega-menu: primary services first, types revealed by an explicit expand control, with one accordion item open at a time.
- Related navigation: every type page links to its sibling types, the parent service, related Brandzy services and a preselected enquiry form.

Source files: `editorial/shared/taxonomy-builders.mjs`, `taxonomy-reference.mjs`, `taxonomy-brandzy.mjs`, `service-taxonomy.mjs`, `service-registry.mjs`, `service-registry.d.mts`; view helpers in `editorial/src/content/index.ts`.

