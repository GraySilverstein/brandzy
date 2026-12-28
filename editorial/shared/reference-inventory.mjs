/**
 * Brandzy — reference website extraction inventory.
 *
 * Source: https://nikhithareddygurra.wixsite.com/tailored-marketing-1
 * Re-audited on 28 December 2026 from the rendered pages and the original
 * infographic charts. The reference publishes its service detail in one
 * chart on each of six service pages. Three service pages are empty, and four
 * Brandzy services have no reference page.
 *
 * This file is the comparison baseline for the automated coverage tests in
 * tests/services.test.mjs. Change it only when the reference changes.
 */

export const REFERENCE_SITE = 'https://nikhithareddygurra.wixsite.com/tailored-marketing-1';

export const REFERENCE_OVERVIEW_CARDS = [
  { name: 'Search Engine Optimization', description: 'Elevate your rankings and drive organic traffic with proven SEO strategies.', page: 'blank-4' },
  { name: 'Affiliate Marketing', description: 'Scale your reach through strategic partnerships and affiliate networks.', page: 'blank-7' },
  { name: 'Social Media Marketing', description: 'Build community and drive engagement across all social platforms.', page: 'blank-10' },
  { name: 'Video Marketing', description: 'Capture attention with high-impact video content that tells your story.', page: 'blank-8' },
  { name: 'Analytics and Reporting', description: 'Gain deep insights into your performance with detailed analytics and reporting.', page: 'blank-5' },
  { name: 'Content Marketing', description: "Tell your brand's story with compelling content that engages and converts.", page: 'blank-9' },
  { name: 'Email Marketing', description: 'Nurture leads and drive sales with personalized email campaigns.', page: 'blank-6' },
  { name: 'Search Engine Marketing', description: 'Drive immediate results with targeted search engine advertising.', page: 'blank-3' },
];

/**
 * Every service heading on the reference and what is listed under it.
 * `groups[].items` are the extracted entries. `kind: 'platforms'` marks the
 * "PLATFORMS WE HANDLE" strip on the Social Media Marketing chart.
 */
