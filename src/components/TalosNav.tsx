import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '../lib/auth-context';

interface TalosNavProps {
  onOpenModal: (mode?: 'signup' | 'login') => void;
  onOpenWorkspace?: () => void;
  isWorkspaceActive?: boolean;
}

const SCROLL_DOWN_THRESHOLD = 20; // Downward distance before hiding marketing nav
const SCROLL_UP_THRESHOLD = 14;   // Upward distance before revealing marketing nav
const TOP_THRESHOLD = 40;         // Guarantee visible when near top of page
const SCROLLED_THRESHOLD = 20;    // Threshold for scrolled pill elevation and border styling

export const TalosNav: React.FC<TalosNavProps> = ({
  onOpenModal,
  onOpenWorkspace,
}) => {
  const { currentUser, signOut } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<string>('');
  const [isScrolled, setIsScrolled] = useState<boolean>(false);
  const [isHidden, setIsHidden] = useState<boolean>(false);

  const headerRef = useRef<HTMLElement>(null);
  const lastScrollYRef = useRef<number>(0);
  const scrollAnchorYRef = useRef<number>(0);
  const lastDirectionRef = useRef<'up' | 'down' | 'none'>('none');
  const isHiddenRef = useRef<boolean>(false);
  const isScrolledRef = useRef<boolean>(false);
  const tickingRef = useRef<boolean>(false);
  const mobileMenuOpenRef = useRef<boolean>(false);

  // Keep mobile menu ref synchronized and ensure header is visible when drawer is open
  useEffect(() => {
    mobileMenuOpenRef.current = mobileMenuOpen;
    if (mobileMenuOpen) {
      setIsHidden(false);
      isHiddenRef.current = false;
    }
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const getClampedScrollY = () => {
      const rawScrollY = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
      const scrollHeight = document.documentElement.scrollHeight || document.body.scrollHeight || 0;
      const maxScroll = Math.max(0, scrollHeight - window.innerHeight);
      return Math.max(0, Math.min(rawScrollY, maxScroll));
    };

    // Initial position on mount
    const initialScrollY = getClampedScrollY();
    lastScrollYRef.current = initialScrollY;
    scrollAnchorYRef.current = initialScrollY;

    // Set initial scrolled styling if mounted away from top
    const initialIsScrolled = initialScrollY > SCROLLED_THRESHOLD;
    isScrolledRef.current = initialIsScrolled;
    setIsScrolled(initialIsScrolled);

    // Header is always visible on initial load
    isHiddenRef.current = false;
    setIsHidden(false);

    const updateScrollState = () => {
      const currentScrollY = getClampedScrollY();
      const lastScrollY = lastScrollYRef.current;
      const diff = currentScrollY - lastScrollY;

      // 1. Scrolled threshold (styling pill elevation/shadow when away from top)
      const nextIsScrolled = currentScrollY > SCROLLED_THRESHOLD;
      if (nextIsScrolled !== isScrolledRef.current) {
        isScrolledRef.current = nextIsScrolled;
        setIsScrolled(nextIsScrolled);
      }

      // 2. Hide / Reveal logic with directional threshold hysteresis
      let nextIsHidden = isHiddenRef.current;

      const hasFocusInsideHeader = headerRef.current
        ? headerRef.current.contains(document.activeElement)
        : false;

      // Always visible if mobile drawer is open, at the top of page, or focused via keyboard
      if (mobileMenuOpenRef.current || currentScrollY <= TOP_THRESHOLD || hasFocusInsideHeader) {
        nextIsHidden = false;
        scrollAnchorYRef.current = currentScrollY;
        lastDirectionRef.current = 'none';
        if (currentScrollY <= TOP_THRESHOLD) {
          setActiveSection('');
        }
      } else {
        if (diff > 0) {
          // Scrolling downwards
          if (lastDirectionRef.current !== 'down') {
            lastDirectionRef.current = 'down';
            scrollAnchorYRef.current = lastScrollY;
          }
          const downwardDistance = currentScrollY - scrollAnchorYRef.current;
          if (downwardDistance >= SCROLL_DOWN_THRESHOLD) {
            nextIsHidden = true;
          }
        } else if (diff < 0) {
          // Scrolling upwards
          if (lastDirectionRef.current !== 'up') {
            lastDirectionRef.current = 'up';
            scrollAnchorYRef.current = lastScrollY;
          }
          const upwardDistance = scrollAnchorYRef.current - currentScrollY;
          if (upwardDistance >= SCROLL_UP_THRESHOLD) {
            nextIsHidden = false;
          }
        }
      }

      // Only dispatch state updates when the boolean changes to eliminate unnecessary re-renders
      if (nextIsHidden !== isHiddenRef.current) {
        isHiddenRef.current = nextIsHidden;
        setIsHidden(nextIsHidden);
      }

      lastScrollYRef.current = currentScrollY;
      tickingRef.current = false;
    };

    const handleScroll = (event?: Event) => {
      // Prevent scroll handling from interfering with nested scrollable panels, charts, or modals
      if (
        event &&
        event.target &&
        event.target !== document &&
        event.target !== window &&
        event.target !== document.documentElement &&
        event.target !== document.body
      ) {
        return;
      }

      if (!tickingRef.current) {
        tickingRef.current = true;
        window.requestAnimationFrame(updateScrollState);
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });

    // Section scroll spy to update active navigation links smoothly
    const sectionIds = ['product-section', 'features-section', 'solutions-section', 'pricing-section'];
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setActiveSection(entry.target.id);
          }
        });
      },
      {
        rootMargin: '-20% 0px -55% 0px',
        threshold: 0,
      }
    );

    sectionIds.forEach((id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });

    return () => {
      window.removeEventListener('scroll', handleScroll);
      observer.disconnect();
    };
  }, []);

  const handleScrollTo = (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    e.preventDefault();
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      const prefersReduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth' });
    }
  };

  return (
    <>
      <a className="talos-skip-link" href="#main-content">
        Skip to content
      </a>

      {/* Main Sticky Navigation Header (#ihkww7) with Scroll-Aware Auto-Hide */}
      <header
        ref={headerRef}
        className={`pwb-flex-grid-wrap talos-header-nav ${
          isScrolled ? 'talos-header-nav--scrolled' : ''
        } ${
          isHidden ? 'talos-header-nav--hidden' : 'talos-header-nav--visible'
        }`}
        id="ihkww7"
        onFocusCapture={() => {
          // If a user tabs into the header with keyboard, immediately reveal it
          setIsHidden(false);
          isHiddenRef.current = false;
        }}
      >
        <div className="pw-block-style" id="int5ct">
          <div className="pwb-flex-grid-wrap" id="i1lwz-3">
            {/* Logo on Left */}
            <div className="pwb-flex-grid-wrap" id="i1lwz-2-3">
              <a
                href="#anchor-hero"
                id="ispyh-2-3-2-3-3-2"
                className="talos-nav-brand"
                onClick={(e) => handleScrollTo(e, 'anchor-hero')}
                aria-label="Brandzy Home"
              >
                Brandzy
              </a>
            </div>

            {/* Centered Floating Pill Navigation */}
            <nav className="framer-1cc0f02 talos-desktop-nav" id="imob0j-3-3-2" aria-label="Main Navigation">
              <div className="pwb-flex-grid-wrap" id="i1lwz-2-3-3-2">
                <a
                  href="#product-section"
                  className={`pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-nav-link ${activeSection === 'product-section' ? 'talos-nav-link--active' : ''}`}
                  id="ispyh-2-3-2-3-2-2-2"
                  onClick={(e) => handleScrollTo(e, 'product-section')}
                >
                  Product
                </a>
                <a
                  href="#features-section"
                  className={`pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-nav-link ${activeSection === 'features-section' ? 'talos-nav-link--active' : ''}`}
                  id="ispyh-2-3-2-3-2-2-2-2"
                  onClick={(e) => handleScrollTo(e, 'features-section')}
                >
                  Features
                </a>
                <a
                  href="#solutions-section"
                  className={`pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-nav-link ${activeSection === 'solutions-section' ? 'talos-nav-link--active' : ''}`}
                  id="ispyh-2-3-2-3-2-2-2-2-2"
                  onClick={(e) => handleScrollTo(e, 'solutions-section')}
                >
                  Solutions
                </a>
                <a
                  href="#pricing-section"
                  className={`pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-nav-link ${activeSection === 'pricing-section' ? 'talos-nav-link--active' : ''}`}
                  id="ispyh-2-3-2-3-2-2-2-2-2-2"
                  onClick={(e) => handleScrollTo(e, 'pricing-section')}
                >
                  Pricing
                </a>
                <a
                  href="/discovery"
                  className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-nav-link"
                  id="ispyh-2-3-2-3-2-2-2-2-2-2-2"
                >
                  Discovery
                </a>

                {/* Authentication Controls */}
                {currentUser ? (
                  <>
                    <button
                      type="button"
                      className="talos-nav-link talos-nav-login-btn"
                      onClick={onOpenWorkspace}
                    >
                      Workspace
                    </button>
                    <button
                      type="button"
                      className="pwb-flex-grid-wrap talos-nav-cta-btn"
                      onClick={() => signOut()}
                    >
                      <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62">
                        Log Out
                      </span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="talos-nav-link talos-nav-login-btn"
                      onClick={() => onOpenModal('login')}
                    >
                      Log In
                    </button>
                    <button
                      type="button"
                      className="pwb-flex-grid-wrap talos-nav-cta-btn"
                      id="i1lwz-2-2-2-2-2-2"
                      onClick={() => onOpenModal('signup')}
                    >
                      <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62" id="ispyh-2-3-2-2-2-2">
                        Get Started
                      </span>
                      <img
                        className="pw-image-style"
                        src="/assets/peach/arow-white.svg"
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        id="i9hq34-2-2-3-2-2-2"
                      />
                    </button>
                  </>
                )}
              </div>
            </nav>

            {/* Mobile Hamburger Button */}
            <button
              type="button"
              className="pwb-flex-grid-wrap talos-mobile-toggle-btn"
              id="i1lwz-2-3-4"
              aria-label="Toggle mobile menu"
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen(true)}
            >
              <div className="pw-block-style" id="ilouwl"></div>
              <div className="pw-block-style" id="ilouwl-2"></div>
            </button>

            {/* Mobile Overlay Menu Drawer with fluid entrance/exit */}
            <AnimatePresence>
              {mobileMenuOpen && (
                <motion.div
                  className="pwb-relative-overlay talos-mobile-overlay-open"
                  id="iy2h61"
                  role="dialog"
                  aria-modal="true"
                  initial={{ opacity: 0, y: -12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -12 }}
                  transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                >
                  <div className="pwb-flex-grid-wrap" id="i1lwz-3-2">
                    <div className="pwb-flex-grid-wrap" id="i1lwz-2-3-2">
                      <div id="ispyh-2-3-2-3-3-2-2" className="talos-nav-brand">
                        Brandzy
                      </div>
                    </div>
                    <button
                      type="button"
                      className="pwb-flex-grid-wrap talos-mobile-close-btn"
                      id="i1lwz-2-3-4-2"
                      aria-label="Close menu"
                      onClick={() => setMobileMenuOpen(false)}
                    >
                      <img
                        src="/assets/peach/close-24dp-000000-fill0-wght400-grad0-opsz24.png"
                        alt=""
                        aria-hidden="true"
                        id="iet44-4-2"
                      />
                    </button>
                  </div>

                  <motion.div
                    className="pwb-flex-grid-wrap"
                    id="i1lwz-2-3-3"
                    initial="hidden"
                    animate="visible"
                    variants={{
                      hidden: { opacity: 0 },
                      visible: {
                        opacity: 1,
                        transition: { staggerChildren: 0.05, delayChildren: 0.06 }
                      }
                    }}
                  >
                    <motion.a
                      variants={{
                        hidden: { opacity: 0, y: 8 },
                        visible: { opacity: 1, y: 0, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] } }
                      }}
                      href="#product-section"
                      className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-mobile-link"
                      id="ispyh-2-3-2-3-2-2-2-4"
                      onClick={(e) => handleScrollTo(e, 'product-section')}
                    >
                      Product
                    </motion.a>
                    <motion.a
                      variants={{
                        hidden: { opacity: 0, y: 8 },
                        visible: { opacity: 1, y: 0, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] } }
                      }}
                      href="#features-section"
                      className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-mobile-link"
                      id="ispyh-2-3-2-3-2-2-2-2-3"
                      onClick={(e) => handleScrollTo(e, 'features-section')}
                    >
                      Features
                    </motion.a>
                    <motion.a
                      variants={{
                        hidden: { opacity: 0, y: 8 },
                        visible: { opacity: 1, y: 0, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] } }
                      }}
                      href="#solutions-section"
                      className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-mobile-link"
                      id="ispyh-2-3-2-3-2-2-2-2-2-3"
                      onClick={(e) => handleScrollTo(e, 'solutions-section')}
                    >
                      Solutions
                    </motion.a>
                    <motion.a
                      variants={{
                        hidden: { opacity: 0, y: 8 },
                        visible: { opacity: 1, y: 0, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] } }
                      }}
                      href="#pricing-section"
                      className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-mobile-link"
                      id="ispyh-2-3-2-3-2-2-2-2-2-2-2"
                      onClick={(e) => handleScrollTo(e, 'pricing-section')}
                    >
                      Pricing
                    </motion.a>
                    <motion.a
                      variants={{
                        hidden: { opacity: 0, y: 8 },
                        visible: { opacity: 1, y: 0, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] } }
                      }}
                      href="/discovery"
                      className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-mobile-link"
                      id="ispyh-2-3-2-3-2-2-2-2-2-2-2-3"
                    >
                      Discovery
                    </motion.a>
                    {currentUser ? (
                      <>
                        <motion.button
                          variants={{
                            hidden: { opacity: 0, y: 8 },
                            visible: { opacity: 1, y: 0, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] } }
                          }}
                          type="button"
                          className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-mobile-link"
                          onClick={() => {
                            setMobileMenuOpen(false);
                            if (onOpenWorkspace) onOpenWorkspace();
                          }}
                        >
                          Workspace
                        </motion.button>
                        <motion.button
                          variants={{
                            hidden: { opacity: 0, y: 8 },
                            visible: { opacity: 1, y: 0, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] } }
                          }}
                          type="button"
                          className="pwb-flex-grid-wrap talos-nav-cta-btn talos-mobile-cta-btn"
                          onClick={() => {
                            setMobileMenuOpen(false);
                            signOut();
                          }}
                        >
                          <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62">
                            Log Out
                          </span>
                        </motion.button>
                      </>
                    ) : (
                      <>
                        <motion.button
                          variants={{
                            hidden: { opacity: 0, y: 8 },
                            visible: { opacity: 1, y: 0, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] } }
                          }}
                          type="button"
                          className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62 talos-mobile-link"
                          onClick={() => {
                            setMobileMenuOpen(false);
                            onOpenModal('login');
                          }}
                        >
                          Log In
                        </motion.button>
                        <motion.button
                          variants={{
                            hidden: { opacity: 0, y: 8 },
                            visible: { opacity: 1, y: 0, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] } }
                          }}
                          type="button"
                          className="pwb-flex-grid-wrap talos-nav-cta-btn talos-mobile-cta-btn"
                          id="i1lwz-2-2-2-2-2-2-3"
                          onClick={() => {
                            setMobileMenuOpen(false);
                            onOpenModal('signup');
                          }}
                        >
                          <span className="pw-user-text-style-db4943d4-453d-474d-b88a-07d9ad351c62" id="ispyh-2-3-2-2-2-2-3">
                            Get Started
                          </span>
                          <img
                            className="pw-image-style"
                            src="/assets/peach/arow-white.svg"
                            alt=""
                            aria-hidden="true"
                            id="i9hq34-2-2-3-2-2-2-3"
                          />
                        </motion.button>
                      </>
                    )}
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </header>
    </>
  );
};
