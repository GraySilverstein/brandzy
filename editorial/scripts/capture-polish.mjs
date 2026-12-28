import { chromium } from 'playwright-core';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const mode = process.argv[2] || 'after';
const base = process.argv[3] || 'http://127.0.0.1:4173';
const outDir = path.resolve(process.cwd(), '..', 'docs', 'screenshots', 'polish');
const only = process.argv[4] || '';

const pages = [
  ['home', '/'],
  ['services', '/services'],
  ['seo', '/services/search-engine-optimization'],
  ['voice-type', '/services/search-engine-marketing/voice-search-advertising'],
  ['resources', '/resources'],
  ['our-work', '/our-work'],
  ['about', '/about'],
  ['contact', '/contact'],
  ['article', '/resources/prepare-for-an-seo-audit'],
];

const states = [
  { name: 'nav-link-hover', route: '/', width: 1440, selector: '.nav-desktop .nav-link:nth-of-type(2)', action: 'hover' },
  { name: 'mega-link-hover', route: '/', width: 1440, selector: '#services-dropdown .services-mega__link', action: 'mega-link' },
  { name: 'mega-type-hover', route: '/', width: 1440, selector: '#services-dropdown .services-mega__type-links a', action: 'mega-type' },
  { name: 'mobile-menu-open-390', route: '/', width: 390, selector: '#mobile-menu', action: 'mobile-menu' },
  { name: 'home-hero-cta-hover', route: '/', width: 1440, selector: '.cover__actions .btn', action: 'hover' },
  { name: 'home-index-row-hover', route: '/', width: 1440, selector: '.index-row', action: 'hover' },
  { name: 'home-journal-lead-hover', route: '/', width: 1440, selector: '.journal-lead', action: 'hover' },
  { name: 'home-feature-story-hover', route: '/', width: 1440, selector: '.feature-story', action: 'hover' },
  { name: 'services-filter-hover', route: '/services', width: 1440, selector: '.filter-button:nth-of-type(2)', action: 'hover' },
  { name: 'services-card-hover', route: '/services', width: 1440, selector: '.service-card:nth-of-type(2)', action: 'hover' },
  { name: 'services-card-toggle-hover', route: '/services', width: 1440, selector: '.service-card__toggle', action: 'hover' },
  { name: 'service-category-hover', route: '/services/search-engine-optimization', width: 1440, selector: '.taxonomy-group__trigger', action: 'hover' },
  { name: 'service-entry-hover', route: '/services/search-engine-optimization', width: 1440, selector: '.taxonomy-type:nth-of-type(2)', action: 'hover' },
  { name: 'service-detail-toggle-hover', route: '/services/search-engine-optimization', width: 1440, selector: '.taxonomy-type__trigger', action: 'hover' },
  { name: 'service-type-link-hover', route: '/services/search-engine-optimization', width: 1440, selector: '.taxonomy-type__link', action: 'hover' },
  { name: 'service-related-card-hover', route: '/services/search-engine-optimization', width: 1440, selector: '.related-card', action: 'hover' },
  { name: 'service-cta-hover', route: '/services/search-engine-optimization', width: 1440, selector: '.service-hero__actions .btn', action: 'hover' },
  { name: 'resources-card-hover', route: '/resources', width: 1440, selector: '.journal-card:nth-of-type(2)', action: 'hover' },
  { name: 'type-context-hover', route: '/services/search-engine-marketing/voice-search-advertising', width: 1440, selector: '.type-context__links a', action: 'hover' },
  { name: 'type-offering-hover', route: '/services/search-engine-marketing/voice-search-advertising', width: 1440, selector: '.offering-list li', action: 'hover' },
  { name: 'contact-submit-hover', route: '/contact', width: 1440, selector: '#contact-form button[type="submit"]', action: 'hover' },
  { name: 'footer-link-hover', route: '/', width: 1440, selector: '.footer__column a', action: 'hover' },
  { name: 'footer-social-hover', route: '/', width: 1440, selector: '.footer__contact .contact-grid__link', action: 'hover' },
  { name: 'focus-nav-link', route: '/', width: 1440, selector: '.nav-desktop .nav-link:nth-of-type(2)', action: 'focus' },
  { name: 'focus-service-toggle', route: '/services/search-engine-optimization', width: 1440, selector: '.taxonomy-type__trigger', action: 'focus' },
  { name: 'focus-services-card', route: '/services', width: 1440, selector: '.section--paper .service-card .service-card__toggle', action: 'focus' },
];

async function settle(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(async () => {
    const step = Math.max(400, window.innerHeight * 0.8);
    for (let y = 0; y <= document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 55));
    }
    window.scrollTo(0, 0);
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
}

async function shot(page, name) {
  const file = path.join(outDir, `${mode}-${name}.jpg`);
  await page.screenshot({ path: file, type: 'jpeg', quality: 72 });
  console.log('saved', path.basename(file));
}

await fs.mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: EDGE, headless: true });

// Baseline page screenshots at desktop and mobile.
if (!only) for (const [name, route] of pages) {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 900 },
      deviceScaleFactor: 1,
      reducedMotion: 'no-preference',
    });
    const page = await context.newPage();
    await page.goto(base + route, { waitUntil: 'networkidle', timeout: 45000 });
    await settle(page);
    await shot(page, `${name}-${width}`);
    await context.close();
  }
}

// Interaction state screenshots.
for (const spec of states) {
  if (only && !spec.name.includes(only)) continue;
  const context = await browser.newContext({
    viewport: { width: spec.width, height: spec.width === 390 ? 844 : 900 },
    deviceScaleFactor: 1,
    reducedMotion: 'no-preference',
  });
  const page = await context.newPage();
  await page.goto(base + spec.route, { waitUntil: 'networkidle', timeout: 45000 });
  await settle(page);
  try {
    if (spec.action === 'mega-link') {
      await page.locator('.nav-services__trigger').click();
      await page.waitForSelector('#services-dropdown');
      await page.locator(spec.selector).first().hover({ force: true });
    } else if (spec.action === 'mega-type') {
      await page.locator('.nav-services__trigger').click();
      await page.waitForSelector('#services-dropdown');
      await page.locator('.services-mega__toggle').first().click();
      await page.waitForSelector('.services-mega__types');
      await page.locator(spec.selector).first().hover({ force: true });
    } else if (spec.action === 'mobile-menu') {
      await page.locator('.menu-toggle').click();
      await page.waitForSelector('#mobile-menu');
    } else if (spec.action === 'hover') {
      const target = page.locator(spec.selector).first();
      await target.scrollIntoViewIfNeeded();
      await page.waitForTimeout(180);
      await page.mouse.move(2, 2);
      await target.hover({ force: true });
    } else if (spec.action === 'focus') {
      const target = page.locator(spec.selector).first();
      await target.scrollIntoViewIfNeeded();
      await page.waitForTimeout(180);
      await page.mouse.move(2, 2);
      await target.focus();
    }
    await page.waitForTimeout(360);
    await shot(page, `${spec.name}-${spec.width}`);
  } catch (error) {
    console.log('failed', spec.name, String(error).slice(0, 140));
  }
  await context.close();
}

await browser.close();
console.log('done');
