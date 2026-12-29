import { chromium } from 'playwright-core';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base = process.argv[2] || 'http://127.0.0.1:4173';
const label = process.argv[3] || 'after';
const outDir = path.resolve(process.cwd(), '..', 'docs', 'screenshots', 'taxonomy');

const openMegaMenu = async (page) => {
  await page.locator('.nav-services__trigger').click();
  await page.waitForSelector('#services-dropdown');
  await page.locator('#services-dropdown .services-mega__toggle').first().click();
  await page.waitForSelector('#mega-types-seo');
  await page.waitForTimeout(350);
};

const openDrawer = async (page) => {
  await page.locator('.menu-toggle').click();
  await page.waitForSelector('#mobile-menu');
  await page.locator('#mobile-menu .mobile-drawer__service-toggle').first().click();
  await page.waitForSelector('#mobile-types-seo');
  await page.waitForTimeout(350);
};

const expandFirstCard = async (page) => {
  await page.locator('.service-card .service-card__toggle').first().click();
  await page.waitForSelector('.service-card__taxonomy');
  await page.waitForTimeout(350);
};

const openSemDisplay = async (page) => {
  await page.locator('.taxonomy-group__trigger').nth(1).click();
  await page.waitForSelector('#category-panel-display-and-retargeting');
  await page.waitForTimeout(350);
};

const openSemVoice = async (page) => {
  await page.locator('.taxonomy-group__trigger').nth(2).click();
  await page.waitForSelector('#category-panel-local-mobile-voice');
  await page.locator('#category-panel-local-mobile-voice .taxonomy-type__trigger').last().click();
  await page.waitForSelector('#type-panel-voice-search-advertising');
  await page.waitForTimeout(350);
};

const openSocialPlatforms = async (page) => {
  await page.locator('.taxonomy-group').filter({ hasText: 'Platforms we handle' }).locator('.taxonomy-group__trigger').click();
  await page.waitForSelector('#category-panel-platforms-we-handle');
  await page.waitForTimeout(350);
};

const targets = [
  { name: 'home-390', path: '/', width: 390, height: 844, fullPage: false },
  { name: 'home-768', path: '/', width: 768, height: 1024, fullPage: false },
  { name: 'home-1024', path: '/', width: 1024, height: 768, fullPage: false },
  { name: 'home-1440', path: '/', width: 1440, height: 900, fullPage: false },
  { name: 'home-1920', path: '/', width: 1920, height: 1080, fullPage: false },
  { name: 'services-390', path: '/services', width: 390, height: 844, fullPage: false },
  { name: 'services-768', path: '/services', width: 768, height: 1024, fullPage: false },
  { name: 'services-1024', path: '/services', width: 1024, height: 768, fullPage: false },
  { name: 'services-1440', path: '/services', width: 1440, height: 900, fullPage: false },
  { name: 'services-1440-full', path: '/services', width: 1440, height: 900, fullPage: true },
  { name: 'services-expanded-1440', path: '/services', width: 1440, height: 900, fullPage: false, action: expandFirstCard },
  { name: 'seo-1440', path: '/services/search-engine-optimization', width: 1440, height: 900, fullPage: false },
  { name: 'seo-390', path: '/services/search-engine-optimization', width: 390, height: 844, fullPage: false },
  { name: 'seo-types-1440', path: '/services/search-engine-optimization', width: 1440, height: 900, fullPage: false, scrollTo: '#service-types-title' },
  { name: 'type-1440', path: '/services/search-engine-optimization/seo-audit', width: 1440, height: 900, fullPage: false },
  { name: 'type-390', path: '/services/search-engine-optimization/seo-audit', width: 390, height: 844, fullPage: false },
  { name: 'megamenu-1440', path: '/', width: 1440, height: 900, fullPage: false, action: openMegaMenu },
  { name: 'drawer-390', path: '/', width: 390, height: 844, fullPage: false, action: openDrawer },
  { name: 'contact-1440', path: '/contact', width: 1440, height: 900, fullPage: false },
  { name: 'hierarchy-sem-display-1440', path: '/services/search-engine-marketing', width: 1440, height: 900, fullPage: false, action: openSemDisplay, scrollTo: '#category-panel-display-and-retargeting' },
  { name: 'hierarchy-sem-voice-1440', path: '/services/search-engine-marketing', width: 1440, height: 900, fullPage: false, action: openSemVoice, scrollTo: '#type-panel-voice-search-advertising' },
  { name: 'hierarchy-social-platforms-1440', path: '/services/social-media-marketing', width: 1440, height: 900, fullPage: false, action: openSocialPlatforms, scrollTo: '#category-panel-platforms-we-handle' },
  { name: 'hierarchy-social-mappings-1440', path: '/services/social-media-marketing', width: 1440, height: 900, fullPage: false, action: openSocialPlatforms, scrollTo: '.taxonomy-mappings' },
  { name: 'hierarchy-voice-type-1440', path: '/services/search-engine-marketing/voice-search-advertising', width: 1440, height: 900, fullPage: false },
  { name: 'hierarchy-voice-type-390', path: '/services/search-engine-marketing/voice-search-advertising', width: 390, height: 844, fullPage: false },
];

await fs.mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: EDGE, headless: true });
for (const target of targets) {
  const context = await browser.newContext({
    viewport: { width: target.width, height: target.height },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  await page.goto(base + target.path, { waitUntil: 'networkidle', timeout: 45000 });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(async () => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((resolve) => setTimeout(resolve, 500));
    window.scrollTo(0, 0);
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  if (target.action) await target.action(page);
  if (target.scrollTo) {
    await page.locator(target.scrollTo).scrollIntoViewIfNeeded();
    await page.waitForTimeout(450);
  }
  const file = path.join(outDir, `${label}-${target.name}.jpg`);
  await page.screenshot({ path: file, fullPage: target.fullPage, type: 'jpeg', quality: 72 });
  console.log('saved', file);
  await context.close();
}
await browser.close();
