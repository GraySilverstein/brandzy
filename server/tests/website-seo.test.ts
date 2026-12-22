import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Website excellence baseline: metadata, crawlability files, and honest docs.
 *
 * These tests pin the crawlable surface of the single-page site so it cannot
 * silently regress: one descriptive title, canonical + social metadata,
 * structured data, a sitemap that robots.txt actually points at, an explicit
 * robots policy, and an llms.txt that describes only verified behavior.
 */
const ROOT = path.resolve(process.cwd());
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');

describe('Website SEO and crawlability baseline', () => {
  it('ships a descriptive title, description, canonical, and social metadata', () => {
    const html = read('index.html');
    expect(html).toMatch(/<title>[^<]{20,}<\/title>/);
    expect(html).not.toMatch(/<title>brandzy<\/title>/);
    expect(html).toMatch(/name="description"[^>]{80,}/);
    expect(html).toContain('rel="canonical" href="https://brandzy.ai/"');
    for (const tag of ['og:type', 'og:title', 'og:description', 'og:url', 'og:image', 'twitter:card']) {
      expect(html, tag).toContain(tag);
    }
    expect(html).toContain('application/ld+json');
    expect(html).toContain('"@type": "SoftwareApplication"');
    expect(html).toMatch(/<html lang="[a-z-]+">/);
  });

  it('references a sitemap that exists and lists the client-side routes', () => {
    const robots = read('public/robots.txt');
    expect(robots).toContain('Sitemap: https://brandzy.ai/sitemap.xml');
    expect(robots).toContain('Disallow: /api/');
    expect(robots).toContain('Disallow: /workspace');
    const sitemap = read('public/sitemap.xml');
    for (const route of ['https://brandzy.ai/', '/privacy', '/terms', '/cookies', '/how-brandzy-handles-your-data']) {
      expect(sitemap, route).toContain(route);
    }
  });

  it('llms.txt describes only verified behavior', () => {
    const llms = read('public/llms.txt');
    expect(llms.length).toBeGreaterThan(500);
    expect(llms).toContain('owner approval');
    expect(llms).toContain('https://brandzy.ai/');
    // Never promise autonomy the product does not have. (The file states
    // "No automatic publishing" as a restriction — match capability claims.)
    expect(llms).not.toMatch(/offers auto-publish|provides automatic publishing|guaranteed ROI|guaranteed revenue/i);
  });

  it('every image has an accessible name', () => {
    const dir = path.join(ROOT, 'src/components');
    const offenders: string[] = [];
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.tsx'))) {
      const src = fs.readFileSync(path.join(dir, file), 'utf8');
      const re = /<img\b[\s\S]*?(?:\/>|>)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        if (!/alt=/.test(m[0])) offenders.push(`${file}: ${m[0].slice(0, 80)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
