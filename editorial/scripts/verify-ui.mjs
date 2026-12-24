import { chromium } from 'playwright-core';
import http from 'node:http';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = 'http://127.0.0.1:4173';
const PARENT = 'http://127.0.0.1:4180';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const STORE = process.env.VERIFY_LEAD_STORE || path.join(os.tmpdir(), 'brandzy-editorial-leads.json');
const SHOTS = path.join(os.tmpdir(), 'brandzy-editorial-shots');
const WIDTHS = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];
const CANONICAL_SERVICES = [
  { num: '01', name: 'SEO', statusLabel: 'Available', route: '/services/search-engine-optimization' },
  { num: '02', name: 'Analytics and Reporting', statusLabel: 'Available', route: '/services/analytics-and-reporting' },
  { num: '03', name: 'Content Marketing', statusLabel: 'Available', route: '/services/content-marketing' },
  { num: '04', name: 'Branding and Creative Design', statusLabel: 'Available', route: '/services/branding-and-creative-design' },
  { num: '05', name: 'Website Design and Development', statusLabel: 'Available', route: '/services/website-design-and-development' },
  { num: '06', name: 'Social Media Marketing', statusLabel: 'Ready · Key Pending', route: '/services/social-media-marketing' },
  { num: '07', name: 'Performance Marketing', statusLabel: 'Ready · Key Pending', route: '/services/performance-marketing' },
  { num: '08', name: 'Affiliate Marketing', statusLabel: 'Planned', route: '/services/affiliate-marketing' },
  { num: '09', name: 'Video Marketing', statusLabel: 'Planned', route: '/services/video-marketing' },
  { num: '10', name: 'Email Marketing', statusLabel: 'Planned', route: '/services/email-marketing' },
  { num: '11', name: 'Search Engine Marketing', statusLabel: 'Planned', route: '/services/search-engine-marketing' },
  { num: '12', name: 'Influencer Marketing', statusLabel: 'Planned', route: '/services/influencer-marketing' },
];
const CANONICAL_ROWS = CANONICAL_SERVICES.map(({ num, name, statusLabel, route }) => ({ num, name, statusLabel, route }));
const ROUTES = [
  { path: '/', h1: 'Your brand deserves to be seen.' },
  { path: '/about', h1: 'A studio built around clear thinking and good craft.' },
  { path: '/services', h1: 'Marketing services, scoped around your goals.' },
  { path: '/services/search-engine-optimization', h1: 'SEO' },
  { path: '/services/affiliate-marketing', h1: 'Affiliate Marketing' },
  { path: '/our-work', h1: 'Selected work, shown honestly.' },
  { path: '/resources', h1: 'Practical notes from the studio.' },
  { path: '/resources/prepare-for-an-seo-audit', h1: 'How to prepare for a useful SEO audit' },
  { path: '/contact', h1: "Let's talk about your brand." },
  { path: '/privacy-policy', h1: 'Privacy Policy' },
  { path: '/terms-of-service', h1: 'Terms of Service' },
  { path: '/not-a-real-page', h1: 'This page missed the edition.' },
];

const EXPECTED_CONTACT_COLUMNS = [
  { heading: 'Inquiries', label: 'brandzy26@gmail.com', href: 'mailto:brandzy26@gmail.com', target: '', rel: '' },
  { heading: 'Connect', label: 'Instagram', href: 'https://www.instagram.com/brandzy_marketingagency/', target: '_blank', rel: 'noopener noreferrer' },
  { heading: 'Studio', label: 'WhatsApp', href: 'https://wa.me/919573749378', target: '_blank', rel: 'noopener noreferrer' },
  { heading: 'Reach Out', label: '+91 9573749378', href: 'tel:+919573749378', target: '', rel: '' },
];

const results = [];
function check(name, condition, detail = '') {
  const pass = Boolean(condition);
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  return pass;
}

function trackPage(page, errors) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text().slice(0, 300)}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('requestfailed', (req) => errors.push(`requestfailed: ${req.url()} ${req.failure()?.errorText || ''}`));
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(`http ${res.status()}: ${res.url()}`);
  });
}

async function readContactColumns(page, selector) {
  return page.evaluate((scopeSelector) => {
    const scope = document.querySelector(scopeSelector);
    return Array.from(scope?.querySelectorAll('.contact-grid__column') || []).map((column) => {
      const link = column.querySelector('.contact-grid__link');
      return {
        heading: (column.querySelector('.contact-grid__heading')?.textContent || '').trim(),
        label: (link?.textContent || '').replace(/\s+/g, ' ').trim(),
        href: link?.getAttribute('href') || '',
        target: link?.getAttribute('target') || '',
        rel: link?.getAttribute('rel') || '',
      };
    });
  }, selector);
}

async function inspectPage(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(async () => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((resolve) => setTimeout(resolve, 180));
    await Promise.all(
      Array.from(document.images).map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise((resolve) => {
              const done = () => resolve(undefined);
              img.addEventListener('load', done, { once: true });
              img.addEventListener('error', done, { once: true });
              window.setTimeout(done, 1200);
            }),
      ),
    );
    window.scrollTo(0, 0);
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
  return page.evaluate(() => {
    const images = Array.from(document.images);
    const revealNodes = Array.from(document.querySelectorAll('[style*="opacity"]'));
    return {
      title: document.title,
      path: window.location.pathname,
      h1Count: document.querySelectorAll('h1').length,
      h1: document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim() || '',
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      scrollHeight: document.documentElement.scrollHeight,
      fontStatus: document.fonts.status,
      manropeLoaded:
        document.fonts.check('16px "Manrope Variable"') && document.fonts.check('700 16px "Manrope Variable"'),
      brokenImages: images.filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.src),
      imageCount: images.length,
      hiddenRevealCount: revealNodes.filter((node) => getComputedStyle(node).opacity === '0').length,
      hasHeader: Boolean(document.querySelector('header.site-header')),
      hasFooter: Boolean(document.querySelector('footer.site-footer')),
      mastheadLogo: document.querySelector('.masthead__logo img')?.getAttribute('src') || '',
      footerLogo: document.querySelector('.footer__logo')?.getAttribute('src') || '',
      canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
      description: document.querySelector('meta[name="description"]')?.getAttribute('content') || '',
      robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') || '',
    };
  });
}

async function scrollThrough(page) {
  await page.evaluate(async () => {
    const step = Math.max(400, Math.floor(window.innerHeight * 0.75));
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 85));
    }
    window.scrollTo(0, 0);
    await new Promise((resolve) => setTimeout(resolve, 180));
  });
}

function startParentHarness() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url || '/', PARENT);
      if (url.pathname === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }
      const requested = url.searchParams.get('src') || '';
      const safeSrc =
        requested === BASE || requested.startsWith(`${BASE}/`) ? requested : `${BASE}/`;

      const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Local iframe host harness</title>
