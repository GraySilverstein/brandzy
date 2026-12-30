import { chromium } from 'playwright-core';
import { SERVICE_REGISTRY, SERVICE_TYPE_ROUTES } from '../shared/service-registry.mjs';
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
  { path: '/', h1: 'Your brand deserves more than attention.' },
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
  page.on('requestfailed', (req) => {
    const failure = req.failure()?.errorText || '';
    // A health probe that is still in flight when the test navigates away is cancelled by the browser.
    if (req.url().endsWith('/api/health') && failure.includes('ERR_ABORTED')) return;
    errors.push(`requestfailed: ${req.url()} ${failure}`);
  });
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
    // Lazy artwork loads as each section approaches the viewport, so step
    // through the page instead of jumping straight to the bottom.
    const step = Math.max(400, window.innerHeight * 0.8);
    for (let y = 0; y <= document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 130));
    }
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((resolve) => setTimeout(resolve, 260));
    const settle = (img, timeout = 2500) =>
      img.complete
        ? Promise.resolve()
        : new Promise((resolve) => {
            const done = () => resolve(undefined);
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
            window.setTimeout(done, timeout);
          });
    await Promise.all(Array.from(document.images).map((img) => settle(img)));
    // Some lazy images on long pages leave the viewport before their load
    // finishes. Bring any unfinished image back into view once and wait.
    for (const img of Array.from(document.images)) {
      if (img.complete && img.naturalWidth > 0) continue;
      img.scrollIntoView({ block: 'center' });
      await new Promise((resolve) => setTimeout(resolve, 180));
      await settle(img, 2000);
    }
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
    '#050505', '#0d0d0d', '#171717', '#202020', '#f5f5f5', '#d0d0d0', '#c0c0c0', '#a3a3a3', '#737373', '#292929',
    '#f8f6ed', '#111111',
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
      const contact = document.querySelector('.hm-contact');
      const contactTitle = document.querySelector('.hm-contact__title');
      const style = contact ? getComputedStyle(contact) : null;
      const titleStyle = contactTitle ? getComputedStyle(contactTitle) : null;
      const rootStyle = getComputedStyle(document.documentElement);
      const token = (name) => rootStyle.getPropertyValue(name).trim().toLowerCase();
      const logo = document.querySelector('.masthead__logo img');
      return {
        contactBg: style?.backgroundColor || '',
        contactColor: titleStyle?.color || '',
        containerWidth: document.querySelector('.container')?.getBoundingClientRect().width || 0,
        brandLogo: document.querySelector('.masthead__logo img')?.getAttribute('src') || '',
        brandLogoAlt: document.querySelector('.masthead__logo img')?.getAttribute('alt') || '',
        brandLogoSrcset: document.querySelector('.masthead__logo img')?.getAttribute('srcset') || '',
        brandLogoNatural: [logo?.naturalWidth || 0, logo?.naturalHeight || 0],
        footerLogo: document.querySelector('.footer__logo')?.getAttribute('src') || '',
        footerLogoSrcset: document.querySelector('.footer__logo')?.getAttribute('srcset') || '',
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
    'red contact section uses approved red #F92514 with cream headline #F8F6ED',
    metaInfo.home.contactBg === 'rgb(249, 37, 20)' && metaInfo.home.contactColor === 'rgb(248, 246, 237)',
    `${metaInfo.home.contactBg} / ${metaInfo.home.contactColor}`,
  );
  check('container is capped at 1440px on wide desktop', metaInfo.home.containerWidth <= 1440.5, `${metaInfo.home.containerWidth}px`);
  const logoRatio = metaInfo.home.brandLogoNatural[0] / (metaInfo.home.brandLogoNatural[1] || 1);
  check(
    'official Brandzy logo is used in masthead and colophon, with aspect-preserving responsive copies',
    metaInfo.home.brandLogo === '/brand/brandzy-logo-official.png' &&
      metaInfo.home.footerLogo === '/brand/brandzy-logo-official.png' &&
      metaInfo.home.brandLogoAlt === 'Brandzy — Building Brands' &&
      metaInfo.home.brandLogoNatural[0] > 0 &&
      Math.abs(logoRatio - 1552 / 1013) < 0.03 &&
      metaInfo.home.brandLogoSrcset.includes('brandzy-logo-official-160.png') &&
      metaInfo.home.footerLogoSrcset.includes('brandzy-logo-official-420.png'),
    `${metaInfo.home.brandLogo}; ${metaInfo.home.brandLogoNatural.join('x')}; ratio=${logoRatio.toFixed(3)}`,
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

  // ── Brandzy logo opening introduction ────────────────────────────────────
  const introContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const introPage = await introContext.newPage();
  const introErrors = [];
  trackPage(introPage, introErrors);
  await introPage.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await introPage.waitForSelector('.bz-intro', { timeout: 3000 });
  const introStarted = Date.now();
  const introState = await introPage.evaluate(() => {
    const root = document.querySelector('.bz-intro');
    const svg = root?.querySelector('.bz-intro__logo');
    const image = svg?.querySelector('image');
    const slices = Array.from(root?.querySelectorAll('.bz-intro__slice') || []);
    const wipe = root?.querySelector('.bz-intro__wipe');
    const bar = root?.querySelector('.bz-intro__bar');
    const settle = root?.querySelector('.bz-intro__settle');
    const header = document.querySelector('.site-header');
    const headerLogo = document.querySelector('.masthead__logo img');
    const time = (value) => parseFloat(value) || 0;
    return {
      present: Boolean(root),
      ariaHidden: root?.getAttribute('aria-hidden') || '',
      pointerEvents: root ? getComputedStyle(root).pointerEvents : '',
      position: root ? getComputedStyle(root).position : '',
      logoHref: image?.getAttribute('href') || '',
      viewBox: svg?.getAttribute('viewBox') || '',
      blend: svg ? getComputedStyle(svg).mixBlendMode : '',
      slices: slices.length,
      sliceAnims: slices.map((group) => getComputedStyle(group).animationName),
      sliceDelays: slices.map((group) => time(getComputedStyle(group).animationDelay)),
      settleDelay: settle ? time(getComputedStyle(settle).animationDelay) : -1,
      wipeAnim: wipe ? getComputedStyle(wipe).animationName : '',
      wipeDelay: wipe ? time(getComputedStyle(wipe).animationDelay) : -1,
      wipeColour: wipe ? getComputedStyle(wipe).backgroundColor : '',
      barColour: bar ? getComputedStyle(bar).backgroundColor : '',
      barHeight: bar ? Math.round(bar.getBoundingClientRect().height) : 0,
      headerHeight: header ? Math.round(header.getBoundingClientRect().height) : 0,
      hasRule: Boolean(root?.querySelector('.bz-intro__rule')),
      heroLetters: (document.querySelector('.hm-hero__word-text')?.textContent || '').trim().length,
      headerLogo: headerLogo?.getAttribute('src') || '',
      headerLogoSrcset: headerLogo?.getAttribute('srcset') || '',
    };
  });
  const introStaggered = introState.sliceDelays.length > 1 && introState.sliceDelays.every((delay, index) => index === 0 || delay > introState.sliceDelays[index - 1]);
  check(
    'logo intro uses the official Brandzy asset with a staggered letter build, settled mark and blue wipe over the header height',
    introState.present &&
      introState.ariaHidden === 'true' &&
      introState.pointerEvents === 'none' &&
      introState.position === 'fixed' &&
      introState.logoHref === '/brand/brandzy-logo-official.png' &&
      introState.viewBox === '0 150 1552 640' &&
      introState.blend === 'lighten' &&
      introState.slices === 7 &&
      introState.sliceAnims.every((name) => name === 'bz-slice-in') &&
      introStaggered &&
      introState.settleDelay > introState.sliceDelays[introState.sliceDelays.length - 1] &&
      introState.wipeAnim === 'bz-wipe' &&
      introState.wipeDelay > introState.settleDelay &&
      introState.wipeColour === 'rgb(0, 98, 245)' &&
      introState.barColour === 'rgb(17, 17, 17)' &&
      introState.barHeight === introState.headerHeight &&
      introState.hasRule &&
      introState.heroLetters === 7 &&
      introState.headerLogo === '/brand/brandzy-logo-official.png' &&
      introState.headerLogoSrcset.includes('brandzy-logo-official-160.png') &&
      introState.headerLogoSrcset.includes('brandzy-logo-official-420.png'),
    `asset=${introState.logoHref}; slices=${introState.slices}; bar=${introState.barHeight}/${introState.headerHeight}; wipe=${introState.wipeColour}`,
  );
  const introRemoved = await introPage
    .waitForFunction(() => !document.querySelector('.bz-intro'), { timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  const introElapsed = Date.now() - introStarted;
  const introHandoff = await introPage.evaluate(() => ({
    headerLogo: document.querySelector('.masthead__logo img')?.getAttribute('src') || '',
    headerLogoLoaded: (() => {
      const img = document.querySelector('.masthead__logo img');
      return Boolean(img && img.complete && img.naturalWidth > 0);
    })(),
    heroLetters: (document.querySelector('.hm-hero__word-text')?.textContent || '').trim().length,
    footerCount: document.querySelectorAll('.hm-footer').length,
  }));
  check(
    'logo intro completes in its reference window and hands over to the settled homepage without blocking use',
    introRemoved &&
      introElapsed > 500 &&
      introElapsed < 4000 &&
      introHandoff.headerLogo === '/brand/brandzy-logo-official.png' &&
      introHandoff.headerLogoLoaded &&
      introHandoff.heroLetters === 7 &&
      introHandoff.footerCount === 1 &&
      introErrors.length === 0,
    `removed=${introRemoved}; ${introElapsed}ms; hero letters=${introHandoff.heroLetters}; errors=${introErrors.join(' | ')}`,
  );
  const introMobile = await introContext.newPage();
  await introMobile.setViewportSize({ width: 390, height: 844 });
  await introMobile.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await introMobile.waitForSelector('.bz-intro', { timeout: 3000 });
  const introMobileState = await introMobile.evaluate(() => {
    const root = document.querySelector('.bz-intro');
    const image = root?.querySelector('.bz-intro__logo image');
    const bar = root?.querySelector('.bz-intro__bar');
    const header = document.querySelector('.site-header');
    const visible = root ? getComputedStyle(root).display !== 'none' && getComputedStyle(root).visibility !== 'hidden' : false;
    const logo = root?.querySelector('.bz-intro__logo');
    const rect = logo?.getBoundingClientRect();
    return {
      visible,
      logoHref: image?.getAttribute('href') || '',
      barHeight: bar ? Math.round(bar.getBoundingClientRect().height) : 0,
      headerHeight: header ? Math.round(header.getBoundingClientRect().height) : 0,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      logoFits: Boolean(rect && rect.left >= 0 && rect.right <= window.innerWidth + 1),
    };
  });
  check(
    'mobile logo intro uses the responsive official asset, fits the viewport and matches the mobile header height',
    introMobileState.visible &&
      introMobileState.logoHref === '/brand/brandzy-logo-official-420.png' &&
      introMobileState.barHeight === introMobileState.headerHeight &&
      introMobileState.headerHeight === 66 &&
      !introMobileState.overflow &&
      introMobileState.logoFits,
    JSON.stringify(introMobileState),
  );
  await introContext.close();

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
  await navPage
    .waitForFunction(() => {
      const el = document.querySelector('.skip-link');
      return el && el.getBoundingClientRect().top >= 0;
    }, { timeout: 2000 })
    .catch(() => {});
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

  const firstMegaToggle = navPage.locator('#services-dropdown .services-mega__toggle').first();
  await firstMegaToggle.click();
  await navPage.waitForSelector('#mega-types-seo');
  const seoMega = await navPage.evaluate(() => ({
    count: document.querySelectorAll('#mega-types-seo a[href^="/services/search-engine-optimization/"]').length,
    names: Array.from(document.querySelectorAll('#mega-types-seo a[href^="/services/search-engine-optimization/"]')).map((a) => a.textContent.trim()),
    expanded: document.querySelector('#services-dropdown .services-mega__toggle')?.getAttribute('aria-expanded'),
  }));
  check(
    'mega-menu reveals the 19 SEO types progressively',
    seoMega.count === 19 && seoMega.expanded === 'true' && seoMega.names.includes('On-Page SEO') && seoMega.names.includes('Agentic AI SEO'),
    `count=${seoMega.count} expanded=${seoMega.expanded}`,
  );
  const secondMegaToggle = navPage.locator('#services-dropdown .services-mega__toggle').nth(1);
  await secondMegaToggle.click();
  await navPage.waitForSelector('#mega-types-analytics-reporting');
  const megaSwitch = await navPage.evaluate(() => ({
    seoOpen: Boolean(document.getElementById('mega-types-seo')),
    analyticsLinks: document.querySelectorAll('#mega-types-analytics-reporting a[href^="/services/analytics-and-reporting/"]').length,
  }));
  check(
    'mega-menu accordion keeps one service open and shows all 35 analytics and reporting types',
    !megaSwitch.seoOpen && megaSwitch.analyticsLinks === 35,
    JSON.stringify(megaSwitch),
  );
  await secondMegaToggle.focus();
  await navPage.keyboard.press('Enter');
  const megaKeyboardClosed = await secondMegaToggle.getAttribute('aria-expanded');
  await navPage.keyboard.press('Space');
  const megaKeyboardOpen = await secondMegaToggle.getAttribute('aria-expanded');
  check(
    'mega-menu type accordion toggles with Enter and Space',
    megaKeyboardClosed === 'false' && megaKeyboardOpen === 'true',
    `closed=${megaKeyboardClosed} open=${megaKeyboardOpen}`,
  );
  const semMegaToggle = navPage.locator('#services-dropdown .services-mega__toggle[aria-label*="Search Engine Marketing types"]');
  await semMegaToggle.click();
  await navPage.waitForSelector('#mega-types-search-engine-marketing');
  const semMega = await navPage.evaluate(() => ({
    links: document.querySelectorAll('#mega-types-search-engine-marketing a[href^="/services/search-engine-marketing/"]').length,
    names: Array.from(document.querySelectorAll('#mega-types-search-engine-marketing a[href^="/services/search-engine-marketing/"]')).map((a) => a.textContent.trim()),
    analyticsOpen: Boolean(document.getElementById('mega-types-analytics-reporting')),
  }));
  const socialMegaToggle = navPage.locator('#services-dropdown .services-mega__toggle[aria-label*="Social Media Marketing types"]');
  await socialMegaToggle.click();
  await navPage.waitForSelector('#mega-types-social-media-marketing');
  const socialMega = await navPage.evaluate(() => ({
    links: document.querySelectorAll('#mega-types-social-media-marketing a[href^="/services/social-media-marketing/"]').length,
    names: Array.from(document.querySelectorAll('#mega-types-social-media-marketing a[href^="/services/social-media-marketing/"]')).map((a) => a.textContent.trim()),
    semOpen: Boolean(document.getElementById('mega-types-search-engine-marketing')),
  }));
  check(
    'mega-menu reveals all 15 SEM entries and all 21 Social entries including 8 platforms, one service at a time',
    semMega.links === 15 &&
      ['Display Advertising', 'Remarketing / Retargeting Ads', 'Shopping Ads', 'Video Search Advertising', 'Performance-Based SEM', 'Voice Search Advertising'].every((name) => semMega.names.includes(name)) &&
      !semMega.analyticsOpen &&
      socialMega.links === 21 &&
      ['Facebook', 'Instagram', 'LinkedIn', 'YouTube', 'X (Twitter)', 'Pinterest', 'Snapchat', 'WhatsApp'].every((name) => socialMega.names.includes(name)) &&
      !socialMega.semOpen,
    `sem=${semMega.links} social=${socialMega.links}`,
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

  const overviewTypeRoutes = new Set();
  const overviewToggleFailures = [];
  for (let index = 0; index < SERVICE_REGISTRY.length; index += 1) {
    const service = SERVICE_REGISTRY[index];
    const card = navPage.locator('.service-card').nth(index);
    const toggle = card.locator('.service-card__toggle');
    await toggle.click();
    await card.locator('.service-card__taxonomy').waitFor({ state: 'visible' });
    const opened = await card.evaluate((node) => ({
      expanded: node.querySelector('.service-card__toggle')?.getAttribute('aria-expanded'),
      categories: node.querySelectorAll('.service-card__category').length,
      links: Array.from(node.querySelectorAll('.service-card__type-links a')).map((a) => a.getAttribute('href')),
    }));
    opened.links.forEach((href) => overviewTypeRoutes.add(href));
    await toggle.click();
    await card.locator('.service-card__taxonomy').waitFor({ state: 'detached' });
    const closed = await toggle.getAttribute('aria-expanded');
    if (
      opened.expanded !== 'true' ||
      opened.categories !== service.taxonomy.categories.length ||
      opened.links.length !== service.typeCount ||
      closed !== 'false'
    ) {
      overviewToggleFailures.push(`${service.num} ${service.id}: expanded=${opened.expanded} categories=${opened.categories} links=${opened.links.length} closed=${closed}`);
    }
  }
  check(
    'every services overview card expands and collapses its categories and types',
    overviewToggleFailures.length === 0,
    overviewToggleFailures.join(' | '),
  );
  const canonicalTypeRouteList = SERVICE_TYPE_ROUTES.map((entry) => entry.route).sort();
  check(
    `services overview exposes all ${SERVICE_TYPE_ROUTES.length} canonical type links with no duplicates`,
    overviewTypeRoutes.size === canonicalTypeRouteList.length &&
      canonicalTypeRouteList.every((route) => overviewTypeRoutes.has(route)),
    `overview=${overviewTypeRoutes.size} canonical=${canonicalTypeRouteList.length}`,
  );

  await navPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  const homeIndexOrder = await navPage.evaluate(() =>
    Array.from(document.querySelectorAll('.hm-band')).map((row) => ({
      num: (row.querySelector('.hm-band__num')?.textContent || '').replace(/\s+/g, ' ').trim(),
      name: (row.querySelector('.hm-band__title')?.textContent || '').replace(/\s+/g, ' ').trim(),
      statusLabel: (row.querySelector('.hm-band__status')?.textContent || '').replace(/\s+/g, ' ').trim(),
      route: row.getAttribute('href') || '',
    })),
  );
  check(
    'homepage service bands match canonical 01–12 order, routes and status labels',
    JSON.stringify(homeIndexOrder) === JSON.stringify(CANONICAL_ROWS),
    homeIndexOrder.map((item) => `${item.num} ${item.name}`).join('; '),
  );
  const footerOrder = await navPage.evaluate(() => {
    const column = document.querySelector('.hm-footer .hm-footer__col--services');
    return Array.from(column?.querySelectorAll('a') || []).map((link) => ({
      name: Array.from(link.childNodes)
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent || '')
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
      route: link.getAttribute('href') || '',
    }));
  });
  const expectedFooter = [
    ...CANONICAL_SERVICES.map((service) => ({ name: service.name, route: service.route })),
    { name: 'All services', route: '/services' },
  ];
  check(
    'compact footer service links follow canonical order and names',
    JSON.stringify(footerOrder) === JSON.stringify(expectedFooter),
    footerOrder.map((item) => item.name).join('; '),
  );
  await navPage.evaluate(() => window.scrollTo(0, 0));
  await navPage.waitForTimeout(1250);
  const wordBase = await navPage.evaluate(() => {
    const word = document.querySelector('.hm-hero__word');
    const text = document.querySelector('.hm-hero__word-text');
    const wordStyle = word ? getComputedStyle(word) : null;
    const textStyle = text ? getComputedStyle(text) : null;
    const pseudos = [
      word ? getComputedStyle(word, '::before') : null,
      word ? getComputedStyle(word, '::after') : null,
      text ? getComputedStyle(text, '::before') : null,
      text ? getComputedStyle(text, '::after') : null,
    ];
    const rect = text?.getBoundingClientRect();
    return {
      layers: word ? word.querySelectorAll('*').length : 0,
      old3d: Boolean(document.querySelector('.hm-word3d, .hm-word3d__depth, .hm-word3d__bevel, .hm-word3d__sheen')),
      text: (text?.textContent || '').trim(),
      color: textStyle?.color || '',
      fill: textStyle?.webkitTextFillColor || '',
      strokeWidth: textStyle?.webkitTextStrokeWidth || '',
      textShadow: textStyle?.textShadow || '',
      filter: textStyle?.filter || '',
      backgroundImage: textStyle?.backgroundImage || '',
      wordShadow: wordStyle?.textShadow || '',
      wordFilter: wordStyle?.filter || '',
      wordBackground: wordStyle?.backgroundImage || '',
      pseudoContent: pseudos.map((style) => style?.content || 'none').join(','),
      pseudoShadow: pseudos.every((style) => !style || (style.textShadow === 'none' && style.filter === 'none')),
      pseudoBackground: pseudos.every((style) => !style || (style.backgroundImage === 'none' && style.boxShadow === 'none')),
      weight: Number(textStyle?.fontWeight || 0),
      family: textStyle?.fontFamily || '',
      tracking: wordStyle ? parseFloat(wordStyle.letterSpacing) || 0 : 0,
      transform: wordStyle?.transform || '',
      clipPath: wordStyle?.clipPath || '',
      width: rect ? Math.round(rect.width) : 0,
      fits: Boolean(rect && rect.left >= -1 && rect.right <= window.innerWidth + 1),
    };
  });
  check(
    'hero wordmark is a warm-white 3D editorial type layer with per-letter spans and deep-blue extrusion',
    wordBase.layers === 8 &&
      !wordBase.old3d &&
      wordBase.text === 'BRANDZY' &&
      wordBase.color === 'rgb(248, 246, 237)' &&
      wordBase.fill === 'rgb(248, 246, 237)' &&
      wordBase.strokeWidth === '0px' &&
      wordBase.textShadow === 'none' &&
      wordBase.filter === 'none' &&
      wordBase.backgroundImage === 'none' &&
      wordBase.wordShadow === 'none' &&
      wordBase.wordFilter === 'none' &&
      wordBase.wordBackground === 'none' &&
      wordBase.pseudoContent === 'none,none,none,none' &&
      wordBase.pseudoShadow &&
      wordBase.pseudoBackground &&
      wordBase.weight >= 800 &&
      wordBase.family.includes('Manrope') &&
      wordBase.tracking < 0 &&
      wordBase.transform === 'none' &&
      wordBase.clipPath === 'none' &&
      wordBase.fits,
    `text=${wordBase.text}; weight=${wordBase.weight}; tracking=${wordBase.tracking}; stroke=${wordBase.strokeWidth}; shadow=${wordBase.textShadow}; filter=${wordBase.filter}; pseudo=${wordBase.pseudoContent}; width=${wordBase.width}`,
  );
  await navPage.evaluate(() => window.scrollTo(0, 560));
  await navPage.waitForTimeout(360);
  const wordAfterScroll = await navPage.evaluate(() => {
    const word = document.querySelector('.hm-hero__word');
    const text = document.querySelector('.hm-hero__word-text');
    return {
      transform: word ? getComputedStyle(word).transform : '',
      color: text ? getComputedStyle(text).color : '',
      clipPath: word ? getComputedStyle(word).clipPath : '',
    };
  });
  check(
    'clean hero wordmark stays flat, crisp and unclipped while scrolling',
    wordAfterScroll.transform === 'none' &&
      wordAfterScroll.color === 'rgb(248, 246, 237)' &&
      wordAfterScroll.clipPath === 'none',
    JSON.stringify(wordAfterScroll),
  );

  // ── Ecosystem stability, rapid switching and offscreen pause ─────────────
  const ecoSnapshot = () =>
    navPage.evaluate(() => {
      const eco = document.querySelector('.hm-eco');
      const stage = document.querySelector('.hm-eco__stage');
      if (!eco || !stage) return null;
      const sr = stage.getBoundingClientRect();
      const panel = document.querySelector('.hm-eco__panel');
      const pr = panel?.getBoundingClientRect();
      const hub = document.querySelector('.hm-eco__hub');
      const hr = hub?.getBoundingClientRect();
      return {
        active: eco.getAttribute('data-active') || '',
        pinned: eco.getAttribute('data-pinned') || '',
        text: (document.querySelector('.hm-eco__panel-text')?.textContent || '').trim(),
        selected: Array.from(document.querySelectorAll('.hm-eco__node'))
          .filter((n) => n.getAttribute('aria-pressed') === 'true')
          .map((n) => n.dataset.capability || ''),
        panel: pr ? { w: +pr.width.toFixed(1), h: +pr.height.toFixed(1), left: +(pr.left - sr.left).toFixed(1) } : null,
        hub: hr ? { w: +hr.width.toFixed(1), h: +hr.height.toFixed(1) } : null,
        nodes: Array.from(document.querySelectorAll('.hm-eco__node')).map((n) => {
          const r = n.getBoundingClientRect();
          return {
            id: n.dataset.capability || '',
            x: +(r.left + r.width / 2 - sr.left).toFixed(1),
            y: +(r.top + r.height / 2 - sr.top).toFixed(1),
            active: n.classList.contains('is-active'),
            related: n.classList.contains('is-related'),
          };
        }),
        linesOn: document.querySelectorAll('.hm-eco__line.is-on').length,
        arcsLit: document.querySelectorAll('.hm-eco__arc.is-lit').length,
      };
    });
  const sameEcoGeometry = (a, b) =>
    Boolean(a && b && a.panel && b.panel && a.hub && b.hub) &&
    Math.abs(a.panel.w - b.panel.w) < 0.8 &&
    Math.abs(a.panel.h - b.panel.h) < 0.8 &&
    Math.abs(a.panel.left - b.panel.left) < 0.8 &&
    Math.abs(a.hub.w - b.hub.w) < 0.8 &&
    Math.abs(a.hub.h - b.hub.h) < 0.8 &&
    a.nodes.every((node, index) => {
      const next = b.nodes[index];
      return Boolean(next) && Math.abs(node.x - next.x) < 0.8 && Math.abs(node.y - next.y) < 0.8;
    });

  await navPage.locator('#ecosystem').scrollIntoViewIfNeeded();
  await navPage.waitForSelector('.hm-eco__stage.is-visible');
  await navPage.waitForTimeout(950);
  await navPage.mouse.move(3, 3);
  await navPage.waitForTimeout(120);
  const ecoIdle = await ecoSnapshot();
  const ecoIds = ['strategy', 'branding', 'content', 'web', 'search', 'analytics', 'performance', 'growth'];
  const ecoBoxes = await navPage.locator('.hm-eco__node').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }),
  );
  await navPage.evaluate(() => {
    const q = (sel) => Array.from(document.querySelectorAll(sel));
    window.__ecoRefs = {
      nodes: q('.hm-eco__node'),
      arcs: q('.hm-eco__arc'),
      lines: q('.hm-eco__line'),
      panel: q('[data-eco-swap]'),
    };
  });

  const contentNode = navPage.locator('.hm-eco__node').nth(2);
  await contentNode.hover();
  await navPage.waitForTimeout(300);
  const ecoHoverPreview = await ecoSnapshot();
  await contentNode.click();
  await navPage.waitForTimeout(300);
  const ecoPinned = await ecoSnapshot();
  await navPage.mouse.move(3, 3);
  await navPage.waitForTimeout(320);
  const ecoPinnedLeft = await ecoSnapshot();
  await navPage.locator('.hm-eco__node').nth(6).hover();
  await navPage.waitForTimeout(300);
  const ecoOtherPreview = await ecoSnapshot();
  await navPage.mouse.move(3, 3);
  await navPage.waitForTimeout(320);
  const ecoBackPinned = await ecoSnapshot();
  await contentNode.hover();
  await contentNode.click();
  await navPage.waitForTimeout(160);
  const ecoUnpinned = await ecoSnapshot();
  await navPage.mouse.move(ecoBoxes[2].x + 8, ecoBoxes[2].y + 6, { steps: 3 });
  await navPage.waitForTimeout(200);
  const ecoStillDefault = await ecoSnapshot();
  await navPage.mouse.move(3, 3);
  await navPage.waitForTimeout(180);
  const pinBehaviourOk =
    ecoHoverPreview.active === 'content' &&
    ecoHoverPreview.pinned === 'none' &&
    ecoHoverPreview.selected.length === 0 &&
    ecoHoverPreview.linesOn === 1 &&
    ecoHoverPreview.arcsLit === 4 &&
    ecoPinned.active === 'content' &&
    ecoPinned.pinned === 'content' &&
    ecoPinned.selected.join() === 'content' &&
    ecoPinnedLeft.active === 'content' &&
    ecoPinnedLeft.pinned === 'content' &&
    ecoPinnedLeft.selected.join() === 'content' &&
    ecoPinnedLeft.linesOn === 1 &&
    ecoPinnedLeft.arcsLit === 4 &&
    ecoOtherPreview.active === 'performance' &&
    ecoOtherPreview.pinned === 'content' &&
    ecoOtherPreview.selected.join() === 'content' &&
    ecoOtherPreview.nodes[6].active &&
    !ecoOtherPreview.nodes[2].active &&
    ecoBackPinned.active === 'content' &&
    ecoBackPinned.pinned === 'content' &&
    ecoBackPinned.linesOn === 1 &&
    ecoUnpinned.active === 'none' &&
    ecoUnpinned.pinned === 'none' &&
    ecoUnpinned.selected.length === 0 &&
    ecoUnpinned.linesOn === 0 &&
    ecoUnpinned.arcsLit === 0 &&
    ecoUnpinned.text.startsWith('Hover, tap or focus') &&
    ecoStillDefault.active === 'none' &&
    ecoStillDefault.linesOn === 0 &&
    [ecoHoverPreview, ecoPinned, ecoPinnedLeft, ecoOtherPreview, ecoBackPinned, ecoUnpinned, ecoStillDefault].every((snap) => sameEcoGeometry(ecoIdle, snap));
  check(
    'hover previews, click pins, mouseleave keeps the pinned selection, hover returns to it and clicking the pinned node again resets to default',
    pinBehaviourOk,
    JSON.stringify({
      hover: [ecoHoverPreview.active, ecoHoverPreview.pinned],
      pinnedLeft: [ecoPinnedLeft.active, ecoPinnedLeft.pinned, ecoPinnedLeft.selected],
      other: [ecoOtherPreview.active, ecoOtherPreview.pinned],
      back: [ecoBackPinned.active, ecoBackPinned.pinned],
      unpinned: [ecoUnpinned.active, ecoUnpinned.pinned, ecoUnpinned.linesOn],
      stillDefault: [ecoStillDefault.active, ecoStillDefault.linesOn],
    }),
  );

  const perCapability = [];
  for (let index = 0; index < ecoIds.length; index += 1) {
    await navPage.locator('.hm-eco__node').nth(index).click();
    await navPage.waitForTimeout(340);
    const snap = await ecoSnapshot();
    perCapability.push({
      id: ecoIds[index],
      ok:
        snap.active === ecoIds[index] &&
        snap.selected.length === 1 &&
        snap.selected[0] === ecoIds[index] &&
        snap.linesOn === 1 &&
        snap.arcsLit === 4 &&
        snap.nodes[index].active &&
        snap.text.length > 20 &&
        sameEcoGeometry(ecoIdle, snap),
    });
  }
  check(
    'ecosystem keeps every node centre, hub and panel box fixed across all eight capability selections',
    perCapability.every((entry) => entry.ok),
    JSON.stringify({ failed: perCapability.filter((entry) => !entry.ok).map((entry) => entry.id), idle: ecoIdle.panel, hub: ecoIdle.hub }),
  );
  const ecoMounted = await navPage.evaluate(() => {
    const refs = window.__ecoRefs;
    if (!refs) return false;
    const q = (sel) => Array.from(document.querySelectorAll(sel));
    return (
      refs.nodes.length === 8 &&
      refs.nodes.every((el, index) => el === q('.hm-eco__node')[index]) &&
      refs.arcs.length > 0 &&
      refs.arcs.every((el, index) => el === q('.hm-eco__arc')[index]) &&
      refs.lines.length === 8 &&
      refs.lines.every((el, index) => el === q('.hm-eco__line')[index]) &&
      refs.panel.length === 3 &&
      refs.panel.every((el, index) => el === q('[data-eco-swap]')[index])
    );
  });
  check(
    'ecosystem keeps every node, spoke, arc and panel text element mounted while switching capabilities',
    ecoMounted,
    JSON.stringify({ mounted: ecoMounted }),
  );

  const hoverSweep = [2, 6, 0, 5, 1, 7, 3, 4, 2, 7, 5];
  for (const index of hoverSweep) {
    await navPage.mouse.move(ecoBoxes[index].x, ecoBoxes[index].y, { steps: 4 });
    await navPage.waitForTimeout(28);
  }
  await navPage.waitForTimeout(380);
  const afterSweep = await ecoSnapshot();
  const hoverSweepOk =
    afterSweep.active === ecoIds[hoverSweep[hoverSweep.length - 1]] &&
    afterSweep.linesOn === 1 &&
    afterSweep.arcsLit === 4 &&
    afterSweep.selected.length === 1 &&
    afterSweep.selected[0] === 'growth' &&
    sameEcoGeometry(ecoIdle, afterSweep);

  const clickOrder = [3, 0, 7, 5, 1, 6, 2, 4];
  for (const index of clickOrder) {
    await navPage.mouse.click(ecoBoxes[index].x, ecoBoxes[index].y);
    await navPage.waitForTimeout(35);
  }
  await navPage.waitForTimeout(420);
  const afterRapid = await ecoSnapshot();
  const rapidClickOk =
    afterRapid.active === ecoIds[clickOrder[clickOrder.length - 1]] &&
    afterRapid.selected.length === 1 &&
    afterRapid.selected[0] === ecoIds[clickOrder[clickOrder.length - 1]] &&
    afterRapid.linesOn === 1 &&
    afterRapid.arcsLit === 4 &&
    afterRapid.text.length > 20 &&
    sameEcoGeometry(ecoIdle, afterRapid);
  check(
    'rapid pointer sweeps and clicks resolve to the newest capability without stale state or geometry shifts',
    hoverSweepOk && rapidClickOk,
    JSON.stringify({
      sweep: { active: afterSweep.active, selected: afterSweep.selected, lines: afterSweep.linesOn },
      rapid: { active: afterRapid.active, selected: afterRapid.selected, lines: afterRapid.linesOn },
    }),
  );

  await navPage.mouse.move(3, 3);
  await navPage.waitForTimeout(120);
  await navPage.locator('.hm-eco__legend--all .hm-eco__chip').nth(4).click();
  await navPage.waitForTimeout(380);
  await navPage.mouse.move(3, 3);
  await navPage.waitForTimeout(160);
  const ecoReset = await ecoSnapshot();
  check(
    'ecosystem returns cleanly to idle with the same panel box and no lingering highlight',
    ecoReset.active === 'none' &&
      ecoReset.selected.length === 0 &&
      ecoReset.linesOn === 0 &&
      ecoReset.arcsLit === 0 &&
      ecoReset.text.startsWith('Hover, tap or focus') &&
      ecoReset.nodes.every((node) => !node.active && !node.related) &&
      sameEcoGeometry(ecoIdle, ecoReset),
    JSON.stringify({ active: ecoReset.active, selected: ecoReset.selected, panel: ecoReset.panel }),
  );

  await navPage.locator('.hm-eco__node').first().focus();
  await navPage.keyboard.press('Tab');
  await navPage.waitForTimeout(180);
  const ecoFocusPreview = await ecoSnapshot();
  await navPage.keyboard.press('Enter');
  await navPage.waitForTimeout(340);
  const ecoKeyboardPin = await ecoSnapshot();
  check(
    'keyboard focus previews a capability and Enter pins it without a pointer',
    ecoFocusPreview.active === 'branding' &&
      ecoFocusPreview.pinned === 'none' &&
      ecoFocusPreview.selected.length === 0 &&
      ecoFocusPreview.linesOn === 1 &&
      ecoFocusPreview.arcsLit === 4 &&
      ecoFocusPreview.nodes[1].active &&
      ecoKeyboardPin.active === 'branding' &&
      ecoKeyboardPin.pinned === 'branding' &&
      ecoKeyboardPin.selected.join() === 'branding' &&
      ecoKeyboardPin.linesOn === 1 &&
      ecoKeyboardPin.arcsLit === 4 &&
      sameEcoGeometry(ecoIdle, ecoFocusPreview) &&
      sameEcoGeometry(ecoIdle, ecoKeyboardPin),
    JSON.stringify({ focus: [ecoFocusPreview.active, ecoFocusPreview.pinned], pin: [ecoKeyboardPin.active, ecoKeyboardPin.pinned, ecoKeyboardPin.selected] }),
  );
  await navPage.locator('.hm-eco__legend--all .hm-eco__chip').nth(1).click();
  await navPage.waitForTimeout(220);
  await navPage.mouse.move(3, 3);
  await navPage.waitForTimeout(140);

  await navPage.evaluate(() => window.scrollTo(0, 0));
  await navPage.waitForTimeout(280);
  const offscreenAnim = await navPage.evaluate(() => {
    const play = (sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).animationPlayState : 'missing';
    };
    return {
      offscreen: Boolean(document.querySelector('.hm-eco')?.classList.contains('is-offscreen')),
      ring: play('.hm-eco__ring'),
      innerRing: play('.hm-eco__ring--inner'),
      float: play('.hm-eco__float'),
      signal: play('.hm-eco__signal span'),
    };
  });
  await navPage.locator('#ecosystem').scrollIntoViewIfNeeded();
  await navPage.waitForTimeout(340);
  const onscreenAnim = await navPage.evaluate(() => {
    const play = (sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).animationPlayState : 'missing';
    };
    return {
      offscreen: Boolean(document.querySelector('.hm-eco')?.classList.contains('is-offscreen')),
      ring: play('.hm-eco__ring'),
      innerRing: play('.hm-eco__ring--inner'),
      float: play('.hm-eco__float'),
      signal: play('.hm-eco__signal span'),
    };
  });
  const pausedAll = [offscreenAnim.ring, offscreenAnim.innerRing, offscreenAnim.float, offscreenAnim.signal].every((v) => v === 'paused');
  const runningAll = [onscreenAnim.ring, onscreenAnim.innerRing, onscreenAnim.float, onscreenAnim.signal].every((v) => v === 'running');
  check(
    'ecosystem decorative animations pause while offscreen and resume in view',
    offscreenAnim.offscreen && pausedAll && !onscreenAnim.offscreen && runningAll,
    JSON.stringify({ offscreen: offscreenAnim, onscreen: onscreenAnim }),
  );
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
  const mobileSeoToggle = mobilePage.locator('#mobile-menu .mobile-drawer__service-toggle').first();
  await mobileSeoToggle.click();
  await mobilePage.waitForSelector('#mobile-types-seo');
  const mobileSeoState = await mobilePage.evaluate(() => ({
    count: document.querySelectorAll('#mobile-types-seo a[href^="/services/search-engine-optimization/"]').length,
    expanded: document.querySelector('#mobile-menu .mobile-drawer__service-toggle')?.getAttribute('aria-expanded'),
  }));
  await mobileSeoToggle.click();
  await mobilePage.waitForFunction(() => !document.getElementById('mobile-types-seo'));
  const mobileSeoCollapsed = await mobileSeoToggle.getAttribute('aria-expanded');
  check(
    'mobile drawer service accordion reveals and collapses 19 SEO types on touch',
    mobileSeoState.count === 19 && mobileSeoState.expanded === 'true' && mobileSeoCollapsed === 'false',
    `count=${mobileSeoState.count} expanded=${mobileSeoState.expanded} collapsed=${mobileSeoCollapsed}`,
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

  const motionInfo = await motionPage.evaluate(() => {
    const anim = (sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).animationName : '';
    };
    const bg = (sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).backgroundColor : '';
    };
    const colours = new Set();
    for (const sel of ['.hm-hero', '.hm-perspective', '.hm-split__journal', '.hm-contact', '.hm-method']) {
      const el = document.querySelector(sel);
      if (el) colours.add(getComputedStyle(el).backgroundColor);
    }
    for (const el of document.querySelectorAll('.hm-eco__dot')) colours.add(getComputedStyle(el).backgroundColor);
    return {
      transitionClass: document.querySelector('.page-transition')?.className || '',
      wordAnim: anim('.hm-hero__word-text'),
      floatAnim: anim('.hm-collage'),
      ringAnim: anim('.hm-eco__ring'),
      heroBg: bg('.hm-hero'),
      perspectiveBg: bg('.hm-perspective'),
      contactBg: bg('.hm-contact'),
      journalBg: bg('.hm-split__journal'),
      methodBg: bg('.hm-method'),
      colours: Array.from(colours),
    };
  });
  const sixColours = ['rgb(0, 98, 245)', 'rgb(0, 155, 249)', 'rgb(42, 182, 37)', 'rgb(253, 197, 3)', 'rgb(253, 115, 3)', 'rgb(249, 37, 20)'];
  check(
    'page transition, editorial wordmark entrance, floating collage and ecosystem orbit animations are active',
    motionInfo.transitionClass.includes('page-transition') &&
      motionInfo.wordAnim.includes('hm-word-in') &&
      motionInfo.floatAnim.includes('hm-float') &&
      motionInfo.ringAnim.includes('hm-spin'),
    `word=${motionInfo.wordAnim}; float=${motionInfo.floatAnim}; ring=${motionInfo.ringAnim}`,
  );
  check(
    'homepage sections use the approved blue, yellow, red, cream and six-colour system',
    motionInfo.heroBg === 'rgb(0, 98, 245)' &&
      motionInfo.perspectiveBg === 'rgb(253, 197, 3)' &&
      motionInfo.contactBg === 'rgb(249, 37, 20)' &&
      motionInfo.journalBg === 'rgb(248, 246, 237)' &&
      motionInfo.methodBg === 'rgb(253, 197, 3)' &&
      sixColours.every((colour) => motionInfo.colours.includes(colour)),
    JSON.stringify({ hero: motionInfo.heroBg, persp: motionInfo.perspectiveBg, contact: motionInfo.contactBg, colours: motionInfo.colours }),
  );

  await motionPage.evaluate(() => window.scrollTo(0, 0));
  await motionPage.waitForTimeout(280);
  const wordTiltBase = await motionPage.locator('.hm-hero__word').evaluate((el) => getComputedStyle(el).transform);
  const heroRect = await motionPage.locator('.hm-hero').boundingBox();
  if (heroRect) await motionPage.mouse.move(heroRect.x + heroRect.width * 0.82, heroRect.y + 150);
  await motionPage.waitForTimeout(420);
  const wordTilt = await motionPage.evaluate(() => {
    const word = document.querySelector('.hm-hero__word');
    const text = document.querySelector('.hm-hero__word-text');
    const hero = document.querySelector('.hm-hero');
    return {
      transform: word ? getComputedStyle(word).transform : '',
      color: text ? getComputedStyle(text).color : '',
      px: hero?.style.getPropertyValue('--px') || '',
      py: hero?.style.getPropertyValue('--py') || '',
    };
  });
  check(
    'flat editorial wordmark stays crisp while the hero collage follows the desktop pointer',
    wordTilt.transform === wordTiltBase && wordTilt.color === 'rgb(248, 246, 237)' && wordTilt.px !== '' && wordTilt.py !== '',
    `${wordTiltBase} -> ${wordTilt.transform}; px=${wordTilt.px} py=${wordTilt.py}`,
  );
  await motionPage.mouse.move(8, 8);
  await motionPage.waitForTimeout(360);
  const magnet = motionPage.locator('.hm-hero__actions .magnetic').first();
  const magnetBox = await magnet.boundingBox();
  if (magnetBox) await motionPage.mouse.move(magnetBox.x + magnetBox.width * 0.85, magnetBox.y + magnetBox.height * 0.2);
  await motionPage.waitForTimeout(360);
  const magnetState = await magnet.evaluate((el) => ({
    transform: getComputedStyle(el).transform,
    mx: el.style.getPropertyValue('--mx'),
    my: el.style.getPropertyValue('--my'),
  }));
  check(
    'magnetic hero CTA follows the desktop pointer',
    magnetState.transform !== 'none' && magnetState.transform !== 'matrix(1, 0, 0, 1, 0, 0)' && magnetState.mx !== '' && magnetState.my !== '',
    JSON.stringify(magnetState),
  );
  await motionPage.mouse.move(8, 8);

  await motionPage.locator('#services').scrollIntoViewIfNeeded();
  await motionPage.waitForTimeout(500);
  const firstBand = motionPage.locator('.hm-band').first();
  const bandMoreBefore = await firstBand.locator('.hm-band__more').evaluate((el) => `${getComputedStyle(el).maxHeight}/${getComputedStyle(el).opacity}`);
  await firstBand.hover();
  await motionPage
    .waitForFunction(() => {
      const more = document.querySelector('.hm-band .hm-band__more');
      return Boolean(more) && parseFloat(getComputedStyle(more).maxHeight) > 0;
    }, { timeout: 3000 })
    .catch(() => {});
  await motionPage.waitForTimeout(520);
  const bandState = await firstBand.evaluate((el) => ({
    transform: getComputedStyle(el).transform,
    shadow: getComputedStyle(el).boxShadow,
    more: (() => {
      const m = el.querySelector('.hm-band__more');
      return m ? `${getComputedStyle(m).maxHeight}/${getComputedStyle(m).opacity}` : '';
    })(),
    label: (el.querySelector('.hm-band__link')?.textContent || '').replace(/\s+/g, ' ').trim(),
  }));
  check(
    'service band hover expands detail and adds 3D depth without hiding the label',
    bandState.transform.startsWith('matrix3d') && bandState.shadow !== 'none' && bandState.more !== bandMoreBefore && bandState.more.endsWith('/1') && bandState.label.includes('Explore service'),
    `${bandMoreBefore} -> ${bandState.more}; ${bandState.label}`,
  );
  await motionPage.mouse.move(8, 8);

  await motionPage.locator('#ecosystem').scrollIntoViewIfNeeded();
  await motionPage.waitForTimeout(480);
  const ecoBefore = await motionPage.locator('.hm-eco__panel-text').textContent();
  await motionPage.locator('.hm-eco__node').first().hover();
  await motionPage.waitForTimeout(360);
  const ecoState = await motionPage.evaluate(() => ({
    panel: document.querySelector('.hm-eco__panel-text')?.textContent || '',
    activeLines: document.querySelectorAll('.hm-eco__line.is-on').length,
    active: document.querySelector('.hm-eco')?.getAttribute('data-active') || '',
    nodeActive: Boolean(document.querySelector('.hm-eco__node')?.classList.contains('is-active')),
    text: document.querySelector('.hm-eco__node')?.getAttribute('aria-label') || '',
  }));
  check(
    'ecosystem node hover highlights its connections and updates the panel',
    ecoState.panel !== ecoBefore && ecoState.activeLines === 1 && ecoState.active === 'strategy' && ecoState.nodeActive && ecoState.text.length > 10,
    JSON.stringify({ lines: ecoState.activeLines, active: ecoState.active, panel: ecoState.panel.slice(0, 44) }),
  );
  await motionPage.mouse.move(8, 8);

  await motionPage.locator('#featured-work').scrollIntoViewIfNeeded();
  await motionPage.waitForTimeout(480);
  const workCard = motionPage.locator('.hm-work-card').first();
  await workCard.hover();
  await motionPage.waitForTimeout(480);
  const workState = await motionPage.evaluate(() => {
    const card = document.querySelector('.hm-work-card');
    const link = card?.querySelector('.hm-text-link');
    const badge = card?.querySelector('.hm-work-card__badge');
    const note = card?.querySelector('.hm-work-card__note');
    return {
      transform: card ? getComputedStyle(card).transform : '',
      shadow: card ? getComputedStyle(card).boxShadow : '',
      badge: badge?.textContent?.trim() || '',
      note: note?.textContent?.trim() || '',
      linkVisible: Boolean(link && link.getBoundingClientRect().width > 0),
    };
  });
  check(
    'featured campaign card lifts on hover and keeps its concept label and note clear',
    workState.transform !== 'none' && workState.shadow !== 'none' && workState.badge === 'Conceptual study' && workState.note.includes('Not a client project') && workState.linkVisible,
    JSON.stringify(workState),
  );
  await motionPage.mouse.move(8, 8);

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
  await motionPage.locator('#services').scrollIntoViewIfNeeded();
  await motionPage.waitForTimeout(700);
  const firstBandLink = motionPage.locator('.hm-band').first();
  await firstBandLink.focus();
  // Wait for the focus transition to actually start; a cold load can delay the first frame.
  await motionPage
    .waitForFunction(() => {
      const more = document.querySelector('.hm-band .hm-band__more');
      return Boolean(more) && parseFloat(getComputedStyle(more).maxHeight) > 0;
    }, { timeout: 3000 })
    .catch(() => {});
  await motionPage.waitForTimeout(480);
  const bandFocus = await firstBandLink.evaluate((el) => {
    const more = el.querySelector('.hm-band__more');
    const art = el.querySelector('.hm-band__art .editorial-art');
    return {
      href: el.getAttribute('href') || '',
      focusVisible: el.matches(':focus-visible'),
      moreHeight: more ? getComputedStyle(more).maxHeight : '',
      moreOpacity: more ? getComputedStyle(more).opacity : '',
      artTransform: art ? getComputedStyle(art).transform : '',
      status: el.querySelector('.hm-band__status')?.textContent?.trim() || '',
    };
  });
  check(
    'keyboard focus on a service band expands its detail, tilts the art and keeps status visible',
    bandFocus.href === '/services/search-engine-optimization' &&
      bandFocus.focusVisible &&
      parseFloat(bandFocus.moreHeight) > 0 &&
      bandFocus.moreOpacity === '1' &&
      bandFocus.artTransform !== 'none' &&
      bandFocus.status.length > 0,
    JSON.stringify(bandFocus),
  );

  await motionPage.locator('#ecosystem').scrollIntoViewIfNeeded();
  await motionPage.waitForTimeout(600);
  const ecoButton = motionPage.locator('.hm-eco__node').nth(1);
  await ecoButton.focus();
  await motionPage.keyboard.press('Enter');
  await motionPage.waitForTimeout(360);
  const ecoKeyboard = await motionPage.evaluate(() => ({
    pressed: document.querySelectorAll('.hm-eco__node')[1]?.getAttribute('aria-pressed') || '',
    lines: document.querySelectorAll('.hm-eco__line.is-on').length,
    panel: document.querySelector('.hm-eco__panel-text')?.textContent || '',
  }));
  check(
    'ecosystem nodes work from the keyboard and highlight one connection set',
    ecoKeyboard.pressed === 'true' && ecoKeyboard.lines === 1 && ecoKeyboard.panel.length > 20,
    JSON.stringify({ pressed: ecoKeyboard.pressed, lines: ecoKeyboard.lines }),
  );

  await motionPage.locator('#journal').scrollIntoViewIfNeeded();
  await motionPage.waitForTimeout(600);
  const journalState = await motionPage.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.hm-journal-card'));
    return {
      count: cards.length,
      links: cards.map((card) => card.querySelector('h3 a')?.getAttribute('href') || ''),
      hiddenLabels: cards.every((card) => card.querySelector('.editorial-art')?.getAttribute('aria-hidden') === 'true'),
    };
  });
  check(
    'homepage journal shows three linked, labelled editorial thumbnails',
    journalState.count === 3 && journalState.links.every((href) => href.startsWith('/resources/')) && journalState.hiddenLabels,
    JSON.stringify(journalState),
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
  await reducePage.waitForSelector('.home-v3');
  await reducePage.waitForSelector('.hm-contact');
  await reducePage.waitForTimeout(260);
  const reducedInfo = await reducePage.evaluate(() => {
    const anim = (sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).animationName : 'missing';
    };
    const wipe = (sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el, '::after').content : 'missing';
    };
    return {
      pending: document.querySelectorAll('.reveal-pending').length,
      pageTransition: document.querySelectorAll('.page-transition').length,
      introPresent: Boolean(document.querySelector('.bz-intro')),
      wordAnim: anim('.hm-hero__word-text'),
      floatAnim: anim('.hm-collage'),
      ringAnim: anim('.hm-eco__ring'),
      portraitAnim: anim('.hm-portraits'),
      wipePerspective: wipe('.hm-perspective'),
      scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
    };
  });
  check(
    'reduced motion removes kinetic, float, orbit and wipe animations and page turns',
    reducedInfo.pending === 0 &&
      reducedInfo.pageTransition === 0 &&
      reducedInfo.introPresent === false &&
      [reducedInfo.wordAnim, reducedInfo.floatAnim, reducedInfo.ringAnim, reducedInfo.portraitAnim].every((value) => value === 'none') &&
      ['none', '""', ''].includes(reducedInfo.wipePerspective) &&
      reducedInfo.scrollBehavior === 'auto',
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
  const touchState = await touchPage.evaluate(() => ({
    homeHero: Boolean(document.querySelector('.hm-hero')),
    finePointer: window.matchMedia('(hover: hover) and (pointer: fine)').matches,
    touchBandsExpanded: Array.from(document.querySelectorAll('.hm-band__more')).every((el) => getComputedStyle(el).opacity === '1'),
  }));

  const mobileEcoSnapshot = () =>
    touchPage.evaluate(() => {
      const panel = document.querySelector('.hm-eco__panel');
      const pr = panel?.getBoundingClientRect();
      const hub = document.querySelector('.hm-eco__hub');
      const hr = hub?.getBoundingClientRect();
      return {
        active: document.querySelector('.hm-eco')?.getAttribute('data-active') || '',
        text: (document.querySelector('.hm-eco__panel-text')?.textContent || '').trim(),
        panel: pr ? { w: +pr.width.toFixed(1), h: +pr.height.toFixed(1) } : null,
        hub: hr ? { w: +hr.width.toFixed(1), h: +hr.height.toFixed(1) } : null,
        linesOn: document.querySelectorAll('.hm-eco__line.is-on').length,
        arcsLit: document.querySelectorAll('.hm-eco__arc.is-lit').length,
        pressed: Array.from(document.querySelectorAll('.hm-eco__node'))
          .filter((n) => n.getAttribute('aria-pressed') === 'true')
          .map((n) => n.dataset.capability || ''),
      };
    });
  await touchPage.locator('#ecosystem').scrollIntoViewIfNeeded();
  await touchPage.waitForTimeout(750);
  const mobileEcoIdle = await mobileEcoSnapshot();
  await touchPage.locator('.hm-eco__node').first().tap();
  await touchPage.waitForTimeout(380);
  const mobileEcoFirst = await mobileEcoSnapshot();
  await touchPage.locator('.hm-eco__node').nth(3).tap();
  await touchPage.waitForTimeout(380);
  const mobileEcoSecond = await mobileEcoSnapshot();
  const mobileSameBox = (a, b) =>
    Boolean(a?.panel && b?.panel && a?.hub && b?.hub) &&
    Math.abs(a.panel.w - b.panel.w) < 0.8 &&
    Math.abs(a.panel.h - b.panel.h) < 0.8 &&
    Math.abs(a.hub.w - b.hub.w) < 0.8 &&
    Math.abs(a.hub.h - b.hub.h) < 0.8;
  check(
    'touch selection updates the mobile ecosystem without hover and keeps the panel box fixed',
    mobileEcoFirst.active === 'strategy' &&
      mobileEcoFirst.pressed.join() === 'strategy' &&
      mobileEcoFirst.linesOn === 1 &&
      mobileEcoFirst.arcsLit === 4 &&
      mobileEcoFirst.text.length > 20 &&
      mobileEcoSecond.active === 'web' &&
      mobileEcoSecond.pressed.join() === 'web' &&
      mobileEcoSecond.linesOn === 1 &&
      mobileEcoSecond.arcsLit === 4 &&
      mobileSameBox(mobileEcoIdle, mobileEcoFirst) &&
      mobileSameBox(mobileEcoIdle, mobileEcoSecond),
    JSON.stringify({
      idle: mobileEcoIdle.panel,
      first: { active: mobileEcoFirst.active, panel: mobileEcoFirst.panel, pressed: mobileEcoFirst.pressed },
      second: { active: mobileEcoSecond.active, panel: mobileEcoSecond.panel, pressed: mobileEcoSecond.pressed },
    }),
  );

  await touchPage.evaluate(() => window.scrollTo(0, 0));
  await touchPage.waitForTimeout(200);
  await touchPage.locator('.menu-toggle').tap();
  await touchPage.waitForSelector('#mobile-menu');
  await touchPage.locator('#mobile-menu a[href="/about"]').first().tap();
  await touchPage.waitForFunction(() => window.location.pathname === '/about' && document.querySelector('h1')?.textContent?.includes('A studio built'));
  check(
    'touch device expands service details without hover and supports tap navigation',
    touchState.homeHero && !touchState.finePointer && touchState.touchBandsExpanded && (await touchPage.locator('h1').innerText()).startsWith('A studio built'),
    JSON.stringify(touchState),
  );
  check('no console or network errors on touch or desktop motion checks', touchErrors.length === 0 && motionErrors.length === 0, [...motionErrors, ...touchErrors].join(' | '));
  await touchContext.close();

  // ── Service taxonomy pages, type routes, readability and colour audits ────
  const taxonomyContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const taxonomyPage = await taxonomyContext.newPage();
  const taxonomyErrors = [];
  trackPage(taxonomyPage, taxonomyErrors);

  const taxonomyFailures = [];
  for (const service of SERVICE_REGISTRY) {
    taxonomyErrors.length = 0;
    await taxonomyPage.goto(`${BASE}${service.route}`, { waitUntil: 'networkidle' });
    await taxonomyPage.waitForSelector('#service-types-title');
    const info = await taxonomyPage.evaluate(() => {
      const isVisible = (el) => {
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return (
          el.offsetParent !== null &&
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          rect.width > 0 &&
          rect.height > 0
        );
      };
      const groups = Array.from(document.querySelectorAll('.taxonomy-group'));
      const anchorLinks = Array.from(document.querySelectorAll('.service-taxonomy-section a[href^="#"]'));
      const missingAnchors = anchorLinks
        .map((a) => a.getAttribute('href'))
        .filter((href) => href && href.length > 1 && !document.querySelector(href));
      return {
        categories: groups.length,
        allExpanded: groups.every((group) => group.querySelector('.taxonomy-group__trigger')?.getAttribute('aria-expanded') === 'true'),
        panels: document.querySelectorAll('.taxonomy-group__panel').length,
        groups: groups.map((group) => ({
          id: group.id,
          name: group.querySelector('.taxonomy-group__title > span')?.textContent?.trim() || '',
          summary: group.querySelector('.taxonomy-group__summary')?.textContent?.trim() || '',
          summaryVisible: isVisible(group.querySelector('.taxonomy-group__summary')),
          types: Array.from(group.querySelectorAll('.taxonomy-type')).map((type) => {
            const nameEl = type.querySelector('.taxonomy-type__name');
            const descEl = type.querySelector('.taxonomy-type__description');
            const tagEls = Array.from(type.querySelectorAll('.taxonomy-type__offering-tags li'));
            return {
              name: nameEl?.textContent?.trim() || '',
              nameVisible: isVisible(nameEl),
              description: descEl?.textContent?.trim() || '',
              descriptionVisible: isVisible(descEl),
              offerings: tagEls.map((li) => li.textContent?.trim() || ''),
              offeringsVisible: tagEls.length > 0 && tagEls.every(isVisible),
              href: type.querySelector('.taxonomy-type__link')?.getAttribute('href') || '',
              source: type.querySelector('.taxonomy-type__source')?.textContent?.trim() || '',
            };
          }),
        })),
        availability: document.querySelector('.taxonomy-availability p')?.textContent?.replace(/\s+/g, ' ').trim() || '',
        count: document.querySelector('.taxonomy-availability__count')?.textContent?.replace(/\s+/g, ' ').trim() || '',
        missingAnchors,
        overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      };
    });
    const expectedGroups = service.taxonomy.categories.map((group) => ({
      id: `category-${group.id}`,
      name: group.name,
      summary: group.summary,
      types: group.types.map((item) => ({
        name: item.name,
        description: item.description,
        offerings: item.offerings.map((offering) => offering.name),
        href: `${service.route}/${item.id}`,
        source: item.source === 'reference' ? 'Reference sub-service' : 'Brandzy addition',
      })),
    }));
    const renderedGroups = info.groups.map((group) => ({
      id: group.id,
      name: group.name,
      summary: group.summary,
      types: group.types.map((type) => ({
        name: type.name,
        description: type.description,
        offerings: type.offerings,
        href: type.href,
        source: type.source,
      })),
    }));
    const expectedTypeCount = service.taxonomy.categories.reduce((total, group) => total + group.types.length, 0);
    const renderedTypeCount = info.groups.reduce((total, group) => total + group.types.length, 0);
    const expectedOfferingCount = service.taxonomy.categories.reduce(
      (total, group) => total + group.types.reduce((sum, item) => sum + item.offerings.length, 0),
      0,
    );
    const renderedOfferingCount = info.groups.reduce(
      (total, group) => total + group.types.reduce((sum, type) => sum + type.offerings.length, 0),
      0,
    );
    const inventoryOk = JSON.stringify(renderedGroups) === JSON.stringify(expectedGroups);
    const visibleOk =
      info.allExpanded &&
      info.panels === service.categoryCount &&
      info.groups.every(
        (group) =>
          group.summaryVisible &&
          group.types.every((type) => type.nameVisible && type.descriptionVisible && type.offeringsVisible),
      );
    const baseOk =
      info.categories === service.categoryCount &&
      visibleOk &&
      inventoryOk &&
      renderedTypeCount === expectedTypeCount &&
      renderedOfferingCount === expectedOfferingCount &&
      info.availability.includes(service.statusLabel) &&
      info.count.includes(`every type inherits ${service.statusLabel}`) &&
      info.missingAnchors.length === 0 &&
      info.overflow;

    // Detail expansion on an entry in the LAST category, with no parent to open first.
    const lastGroup = service.taxonomy.categories.at(-1);
    const lastType = lastGroup.types.at(-1);
    const panelId = `type-panel-${lastType.id}`;
    const trigger = taxonomyPage
      .locator(`#category-panel-${lastGroup.id} .taxonomy-type__trigger`)
      .last();
    await trigger.click();
    await taxonomyPage.waitForSelector(`#${panelId}`);
    const detailOpen = await taxonomyPage.evaluate((id) => {
      const panel = document.getElementById(id);
      return {
        offerings: panel ? panel.querySelectorAll('.taxonomy-offerings > li').length : 0,
        text: panel?.textContent || '',
        visible: Boolean(panel && panel.getBoundingClientRect().height > 0),
      };
    }, panelId);
    const detailExpanded = await trigger.getAttribute('aria-expanded');
    const detailOk =
      detailExpanded === 'true' &&
      detailOpen.visible &&
      detailOpen.offerings === lastType.offerings.length &&
      lastType.offerings.every(
        (offering) => detailOpen.text.includes(offering.name) && detailOpen.text.includes(offering.description),
      );
    await trigger.click();
    await taxonomyPage.waitForFunction((id) => !document.getElementById(id), panelId);
    const detailClosed = await trigger.getAttribute('aria-expanded');

    // Navigation through the visible "Open page" link.
    await taxonomyPage
      .locator(`#category-panel-${lastGroup.id} .taxonomy-type__link`)
      .last()
      .click();
    await taxonomyPage.waitForFunction((path) => window.location.pathname === path, `${service.route}/${lastType.id}`);
    await taxonomyPage.waitForSelector('#type-title');
    const navTitle = (await taxonomyPage.locator('#type-title').innerText()).trim();
    const navigationOk = navTitle === lastType.name && taxonomyErrors.length === 0;

    if (!baseOk || !detailOk || detailClosed !== 'false' || !navigationOk) {
      taxonomyFailures.push(
        `${service.num} ${service.id}: categories=${info.categories}/${service.categoryCount} expanded=${info.allExpanded} panels=${info.panels}/${service.categoryCount} visible=${visibleOk} inventory=${inventoryOk} types=${renderedTypeCount}/${expectedTypeCount} offerings=${renderedOfferingCount}/${expectedOfferingCount} anchors=${info.missingAnchors.join(',')} detail=${detailOk} closed=${detailClosed} nav=${navigationOk}${navTitle ? `(${navTitle})` : ''} overflow=${!info.overflow} errors=${taxonomyErrors.join('|')}`,
      );
    }
  }
  check(
    'all 12 service pages show every category expanded on load with every sub-service, description, offering name and link visible and matching the inventory, plus working detail toggles and navigation',
    taxonomyFailures.length === 0,
    taxonomyFailures.join(' | '),
  );

  // SEM keeps all 15 reference chart entries under its own service, visible at once.
  const semService = SERVICE_REGISTRY.find((service) => service.id === 'search-engine-marketing');
  const semExpectedNames = semService.taxonomy.categories.flatMap((group) => group.types.map((item) => item.name));
  await taxonomyPage.goto(`${BASE}/services/search-engine-marketing`, { waitUntil: 'networkidle' });
  await taxonomyPage.waitForSelector('#service-types-title');
  const semPageNames = (await taxonomyPage.locator('.taxonomy-group__panel .taxonomy-type__name').allInnerTexts()).map((name) => name.trim());
  const semPageCount = await taxonomyPage.locator('.taxonomy-availability__count').innerText();
  const semVisible = await taxonomyPage.evaluate(() => ({
    expanded: Array.from(document.querySelectorAll('.taxonomy-group__trigger')).map((button) => button.getAttribute('aria-expanded')),
    panels: document.querySelectorAll('.taxonomy-group__panel').length,
    visibleTypes: Array.from(document.querySelectorAll('.taxonomy-type__name')).filter((el) => {
      const rect = el.getBoundingClientRect();
      return el.offsetParent !== null && rect.width > 0 && rect.height > 0;
    }).length,
    visibleOfferings: Array.from(document.querySelectorAll('.taxonomy-type__offering-tags li')).filter((el) => el.offsetParent !== null).length,
    overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
  }));
  check(
    'Search Engine Marketing page immediately shows all 15 chart entries across 4 expanded categories with 30 offering names, before any click',
    semVisible.expanded.length === 4 &&
      semVisible.expanded.every((value) => value === 'true') &&
      semVisible.panels === 4 &&
      semVisible.visibleTypes === 15 &&
      semVisible.visibleOfferings === 30 &&
      semVisible.overflow &&
      JSON.stringify(semPageNames) === JSON.stringify(semExpectedNames) &&
      ['Display Advertising', 'Remarketing / Retargeting Ads', 'Shopping Ads', 'Video Search Advertising', 'Performance-Based SEM', 'Voice Search Advertising'].every((name) => semPageNames.includes(name)) &&
      /15 sub-services/.test(semPageCount.replace(/\s+/g, ' ')),
    `count=${semPageNames.length} orderMatch=${JSON.stringify(semPageNames) === JSON.stringify(semExpectedNames)} expanded=${JSON.stringify(semVisible.expanded)} panels=${semVisible.panels} visible=${semVisible.visibleTypes} offerings=${semVisible.visibleOfferings} overflow=${!semVisible.overflow} label=${semPageCount.replace(/\s+/g, ' ').trim()}`,
  );

  // Social Media Marketing shows 13 reference types, 8 platforms and 2 mapped dedicated services, all visible at once.
  await taxonomyPage.goto(`${BASE}/services/social-media-marketing`, { waitUntil: 'networkidle' });
  await taxonomyPage.waitForSelector('#service-types-title');
  const socialPage = await taxonomyPage.evaluate(() => {
    const platformGroup = Array.from(document.querySelectorAll('.taxonomy-group')).find(
      (group) => group.querySelector('.taxonomy-group__title > span')?.textContent?.trim() === 'Platforms we handle',
    );
    const isVisible = (el) => {
      const rect = el.getBoundingClientRect();
      return el.offsetParent !== null && rect.width > 0 && rect.height > 0;
    };
    return {
      mappings: Array.from(document.querySelectorAll('.taxonomy-mappings li a')).map((link) => ({
        name: link.querySelector('.taxonomy-mappings__name')?.textContent?.trim() || '',
        href: link.getAttribute('href') || '',
      })),
      platforms: Array.from(document.querySelectorAll('#category-panel-platforms-we-handle .taxonomy-type__name'))
        .filter(isVisible)
        .map((el) => el.textContent?.trim() || ''),
      platformExpanded: platformGroup?.querySelector('.taxonomy-group__trigger')?.getAttribute('aria-expanded') === 'true',
      count: (document.querySelector('.taxonomy-availability__count')?.textContent || '').replace(/\s+/g, ' ').trim(),
      categories: document.querySelectorAll('.taxonomy-group').length,
      expanded: Array.from(document.querySelectorAll('.taxonomy-group__trigger')).every((button) => button.getAttribute('aria-expanded') === 'true'),
    };
  });
  const socialMappingOk =
    socialPage.mappings.length === 2 &&
    socialPage.mappings.some((item) => item.name === 'Video Marketing' && item.href === '/services/video-marketing') &&
    socialPage.mappings.some((item) => item.name === 'Influencer Marketing' && item.href === '/services/influencer-marketing');
  check(
    'Social Media Marketing page lists all 15 reference names (13 types, 2 mapped services) and all 8 platforms in 5 expanded categories without any click',
    socialMappingOk &&
      socialPage.platformExpanded &&
      socialPage.expanded &&
      socialPage.platforms.length === 8 &&
      ['Facebook', 'Instagram', 'LinkedIn', 'YouTube', 'X (Twitter)', 'Pinterest', 'Snapchat', 'WhatsApp'].every((name) => socialPage.platforms.includes(name)) &&
      socialPage.categories === 5 &&
      /21 sub-services/.test(socialPage.count),
    `mappings=${JSON.stringify(socialPage.mappings)} platforms=${socialPage.platforms.length} expanded=${socialPage.expanded} platformExpanded=${socialPage.platformExpanded} label=${socialPage.count}`,
  );

  await taxonomyPage.goto(`${BASE}/services/search-engine-optimization`, { waitUntil: 'networkidle' });
  await taxonomyPage.waitForSelector('#service-types-title');
  const secondCategory = SERVICE_REGISTRY[0].taxonomy.categories[1];
  const seoSecondTrigger = taxonomyPage.locator('.taxonomy-group__trigger').nth(1);
  const secondPanelId = `category-panel-${secondCategory.id}`;
  const keyboardCategoryInitial = await seoSecondTrigger.getAttribute('aria-expanded');
  await seoSecondTrigger.focus();
  await taxonomyPage.keyboard.press('Enter');
  await taxonomyPage.waitForFunction((id) => !document.getElementById(id), secondPanelId);
  const keyboardCategoryClosed = await seoSecondTrigger.getAttribute('aria-expanded');
  await seoSecondTrigger.focus();
  await taxonomyPage.keyboard.press('Space');
  await taxonomyPage.waitForSelector(`#${secondPanelId}`);
  const keyboardCategoryOpen = await seoSecondTrigger.getAttribute('aria-expanded');
  const firstTypeTrigger = taxonomyPage
    .locator(`#${secondPanelId} .taxonomy-type__trigger[aria-expanded="false"]`)
    .first();
  const targetTypePanel = await firstTypeTrigger.getAttribute('aria-controls');
  const targetTypeTrigger = taxonomyPage.locator(`.taxonomy-type__trigger[aria-controls="${targetTypePanel}"]`);
  await firstTypeTrigger.focus();
  await taxonomyPage.keyboard.press('Enter');
  await taxonomyPage.waitForFunction((id) => Boolean(id && document.getElementById(id)), targetTypePanel);
  const keyboardTypeOpen = await targetTypeTrigger.getAttribute('aria-expanded');
  await targetTypeTrigger.focus();
  await taxonomyPage.keyboard.press('Space');
  await taxonomyPage.waitForFunction((id) => !(id && document.getElementById(id)), targetTypePanel);
  const keyboardTypeClosed = await targetTypeTrigger.getAttribute('aria-expanded');
  check(
    'service category controls start expanded and collapse or reopen with Enter and Space; type detail toggles work with Enter and Space',
    keyboardCategoryInitial === 'true' &&
      keyboardCategoryClosed === 'false' &&
      keyboardCategoryOpen === 'true' &&
      keyboardTypeOpen === 'true' &&
      keyboardTypeClosed === 'false',
    `category=${keyboardCategoryInitial}/${keyboardCategoryClosed}/${keyboardCategoryOpen} type=${keyboardTypeOpen}/${keyboardTypeClosed}`,
  );

  const typeRouteResponses = await Promise.all(
    SERVICE_TYPE_ROUTES.map(async (entry) => {
      const res = await fetch(`${BASE}${entry.route}`);
      return { route: entry.route, status: res.status, html: res.ok ? await res.text() : '' };
    }),
  );
  const badTypeRoutes = typeRouteResponses.filter((item) => item.status !== 200 || !item.html.includes('<div id="root">'));
  check(
    `all ${SERVICE_TYPE_ROUTES.length} service type routes return 200 on direct load`,
    SERVICE_TYPE_ROUTES.length === 162 && badTypeRoutes.length === 0,
    `routes=${SERVICE_TYPE_ROUTES.length} bad=${badTypeRoutes.length}`,
  );

  const typePageFailures = [];
  for (const service of SERVICE_REGISTRY) {
    const category = service.taxonomy.categories[0];
    const item = category.types[0];
    const route = `${service.route}/${item.id}`;
    const serviceSlug = service.route.replace('/services/', '');
    taxonomyErrors.length = 0;
    await taxonomyPage.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
    await taxonomyPage.waitForSelector('#type-title');
    const info = await taxonomyPage.evaluate(() => ({
      h1: document.querySelector('h1')?.textContent?.trim() || '',
      offerings: document.querySelectorAll('.offering-list > li').length,
      contextLinks: document.querySelectorAll('.type-context__links a, .type-context__links .type-context__current').length,
      relatedCards: document.querySelectorAll('.related-services__grid .related-card').length,
      relatedServices: document.querySelectorAll('.service-related-strip__grid a').length,
      breadcrumbServices: document.querySelector('.breadcrumb a')?.getAttribute('href') || '',
      breadcrumbParent: document.querySelector('.breadcrumb a[href^="/services/"]')?.getAttribute('href') || '',
      availability: document.querySelector('.taxonomy-availability')?.textContent?.replace(/\s+/g, ' ').trim() || '',
      atAGlance: document.querySelector('.service-type-hero__card dl')?.textContent?.replace(/\s+/g, ' ').trim() || '',
      breadcrumbGroup: document.querySelector('.breadcrumb__group')?.textContent?.trim() || '',
      source: Array.from(document.querySelectorAll('.service-type-hero__card dl div')).find((row) => row.querySelector('dt')?.textContent?.trim() === 'Source')?.querySelector('dd')?.textContent?.trim() || '',
      preselected: document.querySelector('#enquiry-serviceSlug')?.value || '',
      form: Boolean(document.querySelector('#type-enquiry-form')),
      cta: document.querySelector('.service-hero__actions a[href="#type-enquiry"]')?.textContent?.trim() || '',
      overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    }));
    const expectedRelated = Math.min(4, service.typeCount - 1);
    const ok =
      info.h1 === item.name &&
      info.offerings === item.offerings.length &&
      info.contextLinks === category.types.length &&
      info.relatedCards === expectedRelated &&
      info.relatedServices >= 2 &&
      info.breadcrumbServices === '/services' &&
      info.breadcrumbParent === service.route &&
      info.availability.includes(service.statusLabel) &&
      info.atAGlance.includes(`${service.statusLabel} (inherited)`) &&
      info.breadcrumbGroup === category.name &&
      info.source === (item.source === 'reference' ? 'Reference sub-service' : 'Brandzy addition') &&
      info.preselected === serviceSlug &&
      info.form &&
      info.cta.length > 0 &&
      info.overflow &&
      taxonomyErrors.length === 0;
    if (!ok) {
      typePageFailures.push(
        `${route}: h1=${info.h1} offerings=${info.offerings}/${item.offerings.length} context=${info.contextLinks}/${category.types.length} related=${info.relatedCards} parent=${info.breadcrumbParent} group=${info.breadcrumbGroup} source=${info.source} inherited=${info.atAGlance.includes('(inherited)')} preselect=${info.preselected} form=${info.form} cta=${info.cta} overflow=${!info.overflow} errors=${taxonomyErrors.join('|')}`,
      );
    }
  }
  check(
    'every service has a working type page with offerings, sibling links, related services, inherited status and enquiry form',
    typePageFailures.length === 0,
    typePageFailures.join(' | '),
  );

  taxonomyErrors.length = 0;
  await taxonomyPage.goto(`${BASE}/services/search-engine-marketing/voice-search-advertising`, { waitUntil: 'networkidle' });
  await taxonomyPage.waitForSelector('#type-title');
  const voiceType = await taxonomyPage.evaluate(() => ({
    h1: document.querySelector('h1')?.textContent?.trim() || '',
    source: Array.from(document.querySelectorAll('.service-type-hero__card dl div')).find((row) => row.querySelector('dt')?.textContent?.trim() === 'Source')?.querySelector('dd')?.textContent?.trim() || '',
    inherited: (document.querySelector('.service-type-hero__card dl')?.textContent || '').includes('Planned (inherited)'),
    group: document.querySelector('.breadcrumb__group')?.textContent?.trim() || '',
    offerings: document.querySelectorAll('.offering-list > li').length,
  }));
  check(
    'the 15th SEM entry is clearly marked as a Brandzy addition and inherits Planned status',
    voiceType.h1 === 'Voice Search Advertising' &&
      voiceType.source === 'Brandzy addition' &&
      voiceType.inherited &&
      voiceType.group === 'Local, mobile and voice' &&
      voiceType.offerings === 2 &&
      taxonomyErrors.length === 0,
    JSON.stringify(voiceType),
  );

  taxonomyErrors.length = 0;
  await taxonomyPage.goto(`${BASE}/services/search-engine-optimization/not-a-real-type`, { waitUntil: 'networkidle' });
  await taxonomyPage.waitForSelector('h1');
  check(
    'unknown service type shows the 404 page',
    (await taxonomyPage.locator('h1').innerText()) === 'This page missed the edition.' && taxonomyErrors.length === 0,
    taxonomyErrors.join(' | '),
  );

  await taxonomyPage.setViewportSize({ width: 390, height: 844 });
  await taxonomyPage.goto(`${BASE}/services/analytics-and-reporting/predictive-analytics`, { waitUntil: 'networkidle' });
  await taxonomyPage.waitForSelector('#type-title');
  const narrowType = await taxonomyPage.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    h1: document.querySelector('h1')?.textContent?.trim() || '',
    offerings: document.querySelectorAll('.offering-list > li').length,
  }));
  check(
    'type page has no horizontal overflow at 390px',
    narrowType.scrollWidth <= narrowType.clientWidth + 1 && narrowType.h1 === 'Predictive Analytics' && narrowType.offerings >= 2,
    JSON.stringify(narrowType),
  );

  const mobileHierarchyFailures = [];
  for (const service of SERVICE_REGISTRY) {
    taxonomyErrors.length = 0;
    await taxonomyPage.goto(`${BASE}${service.route}`, { waitUntil: 'networkidle' });
    await taxonomyPage.waitForSelector('#service-types-title');
    const mobileInfo = await taxonomyPage.evaluate(() => {
      const isVisible = (el) => {
        const rect = el.getBoundingClientRect();
        return el.offsetParent !== null && rect.width > 0 && rect.height > 0;
      };
      const names = Array.from(document.querySelectorAll('.taxonomy-type__name'));
      return {
        categories: document.querySelectorAll('.taxonomy-group').length,
        expanded: Array.from(document.querySelectorAll('.taxonomy-group__trigger')).every((button) => button.getAttribute('aria-expanded') === 'true'),
        panels: document.querySelectorAll('.taxonomy-group__panel').length,
        types: names.length,
        visibleTypes: names.filter(isVisible).length,
        offerings: document.querySelectorAll('.taxonomy-type__offering-tags li').length,
        visibleOfferings: Array.from(document.querySelectorAll('.taxonomy-type__offering-tags li')).filter(isVisible).length,
        overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      };
    });
    const expectedOfferings = service.taxonomy.categories.reduce(
      (total, group) => total + group.types.reduce((sum, item) => sum + item.offerings.length, 0),
      0,
    );
    if (
      mobileInfo.categories !== service.categoryCount ||
      !mobileInfo.expanded ||
      mobileInfo.panels !== service.categoryCount ||
      mobileInfo.types !== service.typeCount ||
      mobileInfo.visibleTypes !== service.typeCount ||
      mobileInfo.offerings !== expectedOfferings ||
      mobileInfo.visibleOfferings !== expectedOfferings ||
      !mobileInfo.overflow ||
      taxonomyErrors.length > 0
    ) {
      mobileHierarchyFailures.push(
        `${service.num} ${service.id}: cats=${mobileInfo.categories}/${service.categoryCount} expanded=${mobileInfo.expanded} panels=${mobileInfo.panels} types=${mobileInfo.visibleTypes}/${service.typeCount} offerings=${mobileInfo.visibleOfferings}/${expectedOfferings} overflow=${!mobileInfo.overflow} errors=${taxonomyErrors.join('|')}`,
      );
    }
  }
  await taxonomyPage.goto(`${BASE}/services/search-engine-marketing`, { waitUntil: 'networkidle' });
  await taxonomyPage.waitForSelector('#service-types-title');
  const mobileSemTrigger = taxonomyPage
    .locator('#category-panel-commerce-search .taxonomy-type__trigger')
    .last();
  const mobileSemPanelId = await mobileSemTrigger.getAttribute('aria-controls');
  await mobileSemTrigger.scrollIntoViewIfNeeded();
  await mobileSemTrigger.click();
  await taxonomyPage.waitForSelector(`#${mobileSemPanelId}`);
  const mobileSemDetail = await taxonomyPage.evaluate((id) => {
    const panel = document.getElementById(id);
    const rect = panel?.getBoundingClientRect();
    return {
      visible: Boolean(panel && rect && rect.width > 0 && rect.height > 0),
      offerings: panel ? panel.querySelectorAll('.taxonomy-offerings > li').length : 0,
      overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      expanded: panel?.parentElement?.querySelector('.taxonomy-type__trigger')?.getAttribute('aria-expanded') || '',
    };
  }, mobileSemPanelId);
  check(
    'all 12 service pages at 390px start with every category and sub-service visible without opening anything, with no horizontal overflow',
    mobileHierarchyFailures.length === 0 &&
      mobileSemDetail.visible &&
      mobileSemDetail.expanded === 'true' &&
      mobileSemDetail.offerings === 2 &&
      mobileSemDetail.overflow,
    `${mobileHierarchyFailures.join(' | ')} semDetail=${JSON.stringify(mobileSemDetail)}`,
  );
  await taxonomyPage.setViewportSize({ width: 1440, height: 900 });

  const readabilityRoutes = [
    ['/', 'Home'],
    ['/services', 'Services overview'],
    ['/contact', 'Contact'],
    ['/about', 'About'],
    ['/our-work', 'Our Work'],
    ['/resources', 'Journal index'],
    ['/resources/prepare-for-an-seo-audit', 'Journal article'],
    ...SERVICE_REGISTRY.map((service) => [service.route, `Service ${service.num} ${service.name}`]),
    ['/services/search-engine-optimization/seo-audit', 'Type page (SEO)'],
    ['/services/search-engine-marketing/voice-search-advertising', 'Type page (SEM addition)'],
    ['/services/social-media-marketing/facebook', 'Type page (Social platform)'],
  ];
  const minTargets = {
    kicker: 13,
    textLink: 14.5,
    button: 14,
    status: 13,
    breadcrumb: 14,
    nav: 15,
    footerLink: 15,
    contactLink: 15,
    cardSummary: 16,
    cardCategorySummary: 15,
    typeName: 15,
    typeDesc: 16,
    offeringName: 15,
    offeringDesc: 15,
    typeContext: 14.5,
    fieldLabel: 15,
    footerColophon: 14,
    caption: 14,
    metadata: 13,
    formHelper: 13.5,
    menuHint: 14,
    typeSource: 13,
    typeOffering: 13.5,
    typeToggle: 14,
  };
  const readabilitySelectors = {
    kicker: '.kicker',
    textLink: '.text-link',
    button: '.btn',
    status: '.status-pill',
    breadcrumb: '.breadcrumb',
    nav: '.nav-link',
    footerLink: '.hm-footer__col a',
    contactLink: '.contact-grid__link',
    cardSummary: '.service-card__summary',
    cardCategorySummary: '.service-card__category-summary',
    typeName: '.taxonomy-type__name',
    typeDesc: '.taxonomy-type__description',
    offeringName: '.taxonomy-offerings strong, .offering-list h3',
    offeringDesc: '.taxonomy-offerings span, .offering-list p',
    typeContext: '.type-context__links a, .type-context__current',
    fieldLabel: '.field label',
    footerColophon: '.hm-footer__blurb',
    caption: '.cover-plate__caption, .behind__figure figcaption, .feature-story__label, .journal-card__visual > span, .article-figure figcaption, .about-figure figcaption, .contact-figure figcaption',
    metadata: '.index-row__types, .page-intro__edition, .page-intro__facts, .journal-meta, .journal-card__footer, .footer__meta dt, .work-empty__note, .service-hero__card dt, .taxonomy-availability__count, .breadcrumb',
    formHelper: '.enquiry-form__note, .field__optional',
    menuHint: '.services-dropdown__hint, .services-mega__count, .services-mega__category-name, .mobile-drawer__type-category',
    typeSource: '.taxonomy-type__source, .taxonomy-group__title small, .taxonomy-group__state',
    typeOffering: '.taxonomy-type__offering-tags li, .taxonomy-type__offerings-label',
    typeToggle: '.taxonomy-type__trigger',
  };
  const readabilityIssues = [];
  for (const width of [1440, 390]) {
    await taxonomyPage.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const [route, label] of readabilityRoutes) {
      await taxonomyPage.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
      const audit = await taxonomyPage.evaluate((selectors) => {
        const nums = (value) => (value.match(/[\d.]+/g) || []).map(Number);
        const luminance = ([r, g, b]) => {
          const channel = (v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
        };
        const contrast = (a, b) => {
          const l1 = luminance(a);
          const l2 = luminance(b);
          const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
          return (hi + 0.05) / (lo + 0.05);
        };
        const findBackground = (el) => {
          let node = el;
          while (node && node !== document.documentElement) {
            const st = getComputedStyle(node);
            const raw = st.backgroundColor;
            if (raw && raw !== 'transparent') {
              const n = nums(raw);
              const alpha = raw.startsWith('rgba') ? n[3] : 1;
              if (alpha >= 0.85) return n.slice(0, 3);
            }
            if (st.backgroundImage && st.backgroundImage !== 'none') return null;
            node = node.parentElement;
          }
          return [5, 5, 5];
        };
        const tiny = [];
        const contrastIssues = [];
        const seenTiny = new Set();
        const seenContrast = new Set();
        for (const el of document.querySelectorAll('main *, header *, footer *, nav *')) {
          if (el.closest('.hp-field, .visually-hidden, [aria-hidden="true"], script, style, noscript')) continue;
          const hasText = Array.from(el.childNodes).some((node) => node.nodeType === 3 && node.textContent.trim().length > 0);
          if (!hasText) continue;
          const st = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          if (st.display === 'none' || st.visibility === 'hidden' || rect.width === 0 || rect.height === 0) continue;
          const size = parseFloat(st.fontSize);
          const weight = parseInt(st.fontWeight, 10) || 400;
          if (size < 11.95) {
            const key = `${el.tagName}.${String(el.className)}`;
            if (!seenTiny.has(key)) {
              seenTiny.add(key);
              tiny.push(`${key}=${size.toFixed(1)}`);
            }
          }
          const background = findBackground(el);
          if (!background) continue;
          const foreground = nums(st.color).slice(0, 3);
          const minimum = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
          const ratio = contrast(foreground, background);
          if (ratio + 0.05 < minimum) {
            const key = `${el.tagName}.${String(el.className)}`;
            if (!seenContrast.has(key)) {
              seenContrast.add(key);
              contrastIssues.push(`${key} ${size}px ${ratio.toFixed(2)} ${st.color} on rgb(${background.join(', ')})`);
            }
          }
        }
        const minimums = {};
        for (const [key, selector] of Object.entries(selectors)) {
          const nodes = Array.from(document.querySelectorAll(selector)).filter((el) => {
            const st = getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            return st.display !== 'none' && st.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
          });
          if (nodes.length > 0) minimums[key] = Math.min(...nodes.map((el) => parseFloat(getComputedStyle(el).fontSize)));
        }
        const longParagraphs = Array.from(document.querySelectorAll('main p'))
          .filter((el) => {
            const st = getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            return (
              st.display !== 'none' &&
              st.visibility !== 'hidden' &&
              rect.width > 0 &&
              rect.height > 0 &&
              (el.textContent || '').trim().length > 70 &&
              !/(meta|caption|legend|note|privacy|status|folio|label)/i.test(String(el.className))
            );
          })
          .map((el) => ({ cls: String(el.className), size: parseFloat(getComputedStyle(el).fontSize) }))
          .filter((item) => item.size < 14);
        return { tiny, contrastIssues, minimums, longParagraphs, bodySize: parseFloat(getComputedStyle(document.body).fontSize) };
      }, readabilitySelectors);
      if (audit.tiny.length > 0) readabilityIssues.push(`${width} ${label}: text under 12px ${audit.tiny.slice(0, 5).join(', ')}`);
      if (audit.contrastIssues.length > 0) readabilityIssues.push(`${width} ${label}: contrast ${audit.contrastIssues.slice(0, 5).join(', ')}`);
      if (audit.bodySize < 16) readabilityIssues.push(`${width} ${label}: body=${audit.bodySize}`);
      if (audit.longParagraphs.length > 0) readabilityIssues.push(`${width} ${label}: long paragraphs under 14px ${JSON.stringify(audit.longParagraphs.slice(0, 3))}`);
      for (const [key, target] of Object.entries(minTargets)) {
        if (audit.minimums[key] !== undefined && audit.minimums[key] + 0.01 < target) {
          readabilityIssues.push(`${width} ${label}: ${key}=${audit.minimums[key]} < ${target}`);
        }
      }
    }
  }
  check(
    'typography audit passes at 1440px and 390px: sizes, text contrast and paragraph readability',
    readabilityIssues.length === 0,
    readabilityIssues.slice(0, 10).join(' | '),
  );
  // ── Interaction and typography polish checks ─────────────────────────────
  const polishRoutes = [
    ['/', 'Home'],
    ['/services', 'Services'],
    ['/resources', 'Resources'],
    ['/resources/prepare-for-an-seo-audit', 'Article'],
    ['/our-work', 'Our Work'],
    ['/contact', 'Contact'],
    ['/services/search-engine-optimization', 'Service SEO'],
    ['/services/search-engine-marketing/voice-search-advertising', 'Type page'],
  ];
  const polishAuditIssues = [];
  for (const width of [1440, 390]) {
    await taxonomyPage.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const [route, label] of polishRoutes) {
      await taxonomyPage.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
      const audit = await taxonomyPage.evaluate(() => {
        const parse = (value) => {
          const nums = (value.match(/[\d.]+/g) || []).map(Number);
          return { r: nums[0] ?? 0, g: nums[1] ?? 0, b: nums[2] ?? 0, a: nums[3] ?? 1 };
        };
        const lum = ({ r, g, b }) => {
          const channel = (v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
        };
        const blend = (fg, bg) => ({
          r: fg.r * fg.a + bg.r * (1 - fg.a),
          g: fg.g * fg.a + bg.g * (1 - fg.a),
          b: fg.b * fg.a + bg.b * (1 - fg.a),
          a: 1,
        });
        const findBackground = (el) => {
          const layers = [];
          let node = el;
          while (node && node !== document.documentElement) {
            const st = getComputedStyle(node);
            const own = parse(st.backgroundColor);
            if (st.backgroundImage && st.backgroundImage !== 'none' && own.a < 0.99) return null;
            if (own.a > 0) layers.push(own);
            if (own.a >= 0.99) break;
            node = node.parentElement;
          }
          let base = parse(getComputedStyle(document.body).backgroundColor);
          if (base.a < 0.99) base = { r: 5, g: 5, b: 5, a: 1 };
          for (let i = layers.length - 1; i >= 0; i -= 1) base = blend(layers[i], base);
          return base;
        };
        const contrastIssues = new Set();
        const weightIssues = new Set();
        const visible = (el) => {
          const st = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return st.display !== 'none' && st.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        };
        for (const el of document.querySelectorAll('main *, header *, footer *, nav *')) {
          if (el.closest('.hp-field, .visually-hidden, [aria-hidden="true"], script, style, noscript')) continue;
          const hasText = Array.from(el.childNodes).some((node) => node.nodeType === 3 && node.textContent.trim().length > 0);
          if (!hasText || !visible(el)) continue;
          const st = getComputedStyle(el);
          const bg = findBackground(el);
          if (!bg) continue;
          const fg = blend(parse(st.color), bg);
          const ratio = (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05);
          const size = parseFloat(st.fontSize);
          const weight = parseInt(st.fontWeight, 10) || 400;
          const minimum = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
          if (ratio + 0.05 < minimum) {
            contrastIssues.add(`${el.tagName}.${String(el.className).slice(0, 48)} ${size}px/${weight} ${ratio.toFixed(2)} on rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`);
          }
          if (size < 24 && weight < 500 && ['P', 'LI', 'DD', 'DT', 'SMALL'].includes(el.tagName)) {
            weightIssues.add(`${el.tagName}.${String(el.className).slice(0, 48)} ${size}px/${weight}`);
          }
        }
        const supportSelectors = [
          '.taxonomy-type__description', '.taxonomy-group__summary', '.service-card__summary',
          '.journal-card > p', '.hm-band__text', '.hm-work-card__body > p', '.hm-lead', '.hm-body', '.hm-sec-head__aside', '.page-intro__deck',
          '.service-hero__deck', '.feature-story__summary', '.footer__blurb', '.footer__colophon',
          '.footer__column a', '.footer__meta dd', '.hm-footer__blurb', '.hm-footer__col a',
          '.hm-footer__social a', '.hm-footer__legal a', '.hm-footer__bottom p',
          '.taxonomy-availability__count', '.issue-bar__muted',
          '.closing-feature__points', '.contact-direct__head p',
        ];
        for (const selector of supportSelectors) {
          const nodes = Array.from(document.querySelectorAll(selector)).filter(visible);
          for (const el of nodes) {
            const weight = parseInt(getComputedStyle(el).fontWeight, 10) || 400;
            if (weight < 500) weightIssues.add(`${selector} weight=${weight}`);
          }
        }
        const fixedText = [
          ['.issue-bar__muted', 4.5],
          ['.closing-feature__points', 4.5],
          ['.closing-feature__copy p', 4.5],
          ['.contact-grid--closing .contact-grid__heading', 3],
          ['.hm-contact .contact-grid__heading', 4.5],
          ['.hm-hero__actions .hm-btn', 4.5],
          ['.hm-contact .contact-grid__link', 4.5],
        ];
        for (const [selector, min] of fixedText) {
          for (const el of Array.from(document.querySelectorAll(selector)).filter(visible)) {
            const st = getComputedStyle(el);
            const bg = findBackground(el);
            if (!bg) continue;
            const fg = blend(parse(st.color), bg);
            const ratio = (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05);
            if (ratio + 0.05 < min) contrastIssues.add(`${selector} ${ratio.toFixed(2)} < ${min}`);
          }
        }
        const btnBg = document.querySelector('.hm-hero__actions .hm-btn--light');
        const btnStyle = btnBg ? getComputedStyle(btnBg) : null;
        return {
          contrastIssues: Array.from(contrastIssues),
          weightIssues: Array.from(weightIssues),
          solidButton: Boolean(btnStyle && btnStyle.backgroundImage === 'none' && btnStyle.backgroundColor === 'rgb(248, 246, 237)'),
        };
      });
      if (audit.contrastIssues.length) polishAuditIssues.push(`${width} ${label}: contrast ${audit.contrastIssues.slice(0, 4).join('; ')}`);
      if (audit.weightIssues.length) polishAuditIssues.push(`${width} ${label}: weight ${audit.weightIssues.slice(0, 4).join('; ')}`);
      if (label === 'Home' && !audit.solidButton) polishAuditIssues.push(`${width} Home: primary hero CTA is not a solid cream fill`);
    }
  }
  check(
    'rendered subtext audit passes at 1440px and 390px: alpha-composited contrast, 500–600 supporting weights and solid hero CTA fill',
    polishAuditIssues.length === 0,
    polishAuditIssues.slice(0, 10).join(' | '),
  );

  const interactionContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'no-preference',
    deviceScaleFactor: 1,
  });
  const interactionPage = await interactionContext.newPage();
  const interactionErrors = [];
  trackPage(interactionPage, interactionErrors);
  const settleInteraction = async () => {
    await scrollThrough(interactionPage);
    await interactionPage.waitForTimeout(750);
  };
  const readStyle = async (locator, props, pseudo = null) =>
    locator.evaluate(
      (el, { props, pseudo }) => {
        const st = getComputedStyle(el, pseudo);
        return Object.fromEntries(props.map((prop) => [prop, st[prop]]));
      },
      { props, pseudo },
    );
  const resetPointer = async () => {
    await interactionPage.mouse.move(1, 1);
    await interactionPage.waitForTimeout(80);
  };
  const readWithHover = async (selector, props, { index = 0, pseudo = null, wait = 340 } = {}) => {
    await resetPointer();
    const locator = interactionPage.locator(selector).nth(index);
    await locator.scrollIntoViewIfNeeded();
    await interactionPage.waitForTimeout(180);
    const base = await readStyle(locator, props, pseudo);
    const layoutBefore = await locator.evaluate((el) => ({
      height: el.offsetHeight,
      parentHeight: el.parentElement?.offsetHeight ?? 0,
      nextTop: el.nextElementSibling ? el.nextElementSibling.getBoundingClientRect().top : null,
      paddingLeft: getComputedStyle(el).paddingLeft,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    await locator.hover({ force: true });
    await interactionPage.waitForTimeout(wait);
    const hover = await readStyle(locator, props, pseudo);
    const layoutAfter = await locator.evaluate((el) => ({
      height: el.offsetHeight,
      parentHeight: el.parentElement?.offsetHeight ?? 0,
      nextTop: el.nextElementSibling ? el.nextElementSibling.getBoundingClientRect().top : null,
      paddingLeft: getComputedStyle(el).paddingLeft,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    await resetPointer();
    await interactionPage.waitForTimeout(wait);
    const back = await readStyle(locator, props, pseudo);
    return { locator, base, hover, back, layoutBefore, layoutAfter };
  };
  const readWithFocus = async (selector, props, { index = 0, pseudo = null, wait = 320, ancestor = null } = {}) => {
    await resetPointer();
    await interactionPage.keyboard.press('Tab');
    await interactionPage.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    const locator = interactionPage.locator(selector).nth(index);
    await locator.scrollIntoViewIfNeeded();
    await interactionPage.waitForTimeout(140);
    await locator.focus();
    await interactionPage.waitForTimeout(wait);
    const focusVisible = await locator.evaluate((el) => el.matches(':focus-visible'));
    const style = await readStyle(locator, props, pseudo);
    const ancestorState = ancestor
      ? await locator.evaluate((el, selector) => {
          const node = el.closest(selector);
          if (!node) return null;
          const st = getComputedStyle(node);
          const link = node.querySelector('h3 a');
          return {
            transform: st.transform,
            boxShadow: st.boxShadow,
            backgroundColor: st.backgroundColor,
            linkColor: link ? getComputedStyle(link).color : '',
          };
        }, ancestor)
      : null;
    await interactionPage.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await interactionPage.mouse.move(1, 1);
    return { locator, focusVisible, style, ancestor: ancestorState };
  };
  const readWithPress = async (locator, props) => {
    await resetPointer();
    await locator.scrollIntoViewIfNeeded();
    await locator.hover({ force: true });
    await interactionPage.waitForTimeout(280);
    const hover = await readStyle(locator, props);
    await interactionPage.evaluate(() => {
      window.__polishBlockClick = (event) => {
        event.preventDefault();
        event.stopPropagation();
      };
      document.addEventListener('click', window.__polishBlockClick, true);
    });
    await interactionPage.mouse.down();
    await interactionPage.waitForTimeout(130);
    const active = await readStyle(locator, props);
    await interactionPage.mouse.up();
    await interactionPage.evaluate(() => {
      document.removeEventListener('click', window.__polishBlockClick, true);
      delete window.__polishBlockClick;
    });
    await resetPointer();
    return { hover, active };
  };
  const changed = (a, b, prop) => a[prop] !== b[prop];
  const pressed = (hover, active, key) => JSON.stringify(hover[key]) !== JSON.stringify(active[key]);
  const noLayoutShift = (r) =>
    r.layoutBefore.height === r.layoutAfter.height &&
    r.layoutBefore.paddingLeft === r.layoutAfter.paddingLeft &&
    r.layoutBefore.nextTop === r.layoutAfter.nextTop &&
    r.layoutAfter.scrollWidth <= r.layoutAfter.clientWidth + 1;
  const expectHoverAndFocus = (label, r, f, prop) => {
    if (!changed(r.base, r.hover, prop)) interactionErrors.push(`${label}: hover does not change ${prop} (${r.base[prop]} -> ${r.hover[prop]})`);
    if (r.back[prop] !== r.base[prop]) interactionErrors.push(`${label}: ${prop} does not settle back`);
    if (!f.focusVisible) interactionErrors.push(`${label}: keyboard focus-visible does not match`);
    if (f.style[prop] === r.base[prop]) interactionErrors.push(`${label}: focus-visible does not change ${prop}`);
  };

  await interactionPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await settleInteraction();
  const navHover = await readWithHover('.nav-desktop .nav-link:nth-of-type(2)', ['color'], { pseudo: null });
  const navAfter = await readWithHover('.nav-desktop .nav-link:nth-of-type(2)', ['transform'], { pseudo: '::after' });
  const navFocus = await readWithFocus('.nav-desktop .nav-link:nth-of-type(2)', ['color']);
  const navAfterFocus = await readWithFocus('.nav-desktop .nav-link:nth-of-type(2)', ['transform'], { pseudo: '::after' });
  expectHoverAndFocus('nav link', navHover, navFocus, 'color');
  if (navAfter.hover.transform === navAfter.base.transform) interactionErrors.push('nav link: hover indicator does not animate');
  if (navAfterFocus.style.transform === navAfter.base.transform) interactionErrors.push('nav link: focus indicator does not animate');
  const navPress = await readWithPress(navHover.locator, ['transform']);
  if (!pressed(navPress.hover, navPress.active, 'transform')) interactionErrors.push('nav link: pressed state is not distinct');

  const polishCtaHover = await readWithHover('.hm-hero__actions .hm-btn--light', ['backgroundColor', 'transform', 'boxShadow']);
  const polishCtaFocus = await readWithFocus('.hm-hero__actions .hm-btn--light', ['backgroundColor', 'transform']);
  expectHoverAndFocus('hero CTA', polishCtaHover, polishCtaFocus, 'backgroundColor');
  if (polishCtaHover.hover.transform === 'none') interactionErrors.push('hero CTA: hover does not lift');
  if (!polishCtaFocus.style.transform || polishCtaFocus.style.transform === 'none') interactionErrors.push('hero CTA: focus does not lift');
  const polishCtaPress = await readWithPress(polishCtaHover.locator, ['transform', 'boxShadow']);
  if (!pressed(polishCtaPress.hover, polishCtaPress.active, 'transform')) interactionErrors.push('hero CTA: pressed state is not distinct');
  if (!noLayoutShift(polishCtaHover)) interactionErrors.push('hero CTA: hover shifts layout');

  const polishIndexHover = await readWithHover('.hm-work-card', ['transform', 'boxShadow']);
  const polishIndexFocus = await readWithFocus('.hm-work-card .hm-text-link', ['transform'], { ancestor: '.hm-work-card' });
  if (polishIndexHover.hover.transform === 'none') interactionErrors.push('work card: hover does not lift');
  if (polishIndexHover.hover.boxShadow === 'none') interactionErrors.push('work card: hover has no depth');
  if (!polishIndexFocus.focusVisible || !polishIndexFocus.ancestor || polishIndexFocus.ancestor.transform === 'none') interactionErrors.push('work card: focus-visible does not match hover');
  if (!noLayoutShift(polishIndexHover)) interactionErrors.push('work card: hover shifts layout or overflows');
  const polishIndexPress = await readWithPress(polishIndexHover.locator, ['transform']);
  if (!pressed(polishIndexPress.hover, polishIndexPress.active, 'transform')) interactionErrors.push('work card: pressed state is not distinct');

  await interactionPage.locator('.nav-services__trigger').click();
  await interactionPage.waitForSelector('#services-dropdown');
  const megaLinkHover = await readWithHover('#services-dropdown .services-mega__link', ['transform', 'backgroundColor', 'paddingLeft']);
  if (megaLinkHover.hover.transform === 'none') interactionErrors.push('mega-menu link: hover does not shift');
  if (megaLinkHover.hover.backgroundColor === megaLinkHover.base.backgroundColor) interactionErrors.push('mega-menu link: hover does not highlight');
  if (!noLayoutShift(megaLinkHover)) interactionErrors.push('mega-menu link: hover changes padding');
  const megaLinkFocus = await readWithFocus('#services-dropdown .services-mega__link', ['transform', 'backgroundColor']);
  if (!megaLinkFocus.focusVisible || megaLinkFocus.style.transform === 'none') interactionErrors.push('mega-menu link: focus-visible feedback missing');
  const megaToggleHover = await readWithHover('#services-dropdown .services-mega__toggle', ['backgroundColor', 'transform']);
  if (megaToggleHover.hover.backgroundColor === megaToggleHover.base.backgroundColor) interactionErrors.push('mega-menu toggle: hover does not change colour');
  await interactionPage.locator('#services-dropdown .services-mega__toggle').first().click();
  await interactionPage.waitForSelector('.services-mega__types');
  const megaTypeHover = await readWithHover('#services-dropdown .services-mega__type-links a', ['transform', 'backgroundColor', 'borderColor']);
  if (megaTypeHover.hover.transform === 'none') interactionErrors.push('mega-menu type link: hover does not move');
  const megaTypeFocus = await readWithFocus('#services-dropdown .services-mega__type-links a', ['transform']);
  if (!megaTypeFocus.focusVisible || megaTypeFocus.style.transform === 'none') interactionErrors.push('mega-menu type link: focus-visible feedback missing');
  await interactionPage.keyboard.press('Escape');

  await interactionPage.goto(`${BASE}/services`, { waitUntil: 'networkidle' });
  await settleInteraction();
  const cardHover = await readWithHover('.service-card:nth-of-type(2)', ['transform', 'boxShadow', 'borderColor']);
  if (cardHover.hover.transform === 'none') interactionErrors.push('service card: hover does not lift');
  if (cardHover.hover.boxShadow === 'none') interactionErrors.push('service card: hover has no depth');
  if (!noLayoutShift(cardHover)) interactionErrors.push('service card: hover shifts layout or overflows');
  const cardFocus = await readWithFocus('.service-card:nth-of-type(2) .service-card__toggle', ['transform', 'boxShadow'], { ancestor: '.service-card' });
  if (!cardFocus.ancestor || cardFocus.ancestor.transform === 'none' || cardFocus.ancestor.boxShadow === 'none') interactionErrors.push('service card: focus-within does not match hover');
  const toggleHover = await readWithHover('.service-card:nth-of-type(2) .service-card__toggle', ['backgroundColor', 'transform']);
  if (toggleHover.hover.backgroundColor === toggleHover.base.backgroundColor) interactionErrors.push('service card toggle: hover does not change colour');
  const toggleFocus = await readWithFocus('.service-card:nth-of-type(2) .service-card__toggle', ['backgroundColor']);
  expectHoverAndFocus('service card toggle', toggleHover, toggleFocus, 'backgroundColor');
  const togglePress = await readWithPress(toggleHover.locator, ['transform']);
  if (!pressed(togglePress.hover, togglePress.active, 'transform')) interactionErrors.push('service card toggle: pressed state is not distinct');

  await interactionPage.goto(`${BASE}/services/search-engine-optimization`, { waitUntil: 'networkidle' });
  await settleInteraction();
  const groupHover = await readWithHover('.taxonomy-group__trigger', ['backgroundColor', 'transform', 'boxShadow']);
  if (groupHover.hover.backgroundColor === groupHover.base.backgroundColor) interactionErrors.push('category header: hover does not highlight');
  if (groupHover.hover.transform === 'none') interactionErrors.push('category header: hover does not move');
  const groupFocus = await readWithFocus('.taxonomy-group__trigger', ['backgroundColor', 'boxShadow']);
  if (!groupFocus.focusVisible || groupFocus.style.boxShadow === 'none') interactionErrors.push('category header: focus-visible feedback missing');
  const groupPress = await readWithPress(groupHover.locator, ['transform']);
  if (!pressed(groupPress.hover, groupPress.active, 'transform')) interactionErrors.push('category header: pressed state is not distinct');
  const markHover = await readWithHover('.taxonomy-group__trigger .taxonomy-group__mark', ['backgroundColor', 'transform']);
  if (markHover.hover.backgroundColor === markHover.base.backgroundColor || markHover.hover.transform === 'none') interactionErrors.push('category header: mark does not respond');

  const typeHover = await readWithHover('.taxonomy-type:nth-of-type(2)', ['transform', 'backgroundColor', 'boxShadow']);
  if (typeHover.hover.transform === 'none') interactionErrors.push('service entry: hover does not shift');
  if (typeHover.hover.backgroundColor === typeHover.base.backgroundColor) interactionErrors.push('service entry: hover does not highlight');
  const triggerHover = await readWithHover('.taxonomy-type:nth-of-type(2) .taxonomy-type__trigger', ['color']);
  const triggerMarkHover = await readWithHover('.taxonomy-type:nth-of-type(2) .taxonomy-type__mark', ['backgroundColor', 'transform']);
  if (triggerMarkHover.hover.backgroundColor === triggerMarkHover.base.backgroundColor || triggerMarkHover.hover.transform === 'none') {
    interactionErrors.push('type detail toggle: mark does not respond on hover');
  }
  const triggerFocus = await readWithFocus('.taxonomy-type:nth-of-type(2) .taxonomy-type__trigger', ['color'], { ancestor: '.taxonomy-type' });
  if (!triggerFocus.focusVisible || !triggerFocus.ancestor || triggerFocus.ancestor.transform === 'none') interactionErrors.push('type detail toggle: focus-visible does not match');
  const triggerPress = await readWithPress(triggerHover.locator, ['transform']);
  if (!pressed(triggerPress.hover, triggerPress.active, 'transform')) interactionErrors.push('type detail toggle: pressed state is not distinct');
  const typeLinkHover = await readWithHover('.taxonomy-type:nth-of-type(2) .taxonomy-type__link', ['transform', 'backgroundColor', 'color']);
  if (typeLinkHover.hover.transform === 'none') interactionErrors.push('type-page link: hover does not lift');
  if (typeLinkHover.hover.backgroundColor === typeLinkHover.base.backgroundColor) interactionErrors.push('type-page link: hover does not change fill');
  const typeLinkFocus = await readWithFocus('.taxonomy-type:nth-of-type(2) .taxonomy-type__link', ['transform', 'backgroundColor']);
  if (!typeLinkFocus.focusVisible || typeLinkFocus.style.transform === 'none') interactionErrors.push('type-page link: focus-visible feedback missing');
  const typeLinkPress = await readWithPress(typeLinkHover.locator, ['transform']);
  if (!pressed(typeLinkPress.hover, typeLinkPress.active, 'transform')) interactionErrors.push('type-page link: pressed state is not distinct');
  const relatedHover = await readWithHover('.related-card', ['transform', 'boxShadow']);
  if (relatedHover.hover.transform === 'none' || relatedHover.hover.boxShadow === 'none') interactionErrors.push('related card: hover does not lift with depth');

  await interactionPage.goto(`${BASE}/services/search-engine-marketing/voice-search-advertising`, { waitUntil: 'networkidle' });
  await settleInteraction();
  const contextHover = await readWithHover('.type-context__links a', ['transform', 'backgroundColor', 'color']);
  const contextFocus = await readWithFocus('.type-context__links a', ['transform', 'backgroundColor']);
  expectHoverAndFocus('type context link', contextHover, contextFocus, 'backgroundColor');
  if (contextHover.hover.transform === 'none') interactionErrors.push('type context link: hover does not lift');
  const contextPress = await readWithPress(contextHover.locator, ['transform']);
  if (!pressed(contextPress.hover, contextPress.active, 'transform')) interactionErrors.push('type context link: pressed state is not distinct');
  const offeringHover = await readWithHover('.offering-list > li', ['transform', 'backgroundColor']);
  if (offeringHover.hover.transform === 'none' || offeringHover.hover.backgroundColor === offeringHover.base.backgroundColor) {
    interactionErrors.push('offering item: hover does not shift or highlight');
  }

  await interactionPage.goto(`${BASE}/resources`, { waitUntil: 'networkidle' });
  await settleInteraction();
  const journalHover = await readWithHover('.journal-card:nth-of-type(2)', ['transform', 'boxShadow']);
  if (journalHover.hover.transform === 'none' || journalHover.hover.boxShadow === 'none') interactionErrors.push('journal card: hover does not lift with depth');
  if (!noLayoutShift(journalHover)) interactionErrors.push('journal card: hover shifts layout or overflows');
  const journalImageHover = await readWithHover('.journal-card:nth-of-type(2) .editorial-art img', ['transform']);
  const journalMatrix = (journalImageHover.hover.transform.match(/matrix\(([^)]+)\)/) || [null, ''])[1];
  const journalScale = journalMatrix ? Number(journalMatrix.split(',')[0]) : 1;
  if (!(journalScale > 1.03)) interactionErrors.push(`journal card image: hover zoom is not visible (${journalScale})`);
  const journalFocus = await readWithFocus('.journal-card:nth-of-type(2) h3 a', ['transform'], { ancestor: '.journal-card' });
  if (!journalFocus.ancestor || journalFocus.ancestor.transform === 'none' || journalFocus.ancestor.boxShadow === 'none') {
    interactionErrors.push('journal card: focus-within does not match hover');
  }
  if (journalHover.hover.transform !== journalFocus.ancestor?.transform) interactionErrors.push('journal card: focus transform differs from hover');

  await interactionPage.goto(`${BASE}/contact`, { waitUntil: 'networkidle' });
  await settleInteraction();
  const inputHover = await readWithHover('#enquiry-name', ['borderColor', 'backgroundColor']);
  if (inputHover.hover.borderColor === inputHover.base.borderColor && inputHover.hover.backgroundColor === inputHover.base.backgroundColor) {
    interactionErrors.push('form input: hover does not change border or background');
  }
  const inputFocus = await readWithFocus('#enquiry-name', ['boxShadow', 'borderColor']);
  if (!inputFocus.focusVisible || inputFocus.style.boxShadow === 'none') interactionErrors.push('form input: focus-visible ring missing');
  const submitHover = await readWithHover('#contact-form button[type="submit"]', ['backgroundColor', 'transform']);
  const submitFocus = await readWithFocus('#contact-form button[type="submit"]', ['backgroundColor', 'transform']);
  expectHoverAndFocus('contact submit', submitHover, submitFocus, 'backgroundColor');
  const submitPress = await readWithPress(submitHover.locator, ['transform']);
  if (!pressed(submitPress.hover, submitPress.active, 'transform')) interactionErrors.push('contact submit: pressed state is not distinct');

  await interactionPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await settleInteraction();
  const footerHover = await readWithHover('.hm-footer__col a', ['transform', 'color']);
  const footerFocus = await readWithFocus('.hm-footer__col a', ['transform', 'color']);
  expectHoverAndFocus('footer link', footerHover, footerFocus, 'color');
  if (footerHover.hover.transform === 'none') interactionErrors.push('footer link: hover does not shift');
  const footerAfter = await readWithHover('.hm-footer__col a', ['transform'], { pseudo: '::after' });
  if (footerAfter.hover.transform === footerAfter.base.transform) interactionErrors.push('footer link: hover indicator does not animate');
  const footerPress = await readWithPress(footerHover.locator, ['transform']);
  if (!pressed(footerPress.hover, footerPress.active, 'transform')) interactionErrors.push('footer link: pressed state is not distinct');
  const socialHover = await readWithHover('.hm-footer__social a', ['transform', 'color']);
  if (socialHover.hover.transform === 'none' || socialHover.hover.color === socialHover.base.color) interactionErrors.push('social link: hover does not respond');
  const logoHover = await readWithHover('.hm-footer .footer__logo-link', ['transform']);
  if (logoHover.hover.transform === 'none') interactionErrors.push('footer logo: hover does not respond');

  check(
    'interactive components show visible hover, equivalent keyboard focus and distinct pressed states',
    interactionErrors.length === 0,
    interactionErrors.slice(0, 12).join(' | '),
  );

  // Hover layout stability and overflow across all five widths.
  const hoverSweepIssues = [];
  const hoverSweepTargets = [
    ['/', '.hm-work-card'],
    ['/services', '.service-card:nth-of-type(2)'],
    ['/services/search-engine-optimization', '.taxonomy-type:nth-of-type(2)'],
    ['/resources', '.journal-card:nth-of-type(2)'],
  ];
  for (const width of [390, 768, 1024, 1440, 1920]) {
    await interactionPage.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const [route, selector] of hoverSweepTargets) {
      await interactionPage.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
  await settleInteraction();
      await resetPointer();
      const locator = interactionPage.locator(selector).first();
      if ((await locator.count()) === 0) continue;
      await locator.scrollIntoViewIfNeeded();
      await interactionPage.waitForTimeout(180);
      const before = await locator.evaluate((el) => ({
        height: el.offsetHeight,
        paddingLeft: getComputedStyle(el).paddingLeft,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        parentTop: el.parentElement?.getBoundingClientRect().top ?? 0,
        clipped: (() => {
          let node = el.parentElement;
          while (node) {
            const st = getComputedStyle(node);
            if (st.overflowX !== 'visible' || st.overflowY !== 'visible') {
              const r = node.getBoundingClientRect();
              const er = el.getBoundingClientRect();
              if (er.top < r.top - 1 || er.bottom > r.bottom + 1 || er.left < r.left - 1 || er.right > r.right + 1) return true;
            }
            node = node.parentElement;
          }
          return false;
        })(),
      }));
      await locator.hover({ force: true });
      await interactionPage.waitForTimeout(320);
      const after = await locator.evaluate((el) => {
        const st = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        let clipped = false;
        let node = el.parentElement;
        while (node) {
          const nst = getComputedStyle(node);
          if (nst.overflowX !== 'visible' || nst.overflowY !== 'visible') {
            const r = node.getBoundingClientRect();
            if (rect.top < r.top - 1 || rect.bottom > r.bottom + 1 || rect.left < r.left - 1 || rect.right > r.right + 1) clipped = true;
          }
          node = node.parentElement;
        }
        return {
          height: el.offsetHeight,
          paddingLeft: st.paddingLeft,
          transform: st.transform,
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          clipped,
        };
      });
      if (after.height !== before.height) hoverSweepIssues.push(`${width} ${route} ${selector}: height shifts ${before.height}->${after.height}`);
      if (after.paddingLeft !== before.paddingLeft) hoverSweepIssues.push(`${width} ${route} ${selector}: padding shifts ${before.paddingLeft}->${after.paddingLeft}`);
      if (after.scrollWidth > after.clientWidth + 1) hoverSweepIssues.push(`${width} ${route} ${selector}: horizontal overflow ${after.scrollWidth}/${after.clientWidth}`);
      if (before.clipped || after.clipped) hoverSweepIssues.push(`${width} ${route} ${selector}: hover clip`);
      if (width >= 768 && after.transform === 'none') hoverSweepIssues.push(`${width} ${route} ${selector}: hover transform missing`);
    }
  }

  await interactionPage.setViewportSize({ width: 390, height: 844 });
  await interactionPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await settleInteraction();
  await interactionPage.locator('.menu-toggle').click();
  await interactionPage.waitForSelector('#mobile-menu');
  const drawerLinkFocus = await readWithFocus('.mobile-drawer__link', ['color', 'transform']);
  if (!drawerLinkFocus.focusVisible || drawerLinkFocus.style.transform === 'none' || drawerLinkFocus.style.color !== 'rgb(0, 155, 249)') {
    interactionErrors.push('mobile drawer link: focus-visible feedback missing');
  }
  const drawerToggleHover = await readWithHover('.mobile-drawer__service-toggle', ['backgroundColor', 'transform']);
  if (drawerToggleHover.hover.backgroundColor === drawerToggleHover.base.backgroundColor || drawerToggleHover.hover.transform === 'none') {
    interactionErrors.push('mobile drawer service toggle: hover does not respond');
  }
  const drawerServiceHover = await readWithHover('.mobile-drawer__service', ['transform', 'backgroundColor']);
  if (drawerServiceHover.hover.transform === 'none' || drawerServiceHover.hover.backgroundColor === drawerServiceHover.base.backgroundColor) {
    interactionErrors.push('mobile drawer service link: hover does not respond');
  }
  const drawerCloseHover = await readWithHover('.mobile-drawer__close', ['transform', 'color']);
  if (drawerCloseHover.hover.transform === 'none') interactionErrors.push('mobile drawer close: hover does not respond');
  await interactionPage.locator('.mobile-drawer__close').click();
  await interactionPage.waitForSelector('#mobile-menu', { state: 'detached' });
  await interactionPage.setViewportSize({ width: 1440, height: 900 });
  await interactionContext.close();

  // Reduced motion keeps state feedback but removes travel and zoom.
  const polishReduceContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
  });
  const polishReducePage = await polishReduceContext.newPage();
  await polishReducePage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  const reduceRow = polishReducePage.locator('.hm-work-card').first();
  await reduceRow.scrollIntoViewIfNeeded();
  await polishReducePage.waitForTimeout(180);
  const reduceBase = await reduceRow.evaluate((el) => ({ shadow: getComputedStyle(el).boxShadow, transform: getComputedStyle(el).transform }));
  await reduceRow.hover({ force: true });
  await polishReducePage.waitForTimeout(300);
  const reduceHover = await reduceRow.evaluate((el) => ({ shadow: getComputedStyle(el).boxShadow, transform: getComputedStyle(el).transform }));
  await reduceRow.evaluate((el) => el.blur());
  await polishReducePage.goto(`${BASE}/resources`, { waitUntil: 'networkidle' });
  const reduceCard = polishReducePage.locator('.journal-card:nth-of-type(2)').first();
  await reduceCard.scrollIntoViewIfNeeded();
  await polishReducePage.waitForTimeout(160);
  await reduceCard.hover({ force: true });
  await polishReducePage.waitForTimeout(300);
  const reduceCardState = await reduceCard.evaluate((el) => ({
    transform: getComputedStyle(el).transform,
    shadow: getComputedStyle(el).boxShadow,
    image: (() => {
      const img = el.querySelector('.editorial-art img');
      return img ? getComputedStyle(img).transform : 'none';
    })(),
  }));
  await polishReduceContext.close();
  if (reduceHover.transform !== 'none') hoverSweepIssues.push(`reduced motion: work card still moves (${reduceHover.transform})`);
  if (reduceHover.shadow === reduceBase.shadow) hoverSweepIssues.push('reduced motion: work card loses hover depth feedback');
  if (reduceCardState.transform !== 'none' || reduceCardState.image !== 'none') hoverSweepIssues.push(`reduced motion: journal card still moves (${reduceCardState.transform}/${reduceCardState.image})`);
  if (reduceCardState.shadow === 'none') hoverSweepIssues.push('reduced motion: journal card loses depth feedback');
  check(
    'hover stays inside containers with no layout shift or overflow at 390/768/1024/1440/1920; reduced motion removes travel and zoom only',
    hoverSweepIssues.length === 0,
    hoverSweepIssues.slice(0, 12).join(' | '),
  );

  await taxonomyPage.setViewportSize({ width: 1440, height: 900 });
  await taxonomyPage.goto(`${BASE}/services`, { waitUntil: 'networkidle' });
  await taxonomyPage.waitForSelector('.services-catalogue');
  const servicesColour = await taxonomyPage.evaluate(() => ({
    ribbon: Array.from(document.querySelectorAll('.colour-ribbon span')).slice(0, 6).map((el) => getComputedStyle(el).backgroundColor),
    swatches: Array.from(document.querySelectorAll('.service-card__swatch')).map((el) => getComputedStyle(el).backgroundColor),
    paper: getComputedStyle(document.querySelector('.services-catalogue')).backgroundColor,
    paperText: getComputedStyle(document.querySelector('.services-catalogue')).color,
  }));
  const approvedBrandRgb = [
    'rgb(0, 98, 245)',
    'rgb(0, 155, 249)',
    'rgb(42, 182, 37)',
    'rgb(253, 197, 3)',
    'rgb(253, 115, 3)',
    'rgb(249, 37, 20)',
  ];
  check(
    'services page shows the six-colour ribbon in approved order on a light paper spread',
    JSON.stringify(servicesColour.ribbon) === JSON.stringify(approvedBrandRgb) &&
      servicesColour.paper === 'rgb(245, 245, 245)' &&
      servicesColour.paperText === 'rgb(5, 5, 5)',
    JSON.stringify(servicesColour.ribbon),
  );
  check(
    '12 service cards use all six brand accent colours',
    approvedBrandRgb.every((colour) => servicesColour.swatches.includes(colour)),
    Array.from(new Set(servicesColour.swatches)).join('; '),
  );

  await taxonomyPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await taxonomyPage.waitForSelector('.hm-hero');
  await taxonomyPage.waitForSelector('.hm-contact');
  const homeColour = await taxonomyPage.evaluate(() => {
    const nav = document.querySelector('.home-pill .nav-link:nth-of-type(2)');
    const before = nav ? getComputedStyle(nav, '::after') : null;
    const bg = (sel) => getComputedStyle(document.querySelector(sel)).backgroundColor;
    const fg = (sel) => getComputedStyle(document.querySelector(sel)).color;
    return {
      hero: bg('.hm-hero'),
      persistent: bg('.hm-perspective'),
      cream: bg('.hm-eco-section'),
      creamText: fg('.hm-eco-section .hm-display'),
      journal: bg('.hm-split__journal'),
      contact: bg('.hm-contact'),
      method: bg('.hm-method'),
      navUnderline: before ? `${before.backgroundImage} ${before.backgroundColor}` : '',
    };
  });
  check(
    'homepage alternates electric blue, yellow, warm cream, cream journal and red contact spreads',
    homeColour.hero === 'rgb(0, 98, 245)' &&
      homeColour.persistent === 'rgb(253, 197, 3)' &&
      homeColour.cream === 'rgb(248, 246, 237)' &&
      homeColour.creamText === 'rgb(17, 17, 17)' &&
      homeColour.journal === 'rgb(248, 246, 237)' &&
      homeColour.contact === 'rgb(249, 37, 20)' &&
      homeColour.method === 'rgb(253, 197, 3)' &&
      (homeColour.navUnderline.includes('0, 98, 245') || homeColour.navUnderline.includes('0, 155, 249')),
    JSON.stringify(homeColour),
  );
  const homeHeader = await taxonomyPage.evaluate(() => {
    const header = document.querySelector('.site-header--home');
    const logo = header?.querySelector('.masthead__logo img');
    const link = header?.querySelector('.nav-desktop .nav-link');
    const cta = header?.querySelector('.nav-desktop .nav-link.nav-cta');
    const hero = document.querySelector('.hm-hero');
    const hb = header?.getBoundingClientRect();
    const hr = hero?.getBoundingClientRect();
    return {
      bg: header ? getComputedStyle(header).backgroundColor : '',
      position: header ? getComputedStyle(header).position : '',
      linkColor: link ? getComputedStyle(link).color : '',
      ctaBg: cta ? getComputedStyle(cta).backgroundColor : '',
      ctaColor: cta ? getComputedStyle(cta).color : '',
      logoLoaded: Boolean(logo?.complete && logo.naturalWidth > 0),
      logoBlend: logo ? getComputedStyle(logo).mixBlendMode : '',
      headerBottom: hb?.bottom ?? 0,
      heroTop: hr?.top ?? -1,
    };
  });
  check(
    "homepage header is solid black with cream links, yellow Let's Talk CTA and original logo above the blue hero",
    homeHeader.bg === 'rgb(17, 17, 17)' &&
      homeHeader.position === 'sticky' &&
      homeHeader.linkColor === 'rgb(248, 246, 237)' &&
      homeHeader.ctaBg === 'rgb(253, 197, 3)' &&
      homeHeader.ctaColor === 'rgb(17, 17, 17)' &&
      homeHeader.logoLoaded &&
      homeHeader.logoBlend === 'lighten' &&
      Math.abs(homeHeader.heroTop - homeHeader.headerBottom) < 1,
    JSON.stringify(homeHeader),
  );
  const brandTokenCounts = {};
  for (const token of ['blue', 'cyan', 'green', 'yellow', 'orange', 'red']) {
    brandTokenCounts[token] = (builtCss.match(new RegExp(`var\\(--${token}\\)`, 'g')) || []).length;
  }
  check(
    'blue remains the most used brand colour in the built CSS',
    brandTokenCounts.blue > Math.max(...['cyan', 'green', 'yellow', 'orange', 'red'].map((token) => brandTokenCounts[token])),
    JSON.stringify(brandTokenCounts),
  );
  // ── Visual asset and typography overhaul checks ──────────────────────────
  await taxonomyPage.setViewportSize({ width: 1440, height: 900 });
  await taxonomyPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await taxonomyPage.waitForSelector('.hm-journal__list');
  const homeArt = await taxonomyPage.evaluate(() => ({
    arts: Array.from(document.querySelectorAll('.home-v3 .editorial-art')).map((art) => {
      const img = art.querySelector('img');
      const source = art.querySelector('source');
      return {
        variant: (String(art.className).match(/editorial-art--([a-z-]+)/) || [])[1] || '',
        hidden: art.getAttribute('aria-hidden'),
        alt: img?.getAttribute('alt'),
        width: img?.getAttribute('width'),
        height: img?.getAttribute('height'),
        loading: img?.getAttribute('loading'),
        fetchpriority: img?.getAttribute('fetchpriority'),
        webp: source?.getAttribute('type') === 'image/webp' && (source?.getAttribute('srcset') || '').split(',').length >= 3,
        legacyJpg: (img?.getAttribute('src') || '').includes('.jpg'),
      };
    }),
    heroInlineSvg: Boolean(document.querySelector('.hm-hero svg.hm-collage')),
    serviceBands: document.querySelectorAll('.hm-band').length,
  }));
  check(
    'homepage artwork uses inline hero SVG, lazy responsive WebP service and journal art with fixed dimensions',
    homeArt.heroInlineSvg &&
      homeArt.serviceBands === 12 &&
      homeArt.arts.length >= 12 &&
      homeArt.arts.every((art) => art.hidden === 'true' && art.alt === '' && art.webp && !art.legacyJpg && art.width && art.height && art.loading === 'lazy') &&
      new Set(homeArt.arts.map((art) => art.variant)).size >= 12,
    JSON.stringify(homeArt.arts.map((art) => `${art.variant}:${art.loading}`)),
  );

  const serviceArt = {};
  for (const service of SERVICE_REGISTRY) {
    await taxonomyPage.goto(`${BASE}${service.route}`, { waitUntil: 'networkidle' });
    const info = await taxonomyPage.evaluate(() => {
      const img = document.querySelector('.service-hero__art img');
      return {
        src: img?.getAttribute('src') || '',
        current: img?.currentSrc || '',
        natural: img?.naturalWidth || 0,
        heroEager: img?.getAttribute('loading') === 'eager' && img?.getAttribute('fetchpriority') === 'high',
        ledger: document.querySelectorAll('.taxonomy-ledger__visual .editorial-art img').length,
      };
    });
    serviceArt[service.id] = info;
  }
  const serviceArtSrcs = Object.values(serviceArt).map((item) => item.src);
  check(
    'all 12 service pages show distinct service-specific artwork with a prioritised hero and a compact ledger plate',
    SERVICE_REGISTRY.every(
      (service) =>
        serviceArt[service.id].src === `/editorial/art-${service.artVariant}.svg` &&
        serviceArt[service.id].natural > 0 &&
        serviceArt[service.id].heroEager &&
        serviceArt[service.id].ledger === 1,
    ) && new Set(serviceArtSrcs).size === 12,
    JSON.stringify(serviceArt),
  );

  const interior = {};
  for (const [route, key] of [['/about', 'about'], ['/resources', 'resources'], ['/our-work', 'ourWork'], ['/contact', 'contact']]) {
    await taxonomyPage.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
    interior[key] = await taxonomyPage.evaluate(() => ({
      ribbon: Array.from(document.querySelectorAll('.page-intro .colour-ribbon span')).map((el) => getComputedStyle(el).backgroundColor),
      figure: document.querySelectorAll('.about-figure, .contact-figure, .article-figure, .work-empty').length,
      arts: Array.from(document.querySelectorAll('.editorial-art img')).map((img) => img.getAttribute('src') || ''),
    }));
  }
  const ribbonColours = [
    'rgb(0, 98, 245)',
    'rgb(0, 155, 249)',
    'rgb(42, 182, 37)',
    'rgb(253, 197, 3)',
    'rgb(253, 115, 3)',
    'rgb(249, 37, 20)',
  ];
  check(
    'interior pages carry the six-colour ribbon and editorial figures on About, Contact, Journal and Work pages',
    ['about', 'resources', 'ourWork', 'contact'].every((key) => JSON.stringify(interior[key].ribbon) === JSON.stringify(ribbonColours) && (key === 'resources' || interior[key].figure >= 1)) &&
      interior.about.arts.includes('/editorial/art-about.svg') &&
      interior.contact.arts.includes('/editorial/art-contact.svg') &&
      interior.resources.arts.length === 3 &&
      new Set(interior.resources.arts).size === 3,
    JSON.stringify(interior),
  );

  await taxonomyPage.goto(`${BASE}/resources`, { waitUntil: 'networkidle' });
  const journalCards = await taxonomyPage.evaluate(() =>
    Array.from(document.querySelectorAll('.journal-card')).map((card) => ({
      accent: card.getAttribute('data-accent') || '',
      variant: (String(card.querySelector('.editorial-art')?.className || '').match(/editorial-art--([a-z-]+)/) || [])[1] || '',
      categoryColour: getComputedStyle(card).borderTopColor,
      img: card.querySelector('.editorial-art img')?.getAttribute('src') || '',
    })),
  );
  check(
    'journal cards carry distinct category artwork and accent markers',
    journalCards.length === 3 &&
      new Set(journalCards.map((card) => card.variant)).size === 3 &&
      new Set(journalCards.map((card) => card.img)).size === 3 &&
      journalCards.map((card) => card.accent).join(',') === 'blue,orange,green' &&
      journalCards[0].categoryColour === 'rgb(0, 98, 245)' &&
      journalCards[1].categoryColour === 'rgb(253, 115, 3)' &&
      journalCards[2].categoryColour === 'rgb(42, 182, 37)',
    JSON.stringify(journalCards),
  );

  // Readability and overflow of the interior pages at five widths.
  const interiorRouteList = ['/', '/services', '/about', '/our-work', '/resources', '/resources/prepare-for-an-seo-audit', '/contact'];
  const interiorLayoutIssues = [];
  for (const width of [390, 768, 1024, 1440, 1920]) {
    await taxonomyPage.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const route of interiorRouteList) {
      await taxonomyPage.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
      const info = await taxonomyPage.evaluate(async () => {
        await document.fonts.ready;
        const step = Math.max(400, window.innerHeight * 0.8);
        for (let y = 0; y <= document.documentElement.scrollHeight; y += step) {
          window.scrollTo(0, y);
          await new Promise((resolve) => setTimeout(resolve, 70));
        }
        window.scrollTo(0, document.documentElement.scrollHeight);
        await new Promise((resolve) => setTimeout(resolve, 150));
        // Lazy artwork can still be in flight on a busy run; wait for it (bounded) before calling it broken.
        const artworkDeadline = Date.now() + 5000;
        while (Date.now() < artworkDeadline && Array.from(document.images).some((img) => !img.complete)) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        return {
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
          broken: Array.from(document.images).filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.getAttribute('src')),
          cropped: Array.from(document.querySelectorAll('.editorial-art img')).filter((img) => {
            const rect = img.getBoundingClientRect();
            return rect.width < 40 || rect.height < 40;
          }).length,
        };
      });
      if (info.overflow || info.broken.length > 0 || info.cropped > 0) {
        interiorLayoutIssues.push(`${width} ${route}: overflow=${info.overflow} broken=${info.broken.join(',')} cropped=${info.cropped}`);
      }
    }
  }
  check(
    'all major interior pages render cleanly at 390, 768, 1024, 1440 and 1920 with loaded artwork and no overflow',
    interiorLayoutIssues.length === 0,
    interiorLayoutIssues.slice(0, 6).join(' | '),
  );

  check('no console or network errors during taxonomy, type and audit checks', taxonomyErrors.length === 0, taxonomyErrors.join(' | '));
  await taxonomyContext.close();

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
  const footerAudit = await contactPage.evaluate(() => {
    const footer = document.querySelector('footer.site-footer');
    const text = footer?.textContent || '';
    const links = Array.from(footer?.querySelectorAll('a') || []).map((link) => ({
      href: link.getAttribute('href') || '',
      label: (link.textContent || '').replace(/\s+/g, ' ').trim(),
      ariaLabel: link.getAttribute('aria-label') || '',
      target: link.getAttribute('target') || '',
      rel: link.getAttribute('rel') || '',
    }));
    return {
      footerCount: document.querySelectorAll('footer').length,
      compact: Boolean(footer?.classList.contains('hm-footer')),
      legacyInFooter: Boolean(
        footer?.querySelector(
          '.footer__statement, .footer__meta, .footer__contact, .footer__columns, .footer__top, .footer__bottom, .footer__colophon, .footer__issue, .contact-grid, .colour-ribbon + .container > .footer__top',
        ),
      ),
      legacyCopy: /End of Issue|Colophon|Edition/i.test(text),
      height: footer ? Math.round(footer.getBoundingClientRect().height) : 0,
      logo: footer?.querySelector('.footer__logo')?.getAttribute('src') || '',
      links,
    };
  });
  check(
    'homepage renders one compact footer and the legacy Colophon footer is removed from the DOM',
    footerAudit.footerCount === 1 &&
      footerAudit.compact &&
      !footerAudit.legacyInFooter &&
      !footerAudit.legacyCopy &&
      footerAudit.height > 0 &&
      footerAudit.height < 620 &&
      footerAudit.logo === '/brand/brandzy-logo-official.png',
    `footer=${footerAudit.footerCount}; h=${footerAudit.height}px; legacy=${footerAudit.legacyInFooter}/${footerAudit.legacyCopy}`,
  );
  const footerHrefs = footerAudit.links.map((link) => link.href);
  const requiredFooterHrefs = [
    '/',
    '/about',
    '/our-work',
    '/#ecosystem',
    '/#journal',
    '/contact',
    ...CANONICAL_SERVICES.map((service) => service.route),
    '/services',
    'mailto:brandzy26@gmail.com',
    'tel:+919573749378',
    'https://www.instagram.com/brandzy_marketingagency/',
    'https://wa.me/919573749378',
    '/privacy-policy',
    '/terms-of-service',
  ];
  check(
    'compact footer includes branding, navigation, all 12 services, verified contact details, social links and legal links',
    footerAudit.compact &&
      requiredFooterHrefs.every((href) => footerHrefs.includes(href)) &&
      footerAudit.links
        .filter((link) => /\.com|wa\.me/.test(link.href) && !link.href.startsWith('mailto:'))
        .every((link) => link.target === '_blank' && link.rel === 'noopener noreferrer'),
    `links=${footerAudit.links.length}`,
  );
  const closingContact = await readContactColumns(contactPage, '.hm-contact .contact-grid');
  check(
    'homepage contact section shows all four verified contact links',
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
    // Lazy images in a cross-origin iframe load when the top-level page scrolls
    // near them, one viewport at a time (a single jump skips the load margin).
    await framePage.evaluate(async () => {
      const step = Math.max(300, Math.floor(window.innerHeight * 0.6));
      for (let y = 0; y <= document.documentElement.scrollHeight; y += step) {
        window.scrollTo(0, y);
        await new Promise((resolve) => setTimeout(resolve, 180));
      }
      window.scrollTo(0, 0);
      await new Promise((resolve) => setTimeout(resolve, 250));
    });
    const frameInfo = await inspectPage(appFrame);
    check('iframe app reports a loaded page, font and images at its own viewport', frameInfo.h1 === 'Your brand deserves more than attention.' && frameInfo.manropeLoaded && frameInfo.brokenImages.length === 0 && frameInfo.hiddenRevealCount === 0 && frameInfo.scrollWidth <= frameInfo.clientWidth + 1, `h1=${frameInfo.h1} fonts=${frameInfo.manropeLoaded} overflow=${frameInfo.scrollWidth}/${frameInfo.clientWidth} images=${frameInfo.imageCount}/${frameInfo.brokenImages.length} hidden=${frameInfo.hiddenRevealCount} broken=${JSON.stringify(frameInfo.brokenImages)}`);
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

  // ── Phase 2: Featured Work magazines ─────────────────────────────────────
  const magContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
  const magPage = await magContext.newPage();
  const magErrors = [];
  trackPage(magPage, magErrors);
  await magPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await magPage.waitForTimeout(2600);
  await magPage.evaluate(() => document.fonts.ready);
  await magPage.locator('#featured-work').scrollIntoViewIfNeeded();
  await magPage.waitForTimeout(500);
  const closedCovers = await magPage.evaluate(() => Array.from(document.querySelectorAll('.hm-mag__object')).map((el) => {
    const r = el.getBoundingClientRect();
    return { w: r.width, h: r.height, spine: !!el.querySelector('.hm-mag__spine'), edges: !!el.querySelector('.hm-mag__edges'), shadow: !!el.querySelector('.hm-mag__shadow'), title: el.querySelector('.hm-mag__cover-title')?.textContent || '', num: el.querySelector('.hm-mag__num')?.textContent || '' };
  }));
  check('featured work shows three physical closed magazine covers with spine, page edges and shadow', closedCovers.length === 3 && closedCovers.every((c) => c.spine && c.edges && c.shadow && c.num.includes('No.') && c.title.trim().length > 3), JSON.stringify(closedCovers.map((c) => ({ w: Math.round(c.w), h: Math.round(c.h), num: c.num }))));
  check('closed magazine covers are zoomed out (not full-card or viewport-filling)', closedCovers.every((c) => c.w > 80 && c.w < 420 && c.h > 100 && c.h < 560 && c.h > c.w), JSON.stringify(closedCovers.map((c) => ({ w: Math.round(c.w), h: Math.round(c.h) }))));
  await magPage.locator('.hm-work-card__visual').first().click();
  await magPage.waitForSelector('.hm-magviewer', { timeout: 3000 });
  await magPage.waitForTimeout(700);
  const openState = await magPage.evaluate(() => ({
    openCount: document.querySelectorAll('.hm-magviewer').length,
    leftPages: document.querySelectorAll('.hm-magbook__left .hm-magpage').length,
    rightPages: document.querySelectorAll('.hm-magbook__right .hm-magpage').length,
    spine: !!document.querySelector('.hm-magbook__spine'),
    counter: document.querySelector('.hm-magviewer__counter')?.textContent || '',
    book: (() => { const r = document.querySelector('.hm-magbook')?.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom) } : null; })(),
  }));
  check('opening a magazine shows a two-page spread with visible binding and page counter', openState.openCount === 1 && openState.leftPages === 1 && openState.rightPages === 1 && openState.spine && openState.counter.includes('1 / 4'), JSON.stringify(openState));
  check('open magazine spread fits inside the viewport with breathing room', Boolean(openState.book) && openState.book.top >= 0 && openState.book.bottom <= 900 && openState.book.w < 1440, JSON.stringify(openState.book));
  await magPage.locator('.hm-magviewer__controls button', { hasText: 'Next' }).click();
  await magPage.waitForTimeout(120);
  const turningSheet = await magPage.locator('.hm-magbook__sheet.is-next').count();
  check('next page turn uses a rotating 3D sheet over the binding', turningSheet === 1);
  await magPage.waitForTimeout(650);
  const afterNext = await magPage.locator('.hm-magviewer__counter').innerText();
  check('page turn advances the counter', afterNext.includes('2 / 4'), afterNext);
  await magPage.keyboard.press('ArrowRight');
  await magPage.waitForTimeout(700);
  check('ArrowRight turns the page', (await magPage.locator('.hm-magviewer__counter').innerText()).includes('3 / 4'));
  await magPage.keyboard.press('ArrowLeft');
  await magPage.waitForTimeout(700);
  check('ArrowLeft turns back', (await magPage.locator('.hm-magviewer__counter').innerText()).includes('2 / 4'));
  check('magazine viewer opened without console errors', magErrors.length === 0, magErrors.join(' | ').slice(0, 200));
  await magPage.keyboard.press('Escape');
  await magPage.waitForTimeout(400);
  check('Escape closes the magazine viewer', (await magPage.locator('.hm-magviewer').count()) === 0);
  for (const idx of [1, 2]) {
    await magPage.locator('.hm-work-card__visual').nth(idx).click();
    await magPage.waitForSelector('.hm-magviewer', { timeout: 3000 });
    await magPage.waitForTimeout(400);
    check(`magazine ${idx + 1} opens with a single viewer instance`, (await magPage.locator('.hm-magviewer').count()) === 1 && (await magPage.locator('.hm-magviewer__counter').innerText()).includes('1 / 4'));
    await magPage.locator('.hm-magviewer__close').click();
    await magPage.waitForTimeout(300);
  }
  await magContext.close();

  const magMobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
  const magMobilePage = await magMobileContext.newPage();
  await magMobilePage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await magMobilePage.waitForTimeout(2600);
  await magMobilePage.locator('#featured-work').scrollIntoViewIfNeeded();
  await magMobilePage.waitForTimeout(500);
  await magMobilePage.locator('.hm-work-card__visual').first().click();
  await magMobilePage.waitForSelector('.hm-magviewer', { timeout: 3000 });
  await magMobilePage.waitForTimeout(600);
  const mobileState = await magMobilePage.evaluate(() => ({
    mobile: !!document.querySelector('.hm-magbook.is-mobile'),
    leftPages: document.querySelectorAll('.hm-magbook__left .hm-magpage').length,
    rightPages: document.querySelectorAll('.hm-magbook__right .hm-magpage').length,
    counter: document.querySelector('.hm-magviewer__counter')?.textContent || '',
  }));
  check('mobile magazine uses a single-page reader (not a compressed spread)', mobileState.mobile && mobileState.leftPages === 1 && mobileState.rightPages === 0 && mobileState.counter.includes('1 / 8'), JSON.stringify(mobileState));
  await magMobilePage.locator('.hm-magviewer__controls button', { hasText: 'Next' }).click();
  await magMobilePage.waitForTimeout(700);
  check('mobile page turn advances the counter', (await magMobilePage.locator('.hm-magviewer__counter').innerText()).includes('2 / 8'));
  await magMobileContext.close();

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
    await visualPage.waitForFunction(() => !document.querySelector('.bz-intro'), { timeout: 4000 }).catch(() => {});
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
