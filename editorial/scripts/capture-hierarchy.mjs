import { chromium } from 'playwright-core';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { SERVICE_REGISTRY } from '../shared/service-registry.mjs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base = process.argv[2] || 'http://127.0.0.1:4173';
const outDir = path.resolve(process.cwd(), '..', 'docs', 'screenshots', 'hierarchy');

async function settle(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(async () => {
    const step = Math.max(400, window.innerHeight * 0.8);
    for (let y = 0; y <= document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 70));
    }
    window.scrollTo(0, 0);
    await new Promise((resolve) => setTimeout(resolve, 250));
  });
}

await fs.mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: EDGE, headless: true });

for (const service of SERVICE_REGISTRY) {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 900 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await page.goto(`${base}${service.route}`, { waitUntil: 'networkidle', timeout: 45000 });
    await settle(page);
    // Full-section screenshots can misplace sticky/fixed helpers while scrolling.
    await page.addStyleTag({
      content: '.taxonomy-ledger { position: static !important; } .skip-link { display: none !important; }',
    });
    const section = page.locator('#types');
    await section.scrollIntoViewIfNeeded();
    await page.waitForTimeout(350);
    await section.screenshot({
      path: path.join(outDir, `${service.id}-${width}-hierarchy.jpg`),
      type: 'jpeg',
      quality: 68,
    });
    const counts = await page.evaluate(() => ({
      expanded: Array.from(document.querySelectorAll('.taxonomy-group__trigger')).map((button) => button.getAttribute('aria-expanded')),
      types: document.querySelectorAll('.taxonomy-type__name').length,
      visibleTypes: Array.from(document.querySelectorAll('.taxonomy-type__name')).filter((el) => {
        const rect = el.getBoundingClientRect();
        return el.offsetParent !== null && rect.width > 0 && rect.height > 0;
      }).length,
      offerings: document.querySelectorAll('.taxonomy-type__offering-tags li').length,
      height: Math.round(document.getElementById('types').getBoundingClientRect().height),
    }));
    console.log(service.num, service.id, width, JSON.stringify(counts));

    if (service.id === 'search-engine-marketing') {
      if (width === 1440) {
        await page.evaluate(() => window.scrollTo(0, document.getElementById('types').getBoundingClientRect().top + window.scrollY - 70));
        await page.waitForTimeout(350);
        await page.screenshot({
          path: path.join(outDir, 'search-engine-marketing-1440-types-viewport.jpg'),
          type: 'jpeg',
          quality: 72,
        });
      }
      const trigger = page.locator('#types .taxonomy-type__trigger').first();
      await trigger.scrollIntoViewIfNeeded();
      await trigger.click();
      await page.waitForSelector('.taxonomy-type__panel');
      await page.waitForTimeout(350);
      await page.screenshot({
        path: path.join(outDir, `search-engine-marketing-${width}-detail-open.jpg`),
        type: 'jpeg',
        quality: 72,
      });
    }
    await context.close();
  }
}

await browser.close();
console.log('done');
