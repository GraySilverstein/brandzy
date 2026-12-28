/**
 * Service taxonomy extracted from the reference site
 * https://nikhithareddygurra.wixsite.com/tailored-marketing-1/
 *
 * The reference publishes its detail as charts on six service pages:
 * SEO (blank-4), Analytics Services (blank-5), Content Marketing (blank-9),
 * Social Media Marketing (blank-10), Reporting Services (blank-11) and
 * Search Engine Marketing (blank-3). The Email Marketing (blank-6),
 * Affiliate Marketing (blank-7) and Video Marketing (blank-8) pages are
 * empty on the reference, so those services live in taxonomy-brandzy.mjs.
 *
 * Every labelled item on those charts is implemented under its reference
 * service. Three mapping decisions are recorded here and in
 * shared/reference-inventory.mjs:
 * - Influencer Marketing and Video Marketing (reference Social Media items)
 *   are listed on the Social Media Marketing page as mapped links to the
 *   dedicated Brandzy services 12 and 09, so all 15 reference names appear
 *   under Social without duplicate type pages.
 * - The 8 platforms in the reference "PLATFORMS WE HANDLE" strip are
 *   implemented as a "Platforms we handle" category under Social Media
 *   Marketing (06).
 * - All 14 labelled Search Engine Marketing items live under Search Engine
 *   Marketing (11). The chart has 15 bubbles: number 11 is missing and one
 *   unlabelled bubble repeats 09. A 15th Brandzy-authored type, "Voice
 *   Search Advertising", completes the slot; it is marked source: 'brandzy'.
 *   Performance Marketing (07) is Brandzy-defined in taxonomy-brandzy.mjs.
 */
import { category, type } from './taxonomy-builders.mjs';