export const REFERENCE_SERVICES = [
  {
    key: 'seo',
    serviceId: 'seo',
    page: 'blank-4',
    heading: 'Specialized SEO Services',
    shape: '19 numbered or labelled cards on one chart',
    groups: [
      {
        label: 'Specialized SEO Services chart',
        items: [
          { number: '1', name: 'On-Page SEO' },
          { number: '2', name: 'Off-Page SEO' },
          { number: '3', name: 'Technical SEO' },
          { number: '4', name: 'Local SEO' },
          { number: '5', name: 'Ecommerce SEO' },
          { number: null, name: 'Enterprise SEO' },
          { number: '7', name: 'AI SEO' },
          { number: '8', name: 'Agentic AI SEO' },
          { number: '9', name: 'LLM Optimization (Large Language Model SEO)' },
          { number: '10', name: 'Link Building SEO' },
          { number: '11', name: 'Hyperlocal SEO / Hyperlocal Marketing' },
          { number: '12', name: 'Multilingual SEO' },
          { number: '13', name: 'JavaScript SEO' },
          { number: null, name: 'SEO Audit' },
          { number: null, name: 'Google Penalty Recovery SEO' },
          { number: '16', name: 'Mobile SEO' },
          { number: '17', name: 'Content SEO' },
          { number: '18', name: 'Video SEO' },
          { number: '19', name: 'Image SEO' },
        ],
      },
    ],
    anomalies: ['Printed numbers 6, 14 and 15 do not appear; the three unnumbered cards are labelled Enterprise SEO, SEO Audit and Google Penalty Recovery SEO.'],
  },
  {
    key: 'analytics-reporting',
    serviceId: 'analytics-reporting',
    page: 'blank-5',
    heading: 'Analytics Services',
    shape: '16 numbered items on one chart',
    groups: [
      {
        label: 'Analytics Services chart',
        page: 'blank-5',
        items: [
          { number: '1', name: 'Website Analytics' },
          { number: '2', name: 'SEO Analytics' },
          { number: '3', name: 'Social Media Analytics' },
          { number: '4', name: 'PPC / Paid Ads Analytics' },
          { number: '5', name: 'Conversion Rate Analytics' },
          { number: '6', name: 'Email Marketing Analytics' },
          { number: '7', name: 'Content Performance Analytics' },
          { number: '8', name: 'E-commerce Analytics' },
          { number: '9', name: 'Customer Behavior Analytics' },
          { number: '10', name: 'Competitor Analytics' },
          { number: '11', name: 'ROI & Revenue Analytics' },
          { number: '12', name: 'Mobile Analytics' },
          { number: '13', name: 'Real-Time Analytics' },
          { number: '14', name: 'Audience & Demographic Analytics' },
          { number: '15', name: 'Marketing Funnel Analytics' },
          { number: '16', name: 'Predictive Analytics' },
        ],
      },
      {
        label: 'Reporting Services chart',
        page: 'blank-11',
        items: [
          { number: '1', name: 'Website Traffic Reporting' },
          { number: '2', name: 'SEO Performance Reporting' },
          { number: '3', name: 'PPC Advertising Reporting' },
          { number: '4', name: 'Social Media Performance Reporting' },
          { number: '5', name: 'Content Marketing Reporting' },
          { number: '6', name: 'Email Marketing Reporting' },
          { number: '7', name: 'Lead Generation Reporting' },
          { number: '8', name: 'Conversion Rate Reporting' },
          { number: '9', name: 'Google Ads Reporting' },
          { number: '10', name: 'Social Media Ads Reporting' },
          { number: '11', name: 'ROI (Return on Investment) Reporting' },
          { number: '12', name: 'Competitor Analysis Reporting' },
          { number: '13', name: 'Brand Awareness Reporting' },
          { number: '14', name: 'E-commerce Performance Reporting' },
          { number: '15', name: 'Campaign Performance Reporting' },
          { number: '16', name: 'Customer Engagement Reporting' },
          { number: '17', name: 'Local SEO Reporting' },
          { number: '18', name: 'Marketing Funnel Reporting' },
          { number: '20', name: 'Monthly/Weekly Performance Reporting' },
        ],
      },
    ],
    anomalies: ['On the Reporting Services chart, number 19 has no printed number or label. No name is invented for that gap.'],
  },
  {
    key: 'content-marketing',
    serviceId: 'content-marketing',
    page: 'blank-9',
    heading: 'Content Marketing Services',
    shape: '15 numbered items on one chart',
    groups: [
      {
        label: 'Content Marketing Services chart',
        items: [
          { number: '01', name: 'Blog Content' },
          { number: '02', name: 'Social Media Content' },
          { number: '03', name: 'Video Content Marketing' },
          { number: '04', name: 'Email Marketing Content' },
          { number: '05', name: 'Infographics' },
          { number: '06', name: 'SEO Content' },
          { number: '07', name: 'Podcast Content' },
          { number: '08', name: 'E-books & Guides' },
          { number: '09', name: 'Case Studies' },
          { number: '10', name: 'User-Generated Content (UGC)' },
          { number: '11', name: 'Webinars & Live Sessions' },
          { number: '12', name: 'Interactive Content' },
          { number: '13', name: 'Memes & Trend-Based Content' },
          { number: '14', name: 'Whitepapers & Research Reports' },
          { number: '15', name: 'Landing Page Content' },
        ],
      },
    ],
    anomalies: [],
  },
  {
    key: 'social-media-marketing',
    serviceId: 'social-media-marketing',
    page: 'blank-10',
    heading: 'Social Media Marketing Services',
    shape: '15 numbered items plus an 8-platform "PLATFORMS WE HANDLE" strip on one chart',
    groups: [
      {
        label: 'Social Media Marketing Services chart',
        items: [
          { number: '1', name: 'Social Media Strategy' },
          { number: '2', name: 'Social Media Management' },
          { number: '3', name: 'Content Creation & Marketing' },
          { number: '4', name: 'Paid Social Media Advertising' },
          { number: '5', name: 'Influencer Marketing', mappedServiceId: 'influencer-marketing' },
          { number: '6', name: 'Brand Awareness Campaigns' },
          { number: '7', name: 'Lead Generation Marketing' },
          { number: '8', name: 'Social Media SEO' },
          { number: '9', name: 'Video Marketing', mappedServiceId: 'video-marketing' },
          { number: '10', name: 'Community Management' },
          { number: '11', name: 'Analytics & Performance Tracking' },
          { number: '12', name: 'Reputation Management' },
          { number: '13', name: 'E-commerce Social Media Marketing' },
          { number: '14', name: 'Local Business Social Media Marketing' },
          { number: '15', name: 'Personal Branding' },
        ],
      },
      {
        label: 'PLATFORMS WE HANDLE',
        kind: 'platforms',
        items: [
          { number: null, name: 'Facebook' },
          { number: null, name: 'Instagram' },
          { number: null, name: 'LinkedIn' },
          { number: null, name: 'YouTube' },
          { number: null, name: 'X (Twitter)' },
          { number: null, name: 'Pinterest' },
          { number: null, name: 'Snapchat' },
          { number: null, name: 'WhatsApp' },
        ],
      },
    ],
    anomalies: [],
    notes: [
      'Influencer Marketing (item 5) and Video Marketing (item 9) are listed on the reference chart under Social Media Marketing. Brandzy keeps them as dedicated primary services 12 and 09 and lists them under Social Media Marketing as mapped links, so every reference name appears under its reference parent without duplicate type pages.',
    ],
  },
  {
    key: 'search-engine-marketing',
    serviceId: 'search-engine-marketing',
    page: 'blank-3',
    heading: 'Search Engine Marketing Services',
    shape: '15 bubbles on one chart: 14 labelled names; number 11 is absent and one unlabelled bubble repeats number 09',
    groups: [
      {
        label: 'Search Engine Marketing Services chart',
        items: [
          { number: '01', name: 'Pay-Per-Click (PPC) Advertising' },
          { number: '02', name: 'Search Ads' },
          { number: '03', name: 'Display Advertising' },
          { number: '04', name: 'Remarketing / Retargeting Ads' },
          { number: '05', name: 'Shopping Ads' },
          { number: '06', name: 'Local Search Marketing' },
          { number: '07', name: 'Mobile Search Marketing' },
          { number: '08', name: 'Video Search Advertising' },
          { number: '09', name: 'Voice Search Marketing' },
          { number: '10', name: 'Non-Branded Search Campaigns' },
          { number: '12', name: 'Geo-Targeted Advertising' },
          { number: '13', name: 'Competitor Keyword Advertising' },
          { number: '14', name: 'Performance-Based SEM' },
          { number: '15', name: 'E-commerce Search Marketing' },
        ],
      },
    ],
    unlabelledBubbles: [{ number: '09', description: 'A second microphone bubble repeats 09 and has no text label.' }],
    missingNumbers: ['11'],
    anomalies: [
      'The chart shows 15 bubbles but only 14 carry a label. Number 11 is missing, and a second bubble numbered 09 repeats the microphone icon with no label.',
      'Brandzy implements all 14 labelled names under Search Engine Marketing (11). One additional Brandzy-authored type, "Voice Search Advertising", completes the 15th slot and is marked as a Brandzy addition, not a reference label.',
    ],
  },
];

