/**
 * Brandzy-defined service taxonomy.
 *
 * The reference site has no chart on its Branding, Website Design,
 * Affiliate Marketing, Video Marketing or Email Marketing pages, and it does
 * not list Branding, Website Design, Performance Marketing or Influencer
 * Marketing as services. These hierarchies are written by Brandzy from the
 * existing approved service descriptions, deliverables and limitations, so
 * every primary service has the same depth without inventing reference facts.
 *
 * Performance Marketing (07) is fully Brandzy-defined: the reference has no
 * Performance Marketing page, and all reference Search Engine Marketing items
 * now live under Search Engine Marketing (11).
 *
 * Each type inherits the availability of its parent service. Every type in
 * this file is marked source: 'brandzy' by service-taxonomy.mjs.
 */
import { category, type } from './taxonomy-builders.mjs';

export const BRANDZY_TAXONOMY = {
  'branding-creative-design': {
    basis: 'brandzy',
    referencePages: [],
    categories: [
      category('strategy-and-identity', 'Strategy and identity', 'The thinking and core design system that make a brand recognisable.', [
        type('brand-discovery-positioning', 'Brand Discovery & Positioning', 'A guided workshop and summary that defines who you serve, what you offer and why you are different.', [
          ['Discovery workshop', 'Structured session on audience, market, strengths and ambitions.'],
          ['Positioning summary', 'A clear written statement of positioning, personality and creative direction.'],
        ]),
        type('logo-and-identity', 'Logo & Visual Identity', 'Refining an existing logo or creating a new identity direction, with clear rules for everyday use.', [
          ['Logo refinement or new direction', 'Concepts or refinements with practical lock-ups and clear space rules.'],
          ['Identity usage rules', 'Guidance on correct sizes, backgrounds and minimum clear space.'],
        ]),
        type('colour-and-typography', 'Colour & Typography System', 'A defined palette and type hierarchy that keeps every touchpoint consistent and readable.', [
          ['Colour palette specification', 'Primary and supporting colours with accessible text pairings.'],
          ['Typography scale', 'Typeface choices, sizes and spacing for headings, body and labels.'],
        ]),
        type('brand-guidelines', 'Brand Guidelines', 'A practical PDF that helps staff and agencies use the brand correctly without guessing.', [
          ['Brand rulebook', 'Logo, colour, typography, tone of voice and example applications.'],
          ['Usage walkthrough', 'A short handover session so your team can apply the rules.'],
        ]),
      ]),
      category('creative-system', 'Creative system', 'Ready-to-use templates and assets that carry the identity into daily communication.', [
        type('social-media-templates', 'Social Media Templates', 'Editable post and story layouts that keep your social content consistent and quick to produce.', [
          ['Template set', 'Reusable layouts for announcements, quotes, offers and stories.'],
          ['Editing guide', 'Notes on text limits, image crops and safe areas.'],
        ]),
        type('presentation-design', 'Presentation Design', 'Slide layouts and visual style for pitches, reports and internal presentations.', [
          ['Slide master and layouts', 'Title, section, content and data slide templates.'],
          ['Visual asset pack', 'Charts, icons and imagery guidance that fit the brand.'],
        ]),
        type('stationery-and-print', 'Stationery & Print Collateral', 'Consistent printed items such as business cards, letterheads and leaflets.', [
          ['Core stationery suite', 'Business card, letterhead and envelope layouts.'],
          ['Print-ready specifications', 'Sizes, bleed, colour and file guidance for your printer.'],
        ]),
      ]),
      category('campaign-creative', 'Campaign creative', 'Creative direction and assets for specific campaigns and products.', [
        type('campaign-art-direction', 'Campaign Art Direction', 'A clear visual direction for a launch or seasonal campaign across channels.', [
          ['Mood board and direction', 'Image style, colour use, typography and layout examples.'],
          ['Campaign asset brief', 'List of required formats and creative rules for production.'],
        ]),
        type('packaging-and-merchandise', 'Packaging & Merchandise', 'Brand design applied to product packaging, labels and branded merchandise.', [
          ['Packaging or label concepts', 'Design directions that fit the product and shelf context.'],
          ['Production artwork guidance', 'Practical notes for print suppliers and materials.'],
        ]),
        type('brand-messaging-toolkit', 'Brand Messaging Toolkit', 'The words that support your identity, so copy stays clear and consistent everywhere.', [
          ['Tone of voice guide', 'Voice principles, do and do-not examples.'],
          ['Message library', 'Short and long descriptions of the business for repeated use.'],
        ]),
      ]),
    ],
  },

  'website-design-development': {
    basis: 'brandzy',
    referencePages: [],
    categories: [
      category('plan-and-design', 'Plan and design', 'The structure and visual design that make your website clear to visitors.', [
        type('website-strategy', 'Website Strategy & Sitemap', 'A page-by-page plan tied to your goals, customers and the actions you want visitors to take.', [
          ['Sitemap and page goals', 'A map of every page with its purpose and primary action.'],
          ['Content and feature requirements', 'What each page needs to explain, prove and enable.'],
        ]),
        type('ux-information-architecture', 'UX & Information Architecture', 'The navigation, journeys and grouping of content that help people find what they need quickly.', [
          ['User journey map', 'Key paths from first visit to enquiry or purchase.'],
          ['Navigation and content grouping', 'Menu structure, page hierarchy and cross-links.'],
        ]),
        type('responsive-web-design', 'Responsive Web Design', 'Designs prepared for desktop, tablet and mobile so every screen feels deliberate.', [
          ['Key-page designs', 'Homepage, service, about and contact layouts at multiple sizes.'],
          ['Component and layout guidance', 'Reusable sections and spacing rules for consistent pages.'],
        ]),
        type('website-redesign', 'Website Redesign', 'A refresh for an outdated or hard-to-use site that keeps the value of existing content and rankings.', [
          ['Current-site review', 'What to keep, improve or retire, with reasons.'],
          ['Migration checklist', 'URL mapping, content transfer and redirect planning.'],
        ]),
      ]),
      category('build-and-content', 'Build and content', 'Turning the design into a working website and focused campaign pages.', [
        type('wix-development', 'Wix Website Development', 'A responsive Wix build with native content management so your team can update it after launch.', [
          ['Wix site build', 'Pages, layouts, responsive behaviour and menus built to the agreed design.'],
          ['Content-management setup', 'Collections and reusable sections for easy updates.'],
        ]),
        type('landing-page-design', 'Landing Page Design', 'A focused single page for a campaign, service or offer with one clear action.', [
          ['Landing page layout and copy structure', 'Sections, proof points and a single call to action.'],
          ['Form and tracking setup guidance', 'Enquiry form placement and conversion tracking basics.'],
        ]),
        type('ecommerce-website-design', 'E-commerce Website Design', 'Online store design that makes products easy to browse, understand and buy.', [
          ['Store structure and product page design', 'Category, product, cart and checkout layouts.'],
          ['Product content guidance', 'Image, description and pricing presentation standards.'],
        ]),
      ]),
      category('quality-and-handover', 'Quality and handover', 'Checks and guidance that keep the site usable, findable and easy to manage.', [
        type('accessibility-seo-foundations', 'Accessibility & On-Page SEO Foundations', 'A practical checklist built into the site for keyboard access, readability and search basics.', [
          ['Accessibility checklist', 'Contrast, labels, focus states, alt text and keyboard checks.'],
          ['On-page SEO basics', 'Titles, descriptions, headings, sitemap and robots setup.'],
        ]),
        type('cms-editor-handover', 'CMS Setup & Editor Handover', 'An editing setup and walkthrough so your team can update content with confidence.', [
          ['Editor walkthrough', 'A guided session and short guide for everyday updates.'],
          ['Pre-launch checks', 'Forms, links, devices, page speed and tracking verified before launch.'],
        ]),
      ]),
    ],
  },

  'performance-marketing': {
    basis: 'brandzy',
    referencePages: [],
    relatedServiceNote:
      'Search ads, display, retargeting, shopping and other reference SEM items sit in Search Engine Marketing (11). Performance Marketing covers Brandzy planning, measurement and optimisation for paid channels.',
    categories: [
      category('paid-media', 'Paid media planning', 'Deciding which paid channels to use, who to reach and how the budget is shared.', [
        type('paid-media-strategy-channel-mix', 'Paid Media Strategy & Channel Mix', 'A clear plan for which paid channels to use, what each should achieve and how the budget is shared across search, social and display.', [
          ['Channel mix recommendation', 'Which paid channels fit your goals, audience and budget, with reasons.'],
          ['Objectives and success metrics', 'Plain definitions of the leads, sales and cost targets that mark success.'],
        ]),
        type('audience-research-targeting', 'Audience Research & Targeting', 'Defines the audiences worth paying to reach and how to group them for clear testing and reporting.', [
          ['Audience map', 'Customer groups, needs and where they spend time online.'],
          ['Targeting setup notes', 'Audience segments, exclusions and priority order for campaigns.'],
        ]),
        type('campaign-structure-budget-split', 'Campaign Structure & Budget Split', 'Organises campaigns and budgets so spend follows your priorities and results are easy to compare.', [
          ['Campaign structure plan', 'How to group campaigns, ad groups and channels for clean reading.'],
          ['Budget split and review rhythm', 'Recommended allocation with a simple schedule for adjusting it.'],
        ]),
      ]),
      category('measurement-and-testing', 'Measurement and testing', 'The tracking and experiments that show which paid activity produces real outcomes.', [
        type('unit-economics-target-setting', 'Unit Economics & Target Setting', 'Sets realistic cost and return targets from your prices, margins and sales data before campaigns go live.', [
          ['Unit economics review', 'Check of order value, margin, conversion data and what you can afford to spend.'],
          ['Target range sheet', 'Plain target ranges for cost per lead or sale, with assumptions stated.'],
        ]),
        type('conversion-tracking-attribution', 'Conversion Tracking & Attribution', 'Set up and review the conversion data that tells you which campaigns create leads or sales.', [
          ['Conversion event review', 'Check that form submits, calls and purchases are recorded correctly.'],
          ['Attribution notes', 'A clear view of how credit is assigned across campaigns.'],
        ]),
        type('landing-page-offer-testing', 'Landing Page & Offer Testing', 'Test the page and offer behind your ads so clicks have the best chance to convert.', [
          ['Landing page alignment review', 'Check the page matches the promise in the ad.'],
          ['Offer and call-to-action test plan', 'Simple changes to test and how to measure them.'],
        ]),
        type('creative-testing', 'Creative & Audience Testing', 'Structured experiments with ad copy, creative and audiences instead of constant guesswork.', [
          ['Test roadmap', 'Which elements to test, in what order and against what baseline.'],
          ['Result readout', 'What the test showed, with confidence limits stated.'],
        ]),
      ]),
      category('optimisation', 'Optimisation', 'Ongoing decisions about budget, bids and campaign structure.', [
        type('budget-bid-planning', 'Budget & Bid Planning', 'A practical plan for how much to spend, where to spend it and how to adjust as results arrive.', [
          ['Budget split by channel', 'Recommended allocation with assumptions documented.'],
          ['Review and adjustment rhythm', 'A schedule for checking results and changing bids or budgets.'],
        ]),
        type('performance-review-next-steps', 'Performance Review & Next-Step Plan', 'A monthly review that turns campaign data into a short list of decisions on budget, creative and audiences.', [
          ['Monthly performance review', 'A plain summary of what spent, what converted and what changed.'],
          ['Next-step plan', 'A small set of prioritised actions and tests for the next period.'],
        ]),
      ]),
    ],
  },

  'affiliate-marketing': {
    basis: 'brandzy',
    referencePages: [],
    categories: [
      category('programme-setup', 'Programme setup', 'The rules and structure that make a partner programme clear and fair.', [
        type('affiliate-programme-design', 'Affiliate Programme Design', 'A considered structure for partners who recommend your products or services for an agreed commission.', [
          ['Programme structure plan', 'Goals, partner types, promotion rules and programme outline.'],
          ['Journey and funnel map', 'Where partners fit in your customer journey and how referrals are tracked.'],
        ]),
        type('commission-policy-terms', 'Commission Policy & Terms', 'Clear commission rates, payment terms and programme rules that protect both sides.', [
          ['Commission policy outline', 'Rates, qualifying actions and payment timing.'],
          ['Terms and conditions outline', 'Partner eligibility, conduct rules and termination terms for legal review.'],
        ]),
      ]),
      category('partner-growth', 'Partner growth', 'Finding, onboarding and equipping partners to represent your brand well.', [
        type('partner-recruitment-onboarding', 'Partner Recruitment & Onboarding', 'A repeatable process for inviting, reviewing and welcoming suitable partners.', [
          ['Application review checklist', 'Criteria and steps for accepting partners.'],
          ['Onboarding pack and walkthrough', 'Programme guide, tracking link setup and first steps.'],
        ]),
        type('partner-creative-disclosure-kit', 'Partner Creative & Disclosure Kit', 'Banners, copy and clear disclosure rules so partners promote your brand accurately.', [
          ['Creative asset kit', 'Ready-to-use links, images and messaging examples.'],
          ['Disclosure checklist', 'Plain reminders so partners label paid recommendations correctly.'],
        ]),
      ]),
      category('tracking-and-review', 'Tracking and review', 'Measuring referrals and improving the programme once it is live.', [
        type('affiliate-tracking-attribution', 'Affiliate Tracking & Attribution', 'Guidance for tracking links, clicks and qualifying actions in your chosen affiliate platform.', [
          ['Tracking setup guidance', 'Link, coupon and conversion rules matched to your platform.'],
          ['Attribution review', 'Checks that referrals are credited once and reported clearly.'],
        ]),
        type('programme-performance-review', 'Programme Performance Review', 'A regular review of partner activity, referral quality and programme economics.', [
          ['Partner performance report', 'Referrals, conversions and commission by partner.'],
          ['Improvement plan', 'Which partners to support, pause or recruit next.'],
        ]),
      ]),
    ],
  },

  'video-marketing': {
    basis: 'brandzy',
    referencePages: [],
    categories: [
      category('plan-and-script', 'Plan and script', 'Deciding what the videos should say before any production begins.', [
        type('video-strategy-content-pillars', 'Video Strategy & Content Pillars', 'A practical video roadmap tied to your brand, products and campaigns.', [
          ['Content pillars and series plan', 'Repeatable video themes and a publishing rhythm.'],
          ['Channel and format plan', 'Which video lengths and placements suit each goal.'],
        ]),
        type('scripts-hooks-storyboards', 'Scripts, Hooks & Storyboards', 'Clear scripts and visual outlines so production starts with purpose.', [
          ['Script and hook writing', 'Opening lines, spoken copy and calls to action.'],
          ['Shot list and storyboard', 'Scene order, visuals and on-screen text guidance.'],
        ]),
      ]),
      category('production', 'Production', 'Coordinating the filming and editing work that turns plans into finished videos.', [
        type('short-form-video', 'Short-Form & Social Video', 'Brief vertical videos for social feeds and short-form platforms.', [
          ['Concept and format brief', 'Length, aspect ratio, style and publishing platform.'],
          ['Editing and caption guidance', 'Pacing, subtitles and safe areas for mobile viewing.'],
        ]),
        type('brand-product-video', 'Brand & Product Video', 'Longer brand stories and product demonstrations that explain what you offer.', [
          ['Creative treatment', 'Storyline, tone and visual direction for the video.'],
          ['Product or service shot plan', 'What to show and how to demonstrate the key benefits.'],
        ]),
        type('production-editing-coordination', 'Production & Editing Coordination', 'Planning and oversight of filming and editing with approved production partners.', [
          ['Production brief and schedule', 'Equipment, locations, people and timing needs.'],
          ['Edit review checklist', 'Consistent checks for brand, accuracy, captions and formats.'],
        ]),
      ]),
      category('distribution-and-reuse', 'Distribution and reuse', 'Getting finished videos seen and making each asset work harder.', [
        type('video-editing-repurposing', 'Editing & Repurposing', 'Turning one video into several shorter cuts for different channels and campaigns.', [
          ['Multi-format cuts', 'Short clips, square versions and longer edits from one shoot.'],
          ['Asset library organisation', 'Named files, captions and usage notes for easy reuse.'],
        ]),
        type('video-distribution-placement', 'Distribution & Placement Planning', 'A checklist for publishing videos organically and in paid placements.', [
          ['Channel publishing plan', 'Where and when each video appears.'],
          ['Paid placement recommendations', 'Which cuts suit paid promotion and how to test them.'],
        ]),
        type('video-performance-review', 'Video Performance Review', 'Review views, watch time and responses to see which videos and formats work.', [
          ['Video performance summary', 'Views, watch time, engagement and click results by video.'],
          ['Next-format recommendations', 'What to repeat, change or stop based on results.'],
        ]),
      ]),
    ],
  },

  'email-marketing': {
    basis: 'brandzy',
    referencePages: [],
    categories: [
      category('strategy-and-flows', 'Strategy and flows', 'The plan for what subscribers receive and when throughout their relationship with you.', [
        type('email-strategy-lifecycle', 'Email Strategy & Lifecycle Map', 'A clear map of the emails customers should receive at each stage, from first sign-up to repeat purchase.', [
          ['Lifecycle flow map', 'Welcome, browse, purchase and win-back stages.'],
          ['Content and timing plan', 'Which messages to send, when and to whom.'],
        ]),
        type('welcome-onboarding-emails', 'Welcome & Onboarding Emails', 'A friendly first sequence that confirms the sign-up and introduces what you offer.', [
          ['Welcome sequence copy', 'Two to four short messages with a clear next step.'],
          ['Onboarding checklist', 'Setup and approval steps before the first send.'],
        ]),
        type('win-back-retention-emails', 'Win-Back & Retention Emails', 'Messages that reconnect with quiet customers and support repeat business.', [
          ['Win-back sequence plan', 'Timing, offer and message for inactive subscribers.'],
          ['Retention content ideas', 'Useful updates and reminders for existing customers.'],
        ]),
      ]),
      category('campaigns-and-list', 'Campaigns and list', 'Planned messages and clean, consented audience segments.', [
        type('newsletter-campaigns', 'Newsletter Campaigns', 'Regular updates that keep subscribers informed without overwhelming them.', [
          ['Newsletter calendar', 'Themes, send frequency and section structure.'],
          ['Newsletter copy and layout brief', 'Draft messages with a clear purpose and action.'],
        ]),
        type('promotional-campaigns', 'Promotional Campaigns', 'Focused campaign emails for launches, offers and seasonal moments.', [
          ['Campaign message plan', 'Offer, audience, sequence and timing.'],
          ['Promotional email copy', 'Subject lines, body copy and call to action.'],
        ]),
        type('list-segmentation-consent', 'List Segmentation & Consent', 'Organising subscribers by interest or activity and keeping consent records clear.', [
          ['Segment plan', 'Useful audience groups based on behaviour and interests.'],
          ['Consent guidance', 'Sign-up language, preference centre and record-keeping checks.'],
        ]),
      ]),
      category('delivery-and-review', 'Delivery and review', 'Sending setup and measurement that keeps email reliable and useful.', [
        type('deliverability-sending-setup', 'Deliverability & Sending Setup', 'The technical setup that helps your emails reach inboxes and follow the rules.', [
          ['Sending domain checklist', 'Domain, sender name and authentication setup guidance.'],
          ['List hygiene review', 'Bounce handling, unsubscribe links and inactive subscriber checks.'],
        ]),
        type('email-performance-review', 'Email Performance Review', 'A regular review of opens, clicks, unsubscribes and conversions.', [
          ['Campaign performance report', 'Results by campaign and segment with clear comparisons.'],
          ['Improvement recommendations', 'Practical changes for subject lines, timing, content and segments.'],
        ]),
      ]),
    ],
  },

  'influencer-marketing': {
    basis: 'brandzy',
    referencePages: [],
    categories: [
      category('creator-selection', 'Creator selection', 'Finding creators whose audience genuinely trusts them and fits your brand.', [
        type('creator-criteria-audience-fit', 'Creator Criteria & Audience Fit', 'Clear criteria for choosing creators on relevance and audience trust, not follower count alone.', [
          ['Selection criteria checklist', 'Audience, content style, values and engagement checks.'],
          ['Fit and risk review', 'Honest notes on brand alignment and possible concerns.'],
        ]),
        type('creator-shortlist-outreach', 'Creator Shortlist & Outreach', 'A short list of suitable creators with a clear, respectful approach.', [
          ['Creator shortlist template', 'Candidate profiles with audience notes and estimated fit.'],
          ['Outreach message guidance', 'Simple introduction and collaboration outline.'],
        ]),
      ]),
      category('briefs-and-rights', 'Briefs and rights', 'Clear expectations for content, usage and disclosure before anything is published.', [
        type('campaign-briefs', 'Campaign Briefs', 'A focused brief that tells creators what to show, say and avoid.', [
          ['Brief document', 'Product facts, key messages, deliverables and deadlines.'],
          ['Content review points', 'What to check before a creator publishes.'],
        ]),
        type('deliverables-usage-rights', 'Deliverables & Usage Rights', 'Agreed content formats and clear permission for where and how long you can use them.', [
          ['Deliverables list', 'Number of posts, formats, channels and posting dates.'],
          ['Usage rights checklist', 'Permission scope, duration and paid-boost terms.'],
        ]),
        type('disclosure-approval-workflow', 'Disclosure & Approval Workflow', 'A simple approval path so paid partnerships are labelled correctly and on time.', [
          ['Disclosure checklist', 'Correct labels, tags and platform tools for paid partnerships.'],
          ['Approval workflow', 'Who reviews, what they check and when content is cleared.'],
        ]),
      ]),
      category('delivery-and-review', 'Delivery and review', 'Managing the partnership and learning from results.', [
        type('contract-payment-coordination', 'Contract & Payment Coordination', 'Practical coordination of creator contracts, invoices and payment schedules.', [
          ['Contract terms outline', 'Deliverables, timelines, usage and payment terms for legal review.'],
          ['Payment schedule tracker', 'Milestones and invoice status in one simple view.'],
        ]),
        type('post-campaign-review', 'Post-Campaign Review', 'A structured look at what the creator campaign achieved and what to improve.', [
          ['Campaign results summary', 'Reach, engagement, clicks and enquiries where data is available.'],
          ['Next-campaign recommendations', 'Which creators and formats to repeat or change.'],
        ]),
      ]),
    ],
  },
};