<style>
  html, body { margin: 0; padding: 0; background: #202020; }
  iframe { display: block; width: 100%; border: 0; min-height: 400px; height: 600px; }
</style>
</head>
<body>
<iframe id="embed" title="Brandzy embedded app" src="${safeSrc}"></iframe>
<script>
  window.__embedMessages = [];
  window.addEventListener('message', function (event) {
    if (event.origin !== 'http://127.0.0.1:4173') return;
    var data = event.data;
    if (!data || data.type !== 'brandzy:embed:height' || data.version !== 1) return;
    var height = Number(data.height);
    if (!Number.isFinite(height) || height < 320 || height > 20000) return;
    window.__embedMessages.push({ origin: event.origin, height: height });
    var frame = document.getElementById('embed');
    if (frame) frame.style.height = Math.ceil(height) + 'px';
  });
</script>
</body>
</html>`;
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self' https://127.0.0.1:4173; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src https://127.0.0.1:4173 http://127.0.0.1:4173",
      });
      res.end(html);
    });
    server.on('error', reject);
    server.listen(4180, '127.0.0.1', () => resolve(server));
  });
}

async function waitForFramePath(frame, expectedPath, timeout = 6000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      const pathname = await frame.evaluate(() => window.location.pathname);
      if (pathname === expectedPath) return true;
    } catch {
      // Navigation may replace the frame execution context briefly.
    }
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  return false;
}

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
let harnessServer = null;

try {
  await fs.rm(STORE, { force: true });
  await fs.rm(SHOTS, { recursive: true, force: true });
  await fs.mkdir(SHOTS, { recursive: true });

  // ── HTTP, headers and server validation checks ───────────────────────────
  const homeRes = await fetch(`${BASE}/`);
  const homeHtml = await homeRes.text();
  const csp = homeRes.headers.get('content-security-policy') || '';
  check('server returns 200 over local HTTP for the app shell', homeRes.status === 200 && homeHtml.includes('<div id="root">'));
  const frameAncestors = csp.split(';').map((part) => part.trim()).find((part) => part.startsWith('frame-ancestors')) || '';
  check('CSP allows intended parent framing and has no wildcard origin', frameAncestors.includes('http://127.0.0.1:4180') && frameAncestors.includes('https://*.wixsite.com') && !frameAncestors.split(/\s+/).includes('*'), frameAncestors.slice(0, 200));
  check('X-Frame-Options header is absent', homeRes.headers.get('x-frame-options') === null);
  check('CSP blocks inline scripts and external default sources', csp.includes("script-src 'self'") && csp.includes("default-src 'self'"));

  const deepRes = await fetch(`${BASE}/services/search-engine-optimization`);
  check('deep route returns the SPA shell with status 200', deepRes.status === 200 && (await deepRes.text()).includes('<div id="root">'));
  const missingAsset = await fetch(`${BASE}/assets/not-a-real-file.js`);
  check('missing static asset returns 404 (no SPA fallback for assets)', missingAsset.status === 404);
  const health = await (await fetch(`${BASE}/api/health`)).json();
  check('contact API health reports email not configured honestly', health.ok === true && health.email === 'not_configured');
  const invalidApi = await fetch(`${BASE}/api/enquiry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'A', email: 'bad', message: 'short', consent: false }),
  });
  const invalidJson = await invalidApi.json();
  check('server validates an invalid enquiry with 400 and field errors', invalidApi.status === 400 && Boolean(invalidJson.errors?.email && invalidJson.errors?.consent));
  const wrongType = await fetch(`${BASE}/api/enquiry`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: 'hello',
  });
  check('contact API rejects non-JSON content type', wrongType.status === 415);

  // ── Design system tokens and approved palette in the built bundle ─────────
  const buildFiles = await fs.readdir(path.join(process.cwd(), 'dist', 'assets'));
  const builtCssName = buildFiles.find((file) => file.endsWith('.css'));
  const builtCss = builtCssName
    ? await fs.readFile(path.join(process.cwd(), 'dist', 'assets', builtCssName), 'utf8')
    : '';
  const approvedPalette = new Set([
    '#0062f5', '#009bf9', '#2ab625', '#fdc503', '#fd7303', '#f92514',
    '#050505', '#0d0d0d', '#171717', '#202020', '#f5f5f5', '#a3a3a3', '#737373', '#292929',
  ]);
  const builtHexes = Array.from(new Set((builtCss.match(/#[0-9a-fA-F]{6}\b/g) || []).map((hex) => hex.toLowerCase())));
  const outsidePalette = builtHexes.filter((hex) => !approvedPalette.has(hex));
  check(
    'built CSS uses only the approved Brandzy palette',
    builtCss.length > 0 && builtHexes.length > 0 && outsidePalette.length === 0,
    `${builtHexes.length} colours${outsidePalette.length ? `; outside palette: ${outsidePalette.join(', ')}` : ''}`,
  );

  // ── Layout sweep at every required viewport width ────────────────────────
  const sweepContext = await browser.newContext({
    viewport: WIDTHS[0],
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
  });
  const sweepPage = await sweepContext.newPage();
  const sweepErrors = [];
  trackPage(sweepPage, sweepErrors);

  for (const viewport of WIDTHS) {
    await sweepPage.setViewportSize(viewport);
    let widthOk = true;
    let widthDetail = '';
    for (const route of ROUTES) {
      sweepErrors.length = 0;
      await sweepPage.goto(`${BASE}${route.path}`, { waitUntil: 'networkidle' });
      const info = await inspectPage(sweepPage);
      const routeOk =
        info.h1Count === 1 &&
        info.h1 === route.h1 &&
        info.path === route.path &&
        info.scrollWidth <= info.clientWidth + 1 &&
        info.fontStatus === 'loaded' &&
        info.manropeLoaded &&
        info.brokenImages.length === 0 &&
        info.hiddenRevealCount === 0 &&
        info.hasHeader &&
        info.hasFooter &&
        info.mastheadLogo === '/brand/brandzy-logo-official.png' &&
        info.footerLogo === '/brand/brandzy-logo-official.png' &&
        sweepErrors.length === 0 &&
        info.scrollHeight > viewport.height;
      if (!routeOk) {
        widthOk = false;
        widthDetail = `${route.path}: h1=${JSON.stringify(info.h1)} overflow=${info.scrollWidth}/${info.clientWidth} fonts=${info.manropeLoaded} brokenImages=${info.brokenImages.length} hidden=${info.hiddenRevealCount} errors=${JSON.stringify(sweepErrors)}`;
        check(`layout ${viewport.width}px ${route.path}`, false, widthDetail);
      }
    }
    check(
      `all 12 routes render cleanly at ${viewport.width}x${viewport.height}`,
      widthOk,
      widthOk ? 'headings, fonts, images, official masthead/footer logo, reveals, no overflow, no console/network errors' : widthDetail,
    );
  }

  await sweepPage.setViewportSize({ width: 1440, height: 900 });
  const directServiceIssues = [];
  for (const service of CANONICAL_SERVICES) {
    sweepErrors.length = 0;
    await sweepPage.goto(`${BASE}${service.route}`, { waitUntil: 'networkidle' });
    const info = await inspectPage(sweepPage);
    const detail = await sweepPage.evaluate(() => ({
      breadcrumb: (document.querySelector('.breadcrumb [aria-current="page"]')?.textContent || '').replace(/\s+/g, ' ').trim(),
      num: (document.querySelector('.service-hero__big-num')?.textContent || '').trim(),
      status: (document.querySelector('.service-hero .status-pill')?.textContent || '').replace(/\s+/g, ' ').trim(),
      metaTitle: document.title,
      canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
    }));
    if (
      info.h1 !== service.name ||
      detail.breadcrumb !== service.name ||
      detail.num !== service.num ||
      detail.status !== service.statusLabel ||
      !detail.metaTitle.includes(service.name) ||
      !detail.canonical.endsWith(service.route) ||
      info.hiddenRevealCount !== 0 ||
      info.scrollWidth > info.clientWidth + 1 ||
      sweepErrors.length > 0
    ) {
      directServiceIssues.push(
        `${service.num} ${service.route}: h1=${JSON.stringify(info.h1)} breadcrumb=${JSON.stringify(detail.breadcrumb)} num=${detail.num} status=${JSON.stringify(detail.status)} title=${JSON.stringify(detail.metaTitle)} canonical=${detail.canonical} errors=${JSON.stringify(sweepErrors)}`,
      );
    }
  }
  check(
    'all 12 service routes resolve directly with canonical name, number, status and metadata',
    directServiceIssues.length === 0,
    directServiceIssues.length ? directServiceIssues.join(' | ') : 'SEO through Influencer Marketing, routes unchanged',
  );

  const metaInfo = await (async () => {
    await sweepPage.setViewportSize({ width: 1440, height: 900 });
    await sweepPage.goto(`${BASE}/services/affiliate-marketing`, { waitUntil: 'networkidle' });
    const serviceMeta = await inspectPage(sweepPage);
    await sweepPage.goto(`${BASE}/privacy-policy`, { waitUntil: 'networkidle' });
    const legalMeta = await inspectPage(sweepPage);
    await sweepPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    const home = await sweepPage.evaluate(() => {
      const closing = document.querySelector('.closing-feature');
      const style = closing ? getComputedStyle(closing) : null;
      const rootStyle = getComputedStyle(document.documentElement);
      const token = (name) => rootStyle.getPropertyValue(name).trim().toLowerCase();
      const logo = document.querySelector('.masthead__logo img');
      return {
        closingBg: style?.backgroundColor || '',
        closingColor: style?.color || '',
        containerWidth: document.querySelector('.container')?.getBoundingClientRect().width || 0,
        brandLogo: document.querySelector('.masthead__logo img')?.getAttribute('src') || '',
        brandLogoAlt: document.querySelector('.masthead__logo img')?.getAttribute('alt') || '',
        brandLogoNatural: [logo?.naturalWidth || 0, logo?.naturalHeight || 0],
        footerLogo: document.querySelector('.footer__logo')?.getAttribute('src') || '',
        tokens: {
          blue: token('--blue'),
          cyan: token('--cyan'),
          green: token('--green'),
          yellow: token('--yellow'),
          orange: token('--orange'),
          red: token('--red'),
          bg: token('--bg'),
          raised: token('--bg-raised'),
          elevated: token('--bg-elevated'),
          elevated2: token('--bg-elevated-2'),
          text: token('--text'),
          textMuted: token('--text-muted'),
          textDim: token('--text-dim'),
          line: token('--line'),
        },
      };
    });
    return { serviceMeta, legalMeta, home };
  })();
  check('service page sets title, description and canonical metadata', metaInfo.serviceMeta.title.includes('Affiliate Marketing') && metaInfo.serviceMeta.description.length > 40 && metaInfo.serviceMeta.canonical.endsWith('/services/affiliate-marketing'));
  check('legal draft pages are marked noindex', metaInfo.legalMeta.robots === 'noindex, nofollow');
  check(
    'blue closing contact feature uses approved blue #0062F5 with primary text #F5F5F5',
    metaInfo.home.closingBg === 'rgb(0, 98, 245)' && metaInfo.home.closingColor === 'rgb(245, 245, 245)',
    `${metaInfo.home.closingBg} / ${metaInfo.home.closingColor}`,
  );
  check('container is capped at 1440px on wide desktop', metaInfo.home.containerWidth <= 1440.5, `${metaInfo.home.containerWidth}px`);
  check(
    'official Brandzy logo PNG is used in masthead and colophon with original dimensions',
    metaInfo.home.brandLogo === '/brand/brandzy-logo-official.png' &&
      metaInfo.home.footerLogo === '/brand/brandzy-logo-official.png' &&
      metaInfo.home.brandLogoAlt === 'Brandzy — Building Brands' &&
      metaInfo.home.brandLogoNatural[0] === 1552 &&
      metaInfo.home.brandLogoNatural[1] === 1013,
    `${metaInfo.home.brandLogo}; ${metaInfo.home.brandLogoNatural.join('x')}`,
  );
  const expectedTokens = {
    blue: '#0062f5',
    cyan: '#009bf9',
    green: '#2ab625',
    yellow: '#fdc503',
    orange: '#fd7303',
    red: '#f92514',
    bg: '#050505',
    raised: '#0d0d0d',
    elevated: '#171717',
    elevated2: '#202020',
    text: '#f5f5f5',
    textMuted: '#a3a3a3',
    textDim: '#737373',
    line: '#292929',
  };
  const tokenMismatches = Object.entries(expectedTokens)
    .filter(([key, value]) => metaInfo.home.tokens[key] !== value)
    .map(([key, value]) => `${key}=${metaInfo.home.tokens[key]} (want ${value})`);
  check(
    'central design tokens expose every approved colour',
    tokenMismatches.length === 0,
    tokenMismatches.length ? tokenMismatches.join('; ') : `${Object.keys(expectedTokens).length} tokens match`,
  );
  // Internal links and hash targets audit across the publication.
  const linkTargets = new Set();
  const fragmentIssues = [];
  for (const route of ['/', '/about', '/services', '/services/search-engine-optimization', '/services/affiliate-marketing', '/our-work', '/resources', '/resources/prepare-for-an-seo-audit', '/contact', '/privacy-policy']) {
    await sweepPage.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
    const anchorData = await sweepPage.evaluate(() =>
      Array.from(document.querySelectorAll('a[href]')).map((anchor) => ({
        raw: anchor.getAttribute('href') || '',
        href: anchor.href,
        hash: anchor.hash,
        target: anchor.hash ? document.getElementById(decodeURIComponent(anchor.hash.slice(1))) !== null : true,
      })),
    );
    for (const anchor of anchorData) {
      if (!anchor.href || !anchor.href.startsWith(BASE)) continue;
      const url = new URL(anchor.href);
      if (url.pathname === '/api/enquiry') continue;
      if (anchor.raw.startsWith('#') && !anchor.target) fragmentIssues.push(`${route} ${anchor.raw}`);
      linkTargets.add(url.pathname);
    }
  }
  const brokenLinks = [];
  for (const href of linkTargets) {
    const response = await fetch(`${BASE}${href}`);
    if (response.status !== 200) brokenLinks.push(`${href} (${response.status})`);
  }
  check(
    'all internal links on primary pages resolve and hash targets exist',
    linkTargets.size >= 20 && brokenLinks.length === 0 && fragmentIssues.length === 0,
    `${linkTargets.size} destinations${brokenLinks.length ? `; broken: ${brokenLinks.join(', ')}` : ''}${fragmentIssues.length ? `; missing targets: ${fragmentIssues.join(', ')}` : ''}`,
  );
  await sweepContext.close();

  // ── Standalone navigation, focus, filters, refresh ───────────────────────
  const navContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const navPage = await navContext.newPage();
  const navErrors = [];
  trackPage(navPage, navErrors);

  await navPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await navPage.evaluate(() => document.fonts.ready);
  const skipBefore = await navPage.locator('.skip-link').evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return { bottom: rect.bottom, active: document.activeElement === el };
  });
  check('skip link is off-screen before keyboard focus', skipBefore.bottom <= 0 && !skipBefore.active, JSON.stringify(skipBefore));
  await navPage.keyboard.press('Tab');
  await navPage.waitForTimeout(300);
  const skipAfter = await navPage.locator('.skip-link').evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return { top: rect.top, active: document.activeElement === el };
  });
  check('first Tab reveals the skip link', skipAfter.active && skipAfter.top >= 0, JSON.stringify(skipAfter));
  await navPage.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());

  const trigger = navPage.locator('.nav-services__trigger');
  await trigger.click();
  await navPage.waitForSelector('#services-dropdown');
  check('services dropdown opens with aria-expanded=true', (await trigger.getAttribute('aria-expanded')) === 'true');
  await navPage.keyboard.press('Escape');
  check('Escape closes the services dropdown and returns focus', (await trigger.getAttribute('aria-expanded')) === 'false' && (await navPage.evaluate(() => document.activeElement?.classList.contains('nav-services__trigger'))));

  await trigger.click();
  await navPage.waitForSelector('#services-dropdown');
  await navPage.locator('#services-dropdown a').first().focus();
  const firstFocusHref = await navPage.evaluate(() => document.activeElement?.getAttribute('href') || '');
  await navPage.keyboard.press('ArrowDown');
  const nextFocus = await navPage.evaluate(() => ({
    href: document.activeElement?.getAttribute('href') || '',
    inMenu: Boolean(document.getElementById('services-dropdown')?.contains(document.activeElement)),
  }));
  check('arrow keys move focus inside the services dropdown', nextFocus.inMenu && nextFocus.href !== firstFocusHref && nextFocus.href.startsWith('/services/'), `${firstFocusHref} -> ${nextFocus.href}`);

  const menuStructure = await navPage.evaluate(() => {
    const columns = Array.from(document.querySelectorAll('#services-dropdown .services-dropdown__group'));
    const readItems = (column) =>
      Array.from(column.querySelectorAll('li')).map((li) => {
        const link = li.querySelector('a');
        const spans = link ? Array.from(link.children) : [];
        return {
          num: (spans[0]?.textContent || '').replace(/\s+/g, ' ').trim(),
          name: (spans[1]?.textContent || '').replace(/\s+/g, ' ').trim(),
          statusLabel: (spans[2]?.textContent || '').replace(/\s+/g, ' ').trim(),
          route: link?.getAttribute('href') || '',
        };
      });
    const readStyle = (column) => {
      const label = column.querySelector('.services-dropdown__label');
      const link = column.querySelector('li a');
      const divider = column.querySelector('li + li');
      const status = column.querySelector('.services-dropdown__status');
      const pick = (el, props) => props.map((prop) => (el ? getComputedStyle(el)[prop] : 'missing')).join('|');
      return {
        label: pick(label, ['fontSize', 'fontWeight', 'letterSpacing', 'color', 'marginBottom', 'textTransform']),
        link: pick(link, ['fontSize', 'fontWeight', 'lineHeight', 'paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight', 'gridTemplateColumns', 'columnGap']),
        divider: pick(divider, ['borderTopWidth', 'borderTopStyle', 'borderTopColor']),
        status: pick(status, ['fontSize', 'fontWeight', 'letterSpacing', 'color', 'whiteSpace']),
        rows: column.querySelectorAll('li').length,
        dividers: column.querySelectorAll('li + li').length,
      };
    };
    return columns.map((column) => ({
      label: (column.querySelector('.services-dropdown__label')?.textContent || '').replace(/\s+/g, ' ').trim(),
      items: readItems(column),
      style: readStyle(column),
    }));
  });
  const menuItems = menuStructure.flatMap((column) => column.items);
  check(
    'mega-menu shows two balanced columns 01–06 and 07–12 in canonical order',
    menuStructure.length === 2 &&
      menuStructure[0].label === 'Services 01–06' &&
      menuStructure[1].label === 'Services 07–12' &&
      menuStructure[0].items.length === 6 &&
      menuStructure[1].items.length === 6 &&
      JSON.stringify(menuStructure[0].items) === JSON.stringify(CANONICAL_ROWS.slice(0, 6)) &&
      JSON.stringify(menuStructure[1].items) === JSON.stringify(CANONICAL_ROWS.slice(6)),
    menuStructure.map((column) => `${column.label}: ${column.items.map((item) => `${item.num} ${item.name} [${item.statusLabel}]`).join('; ')}`).join(' / '),
  );
  check(
    'mega-menu columns share numbering, typography, spacing, divider and status conventions',
    menuStructure.length === 2 &&
      JSON.stringify(menuStructure[0].style) === JSON.stringify(menuStructure[1].style) &&
      menuStructure[0].style.rows === 6 &&
      menuStructure[1].style.rows === 6 &&
      menuStructure[0].style.dividers === 5 &&
      menuStructure[1].style.dividers === 5,
    JSON.stringify(menuStructure.map((column) => column.style)),
  );

  await navPage.locator('#services-dropdown a[href="/services/search-engine-optimization"]').click();
  await navPage.waitForSelector('h1');
  check('dropdown link navigates to a service page', new URL(navPage.url()).pathname === '/services/search-engine-optimization' && (await navPage.locator('h1').innerText()) === 'SEO');

  const serviceLinkIssues = [];
  for (const service of CANONICAL_SERVICES) {
    await navPage.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await navPage.locator('.nav-services__trigger').click();
    await navPage.waitForSelector('#services-dropdown');
    const serviceLink = navPage.locator(`#services-dropdown a[href="${service.route}"]`);
    const linkCount = await serviceLink.count();
    if (linkCount !== 1) {
      serviceLinkIssues.push(`${service.num} ${service.route}: ${linkCount} links`);
      continue;
    }
    await serviceLink.click();
    await navPage.waitForFunction((route) => window.location.pathname === route, service.route);
    await navPage.waitForSelector('h1');
    const detail = await navPage.evaluate(() => ({
      h1: (document.querySelector('h1')?.textContent || '').replace(/\s+/g, ' ').trim(),
      status: (document.querySelector('.service-hero .status-pill')?.textContent || '').replace(/\s+/g, ' ').trim(),
      breadcrumb: (document.querySelector('.breadcrumb [aria-current="page"]')?.textContent || '').replace(/\s+/g, ' ').trim(),
      num: (document.querySelector('.service-hero__big-num')?.textContent || '').trim(),
    }));
    if (
      detail.h1 !== service.name ||
      detail.status !== service.statusLabel ||
      detail.breadcrumb !== service.name ||
      detail.num !== service.num
    ) {
      serviceLinkIssues.push(`${service.num} ${service.route}: ${JSON.stringify(detail)}`);
    }
  }
  check(
    'all 12 mega-menu links open the matching service page, name, number and status',
    serviceLinkIssues.length === 0,
    serviceLinkIssues.length ? serviceLinkIssues.join(' | ') : `${menuItems.length} links checked`,
  );

  await navPage.getByRole('link', { name: 'About', exact: true }).first().click();
  await navPage.waitForFunction(() => window.location.pathname === '/about');
  await navPage.waitForFunction(() => document.querySelector('h1')?.textContent?.includes('A studio built'));
  check('primary navigation reaches About', (await navPage.locator('h1').innerText()) === 'A studio built around clear thinking and good craft.');
  await navPage.reload({ waitUntil: 'networkidle' });
  await navPage.waitForSelector('h1');
  check('refresh keeps the About route and content', new URL(navPage.url()).pathname === '/about' && (await navPage.locator('h1').innerText()).startsWith('A studio built'));

  await navPage.goto(`${BASE}/services/affiliate-marketing`, { waitUntil: 'networkidle' });
  check('planned service shows Planned label and Register interest CTA', (await navPage.locator('.service-hero .status-pill').innerText()).toLowerCase().includes('planned') && (await navPage.locator('.service-hero__actions .btn').innerText()).includes('Register interest'));
  await navPage.reload({ waitUntil: 'networkidle' });
  await navPage.waitForSelector('h1');
  check('refresh works on a dynamic service URL', (await navPage.locator('h1').innerText()) === 'Affiliate Marketing');

  await navPage.goto(`${BASE}/resources/prepare-for-an-seo-audit`, { waitUntil: 'networkidle' });
  await navPage.reload({ waitUntil: 'networkidle' });
  await navPage.waitForSelector('h1');
  check('journal article survives direct load and refresh', (await navPage.locator('h1').innerText()) === 'How to prepare for a useful SEO audit' && (await navPage.locator('.article-body .prose h2').first().innerText()).includes('commercial goals'));

  await navPage.goto(`${BASE}/services`, { waitUntil: 'networkidle' });
  const countCards = () => navPage.locator('.service-card').count();
  check('services catalogue shows all 12 services by default', (await countCards()) === 12);
  await navPage.getByRole('button', { name: /^Planned/ }).click();
  await navPage.waitForFunction(() => document.querySelectorAll('.service-card').length === 5);
  check('Planned filter shows 5 planned services', (await countCards()) === 5 && (await navPage.locator('.services-toolbar__count').innerText()).toLowerCase().includes('5 of 12') && (await navPage.locator('.service-card .status-pill').allInnerTexts()).every((text) => text.toLowerCase().includes('planned')));
  await navPage.getByRole('button', { name: /^Ready/ }).click();
  await navPage.waitForFunction(() => document.querySelectorAll('.service-card').length === 2);
  check('Ready · Key Pending filter shows 2 services', (await countCards()) === 2);
  await navPage.getByRole('button', { name: /^Available/ }).click();
  await navPage.waitForFunction(() => document.querySelectorAll('.service-card').length === 5);
  check('Available filter shows 5 services', (await countCards()) === 5);
  await navPage.getByRole('button', { name: /^All services/ }).click();
  await navPage.waitForFunction(() => document.querySelectorAll('.service-card').length === 12);
  check('All services filter restores 12 services', (await countCards()) === 12);

  const overviewOrder = await navPage.evaluate(() =>
    Array.from(document.querySelectorAll('.service-card')).map((card) => ({
      num: (card.querySelector('.service-card__num')?.textContent || '').replace(/\s+/g, ' ').trim(),
      name: (card.querySelector('h2 a')?.textContent || '').replace(/\s+/g, ' ').trim(),
      statusLabel: (card.querySelector('.status-pill')?.textContent || '').replace(/\s+/g, ' ').trim(),
      route: card.querySelector('h2 a')?.getAttribute('href') || '',
    })),
  );
  check(
    'services overview matches canonical 01–12 order, routes and status labels',
    JSON.stringify(overviewOrder) === JSON.stringify(CANONICAL_ROWS),
    overviewOrder.map((item) => `${item.num} ${item.name}`).join('; '),
  );
  check(
    'mega-menu and services overview show identical ordering',
    JSON.stringify(menuItems) === JSON.stringify(overviewOrder),
  );

  await navPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  const homeIndexOrder = await navPage.evaluate(() =>
    Array.from(document.querySelectorAll('.index-row')).map((row) => ({
      num: (row.querySelector('.index-row__num')?.textContent || '').replace(/\s+/g, ' ').trim(),
      name: (row.querySelector('.index-row__title')?.textContent || '').replace(/\s+/g, ' ').trim(),
      statusLabel: (row.querySelector('.status-pill')?.textContent || '').replace(/\s+/g, ' ').trim(),
      route: row.getAttribute('href') || '',
    })),
  );
  check(
    'homepage service index matches canonical 01–12 order, routes and status labels',
    JSON.stringify(homeIndexOrder) === JSON.stringify(CANONICAL_ROWS),
    homeIndexOrder.map((item) => `${item.num} ${item.name}`).join('; '),
  );
  const footerOrder = await navPage.evaluate(() => {
    const column = Array.from(document.querySelectorAll('.site-footer .footer__column')).find(
      (item) => (item.querySelector('.footer__heading')?.textContent || '').trim() === 'Services',
    );
    return Array.from(column?.querySelectorAll('a') || []).map((link) => ({
      name: (link.textContent || '').replace(/\s+/g, ' ').trim(),
      route: link.getAttribute('href') || '',
    }));
  });
  const expectedFooter = [
    ...CANONICAL_SERVICES.slice(0, 5).map((service) => ({ name: service.name, route: service.route })),
    { name: 'All services', route: '/services' },
  ];
  check(
    'footer service links follow canonical order and names',
    JSON.stringify(footerOrder) === JSON.stringify(expectedFooter),
    footerOrder.map((item) => item.name).join('; '),
  );
  const motionBefore = await navPage.locator('.closing-feature__title').evaluate((el) => {
    const wrapper = el.closest('div');
    return wrapper ? getComputedStyle(wrapper).opacity : getComputedStyle(el).opacity;
  });
  await navPage.locator('.closing-feature').scrollIntoViewIfNeeded();
  await navPage.waitForTimeout(900);
  const motionAfter = await navPage.locator('.closing-feature__title').evaluate((el) => {
    const wrapper = el.closest('div');
    return wrapper ? getComputedStyle(wrapper).opacity : getComputedStyle(el).opacity;
  });
  check('scroll reveal starts hidden and becomes visible', Number(motionBefore) < 0.5 && Number(motionAfter) === 1, `${motionBefore} -> ${motionAfter}`);
  check('no console or network errors during navigation checks', navErrors.length === 0, navErrors.join(' | '));
  await navContext.close();

  // ── Mobile navigation drawer ─────────────────────────────────────────────
  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const mobilePage = await mobileContext.newPage();
  const mobileErrors = [];
  trackPage(mobilePage, mobileErrors);
  await mobilePage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  const menuButton = mobilePage.locator('.menu-toggle');
  check('mobile menu button is visible and desktop nav is hidden', await menuButton.isVisible() && !(await mobilePage.locator('.nav-desktop').isVisible()));
  await menuButton.click();
  await mobilePage.waitForSelector('#mobile-menu');
  const menuState = await mobilePage.evaluate(() => ({
    overflow: document.body.style.overflow,
    focusInside: Boolean(document.getElementById('mobile-menu')?.contains(document.activeElement)),
    serviceLinks: document.querySelectorAll('.mobile-drawer__service').length,
    serviceOrder: Array.from(document.querySelectorAll('.mobile-drawer__service')).map((link) => {
      const clone = link.cloneNode(true);
      clone.querySelector('span')?.remove();
      return {
        num: (link.querySelector('span')?.textContent || '').replace(/\s+/g, ' ').trim(),
        name: (clone.textContent || '').replace(/\s+/g, ' ').trim(),
        route: link.getAttribute('href') || '',
      };
    }),
  }));
  check('mobile drawer locks scroll, moves focus inside and lists 12 services', menuState.overflow === 'hidden' && menuState.focusInside && menuState.serviceLinks === 12, JSON.stringify({ ...menuState, serviceOrder: undefined }));
  check(
    'mobile drawer lists all 12 services in canonical 01–12 order with matching routes',
    JSON.stringify(menuState.serviceOrder) ===
      JSON.stringify(CANONICAL_SERVICES.map(({ num, name, route }) => ({ num, name, route }))),
    menuState.serviceOrder.map((item) => `${item.num} ${item.name}`).join('; '),
  );
  await mobilePage.keyboard.press('Escape');
  const afterEscape = await mobilePage.evaluate(() => ({
    open: Boolean(document.getElementById('mobile-menu')),
    overflow: document.body.style.overflow,
    focusOnToggle: document.activeElement?.classList.contains('menu-toggle') || false,
  }));
  check('Escape closes mobile drawer, restores scroll and focus', !afterEscape.open && afterEscape.overflow !== 'hidden' && afterEscape.focusOnToggle, JSON.stringify(afterEscape));
  await menuButton.click();
  await mobilePage.waitForSelector('#mobile-menu');
  const mobileContact = await readContactColumns(mobilePage, '#mobile-menu .contact-grid');
  check(
    'mobile navigation drawer shows all four contact columns with exact links',
    JSON.stringify(mobileContact) === JSON.stringify(EXPECTED_CONTACT_COLUMNS),
    mobileContact.map((item) => `${item.heading}=${item.label}`).join('; '),
  );
  await mobilePage.locator('#mobile-menu a[href="/about"]').click();
  await mobilePage.waitForFunction(() => window.location.pathname === '/about');
  await mobilePage.waitForFunction(() => document.querySelector('h1')?.textContent?.includes('A studio built') && !document.getElementById('mobile-menu'));
  check('mobile drawer navigation reaches About and closes', (await mobilePage.locator('h1').innerText()).startsWith('A studio built') && (await mobilePage.locator('#mobile-menu').count()) === 0);
  await menuButton.click();
  await mobilePage.waitForSelector('#mobile-menu');
  await mobilePage.locator('#mobile-menu .mobile-drawer__cta').click();
  await mobilePage.waitForFunction(() => window.location.pathname === '/contact' && document.querySelector('h1')?.textContent?.includes("Let's talk"));
  check('mobile Let\'s Talk CTA opens the Contact page', new URL(mobilePage.url()).pathname === '/contact' && (await mobilePage.locator('h1').innerText()).startsWith("Let's talk"), mobilePage.url());
  check('no mobile console or network errors', mobileErrors.length === 0, mobileErrors.join(' | '));
  await mobileContext.close();

  // ── Motion, ambient glow, reduced motion and touch ───────────────────────
  const motionContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const motionPage = await motionContext.newPage();
  const motionErrors = [];
  trackPage(motionPage, motionErrors);
  await motionPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await motionPage.waitForTimeout(1150);

  const glowInfo = await motionPage.evaluate(() => {
    const cover = document.querySelector('.cover');
    const closing = document.querySelector('.closing-feature');
    const contour = document.querySelector('.cover__contours');
    const pseudo = (el, which) => getComputedStyle(el, which);
    const path = contour?.querySelector('path');
    return {
      transitionClass: document.querySelector('.page-transition')?.className || '',
      coverGlow: pseudo(cover, '::before').backgroundImage,
      coverGlowAnim: pseudo(cover, '::before').animationName,
      closingGlow: pseudo(closing, '::before').backgroundImage,
      closingGlowAnim: pseudo(closing, '::before').animationName,
      contourClass: contour?.getAttribute('class') || '',
      contourAnim: path ? getComputedStyle(path).animationName : '',
    };
  });
  const hasBlue = (value) => /rgba?\(0,\s*98,\s*245/.test(value);
  const hasCyan = (value) => /rgba?\(0,\s*155,\s*249/.test(value);
  check(
    'page transition and ambient blue/cyan cover and closing glows are active',
    glowInfo.transitionClass.includes('page-transition') &&
      hasBlue(glowInfo.coverGlow) && hasCyan(glowInfo.coverGlow) &&
      glowInfo.coverGlowAnim.includes('ambient-glow-drift') &&
      hasBlue(glowInfo.closingGlow) && hasCyan(glowInfo.closingGlow) &&
      glowInfo.closingGlowAnim.includes('ambient-glow-drift'),
    `cover=${glowInfo.coverGlowAnim}; closing=${glowInfo.closingGlowAnim}`,
  );
  check(
    'contour lines draw once on enter',
    glowInfo.contourClass.includes('contour-lines--draw') &&
      glowInfo.contourClass.includes('is-drawn') &&
      glowInfo.contourAnim.includes('contour-draw'),
    glowInfo.contourClass,
  );

  const coverBox = await motionPage.locator('.cover').boundingBox();
  if (coverBox) {
    await motionPage.mouse.move(coverBox.x + coverBox.width * 0.72, coverBox.y + coverBox.height * 0.36);
  }
  await motionPage.waitForTimeout(450);
  const pointerGlow = await motionPage.evaluate(() => {
    const cover = document.querySelector('.cover');
    return {
      hasClass: cover.classList.contains('has-pointer-glow'),
      glowX: getComputedStyle(cover).getPropertyValue('--glow-x').trim(),
      glowY: getComputedStyle(cover).getPropertyValue('--glow-y').trim(),
      afterOpacity: getComputedStyle(cover, '::after').opacity,
      afterPointer: getComputedStyle(cover, '::after').pointerEvents,
    };
  });
  check(
    'cover pointer glow follows the desktop pointer and stays non-interactive',
    pointerGlow.hasClass && /%$/.test(pointerGlow.glowX) && /%$/.test(pointerGlow.glowY) && pointerGlow.afterOpacity === '1' && pointerGlow.afterPointer === 'none',
    JSON.stringify(pointerGlow),
  );

  await motionPage.locator('.closing-feature').scrollIntoViewIfNeeded();
  await motionPage.waitForTimeout(850);
  const cta = motionPage.locator('.closing-feature .btn');
  const ctaBox = await cta.boundingBox();
  if (ctaBox) await motionPage.mouse.move(ctaBox.x + ctaBox.width / 2, ctaBox.y + ctaBox.height / 2);
  await motionPage.waitForTimeout(420);
  const ctaHover = await cta.evaluate((el) => ({
    boxShadow: getComputedStyle(el).boxShadow,
    label: el.textContent?.replace(/\s+/g, ' ').trim() || '',
    visible: el.offsetWidth > 0 && el.offsetHeight > 0,
  }));
  check(
    'primary button hover adds a restrained blue/cyan glow while the label stays clear',
    ctaHover.boxShadow !== 'none' &&
      (ctaHover.boxShadow.includes('0, 98, 245') || ctaHover.boxShadow.includes('0, 155, 249')) &&
      ctaHover.visible && ctaHover.label.includes("Let's Talk"),
    `${ctaHover.boxShadow.slice(0, 110)}; label=${ctaHover.label}`,
  );

  await motionPage.goto(`${BASE}/contact`, { waitUntil: 'networkidle' });
  await motionPage.keyboard.press('Tab');
  await motionPage.locator('.enquiry-form button[type="submit"]').focus();
  await motionPage.waitForTimeout(360);
  const focusInfo = await motionPage.locator('.enquiry-form button[type="submit"]').evaluate((el) => ({
    focusVisible: el.matches(':focus-visible'),
    boxShadow: getComputedStyle(el).boxShadow,
    outlineStyle: getComputedStyle(el).outlineStyle,
  }));
  check(
    'keyboard focus on a primary button keeps a visible ring and glow',
    focusInfo.focusVisible && focusInfo.outlineStyle !== 'none' && focusInfo.boxShadow !== 'none',
    JSON.stringify(focusInfo),
  );

  await motionPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await motionPage.locator('#the-index').scrollIntoViewIfNeeded();
  await motionPage.waitForTimeout(800);
  const firstRow = motionPage.locator('.index-row').first();
  const rowBox = await firstRow.boundingBox();
  if (rowBox) await motionPage.mouse.move(rowBox.x + rowBox.width * 0.55, rowBox.y + rowBox.height * 0.5);
  await motionPage.waitForTimeout(450);
  const indexHover = await firstRow.evaluate((row) => {
    const arrow = row.querySelector('.index-row__arrow');
    const pill = row.querySelector('.status-pill');
    const num = row.querySelector('.index-row__num');
    return {
      href: row.getAttribute('href') || '',
      rowShadow: getComputedStyle(row).boxShadow,
      arrowTransform: arrow ? getComputedStyle(arrow).transform : '',
      pillDisplay: pill ? getComputedStyle(pill).display : '',
      pillText: pill?.textContent?.trim() || '',
      numShadow: num ? getComputedStyle(num).textShadow : '',
    };
  });
  check(
    'service index hover illuminates the accent and moves the arrow without hiding status',
    indexHover.href === '/services/search-engine-optimization' &&
      indexHover.rowShadow !== 'none' &&
      indexHover.arrowTransform !== 'none' &&
      indexHover.pillDisplay !== 'none' &&
      indexHover.pillText.length > 0 &&
      indexHover.numShadow !== 'none',
    JSON.stringify(indexHover),
  );

  await motionPage.locator('#features-title').scrollIntoViewIfNeeded();
  await motionPage.waitForTimeout(750);
  const featureVisual = motionPage.locator('.feature-story__visual').first();
  const featureImg = featureVisual.locator('.editorial-art img');
  const scaleOf = (transform) => {
    if (!transform || transform === 'none') return 1;
    const match = transform.match(/matrix\(([^,]+),/);
    return match ? Number(match[1]) : 1;
  };
  const featureBefore = await featureImg.evaluate((el) => getComputedStyle(el).transform);
  const featureBox = await featureVisual.boundingBox();
  if (featureBox) await motionPage.mouse.move(featureBox.x + featureBox.width / 2, featureBox.y + featureBox.height / 2);
  await motionPage.waitForTimeout(1050);
  const featureHover = await motionPage.evaluate(() => {
    const visual = document.querySelector('.feature-story__visual');
    const img = visual?.querySelector('.editorial-art img');
    const link = document.querySelector('.feature-story .feature-story__bottom .text-link');
    return {
      imgTransform: img ? getComputedStyle(img).transform : '',
      visualShadow: visual ? getComputedStyle(visual).boxShadow : '',
      linkVisible: Boolean(link && link.getBoundingClientRect().width > 0 && link.getBoundingClientRect().height > 0),
      linkLabel: link?.textContent?.replace(/\s+/g, ' ').trim() || '',
    };
  });
  const featureBeforeScale = scaleOf(featureBefore);
  const featureAfterScale = scaleOf(featureHover.imgTransform);
  check(
    'featured story hover applies a subtle image zoom, frame glow and keeps the link visible',
    featureAfterScale > 1.005 && featureAfterScale < 1.08 && featureAfterScale > featureBeforeScale &&
      featureHover.visualShadow !== 'none' && featureHover.linkVisible && featureHover.linkLabel.includes('Read the service'),
    `scale ${featureBeforeScale.toFixed(3)} -> ${featureAfterScale.toFixed(3)}; shadow=${featureHover.visualShadow.slice(0, 80)}`,
  );

  await motionPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await motionPage.waitForTimeout(650);
  await motionPage.locator('.nav-desktop a[href="/about"]').click();
  await motionPage.waitForFunction(() => window.location.pathname === '/about' && document.querySelector('h1')?.textContent?.includes('A studio built'));
  await motionPage.waitForTimeout(550);
  const aboutTransition = await motionPage.evaluate(() => ({
    transitionClass: document.querySelector('.page-transition')?.className || '',
    heading: document.querySelector('h1')?.textContent?.trim() || '',
  }));
  await motionPage.goBack();
  await motionPage.waitForFunction(() => window.location.pathname === '/' && document.querySelector('h1')?.textContent?.includes('Your brand deserves'));
  await motionPage.waitForTimeout(450);
  await motionPage.goForward();
  await motionPage.waitForFunction(() => window.location.pathname === '/about' && document.querySelector('h1')?.textContent?.includes('A studio built'));
  check(
    'page transitions keep routing and browser history working',
    aboutTransition.transitionClass.includes('page-transition') && aboutTransition.heading.startsWith('A studio built') && new URL(motionPage.url()).pathname === '/about',
    JSON.stringify(aboutTransition),
  );

  const overflowIssues = [];
  for (const width of [390, 768, 1024, 1440, 1920]) {
    await motionPage.setViewportSize({ width, height: width === 768 ? 1024 : width === 1440 ? 900 : width === 1920 ? 1080 : 844 });
    for (const route of ['/', '/services/search-engine-optimization']) {
      await motionPage.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
      await motionPage.waitForTimeout(600);
      const metrics = await motionPage.evaluate(() => {
        document.documentElement.style.scrollBehavior = 'auto';
        window.scrollTo(0, document.documentElement.scrollHeight);
        return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
      await motionPage.waitForTimeout(200);
      const afterScroll = await motionPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (metrics.overflow > 1 || afterScroll > 1) overflowIssues.push(`${width}px ${route}: ${metrics.overflow}/${afterScroll}`);
    }
  }
  check(
    'normal motion creates no horizontal overflow at 390, 768, 1024, 1440 or 1920',
    overflowIssues.length === 0,
    overflowIssues.length ? overflowIssues.join('; ') : 'home and service page, top and full scroll',
  );
  await motionContext.close();

  const reduceContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', deviceScaleFactor: 1 });
  const reducePage = await reduceContext.newPage();
  const reduceErrors = [];
  trackPage(reducePage, reduceErrors);
  await reducePage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await reducePage.waitForTimeout(250);
  const reducedInfo = await reducePage.evaluate(() => {
    const cover = document.querySelector('.cover');
    const closing = document.querySelector('.closing-feature');
    const titleWrap = document.querySelector('.closing-feature__title')?.closest('div');
    const contour = document.querySelector('.cover__contours');
    const path = contour?.querySelector('path');
    const img = document.querySelector('.cover-plate .editorial-art img');
    return {
      pending: document.querySelectorAll('.reveal-pending').length,
      pageTransition: document.querySelectorAll('.page-transition').length,
      closingOpacity: titleWrap ? getComputedStyle(titleWrap).opacity : 'missing',
      coverGlowAnim: getComputedStyle(cover, '::before').animationName,
      closingGlowAnim: getComputedStyle(closing, '::before').animationName,
      contourDrawClass: contour?.classList.contains('contour-lines--draw') || false,
      contourAnim: path ? getComputedStyle(path).animationName : '',
      imageTransform: img ? getComputedStyle(img).transform : '',
      scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
      pointerGlow: cover.classList.contains('has-pointer-glow'),
    };
  });
  check(
    'reduced motion removes pending reveals, ambient drift, draw effects and pointer glow',
    reducedInfo.pending === 0 && reducedInfo.pageTransition === 0 && reducedInfo.closingOpacity === '1' &&
      reducedInfo.coverGlowAnim === 'none' && reducedInfo.closingGlowAnim === 'none' &&
      !reducedInfo.contourDrawClass && reducedInfo.contourAnim === 'none' &&
      reducedInfo.imageTransform === 'none' && reducedInfo.scrollBehavior === 'auto' && !reducedInfo.pointerGlow,
    JSON.stringify(reducedInfo),
  );
  await reducePage.locator('.nav-desktop a[href="/about"]').click();
  await reducePage.waitForFunction(() => window.location.pathname === '/about' && document.querySelector('h1')?.textContent?.includes('A studio built'));
  check(
    'reduced motion navigation reaches About with immediate content',
    (await reducePage.locator('h1').innerText()).startsWith('A studio built') && (await reducePage.locator('.page-transition').count()) === 0 && (await reducePage.locator('.reveal-pending').count()) === 0,
  );
  check('no console or network errors with reduced motion', reduceErrors.length === 0, reduceErrors.join(' | '));
  await reduceContext.close();

  const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const touchPage = await touchContext.newPage();
  const touchErrors = [];
  trackPage(touchPage, touchErrors);
  await touchPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await touchPage.waitForTimeout(500);
  const touchGlow = await touchPage.evaluate(() => ({
    pointerGlow: document.querySelector('.cover').classList.contains('has-pointer-glow'),
    finePointer: window.matchMedia('(hover: hover) and (pointer: fine)').matches,
  }));
  await touchPage.locator('.menu-toggle').tap();
  await touchPage.waitForSelector('#mobile-menu');
  await touchPage.locator('#mobile-menu a[href="/about"]').first().tap();
  await touchPage.waitForFunction(() => window.location.pathname === '/about' && document.querySelector('h1')?.textContent?.includes('A studio built'));
  check(
    'touch device skips pointer glow and supports tap navigation',
    !touchGlow.pointerGlow && !touchGlow.finePointer && (await touchPage.locator('h1').innerText()).startsWith('A studio built'),
    JSON.stringify(touchGlow),
  );
  check('no console or network errors on touch or desktop motion checks', touchErrors.length === 0 && motionErrors.length === 0, [...motionErrors, ...touchErrors].join(' | '));
  await touchContext.close();

  // ── Contact flow: validation, success, duplicate protection ──────────────
  const contactContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const contactPage = await contactContext.newPage();
  const contactErrors = [];
  let apiPosts = 0;
  contactPage.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/api/enquiry')) apiPosts += 1;
  });
  trackPage(contactPage, contactErrors);

  await contactPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  const footerContact = await readContactColumns(contactPage, '.site-footer .contact-grid');
  check(
    'footer shows the four required contact columns with exact values and link types',
    JSON.stringify(footerContact) === JSON.stringify(EXPECTED_CONTACT_COLUMNS),
    footerContact.map((item) => `${item.heading}=${item.label}`).join('; '),
  );
  check(
    'footer contact grid keeps four columns at desktop width',
    await contactPage.locator('.site-footer .contact-grid').evaluate((grid) => {
      const tops = Array.from(grid.children).map((column) => Math.round(column.getBoundingClientRect().top));
      return grid.children.length === 4 && new Set(tops).size === 1;
    }),
  );
  const closingContact = await readContactColumns(contactPage, '.closing-feature .contact-grid');
  check(
    'homepage The Next Edition shows all four contact links',
    JSON.stringify(closingContact) === JSON.stringify(EXPECTED_CONTACT_COLUMNS),
    closingContact.map((item) => `${item.heading}=${item.label}`).join('; '),
  );
  await contactPage.locator('.nav-desktop a[href="/contact"]').click();
  await contactPage.waitForFunction(() => window.location.pathname === '/contact' && document.querySelector('h1')?.textContent?.includes("Let's talk"));
  check('desktop Contact navigation opens the Contact page', new URL(contactPage.url()).pathname === '/contact', contactPage.url());
  const contactPageContact = await readContactColumns(contactPage, '.contact-direct .contact-grid');
  check(
    'Contact page shows all four direct contact links',
    JSON.stringify(contactPageContact) === JSON.stringify(EXPECTED_CONTACT_COLUMNS),
    contactPageContact.map((item) => `${item.heading}=${item.label}`).join('; '),
  );
  await contactPage.waitForSelector('.enquiry-delivery[data-email-status="not_configured"]');
  const deliveryNotice = await contactPage.locator('.enquiry-delivery').evaluate((el) => ({
    status: el.getAttribute('data-email-status') || '',
    text: el.textContent?.replace(/\s+/g, ' ').trim() || '',
    links: Array.from(el.querySelectorAll('a')).map((link) => link.getAttribute('href') || ''),
  }));
  check(
    'enquiry form discloses that email delivery is not configured and does not claim an email was sent',
    deliveryNotice.status === 'not_configured' &&
      deliveryNotice.text.includes('Email delivery is not configured yet.') &&
      /email (was|has been) sent/i.test(deliveryNotice.text) === false &&
      deliveryNotice.links.includes('mailto:brandzy26@gmail.com') &&
      deliveryNotice.links.includes('https://wa.me/919573749378'),
    deliveryNotice.text.slice(0, 180),
  );
  await contactPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await contactPage.locator('.nav-cta').click();
  await contactPage.waitForFunction(() => window.location.pathname === '/contact' && document.querySelector('h1')?.textContent?.includes("Let's talk"));
  check('desktop Let\'s Talk CTA opens the Contact page', new URL(contactPage.url()).pathname === '/contact', contactPage.url());

  await contactPage.goto(`${BASE}/contact`, { waitUntil: 'networkidle' });
  await contactPage.waitForTimeout(950);
  await contactPage.locator('#contact-form button[type="submit"]').click();
  await contactPage.waitForSelector('.field__error');
  const clientErrorCount = await contactPage.locator('.field__error').count();
  check('empty contact submit shows client validation errors without an API call', clientErrorCount >= 4 && apiPosts === 0, `${clientErrorCount} errors, ${apiPosts} posts`);
  check('invalid fields set aria-invalid and link error text', (await contactPage.locator('#enquiry-name').getAttribute('aria-invalid')) === 'true' && (await contactPage.locator('#enquiry-name').getAttribute('aria-describedby')) === 'enquiry-name-error');

  await contactPage.fill('#enquiry-name', 'Asha Rao');
  await contactPage.fill('#enquiry-email', 'asha@example.com');
  await contactPage.fill('#enquiry-company', 'Rao Studio');
  await contactPage.fill('#enquiry-websiteUrl', 'raostudio.example.com');
  await contactPage.selectOption('#enquiry-serviceSlug', 'search-engine-optimization');
  await contactPage.fill('#enquiry-message', 'We need help improving organic search visibility for our core service pages.');
  await contactPage.check('#enquiry-consent');
  await contactPage.locator('#contact-form button[type="submit"]').click();
  await contactPage.waitForSelector('.enquiry-success');
  const successText = await contactPage.locator('.enquiry-success').innerText();
  check('valid enquiry reaches the success state', successText.includes('Thank you. Your enquiry is with us.'), successText.replace(/\s+/g, ' ').slice(0, 120));
  check(
    'success state keeps the email-delivery disclosure and direct contact links',
    successText.includes('Email delivery is not configured yet.') && successText.includes('brandzy26@gmail.com') && successText.includes('WhatsApp'),
    successText.replace(/\s+/g, ' ').slice(0, 180),
  );
  const storeAfterFirst = JSON.parse(await fs.readFile(STORE, 'utf8'));
  check('valid enquiry is stored server-side with status new', storeAfterFirst.leads.length === 1 && storeAfterFirst.leads[0].email === 'asha@example.com' && storeAfterFirst.leads[0].status === 'new' && storeAfterFirst.leads[0].websiteUrl === 'https://raostudio.example.com/');
  check('Brevo-not-configured status is recorded honestly', storeAfterFirst.leads[0].acknowledgementStatus === 'skipped_not_configured' && storeAfterFirst.leads[0].notifyStatus === 'skipped_not_configured');

  await contactPage.getByRole('button', { name: 'Send another enquiry' }).click();
  await contactPage.waitForTimeout(950);
  await contactPage.fill('#enquiry-name', 'Asha Rao');
  await contactPage.fill('#enquiry-email', 'asha@example.com');
  await contactPage.selectOption('#enquiry-serviceSlug', 'search-engine-optimization');
  await contactPage.fill('#enquiry-message', 'We need help improving organic search visibility for our core service pages.');
  await contactPage.check('#enquiry-consent');
  await contactPage.locator('#contact-form button[type="submit"]').click();
  await contactPage.waitForSelector('.enquiry-success');
  const duplicateText = await contactPage.locator('.enquiry-success').innerText();
  const storeAfterDuplicate = JSON.parse(await fs.readFile(STORE, 'utf8'));
  check('duplicate submission is acknowledged without storing a second lead', duplicateText.includes('We already have your enquiry.') && storeAfterDuplicate.leads.length === 1, `${storeAfterDuplicate.leads.length} leads`);

  await contactPage.goto(`${BASE}/contact?service=branding-and-creative-design`, { waitUntil: 'networkidle' });
  check('contact query preselects the service', (await contactPage.locator('#enquiry-serviceSlug').inputValue()) === 'branding-and-creative-design');
  await contactPage.goto(`${BASE}/services/content-marketing`, { waitUntil: 'networkidle' });
  check('service page form preselects that service', (await contactPage.locator('#enquiry-serviceSlug').inputValue()) === 'content-marketing');
  check('service page CTA links to the on-page enquiry form', (await contactPage.locator('.service-hero__actions a[href="#enquiry"]').count()) === 1);
  check('honeypot field is off-screen and removed from tab order', await contactPage.locator('#enquiry-hpField').evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return el.tabIndex === -1 && rect.left < -1000;
  }));
  check('no console or network errors during contact checks', contactErrors.length === 0, contactErrors.join(' | '));
  await contactContext.close();

  // ── Local cross-origin iframe harness (simulates a Wix host frame) ───────
  harnessServer = await startParentHarness();
  const frameContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
  });
  const framePage = await frameContext.newPage();
  const frameErrors = [];
  trackPage(framePage, frameErrors);
  await framePage.goto(`${PARENT}/`, { waitUntil: 'networkidle' });
  await framePage.waitForFunction(() => window.__embedMessages.length > 0, { timeout: 8000 }).catch(() => {});
  await framePage.waitForTimeout(1300);
  let appFrame = framePage.frames().find((frame) => frame.url().startsWith(`${BASE}/`));
  check('cross-origin iframe loads under CSP frame-ancestors', Boolean(appFrame));
  if (appFrame) {
    // Lazy images in a cross-origin iframe load when the top-level page scrolls near them.
    await framePage.evaluate(async () => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      await new Promise((resolve) => setTimeout(resolve, 500));
      window.scrollTo(0, 0);
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    const frameInfo = await inspectPage(appFrame);
    check('iframe app reports a loaded page, font and images at its own viewport', frameInfo.h1 === 'Your brand deserves to be seen.' && frameInfo.manropeLoaded && frameInfo.brokenImages.length === 0 && frameInfo.hiddenRevealCount === 0 && frameInfo.scrollWidth <= frameInfo.clientWidth + 1, `h1=${frameInfo.h1} fonts=${frameInfo.manropeLoaded} overflow=${frameInfo.scrollWidth}/${frameInfo.clientWidth} images=${frameInfo.imageCount}/${frameInfo.brokenImages.length} hidden=${frameInfo.hiddenRevealCount} broken=${JSON.stringify(frameInfo.brokenImages)}`);
    let messages = await framePage.evaluate(() => window.__embedMessages);
    check('iframe sends height messages with strict origin and clamped height', messages.length > 0 && messages.every((msg) => msg.origin === BASE && msg.height >= 320 && msg.height <= 20000), `${messages.length} messages, last=${messages.at(-1)?.height}`);
    const fit = await framePage.evaluate(() => {
      const frame = document.getElementById('embed');
      return { iframeHeight: frame.getBoundingClientRect().height };
    });
    const contentMetrics = await appFrame.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      clientHeight: document.documentElement.clientHeight,
    }));
    check('iframe is resized to content so there is no nested scrollbar', fit.iframeHeight >= contentMetrics.scrollHeight - 4, `iframe=${Math.round(fit.iframeHeight)} content=${contentMetrics.scrollHeight}`);

    await appFrame.click('.nav-desktop a[href="/about"]');
    const aboutReached = await waitForFramePath(appFrame, '/about');
    await appFrame.waitForSelector('h1');
    check('navigation works inside the iframe without moving the parent URL', aboutReached && new URL(framePage.url()).pathname === '/' && (await appFrame.locator('h1').innerText()).startsWith('A studio built'), `parent=${framePage.url()}`);
    await framePage.waitForTimeout(1100);
    messages = await framePage.evaluate(() => window.__embedMessages);
    const aboutFit = await framePage.evaluate(() => document.getElementById('embed').getBoundingClientRect().height);
    const aboutMetrics = await appFrame.evaluate(() => document.documentElement.scrollHeight);
    check('iframe height updates after in-frame route change', messages.length >= 2 && aboutFit >= aboutMetrics - 4, `iframe=${Math.round(aboutFit)} content=${aboutMetrics}`);

    await framePage.setViewportSize({ width: 390, height: 844 });
    await framePage.waitForTimeout(1200);
    const narrowMetrics = await appFrame.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      scrollHeight: document.documentElement.scrollHeight,
    }));
    const narrowFit = await framePage.evaluate(() => document.getElementById('embed').getBoundingClientRect().height);
    check('iframe resizes to a 390px viewport with no horizontal overflow or nested scroll', narrowMetrics.scrollWidth <= narrowMetrics.clientWidth + 1 && narrowFit >= narrowMetrics.scrollHeight - 4, `width=${narrowMetrics.scrollWidth}/${narrowMetrics.clientWidth} height=${Math.round(narrowFit)}/${narrowMetrics.scrollHeight}`);

    await appFrame.goto(`${BASE}/services/branding-and-creative-design`, { waitUntil: 'networkidle' });
    await appFrame.waitForSelector('h1');
    const directH1 = await appFrame.locator('h1').innerText();
    await appFrame.evaluate(() => {
      window.setTimeout(() => window.location.reload(), 0);
    });
    await framePage.waitForTimeout(1200);
    await appFrame.waitForSelector('h1', { timeout: 8000 });
    const refreshedH1 = await appFrame.locator('h1').innerText();
    check('direct route load and refresh work inside the iframe', directH1 === 'Branding and Creative Design' && refreshedH1 === 'Branding and Creative Design', `${directH1} / ${refreshedH1}`);

    await appFrame.goto(`${BASE}/contact`, { waitUntil: 'networkidle' });
    await appFrame.waitForSelector('h1');
    await framePage.waitForTimeout(950);
    await appFrame.fill('#enquiry-name', 'Iframe Tester');
    await appFrame.fill('#enquiry-email', 'iframe@example.com');
    await appFrame.selectOption('#enquiry-serviceSlug', 'website-design-and-development');
    await appFrame.fill('#enquiry-message', 'We need a responsive website that explains our services clearly and is easy to update.');
    await appFrame.check('#enquiry-consent');
    await appFrame.click('#contact-form button[type="submit"]');
    await appFrame.waitForSelector('.enquiry-success');
    const iframeSuccess = await appFrame.locator('.enquiry-success').innerText();
    const storeAfterIframe = JSON.parse(await fs.readFile(STORE, 'utf8'));
    check('contact form works inside the iframe and stores the lead', iframeSuccess.includes('Thank you. Your enquiry is with us.') && storeAfterIframe.leads.length === 2 && storeAfterIframe.leads.some((lead) => lead.email === 'iframe@example.com'), `${storeAfterIframe.leads.length} leads`);
    check('no console or network errors inside or around the iframe', frameErrors.length === 0, frameErrors.join(' | '));
  }
  await frameContext.close();

  // ── Visual captures for the required widths ──────────────────────────────
  const visualContext = await browser.newContext({ viewport: { width: 768, height: 1024 }, deviceScaleFactor: 1 });
  const visualPage = await visualContext.newPage();
  for (const size of [768, 1024, 1920]) {
    await visualPage.setViewportSize({
      width: size,
      height: size === 768 ? 1024 : size === 1024 ? 768 : 1080,
    });
    await visualPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await visualPage.evaluate(() => document.fonts.ready);
    await scrollThrough(visualPage);
    await visualPage.screenshot({ path: path.join(SHOTS, `verify-home-${size}.png`), fullPage: false });
  }
  await visualPage.setViewportSize({ width: 390, height: 844 });
  await visualPage.goto(`${BASE}/contact`, { waitUntil: 'networkidle' });
  await visualPage.evaluate(() => document.fonts.ready);
  await visualPage.screenshot({ path: path.join(SHOTS, 'verify-contact-390.png'), fullPage: false });
  await visualPage.goto(`${BASE}/services/search-engine-optimization`, { waitUntil: 'networkidle' });
  await visualPage.evaluate(() => document.fonts.ready);
  await scrollThrough(visualPage);
  await visualPage.screenshot({ path: path.join(SHOTS, 'verify-service-390.png'), fullPage: true });
  await visualContext.close();

  const failed = results.filter((result) => !result.pass);
  console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length > 0) {
    console.log('FAILED CHECKS:');
    for (const item of failed) console.log(`- ${item.name} ${item.detail ? `(${item.detail})` : ''}`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error('VERIFY SCRIPT ERROR:', error);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  if (harnessServer) {
    await new Promise((resolve) => harnessServer.close(resolve));
  }
}