/**
 * Reference pages that exist but publish no service content.
 * Every Brandzy type under these services is Brandzy-authored.
 */
export const REFERENCE_EMPTY_PAGES = [
  { page: 'blank-6', name: 'Email Marketing', serviceId: 'email-marketing', finding: 'Page exists with no heading, no chart and no service list.' },
  { page: 'blank-7', name: 'Affiliate Marketing', serviceId: 'affiliate-marketing', finding: 'Page exists with no heading, no chart and no service list.' },
  { page: 'blank-8', name: 'Video Marketing', serviceId: 'video-marketing', finding: 'Page exists with no heading, no chart and no service list. The name appears as a Social Media Marketing chart item (mapped to service 09).' },
];

/** Brandzy services with no dedicated reference page or list. */
export const REFERENCE_MISSING_SERVICES = [
  { serviceId: 'branding-creative-design', name: 'Branding and Creative Design', finding: 'No reference page. All Brandzy types are Brandzy-authored.' },
  { serviceId: 'website-design-development', name: 'Website Design and Development', finding: 'No reference page. All Brandzy types are Brandzy-authored.' },
  { serviceId: 'performance-marketing', name: 'Performance Marketing', finding: 'No reference page or list. All Brandzy types are Brandzy-authored; reference SEM items now live under Search Engine Marketing.' },
  { serviceId: 'influencer-marketing', name: 'Influencer Marketing', finding: 'No dedicated reference service. The name appears as a Social Media Marketing chart item (mapped to service 12); Brandzy types are Brandzy-authored.' },
];
