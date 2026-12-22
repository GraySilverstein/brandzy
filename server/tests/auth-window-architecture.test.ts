import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

function read(rel: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');
}

describe('Auth floating-window architecture', () => {
  it('mounts windows in a portal on document.body, not inside page containers', () => {
    const window = read('src/components/window/TalosWindow.tsx');
    expect(window).toContain('createPortal');
    expect(window).toContain("createPortal(surface, document.body)");
    // SSR guard: no document access during render on the server.
    expect(window).toContain("typeof document !== 'undefined'");
  });

  it('keeps the auth primary action out of the scrollable content', () => {
    const auth = read('src/components/window/TalosAuthWindow.tsx');
    const contentClose = auth.indexOf('</TalosWindowContent>');
    const footerOpen = auth.indexOf('<TalosWindowFooter>');
    expect(contentClose).toBeGreaterThan(-1);
    expect(footerOpen).toBeGreaterThan(-1);
    // The footer follows the closed content: it is a flex sibling, so the
    // Create Account button can never scroll out of view with the fields.
    expect(footerOpen).toBeGreaterThan(contentClose);
    expect(auth).not.toMatch(/<TalosWindowContent>[\s\S]*<TalosWindowFooter>[\s\S]*<\/TalosWindowContent>/);
  });

  it('scrolls only the content, sizes to the dynamic viewport, respects safe areas', () => {
    const css = read('src/components/window/TalosWindow.css');
    // Single scroller: the window clips, the content scrolls.
    expect(css).toMatch(/\.talos-window\s*\{[^}]*overflow:\s*hidden/);
    expect(css).toMatch(/\.talos-window-content\s*\{[^}]*overflow-y:\s*auto/);
    // Dynamic viewport units (vh fallback retained) and safe-area insets.
    expect(css).toContain('100dvh');
    expect(css).toContain('env(safe-area-inset-bottom)');
    // The in-window form yields to the viewport cap instead of overflowing it.
    expect(css).toContain('.talos-window-form');
  });

  it('gives Escape to a legal document opened above a window', () => {
    const window = read('src/components/window/TalosWindow.tsx');
    expect(window).toContain('talos-legal-open');
  });

  it('keeps auth density and readability invariants', () => {
    const css = read('src/components/window/TalosWindow.css');
    expect(css).toContain('.talos-window--auth');
    expect(css).toContain('.talos-window-form');
  });

  it('tightens only spacing on short viewports, never hiding scroll or shrinking type', () => {
    const css = read('src/components/window/TalosWindow.css');
    const shortViewport = css.indexOf('@media (max-height:');
    expect(shortViewport).toBeGreaterThan(-1);
    // Slice exactly the media block by balancing braces.
    let depth = 0;
    let end = -1;
    for (let i = css.indexOf('{', shortViewport); i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    expect(end).toBeGreaterThan(shortViewport);
    const block = css.slice(shortViewport, end);
    // Density comes from spacing, not from smaller text or disabled scroll.
    expect(block).toMatch(/padding|gap/);
    expect(block).not.toContain('overflow: hidden');
    expect(block).not.toContain('display: none');
    expect(block).not.toContain('font-size');
  });

  it('layers windows above the fixed navigation, backdrop below windows', () => {
    const stack = read('src/components/window/talos-window-stack.ts');
    const base = Number(/WINDOW_Z_BASE\s*=\s*(\d+)/.exec(stack)?.[1]);
    expect(base).toBeGreaterThan(999999);
    expect(stack).toContain('backdropZIndex');
  });

  it('keeps every required signup control and legal consent link', () => {
    const auth = read('src/components/window/TalosAuthWindow.tsx');
    for (const id of ['reg-fullname', 'reg-email', 'reg-password', 'reg-confirm-password', 'reg-terms']) {
      expect(auth).toContain(id);
    }
    expect(auth).toContain('Terms of Service');
    expect(auth).toContain('Privacy Policy');
    expect(auth).toContain('Create account');
  });
});