export const REFERENCE_TAXONOMY = {
  seo: {
    basis: 'reference',
    referencePages: ['blank-4'],
    categories: [
      category('strategy-foundations', 'Strategy and foundations', 'The core checks and page-level work that give search engines a clear picture of your site.', [
        type('seo-audit', 'SEO Audit', 'A structured review of crawlability, page structure, content and search visibility. It shows what is working and which fixes matter most.', [
          ['Technical health review', 'A plain-English list of crawl, index, speed and structure issues.'],
          ['Prioritised action plan', 'Fixes grouped by effort and likely impact, with a clear starting point.'],
        ]),
        type('technical-seo', 'Technical SEO', 'The engineering side of search: how search engines crawl, read and store your pages, and what blocks them.', [
          ['Crawl and index checks', 'Review of robots rules, sitemaps, status codes and index coverage.'],
          ['Page speed and markup review', 'Practical guidance on loading speed, mobile rendering and structured data.'],
        ]),
        type('on-page-seo', 'On-Page SEO', 'The words, titles and links on each page. This work makes a page easier to understand for both visitors and search engines.', [
          ['Titles, descriptions and headings', 'Rewrite priority page metadata and heading order around real search intent.'],
          ['Internal links and page copy', 'Recommend links and copy changes that clarify each page and its purpose.'],
        ]),
      ]),
      category('content-and-media', 'Content and media search', 'The content formats that appear in search results and how each one should be prepared.', [
        type('content-seo', 'Content SEO', 'Planning and improving articles, guides and service pages so they answer the questions people actually search for.', [
          ['Search-intent content briefs', 'Topic, question and structure outlines for writers.'],
          ['Page copy and topic reviews', 'A review of existing pages with clear update suggestions.'],
        ]),
        type('image-seo', 'Image SEO', 'Helping images appear in image search and support the page around them, without slowing the site down.', [
          ['Image naming and alt-text guide', 'Simple rules for useful file names and accessible descriptions.'],
          ['Compression and format review', 'Checks that images load quickly and keep their quality.'],
        ]),
        type('video-seo', 'Video SEO', 'Making video pages and embedded videos easier to find, understand and watch in search results.', [
          ['Video page structure', 'Title, description, thumbnail and surrounding copy guidance.'],
          ['Transcript and metadata support', 'Clean transcripts, chapters and file details for each video.'],
        ]),
        type('mobile-seo', 'Mobile SEO', 'Reviewing the phone experience of your site, because most searches and visits now happen on mobile devices.', [
          ['Mobile usability review', 'Checks for layout, tap targets, text size and loading on phones.'],
          ['Mobile content parity checks', 'Confirms phones see the same key content and links as desktop.'],
        ]),
      ]),
      category('local-and-commerce', 'Local, commerce and enterprise', 'Search work shaped by geography, product catalogues or large multi-team websites.', [
        type('local-seo', 'Local SEO', 'Helping nearby customers find your business through local search results, maps and location pages.', [
          ['Business profile review', 'Checks and recommendations for your local business listing.'],
          ['Local page and citation plan', 'Location page structure and a consistent directory listing plan.'],
        ]),
        type('hyperlocal-seo', 'Hyperlocal SEO / Hyperlocal Marketing', 'Focused work for neighbourhoods, service areas or individual branches where searches are very local.', [
          ['Neighbourhood page plan', 'A page structure for each area you genuinely serve.'],
          ['Area landing-page briefs', 'Local content, proof points and calls to action for each location.'],
        ]),
        type('ecommerce-seo', 'Ecommerce SEO', 'Improving category, product and filter pages so shoppers can find products through organic search.', [
          ['Category and product page review', 'Titles, descriptions, structure and internal links for product pages.'],
          ['Filter and navigation guidance', 'Practical rules for faceted navigation, pagination and duplicate pages.'],
        ]),
        type('enterprise-seo', 'Enterprise SEO', 'Search planning for large websites with many pages, stakeholders and publishing teams.', [
          ['Large-site architecture review', 'A map of templates, sections and where search value is lost.'],
          ['Governance and workflow plan', 'Clear ownership, publishing checks and reporting rhythm for large teams.'],
        ]),
      ]),
      category('authority-and-reach', 'Authority and reach', 'Work that builds trust signals, earns mentions and extends search visibility to new languages and regions.', [
        type('off-page-seo', 'Off-Page SEO', 'The signals about your brand that appear elsewhere online, such as mentions, reviews and links from other sites.', [
          ['Backlink profile review', 'A review of referring sites, link quality and gaps against competitors.'],
          ['Mentions and citation plan', 'A practical plan for consistent listings and relevant brand mentions.'],
        ]),
        type('link-building-seo', 'Link Building SEO', 'Earning relevant links from other websites through useful content, relationships and outreach.', [
          ['Link prospect research', 'A shortlist of relevant sites and pages that could link to your content.'],
          ['Outreach briefs and tracking', 'Outreach messages, link targets and a simple tracking sheet.'],
        ]),
        type('multilingual-seo', 'Multilingual SEO', 'Serving the same business in several languages or regions without confusing search engines or visitors.', [
          ['Market and language map', 'Which languages and regions to target, and in what order.'],
          ['Language and region page guidance', 'URL structure, page tags and translated content checks.'],
        ]),
        type('javascript-seo', 'JavaScript SEO', 'For websites that build content in the browser. This work checks what search engines can actually see and index.', [
          ['Rendered content check', 'Compare the raw HTML with what visitors and crawlers see after scripts run.'],
          ['Crawl and render issue list', 'Ranked fixes for blocked resources, slow rendering and missing content.'],
        ]),
      ]),
      category('ai-search-and-recovery', 'AI search and recovery', 'Newer search surfaces powered by AI, plus recovery work when rankings or traffic fall unexpectedly.', [
        type('ai-seo', 'AI SEO', 'Making your brand visible in AI-generated answers and AI-assisted search results as well as classic search.', [
          ['AI answer presence review', 'Checks how your brand appears in AI answers for key questions.'],
          ['Content structure for AI summaries', 'Clear, citable content blocks that AI tools can quote correctly.'],
        ]),
        type('agentic-ai-seo', 'Agentic AI SEO', 'Preparing your site for AI agents that browse, compare and act on a customer\'s behalf.', [
          ['Agent readability review', 'Checks that services, prices, policies and contact paths are easy for agents to read.'],
          ['Structured service and FAQ content', 'A clear content plan that answers common agent queries.'],
        ]),
        type('llm-optimization', 'LLM Optimization (Large Language Model SEO)', 'Shaping your content and brand facts so large language models describe your business accurately.', [
          ['Brand fact and entity sheet', 'A verified source of names, services, locations and contact details.'],
          ['Citation-friendly content review', 'Content reviews that make key answers easy to find and quote.'],
        ]),
        type('google-penalty-recovery-seo', 'Google Penalty Recovery SEO', 'Assessment and recovery planning when a site loses visibility after a manual action or major algorithm update.', [
          ['Traffic-loss and penalty review', 'Diagnose the likely cause and separate technical issues from content or link issues.'],
          ['Recovery and clean-up plan', 'Steps for removing or disavowing harmful links and improving weak content.'],
        ]),
      ]),
    ],
  },

  'analytics-reporting': {
    basis: 'reference',
    referencePages: ['blank-5', 'blank-11'],
    categories: [
      category('analytics-services', 'Analytics services', 'Connecting the right data so you can see what visitors do and which channels create value.', [
        type('website-analytics', 'Website Analytics', 'Understand traffic, page interest and the routes visitors take before they enquire or buy.', [
          ['Tracking setup or review', 'Check that pages, events and conversions are recorded correctly.'],
          ['Traffic and page behaviour summary', 'A plain-language report on where visitors come from and what they use.'],
        ]),
        type('seo-analytics', 'SEO Analytics', 'Measure how people find you through organic search, which pages win and where rankings slip.', [
          ['Search performance baseline', 'Impressions, clicks, queries and ranking trends from available data.'],
          ['Organic landing-page report', 'A comparison of organic entries, behaviour and enquiries by page.'],
        ]),
        type('social-media-analytics', 'Social Media Analytics', 'Review reach, engagement and community response across the social platforms you use.', [
          ['Channel performance scorecard', 'Follower, reach, engagement and click metrics in one view.'],
          ['Content format analysis', 'See which post formats and topics earn attention.'],
        ]),
        type('ppc-paid-ads-analytics', 'PPC / Paid Ads Analytics', 'Track paid campaign spend against clicks, qualified leads and sales so budget goes to what works.', [
          ['Campaign cost and conversion review', 'Cost per click, lead and acquisition by campaign and channel.'],
          ['Waste and opportunity list', 'Clear list of spending that is not working and where to test more.'],
        ]),
        type('conversion-rate-analytics', 'Conversion Rate Analytics', 'Study each step between landing on your site and completing an enquiry or sale to find friction.', [
          ['Conversion path review', 'Step-by-step drop-off analysis for forms, carts and checkouts.'],
          ['Friction and test priority list', 'Ranked ideas for improving conversion, with expected effort.'],
        ]),
        type('email-marketing-analytics', 'Email Marketing Analytics', 'Measure how subscribers open, click, unsubscribe and buy from your email messages.', [
          ['Campaign performance review', 'Open, click and conversion performance by campaign and segment.'],
          ['List health and engagement summary', 'Active, quiet and at-risk subscriber groups with next steps.'],
        ]),
        type('content-performance-analytics', 'Content Performance Analytics', 'See which articles, guides and pages attract readers and support later conversions.', [
          ['Content scorecard', 'Traffic, engagement, assisted conversions and ranking position per piece.'],
          ['Update and repurpose shortlist', 'A list of content worth refreshing, merging or turning into new formats.'],
        ]),
        type('ecommerce-analytics', 'E-commerce Analytics', 'Connect product views, cart actions and orders so you understand what sells and where shoppers leave.', [
          ['Product and checkout funnel review', 'Performance from product view to checkout by product and category.'],
          ['Revenue-by-channel report', 'Which channels and campaigns produce orders and revenue.'],
        ]),
        type('customer-behavior-analytics', 'Customer Behavior Analytics', 'Study journeys, repeat visits and buying patterns to understand why customers act the way they do.', [
          ['Path and drop-off analysis', 'Common routes through the site and the points where visitors leave.'],
          ['Customer segment insights', 'Plain-language profiles of your most valuable visitor groups.'],
        ]),
        type('competitor-analytics', 'Competitor Analytics', 'Compare your visibility and audience signals with the businesses you compete against.', [
          ['Competitor visibility snapshot', 'Share of search and channel presence for named competitors.'],
          ['Benchmark comparison report', 'Side-by-side measures with honest notes on data limitations.'],
        ]),
        type('roi-revenue-analytics', 'ROI & Revenue Analytics', 'Link marketing activity and spend to revenue so you can judge return, not just clicks.', [
          ['Channel ROI model', 'A simple calculation of return by channel with stated assumptions.'],
          ['Revenue attribution summary', 'How inquiries and sales are credited across the customer journey.'],
        ]),
        type('mobile-analytics', 'Mobile Analytics', 'See how phone and tablet visitors behave differently and where their experience breaks down.', [
          ['Mobile experience review', 'Speed, layout and drop-off differences on mobile devices.'],
          ['Device conversion comparison', 'Conversion and engagement rates by device type.'],
        ]),
        type('real-time-analytics', 'Real-Time Analytics', 'Watch live traffic, enquiries and campaign activity while they happen.', [
          ['Live activity dashboard', 'Up-to-the-minute view of visitors, sources and key actions.'],
          ['Alert setup for key events', 'Notifications for unusual traffic, broken tracking or enquiry spikes.'],
        ]),
        type('audience-demographic-analytics', 'Audience & Demographic Analytics', 'Understand who visits, where they are and which audience groups respond.', [
          ['Audience profile summary', 'Location, device, interest and returning-visitor breakdowns.'],
          ['Segment value analysis', 'Compare engagement and conversion across audience segments.'],
        ]),
        type('marketing-funnel-analytics', 'Marketing Funnel Analytics', 'Map the full journey from first visit to enquiry or sale, and find the weakest stage.', [
          ['Funnel stage map', 'Visitors, leads, qualified enquiries and customers at each stage.'],
          ['Leakage and fix priorities', 'Where prospects drop off and the checks most likely to help.'],
        ]),
        type('predictive-analytics', 'Predictive Analytics', 'Use historical data to estimate future demand, leads or churn, with assumptions and limits stated.', [
          ['Demand or lead forecast', 'A short-term projection based on your own historical data.'],
          ['Forecast assumption note', 'Plain explanation of the inputs, confidence and limits.'],
        ]),
      ]),
      category('reporting-services', 'Reporting services', 'Regular, readable reports that turn the numbers into decisions for your team.', [
        type('website-traffic-reporting', 'Website Traffic Reporting', 'A regular summary of visits, sources, top pages and trends so you know what changed.', [
          ['Traffic summary', 'Visits, users, sources and top pages compared with the previous period.'],
          ['Change notes', 'Plain explanation of any rise or fall and the likely cause.'],
        ]),
        type('seo-performance-reporting', 'SEO Performance Reporting', 'Track organic search visibility, keyword movement and organic leads over time.', [
          ['Organic visibility report', 'Impressions, clicks, ranking movement and organic conversions.'],
          ['Page and query highlights', 'Pages that gained or lost visibility, with recommended actions.'],
        ]),
        type('ppc-advertising-reporting', 'PPC Advertising Reporting', 'Report paid search and display results against spend, leads and cost targets.', [
          ['Campaign performance report', 'Spend, clicks, conversions and cost per result by campaign.'],
          ['Budget and next-step notes', 'Where budget should move and what to test next.'],
        ]),
        type('social-media-performance-reporting', 'Social Media Performance Reporting', 'Summarise growth, engagement and traffic from your social channels.', [
          ['Channel performance summary', 'Reach, engagement, followers and link clicks by platform.'],
          ['Best-content recap', 'Top posts with notes on format, topic and timing.'],
        ]),
        type('content-marketing-reporting', 'Content Marketing Reporting', 'Show which content attracts readers, builds trust and supports enquiries.', [
          ['Content performance report', 'Views, engagement, ranking and conversions by content piece.'],
          ['Content pipeline update', 'Published, in-progress and recommended next topics.'],
        ]),
        type('email-marketing-reporting', 'Email Marketing Reporting', 'Report campaign results, list growth and subscriber engagement.', [
          ['Campaign results report', 'Sends, opens, clicks, unsubscribes and conversions.'],
          ['List growth summary', 'New subscribers, churn and engagement by segment.'],
        ]),
        type('lead-generation-reporting', 'Lead Generation Reporting', 'Track how many leads arrive, where they come from and how many are qualified.', [
          ['Lead source report', 'Leads and qualified leads by channel, campaign and page.'],
          ['Lead quality notes', 'Trends in enquiry type and follow-up status where data exists.'],
        ]),
        type('conversion-rate-reporting', 'Conversion Rate Reporting', 'Report conversion rates at each step of your key journeys and how they change.', [
          ['Conversion funnel report', 'Page or step conversion rates with period comparisons.'],
          ['Test result summary', 'Outcomes of recent changes, with confidence limits stated.'],
        ]),
        type('google-ads-reporting', 'Google Ads Reporting', 'A focused report on Google Ads campaigns, search terms and return on spend.', [
          ['Google Ads performance report', 'Impressions, clicks, cost, conversions and cost per conversion.'],
          ['Search term and budget review', 'Useful search terms, negative keywords and budget guidance.'],
        ]),
        type('social-media-ads-reporting', 'Social Media Ads Reporting', 'Measure paid social campaigns across platforms against reach, leads and cost targets.', [
          ['Paid social report', 'Spend, reach, clicks, leads and cost per result by platform.'],
          ['Creative performance review', 'Which ads and audiences performed best and why.'],
        ]),
        type('roi-reporting', 'ROI (Return on Investment) Reporting', 'Show the return generated by marketing spend in clear financial terms.', [
          ['Return by channel report', 'Estimated revenue or pipeline value against spend.'],
          ['Assumption and method note', 'How returns were calculated and where data is limited.'],
        ]),
        type('competitor-analysis-reporting', 'Competitor Analysis Reporting', 'A regular view of how your visibility and activity compare with key competitors.', [
          ['Competitor benchmark report', 'Search, social and paid visibility comparisons.'],
          ['Opportunity summary', 'Gaps in content, keywords or channels worth addressing.'],
        ]),
        type('brand-awareness-reporting', 'Brand Awareness Reporting', 'Track reach, mentions, branded search and other signals of brand recognition.', [
          ['Brand visibility report', 'Reach, branded search, mentions and direct traffic trends.'],
          ['Audience perception notes', 'Qualitative themes from reviews, comments and enquiries.'],
        ]),
        type('ecommerce-performance-reporting', 'E-commerce Performance Reporting', 'Report product, order and revenue performance across your online store.', [
          ['Sales performance report', 'Revenue, orders, average order value and top products.'],
          ['Checkout and product page insights', 'Drop-off points and product pages that need attention.'],
        ]),
        type('campaign-performance-reporting', 'Campaign Performance Reporting', 'Report the results of a specific campaign across all channels it used.', [
          ['Campaign scorecard', 'Reach, engagement, leads and cost by channel within one view.'],
          ['What worked and what to change', 'Honest summary of results and recommendations for the next campaign.'],
        ]),
        type('customer-engagement-reporting', 'Customer Engagement Reporting', 'Track how customers interact with your brand across email, social, site and support.', [
          ['Engagement scorecard', 'Repeat visits, email activity, social interaction and response times.'],
          ['Retention signal review', 'Early signs of loyalty or disengagement by customer group.'],
        ]),
        type('local-seo-reporting', 'Local SEO Reporting', 'Report local search visibility, map presence and calls or direction requests.', [
          ['Local visibility report', 'Local search impressions, map actions and review trends.'],
          ['Location comparison', 'Performance by branch or service area where several exist.'],
        ]),
        type('marketing-funnel-reporting', 'Marketing Funnel Reporting', 'Report visitor, lead and customer numbers at every funnel stage.', [
          ['Funnel stage report', 'Counts and conversion rates from first visit to sale.'],
          ['Stage trend notes', 'Which step improved or declined and likely reasons.'],
        ]),
        type('monthly-weekly-performance-reporting', 'Monthly/Weekly Performance Reporting', 'A steady reporting rhythm with a short written summary your team can act on.', [
          ['Weekly or monthly report pack', 'Key metrics, charts and variance against targets.'],
          ['Priority recommendations', 'A short list of actions for the next period.'],
        ]),
      ]),
    ],
  },

  'content-marketing': {
    basis: 'reference',
    referencePages: ['blank-9'],
    categories: [
      category('written-content', 'Written content', 'Long-form and editorial formats that explain, teach and build trust over time.', [
        type('blog-content', 'Blog Content', 'Regular articles that answer customer questions and keep your site fresh and useful.', [
          ['Monthly article plan', 'Topics, keywords, angles and publishing dates.'],
          ['Researched and edited articles', 'Drafts written for your audience and edited before publication.'],
        ]),
        type('seo-content', 'SEO Content', 'Articles and pages built around real search demand so people can find your business.', [
          ['Search-led briefs', 'Structure, questions and terms each page should cover.'],
          ['On-page copy optimisation', 'Titles, headings, intros and calls to action aligned to intent.'],
        ]),
        type('case-studies', 'Case Studies', 'Structured stories about real projects that show how you work and what changed.', [
          ['Interview and fact gathering', 'A guided process to collect the challenge, approach and results.'],
          ['Case study write-up', 'An approval-ready case study with verified outcomes only.'],
        ]),
        type('ebooks-guides', 'E-books & Guides', 'Longer downloadable resources that solve a substantial problem for your audience.', [
          ['Guide outline and design', 'Chapter plan, page layout and visual direction.'],
          ['Writing and editing', 'A complete guide prepared for download and lead capture.'],
        ]),
        type('whitepapers-research-reports', 'Whitepapers & Research Reports', 'Evidence-led reports that help decision makers understand a topic and trust your expertise.', [
          ['Research and data plan', 'Questions, sources and method for the report.'],
          ['Report writing and layout', 'Clear findings, charts and recommendations in a professional format.'],
        ]),
      ]),
      category('visual-and-social-content', 'Visual and social content', 'Content designed for feeds, campaigns and sharing, where attention is brief.', [
        type('social-media-content', 'Social Media Content', 'Posts and captions made for your social channels and planned around a clear theme.', [
          ['Post concepts and captions', 'A monthly set of post ideas with copy ready for review.'],
          ['Visual briefs', 'Simple design directions that match your brand.'],
        ]),
        type('infographics', 'Infographics', 'A visual explanation of a process, comparison or set of facts that is easy to scan.', [
          ['Data and story outline', 'The key message, order and supporting facts.'],
          ['Infographic design brief', 'Layout, colour and illustration direction for the final graphic.'],
        ]),
        type('video-content-marketing', 'Video Content Marketing', 'Short videos that explain a topic, answer a question or support a campaign.', [
          ['Video topic and hook plan', 'Short concepts with a clear opening and takeaway.'],
          ['Scripts and caption copy', 'Spoken script, on-screen text and supporting caption.'],
        ]),
        type('user-generated-content', 'User-Generated Content (UGC)', 'Customer photos, reviews and stories gathered and reshaped into useful brand content.', [
          ['UGC collection plan', 'Simple ways to invite, collect and get permission for customer content.'],
          ['Curated content edits', 'Selected customer assets prepared for your channels.'],
        ]),
        type('memes-trend-based-content', 'Memes & Trend-Based Content', 'Timely, lightly humorous content that fits your brand voice and joins relevant conversations.', [
          ['Trend watch list', 'Relevant trends checked against brand fit and risk.'],
          ['Fast-turnaround concepts', 'Quick ideas with copy and format guidance for approval.'],
        ]),
      ]),
      category('campaign-and-interactive-content', 'Campaign and interactive content', 'Formats that support launches, campaigns and deeper audience participation.', [
        type('email-marketing-content', 'Email Marketing Content', 'Copy for newsletters and campaigns that subscribers can read quickly and act on.', [
          ['Email copy and subject lines', 'Draft messages with a clear purpose and call to action.'],
          ['Newsletter content plan', 'A simple schedule of themes and useful sections.'],
        ]),
        type('podcast-content', 'Podcast Content', 'Planning and supporting copy for an audio series that fits your expertise.', [
          ['Episode plan and questions', 'Themes, guest questions and episode structure.'],
          ['Show notes and promotion copy', 'Episode summaries, titles and social snippets.'],
        ]),
        type('webinars-live-sessions', 'Webinars & Live Sessions', 'Live online sessions with a clear topic, useful content and a simple follow-up path.', [
          ['Session outline and slides', 'Talk track, slide structure and audience interaction points.'],
          ['Promotion and follow-up copy', 'Invitation text, reminders and post-session resources.'],
        ]),
        type('interactive-content', 'Interactive Content', 'Tools such as quizzes, calculators or checklists that give visitors a personalised result.', [
          ['Concept and logic plan', 'The question flow, result rules and data needed.'],
          ['Content and result copy', 'Questions, results and calls to action written for clarity.'],
        ]),
        type('landing-page-content', 'Landing Page Content', 'Focused page copy that explains one offer and guides visitors to a single action.', [
          ['Message and section outline', 'Headline, proof points, objections and call to action.'],
          ['Page copy and form notes', 'Final copy plus guidance for labels and helper text.'],
        ]),
      ]),
    ],
  },

  'social-media-marketing': {
    basis: 'reference',
    referencePages: ['blank-10'],
    platforms: ['Facebook', 'Instagram', 'LinkedIn', 'YouTube', 'X (Twitter)', 'Pinterest', 'Snapchat', 'WhatsApp'],
    referenceMappings: [
      { referenceName: 'Influencer Marketing', serviceId: 'influencer-marketing', serviceNum: '12' },
      { referenceName: 'Video Marketing', serviceId: 'video-marketing', serviceNum: '09' },
    ],
    relatedServiceNote:
      'The reference Social Media Marketing chart lists Influencer Marketing and Video Marketing. Brandzy delivers them as dedicated services: Influencer Marketing (12) and Video Marketing (09). The 8 platforms in the reference "PLATFORMS WE HANDLE" strip are listed below under Platforms we handle.',
    categories: [
      category('strategy-and-content', 'Strategy and content', 'The plan, calendar and creative that keep your social channels consistent.', [
        type('social-media-strategy', 'Social Media Strategy', 'A clear view of which channels matter, who you are speaking to and what each channel should achieve.', [
          ['Channel and audience plan', 'Platform priorities, audience notes and content themes.'],
          ['Goals and measurement plan', 'Simple targets and metrics to review each month.'],
        ]),
        type('social-media-management', 'Social Media Management', 'The day-to-day running of your channels, including planning, approvals and publishing.', [
          ['Content calendar management', 'A shared schedule of posts, formats and owners.'],
          ['Approval and publishing workflow', 'Review steps before anything is published.'],
        ]),
        type('content-creation-marketing', 'Content Creation & Marketing', 'Creating posts and assets that look and sound like your brand across each platform.', [
          ['Post copy and creative briefs', 'Captions, visuals and format guidance for planned posts.'],
          ['Brand-aligned design support', 'Templates and styling for static and short-form content.'],
        ]),
        type('paid-social-media-advertising', 'Paid Social Media Advertising', 'Paid posts and campaigns that extend your best organic content to a wider audience.', [
          ['Campaign and audience plan', 'Objectives, budget and audience structure for paid social.'],
          ['Ad creative recommendations', 'Copy and format guidance for testing.'],
        ]),
      ]),
      category('growth-and-campaigns', 'Growth and campaigns', 'Work focused on reach, discovery and turning interest into enquiries.', [
        type('brand-awareness-campaigns', 'Brand Awareness Campaigns', 'Campaigns that introduce your brand to the right people and make it easier to remember.', [
          ['Campaign concept and message', 'Core idea, audience and channel mix.'],
          ['Content and measurement plan', 'Post sequence with reach and recall checks.'],
        ]),
        type('lead-generation-marketing', 'Lead Generation Marketing', 'Social campaigns designed to start conversations and collect qualified enquiries.', [
          ['Offer and funnel plan', 'A simple route from post or ad to enquiry.'],
          ['Lead capture recommendations', 'Form, landing page and follow-up guidance.'],
        ]),
        type('social-media-seo', 'Social Media SEO', 'Optimising profiles, captions and content so people can find you through social search.', [
          ['Profile discovery review', 'Name, bio, keywords and link setup for each profile.'],
          ['Search-friendly content guidance', 'Caption and hashtag guidance based on real searches.'],
        ]),
        type('community-management', 'Community Management', 'Replying to comments and messages and keeping conversations useful and on-brand.', [
          ['Response guidance and tone', 'Reply examples and escalation rules for your team.'],
          ['Community review', 'Themes from comments and questions, with content ideas.'],
        ]),
      ]),
      category('insight-and-reputation', 'Insight and reputation', 'Listening, measuring and protecting how your brand is seen.', [
        type('analytics-performance-tracking', 'Analytics & Performance Tracking', 'Regular measurement of social results so you know which content and campaigns work.', [
          ['Social performance dashboard', 'Reach, engagement, clicks and follower trends by channel.'],
          ['Monthly insight summary', 'What changed, what worked and what to try next.'],
        ]),
        type('reputation-management', 'Reputation Management', 'Monitoring mentions and reviews and responding in a calm, consistent way.', [
          ['Mention and review monitoring', 'A simple process for finding and sorting brand conversations.'],
          ['Response playbook', 'Approved replies for common questions, praise and complaints.'],
        ]),
      ]),
      category('specialist-social', 'Specialist social', 'Social work shaped by a business model, a local area or a personal brand.', [
        type('ecommerce-social-media-marketing', 'E-commerce Social Media Marketing', 'Social content that showcases products and moves shoppers towards purchase.', [
          ['Product content plan', 'Post ideas, demonstrations and offers for your catalogue.'],
          ['Shopping path guidance', 'Clear links and next steps from social post to product page.'],
        ]),
        type('local-business-social-media-marketing', 'Local Business Social Media Marketing', 'Social content for businesses that serve a town, city or specific area.', [
          ['Local content calendar', 'Community stories, offers and local events.'],
          ['Local audience guidance', 'Area targeting and partnership ideas.'],
        ]),
        type('personal-branding', 'Personal Branding', 'Clarity and consistency for a founder or expert who is the face of the business.', [
          ['Positioning and content pillars', 'The topics and tone that fit your expertise.'],
          ['Profile and content review', 'Practical improvements for your public profiles and posts.'],
        ]),
      ]),
      category('platforms-we-handle', 'Platforms we handle', 'The eight platforms named on the reference chart. Each entry explains how Brandzy plans, publishes and reviews work on that channel.', [
        type('facebook', 'Facebook', 'Page management, community replies and paid placements that help local and national audiences find your business on Facebook.', [
          ['Page setup and content plan', 'Post formats, posting rhythm and profile checks for the page.'],
          ['Community and reply workflow', 'Reply guidance, moderation rules and response times for comments and messages.'],
        ], { referencePage: 'blank-10', referenceContext: 'PLATFORMS WE HANDLE' }),
        type('instagram', 'Instagram', 'Reels, Stories and feed posts that show your brand clearly and turn saves, shares and messages into enquiries.', [
          ['Reels and Story plan', 'Format mix, hooks and publishing schedule for short visual content.'],
          ['Profile and highlight guidance', 'Bio, link path and highlight structure for a clear first impression.'],
        ], { referencePage: 'blank-10', referenceContext: 'PLATFORMS WE HANDLE' }),
        type('linkedin', 'LinkedIn', 'Company page content, founder posts and B2B campaigns that reach decision makers with useful, credible ideas.', [
          ['Page and founder content plan', 'Post themes, formats and cadence for company and personal profiles.'],
          ['B2B campaign briefs', 'Audience, message and format guidance for sponsored LinkedIn posts.'],
        ], { referencePage: 'blank-10', referenceContext: 'PLATFORMS WE HANDLE' }),
        type('youtube', 'YouTube', 'Channel setup, video descriptions and playlist structure that help viewers find, watch and act on your videos.', [
          ['Channel and playlist structure', 'Channel layout, playlists and video titles mapped to viewer intent.'],
          ['Video metadata checklist', 'Titles, descriptions, thumbnails and chapters prepared for each upload.'],
        ], { referencePage: 'blank-10', referenceContext: 'PLATFORMS WE HANDLE' }),
        type('x-twitter', 'X (Twitter)', 'Timely posts, replies and paid promotions that keep your brand part of current conversations on X.', [
          ['Posting and reply guidance', 'Posting rhythm, reply scenarios and tone notes for real-time conversation.'],
          ['Promoted post plan', 'Objective, audience and creative notes for paid campaigns on X.'],
        ], { referencePage: 'blank-10', referenceContext: 'PLATFORMS WE HANDLE' }),
        type('pinterest', 'Pinterest', 'Idea Pins and pins that make your products, guides and visual ideas easy to discover and save.', [
          ['Pin and board plan', 'Board themes, pin descriptions and seasonal publishing ideas.'],
          ['Visual asset guidance', 'Image sizes, text overlays and landing links for each pin.'],
        ], { referencePage: 'blank-10', referenceContext: 'PLATFORMS WE HANDLE' }),
        type('snapchat', 'Snapchat', 'Short vertical stories and local promotions that reach younger audiences on Snapchat with a clear, informal tone.', [
          ['Story and Spotlight plan', 'Content ideas, posting times and creative formats for Snapchat.'],
          ['Local promotion notes', 'Audience area, offer and measurement guidance for local campaigns.'],
        ], { referencePage: 'blank-10', referenceContext: 'PLATFORMS WE HANDLE' }),
        type('whatsapp', 'WhatsApp', 'Broadcast lists, business profiles and click-to-chat journeys that support personal replies without spam.', [
          ['Business profile and reply setup', 'Profile details, labels and quick replies for consistent answers.'],
          ['Broadcast and opt-in plan', 'Consent rules, message calendar and unsubscribe path for broadcasts.'],
        ], { referencePage: 'blank-10', referenceContext: 'PLATFORMS WE HANDLE' }),
      ], { source: 'expanded', referenceSection: 'PLATFORMS WE HANDLE' }),
    ],
  },

  'search-engine-marketing': {
    basis: 'reference',
    referencePages: ['blank-3'],
    relatedServiceNote:
      'All 14 labelled Search Engine Marketing items from the reference chart live here. Voice Search Advertising is a Brandzy addition that fills the unlabelled duplicate 09 slot. Wider paid planning and measurement sit in Performance Marketing (07).',
    categories: [
      category('search-campaigns', 'Search campaigns', 'Text ads on search engines that reach people while they are actively looking.', [
        type('pay-per-click-advertising', 'Pay-Per-Click (PPC) Advertising', 'Search ads where you pay when someone clicks, letting you test demand and control spend.', [
          ['Account and campaign plan', 'Structure, goals and budget split for paid search.'],
          ['Keyword and negative keyword plan', 'Terms to target and terms to exclude.'],
        ]),
        type('search-ads', 'Search Ads', 'Written search ads and landing-page alignment that turn high-intent queries into enquiries.', [
          ['Ad copy sets', 'Headlines and descriptions written around search intent.'],
          ['Landing-page recommendations', 'Page changes that match the ad promise.'],
        ]),
        type('non-branded-search-campaigns', 'Non-Branded Search Campaigns', 'Ads that reach people searching for the problem or product you solve, not your brand name.', [
          ['Problem and category keyword research', 'Search terms from real customer language.'],
          ['Message and page plan', 'Clear offers for first-time audiences.'],
        ]),
        type('competitor-keyword-advertising', 'Competitor Keyword Advertising', 'Targeted ads on competitor-related search terms where that is allowed and useful.', [
          ['Competitor term review', 'Relevant competitor searches and comparisons worth targeting.'],
          ['Differentiation messaging', 'Honest reasons to choose your business instead.'],
        ]),
        type('performance-based-sem', 'Performance-Based SEM', 'Search advertising planned around measurable outcomes such as cost per qualified lead or sale.', [
          ['Outcome and target plan', 'Define the result that matters and a realistic target range.'],
          ['Campaign and budget structure', 'Organise campaigns so spend follows verified performance.'],
        ]),
      ]),
      category('display-and-retargeting', 'Display and retargeting', 'Visual, product and video ads that reach people across websites, apps and video while they compare and return.', [
        type('display-advertising', 'Display Advertising', 'Banner and visual ads shown across websites and apps to put your brand in front of relevant audiences.', [
          ['Audience and placement plan', 'Where ads appear and who they should reach.'],
          ['Creative and size guidance', 'Message and format recommendations for each placement.'],
        ]),
        type('remarketing-retargeting-ads', 'Remarketing / Retargeting Ads', 'Ads shown to people who already visited your site or engaged with your brand, to bring them back.', [
          ['Audience segment plan', 'Rules for who sees each retargeting message.'],
          ['Message and frequency guidance', 'Relevant offers and limits that avoid overexposure.'],
        ]),
        type('shopping-ads', 'Shopping Ads', 'Product ads that show images, prices and store details for shoppers ready to compare and buy.', [
          ['Product feed guidance', 'Titles, descriptions, images and category checks.'],
          ['Campaign structure plan', 'Grouping products so budget follows your priorities.'],
        ]),
        type('video-search-advertising', 'Video Search Advertising', 'Video ads that appear alongside search and browsing contexts to explain a product or offer.', [
          ['Video ad concept and script', 'Hook, message and call to action written for paid placement.'],
          ['Audience and format plan', 'Placement, length and targeting recommendations.'],
        ]),
      ]),
      category('local-mobile-voice', 'Local, mobile and voice', 'Paid search shaped by where and how people search, including spoken questions on phones and smart speakers.', [
        type('local-search-marketing', 'Local Search Marketing', 'Ads that reach people searching for nearby services and locations.', [
          ['Location targeting plan', 'Service areas, radius and location-specific campaigns.'],
          ['Local ad copy and page guidance', 'Messages and landing pages that match local searches.'],
        ]),
        type('mobile-search-marketing', 'Mobile Search Marketing', 'Search campaigns tuned for people on phones, where speed and a clear next step matter.', [
          ['Mobile ad and page review', 'Checks for speed, tap targets and quick actions.'],
          ['Call and message paths', 'Clear routes to call, WhatsApp or complete a short form.'],
        ]),
        type('geo-targeted-advertising', 'Geo-Targeted Advertising', 'Ads shown only to defined cities, regions or service areas, so budget reaches the places you actually serve.', [
          ['Area priority map', 'Locations ranked by opportunity and budget.'],
          ['Geo campaign setup plan', 'Location groups, exclusions and local offers.'],
        ]),
        type('voice-search-marketing', 'Voice Search Marketing', 'Preparing for spoken searches that ask a full question instead of typing a short keyword.', [
          ['Question keyword research', 'Natural-language queries worth answering.'],
          ['Answer-friendly content plan', 'Concise answers on pages and listings.'],
        ]),
        type('voice-search-advertising', 'Voice Search Advertising', 'Paid placements that put your business in front of people who use voice assistants and smart speakers to find a service or product nearby.', [
          ['Voice assistant listing review', 'Checks how your business appears through common voice queries on phones and smart speakers.'],
          ['Audio creative and placement plan', 'Short spoken messages, location details and sponsored placements worth testing.'],
        ], {
          source: 'brandzy',
          detailSource: 'brandzy',
          referencePage: 'blank-3',
          note: 'Brandzy addition that fills the unlabelled duplicate 09 bubble on the reference SEM chart. It is not a reference label.',
        }),
      ]),
      category('commerce-search', 'Commerce search', 'Paid search for product-led businesses where purchase intent is high.', [
        type('ecommerce-search-marketing', 'E-commerce Search Marketing', 'Search campaigns that send high-intent shoppers to relevant product and category pages.', [
          ['Product and category keyword plan', 'Search terms mapped to the right catalogue pages.'],
          ['Campaign structure and page alignment', 'Budget groups and landing pages that match shopper intent.'],
        ]),
      ]),
    ],
  },
};
