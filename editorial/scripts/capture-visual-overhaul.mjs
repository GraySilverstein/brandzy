import { chromium } from 'playwright-core';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const mode = process.argv[2] || 'after'; // 'before' | 'after' | 'both'
const localBase = process.argv[3] || 'http://127.0.0.1:4173';
const productionBase = 'https://brandzy-owdhuw.freebuff.site';
const outDir = path.resolve(process.cwd(), '..', 'docs', 'screenshots', 'visual');

const pages = {
  home: '/',
  services: '/services',
  seo: '/services/search-engine-optimization',
  sem: '/services/search-engine-marketing',
  'voice-type': '/services/search-engine-marketing/voice-search-advertising',
  about: '/about',
  'our-work': '/our-work',
  resources: '/resources',
  article: '/resources/prepare-for-an-seo-audit',
  contact: '/contact',
};
const beforePages = ['home', 'services', 'seo', 'about', 'our-work', 'resources', 'article', 'contact'];

async function settle(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(async () => {
    const step = Math.max(400, window.innerHeight * 0.8);
    for (let y = 0; y <= document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 90));
    }
    window.scrollTo(0, 0);
    await new Promise((resolve) => setTimeout(resolve, 320));
  });
}

async function shot(page, file, fullPage = false) {
  await page.screenshot({ path: file, fullPage, type: 'jpeg', quality: 70 });
  console.log('saved', path.basename(file));
}

async function captureSet(browser, base, prefix, pageNames, widths) {
  for (const name of pageNames) {
    for (const width of widths) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : width === 768 ? 1024 : width === 1024 ? 768 : width === 1920 ? 1080 : 900 },
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      try {
        await page.goto(base + pages[name], { waitUntil: 'networkidle', timeout: 45000 });
        await settle(page);
        await shot(page, path.join(outDir, `${prefix}-${name}-${width}.jpg`));
        if (prefix === 'after' && width === 1440 && ['home', 'services', 'seo', 'sem', 'voice-type', 'about', 'our-work', 'resources', 'contact'].includes(name)) {
          await shot(page, path.join(outDir, `${prefix}-${name}-1440-full.jpg`), true);
        }
      } catch (error) {
        console.log('failed', prefix, name, width, String(error).slice(0, 120));
      }
      await context.close();
    }
  }
}

async function sectionShot(browser, base, file, route, selector) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(base + route, { waitUntil: 'networkidle', timeout: 45000 });
  await settle(page);
  await page.locator(selector).first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(450);
  await shot(page, path.join(outDir, file));
  await context.close();
}

await fs.mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: EDGE, headless: true });
if (mode === 'before' || mode === 'both') {
  await captureSet(browser, productionBase, 'before', beforePages, [1440, 390]);
}
if (mode === 'after' || mode === 'both') {
  await captureSet(browser, localBase, 'after', Object.keys(pages), [1440, 390]);
  await captureSet(browser, localBase, 'after', ['home', 'sem'], [768, 1024, 1920]);
  await sectionShot(browser, localBase, 'after-home-behind-1440.jpg', '/', '.behind__figure');
  await sectionShot(browser, localBase, 'after-home-journal-1440.jpg', '/', '.journal-home__grid');
  await sectionShot(browser, localBase, 'after-services-catalogue-1440.jpg', '/services', '.services-grid');
  await sectionShot(browser, localBase, 'after-sem-types-1440.jpg', '/services/search-engine-marketing', '#service-types-title');
  await sectionShot(browser, localBase, 'after-about-figure-1440.jpg', '/about', '.about-figure');
  await sectionShot(browser, localBase, 'after-resources-cards-1440.jpg', '/resources', '.journal-grid');
  await sectionShot(browser, localBase, 'after-contact-figure-1440.jpg', '/contact', '.contact-figure');
  await sectionShot(browser, localBase, 'after-article-figure-1440.jpg', '/resources/prepare-for-an-seo-audit', '.article-figure');
}
await browser.close();
