import { describe, it, expect } from 'vitest';

/**
 * Scroll State Controller simulating TalosNav scroll-aware navigation
 */
class ScrollNavController {
  // Threshold constants matching TalosNav
  static readonly SCROLL_DOWN_THRESHOLD = 20;
  static readonly SCROLL_UP_THRESHOLD = 14;
  static readonly TOP_THRESHOLD = 40;
  static readonly SCROLLED_THRESHOLD = 20;

  lastScrollY = 0;
  scrollAnchorY = 0;
  lastDirection: 'up' | 'down' | 'none' = 'none';
  isHidden = false;
  isScrolled = false;
  activeSection = '';
  mobileMenuOpen = false;
  hasFocusInsideHeader = false;

  stateUpdateCount = 0;

  constructor(initialScrollY = 0) {
    this.lastScrollY = Math.max(0, initialScrollY);
    this.scrollAnchorY = Math.max(0, initialScrollY);
    this.isScrolled = initialScrollY > ScrollNavController.SCROLLED_THRESHOLD;
    this.isHidden = false; // Always visible on initial load
  }

  onScroll(currentScrollY: number, eventTarget: string = 'window') {
    // Nested scroll protection: ignore events from nested panels, charts, or modals
    if (eventTarget !== 'window' && eventTarget !== 'document') {
      return;
    }

    const lastScrollY = this.lastScrollY;
    const diff = currentScrollY - lastScrollY;

    // 1. Scrolled threshold
    const nextIsScrolled = currentScrollY > ScrollNavController.SCROLLED_THRESHOLD;
    if (nextIsScrolled !== this.isScrolled) {
      this.isScrolled = nextIsScrolled;
      this.stateUpdateCount++;
    }

    // 2. Hide / Reveal logic with directional threshold hysteresis
    let nextIsHidden = this.isHidden;

    if (
      this.mobileMenuOpen ||
      currentScrollY <= ScrollNavController.TOP_THRESHOLD ||
      this.hasFocusInsideHeader
    ) {
      nextIsHidden = false;
      this.scrollAnchorY = currentScrollY;
      this.lastDirection = 'none';
      if (currentScrollY <= ScrollNavController.TOP_THRESHOLD) {
        this.activeSection = '';
      }
    } else {
      if (diff > 0) {
        // Scrolling downwards
        if (this.lastDirection !== 'down') {
          this.lastDirection = 'down';
          this.scrollAnchorY = lastScrollY;
        }
        const downwardDistance = currentScrollY - this.scrollAnchorY;
        if (downwardDistance >= ScrollNavController.SCROLL_DOWN_THRESHOLD) {
          nextIsHidden = true;
        }
      } else if (diff < 0) {
        // Scrolling upwards
        if (this.lastDirection !== 'up') {
          this.lastDirection = 'up';
          this.scrollAnchorY = lastScrollY;
        }
        const upwardDistance = this.scrollAnchorY - currentScrollY;
        if (upwardDistance >= ScrollNavController.SCROLL_UP_THRESHOLD) {
          nextIsHidden = false;
        }
      }
    }

    if (nextIsHidden !== this.isHidden) {
      this.isHidden = nextIsHidden;
      this.stateUpdateCount++;
    }

    this.lastScrollY = currentScrollY;
  }
}

describe('Brandzy Header: Scroll-Aware Navigation Logic', () => {
  it('1. Marketing navigation is visible on initial load', () => {
    const nav = new ScrollNavController(0);
    expect(nav.isHidden).toBe(false);
    expect(nav.isScrolled).toBe(false);
  });

  it('2. Scrolling down past threshold smoothly hides marketing navigation', () => {
    const nav = new ScrollNavController(0);

    // Minor scroll within top threshold
    nav.onScroll(30);
    expect(nav.isHidden).toBe(false);

    // Scroll down past top threshold and down threshold (e.g. 70px)
    nav.onScroll(70);
    expect(nav.isHidden).toBe(true);
    expect(nav.isScrolled).toBe(true);
  });

  it('3. Scrolling up past threshold smoothly reveals marketing navigation', () => {
    const nav = new ScrollNavController(0);
    nav.onScroll(300); // Scrolled down
    expect(nav.isHidden).toBe(true);

    // User scrolls up by 20px (from 300 to 280)
    nav.onScroll(280);
    expect(nav.isHidden).toBe(false);
  });

  it('4. Small scroll fluctuations do not cause flickering or toggling', () => {
    const nav = new ScrollNavController(0);
    nav.onScroll(400); // Scrolled deep down
    expect(nav.isHidden).toBe(true);
    const updateCountBeforeFluctuations = nav.stateUpdateCount;

    // Small upward jitter of 6px (from 400 to 394, threshold is 14px)
    nav.onScroll(394);
    expect(nav.isHidden).toBe(true); // Should NOT reveal

    // Small downward jitter of 4px (from 394 to 398, threshold is 20px)
    nav.onScroll(398);
    expect(nav.isHidden).toBe(true); // Should NOT change

    // Another tiny upward jitter of 8px (from 398 to 390)
    nav.onScroll(390);
    expect(nav.isHidden).toBe(true); // Still below 14px threshold

    // No React state updates during these micro-movements
    expect(nav.stateUpdateCount).toBe(updateCountBeforeFluctuations);
  });

  it('5. Returning to top restores initial appearance and position', () => {
    const nav = new ScrollNavController(0);
    nav.onScroll(500);
    expect(nav.isHidden).toBe(true);
    expect(nav.isScrolled).toBe(true);

    // Scroll back to top
    nav.onScroll(10);
    expect(nav.isHidden).toBe(false);
    expect(nav.isScrolled).toBe(false);
    expect(nav.activeSection).toBe('');
  });

  it('6. Does not interfere with nested scrollable panels or modals', () => {
    const nav = new ScrollNavController(0);
    nav.onScroll(500);
    expect(nav.isHidden).toBe(true);

    // Scroll event originating inside a modal or explorer stage
    nav.onScroll(450, 'modal-card');
    // Header state should not be affected
    expect(nav.isHidden).toBe(true);
    expect(nav.lastScrollY).toBe(500);
  });

  it('7. Keeps header visible when mobile drawer is open or keyboard focus is present', () => {
    const nav = new ScrollNavController(0);
    nav.onScroll(300);
    expect(nav.isHidden).toBe(true);

    // Mobile drawer opened
    nav.mobileMenuOpen = true;
    nav.onScroll(350);
    expect(nav.isHidden).toBe(false);

    // Drawer closed but keyboard focus moves into header
    nav.mobileMenuOpen = false;
    nav.hasFocusInsideHeader = true;
    nav.onScroll(400);
    expect(nav.isHidden).toBe(false);
  });
});
