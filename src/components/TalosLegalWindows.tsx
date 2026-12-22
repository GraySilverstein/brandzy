import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { lockBodyScroll, unlockBodyScroll } from '../lib/body-scroll-lock';

export type LegalWindowId =
  | 'data_handling'
  | 'privacy_policy'
  | 'terms_of_service'
  | 'cookie_policy'
  | 'trust_center';

export type LegalModalTab = LegalWindowId;

export interface TalosLegalWindowsProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: LegalModalTab;
  onOpenPrivacyNotice?: () => void;
}

interface DocumentSection {
  id: string;
  pillLabel: string;
  icon?: string;
  title: string;
  content: React.ReactNode;
}

interface LegalDocumentMeta {
  id: LegalWindowId;
  shortTitle: string;
  fullTitle: string;
  eyebrow: 'TRANSPARENCY' | 'LEGAL' | 'TRUST';
  lastUpdated: string;
  routePath: string;
  callout: {
    icon: string;
    title: string;
    text: string;
  };
  defaultOffset: { x: number; y: number };
  sections: DocumentSection[];
}

export const TalosLegalWindows: React.FC<TalosLegalWindowsProps> = ({
  isOpen,
  onClose,
  initialTab = 'privacy_policy',
}) => {
  // Set of currently open window IDs
  const [openWindows, setOpenWindows] = useState<LegalWindowId[]>([]);
  // Active window with highest zIndex and silver specular highlight
  const [activeWindowId, setActiveWindowId] = useState<LegalWindowId | null>(null);
  // Map of windowId -> minimized boolean
  const [minimizedMap, setMinimizedMap] = useState<Record<string, boolean>>({});
  // Map of windowId -> expanded/maximized boolean
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  // Stacking z-indices map
  const [zIndices, setZIndices] = useState<Record<string, number>>({});
  const nextZIndexRef = useRef<number>(900);

  // Active section within each document for sidebar navigation
  const [activeSectionMap, setActiveSectionMap] = useState<Record<string, string>>({});
  const scrollContainersRef = useRef<Record<string, HTMLElement | null>>({});

  // 1. Synchronize initial opening or prop changes
  useEffect(() => {
    if (isOpen) {
      setOpenWindows((prev) => {
        if (!prev.includes(initialTab)) {
          return [...prev, initialTab];
        }
        return prev;
      });
      setMinimizedMap((prev) => ({ ...prev, [initialTab]: false }));
      bringToFront(initialTab);
    }
  }, [isOpen, initialTab]);

  // 2. Bring window to front
  const bringToFront = useCallback((id: LegalWindowId) => {
    setActiveWindowId(id);
    nextZIndexRef.current += 1;
    const newZ = nextZIndexRef.current;
    setZIndices((prev) => ({ ...prev, [id]: newZ }));

    // Un-minimize if it was minimized
    setMinimizedMap((prev) => ({ ...prev, [id]: false }));

    // Update URL route path silently without full reload
    const docMeta = LEGAL_DOCUMENTS.find((d) => d.id === id);
    if (docMeta && typeof window !== 'undefined') {
      window.history.replaceState({ legalDoc: id }, '', docMeta.routePath);
    }
  }, []);

  // 3. Open a window (can coexist with others)
  const openWindow = useCallback(
    (id: LegalWindowId) => {
      setOpenWindows((prev) => (prev.includes(id) ? prev : [...prev, id]));
      setMinimizedMap((prev) => ({ ...prev, [id]: false }));
      bringToFront(id);
    },
    [bringToFront]
  );

  // 4. Close single window
  const closeWindow = useCallback(
    (id: LegalWindowId) => {
      setOpenWindows((prev) => {
        const remaining = prev.filter((wId) => wId !== id);
        if (remaining.length === 0) {
          if (typeof window !== 'undefined') {
            window.history.replaceState({}, '', '/');
          }
          onClose();
        } else if (activeWindowId === id) {
          // Bring the last remaining window to front
          const nextActive = remaining[remaining.length - 1];
          bringToFront(nextActive);
        }
        return remaining;
      });
    },
    [activeWindowId, bringToFront, onClose]
  );

  // 5. Toggle minimize
  const toggleMinimize = useCallback(
    (id: LegalWindowId) => {
      setMinimizedMap((prev) => {
        const isMin = !prev[id];
        const nextMap = { ...prev, [id]: isMin };

        // If minimizing the active window, focus another open un-minimized window
        if (isMin && activeWindowId === id) {
          const others = openWindows.filter((w) => w !== id && !nextMap[w]);
          if (others.length > 0) {
            bringToFront(others[others.length - 1]);
          }
        }
        return nextMap;
      });
    },
    [activeWindowId, openWindows, bringToFront]
  );

  // 6. Toggle expand/maximize
  const toggleExpand = useCallback((id: LegalWindowId) => {
    setExpandedMap((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  // 7. Scroll to section inside window
  const scrollToSection = (windowId: LegalWindowId, sectionId: string) => {
    setActiveSectionMap((prev) => ({ ...prev, [windowId]: sectionId }));
    const container = scrollContainersRef.current[windowId];
    if (!container) return;

    const targetEl = container.querySelector(`[data-section-id="${sectionId}"]`);
    if (targetEl && targetEl instanceof HTMLElement) {
      const topOffset = targetEl.offsetTop - container.offsetTop - 16;
      container.scrollTo({ top: Math.max(0, topOffset), behavior: 'smooth' });
    }
  };

  // 8. Scroll spy to update active section in sidebar automatically
  const handleContentScroll = (windowId: LegalWindowId, container: HTMLElement) => {
    const sections = container.querySelectorAll<HTMLElement>('[data-section-id]');
    const containerTop = container.scrollTop;
    let currentSecId = '';

    sections.forEach((sec) => {
      const secTop = sec.offsetTop - container.offsetTop - 70;
      if (containerTop >= secTop) {
        const id = sec.getAttribute('data-section-id');
        if (id) currentSecId = id;
      }
    });

    if (currentSecId && activeSectionMap[windowId] !== currentSecId) {
      setActiveSectionMap((prev) => ({ ...prev, [windowId]: currentSecId }));
    }
  };

  // 8b. Lock background scroll while any window is open; restore on close.
  //
  // A legal document can be opened from inside the sign-up modal, so the page
  // also marks the topmost overlay state on <body> and returns focus to the
  // control that opened the document. The sign-up modal keeps its own state:
  // it is never unmounted while a document is open above it.
  const anyVisible = openWindows.some((id) => !minimizedMap[id]);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (isOpen || anyVisible) {
      lockBodyScroll();
      if (typeof document !== 'undefined') {
        if (!previouslyFocusedRef.current) {
          previouslyFocusedRef.current = document.activeElement as HTMLElement | null;
        }
        document.body.classList.add('talos-legal-open');
      }
      return () => {
        unlockBodyScroll();
        if (typeof document !== 'undefined') {
          document.body.classList.remove('talos-legal-open');
        }
        previouslyFocusedRef.current?.focus?.();
        previouslyFocusedRef.current = null;
      };
    }
  }, [isOpen, anyVisible]);

  // 9. Global Escape key handling to close topmost active window
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openWindows.length > 0) {
        if (activeWindowId) {
          closeWindow(activeWindowId);
        } else {
          closeWindow(openWindows[openWindows.length - 1]);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [openWindows, activeWindowId, closeWindow]);

  if (!isOpen && openWindows.length === 0) return null;

  return (
    <div className="talos-legal-windows-root" aria-label="Legal and Trust Windows">
      {/* Cinematic Dark Translucent Layer Overlay */}
      <AnimatePresence>
        {openWindows.some((id) => !minimizedMap[id]) && (
          <motion.div
            className="talos-legal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            onClick={() => {
              if (activeWindowId) {
                closeWindow(activeWindowId);
              }
            }}
          />
        )}
      </AnimatePresence>

      {/* Render Independent Windows */}
      <div className="talos-legal-windows-viewport">
        {openWindows.map((docId, index) => {
          const doc = LEGAL_DOCUMENTS.find((d) => d.id === docId);
          if (!doc) return null;

          const isMinimized = Boolean(minimizedMap[docId]);
          const isExpanded = Boolean(expandedMap[docId]);
          const isActive = activeWindowId === docId;
          const zIndex = zIndices[docId] || 900 + index;
          const activeSection = activeSectionMap[docId] || doc.sections[0]?.id;

          // Cascade positioning calculation for desktop
          const cascadeOffset = doc.defaultOffset || { x: index * 24, y: index * 20 };

          return (
            <AnimatePresence key={docId}>
              {!isMinimized && (
                <motion.div
                  className={`talos-legal-window ${isActive ? 'talos-legal-window--active' : ''} ${
                    isExpanded ? 'talos-legal-window--expanded' : ''
                  }`}
                  role="dialog"
                  aria-modal="false"
                  aria-labelledby={`win-title-${docId}`}
                  style={{ zIndex }}
                  initial={{ opacity: 0, scale: 0.95, x: cascadeOffset.x, y: cascadeOffset.y + 14 }}
                  animate={{
                    opacity: 1,
                    scale: 1,
                    x: isExpanded ? 0 : cascadeOffset.x,
                    y: isExpanded ? 0 : cascadeOffset.y,
                  }}
                  exit={{ opacity: 0, scale: 0.96, y: 10 }}
                  transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!isActive) bringToFront(docId);
                  }}
                >
                  {/* Slim Title Bar with Clean Controls */}
                  <div
                    className="talos-win-titlebar"
                    onDoubleClick={() => toggleExpand(docId)}
                  >
                    {/* Brand Pill */}
                    <div className="talos-win-titlebar-left">
                      <div className="talos-win-brand-pill">
                        <span className="talos-win-brand-icon" aria-hidden="true">
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="12" r="9" />
                            <path d="M12 3v3m0 12v3M3 12h3m12 0h3" />
                          </svg>
                        </span>
                        <span className="talos-win-brand-name">Brandzy</span>
                      </div>
                      <span className="talos-win-titlebar-separator" aria-hidden="true">/</span>
                      <span className="talos-win-titlebar-doc">{doc.shortTitle}</span>
                    </div>

                    {/* Window Action Controls */}
                    <div className="talos-win-controls">
                      {/* Minimize Button */}
                      <button
                        type="button"
                        className="talos-win-btn talos-win-btn--minimize"
                        aria-label={`Minimize ${doc.shortTitle}`}
                        title="Minimize"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleMinimize(docId);
                        }}
                      >
                        <svg width="10" height="2" viewBox="0 0 10 2" fill="currentColor">
                          <rect width="10" height="2" rx="1" />
                        </svg>
                      </button>

                      {/* Expand / Maximize Button */}
                      <button
                        type="button"
                        className="talos-win-btn talos-win-btn--expand"
                        aria-label={isExpanded ? 'Restore window size' : 'Expand window'}
                        title={isExpanded ? 'Restore size' : 'Expand window'}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleExpand(docId);
                        }}
                      >
                        {isExpanded ? (
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                            <rect x="5" y="5" width="14" height="14" rx="2" />
                          </svg>
                        ) : (
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="15 3 21 3 21 9" />
                            <polyline points="9 21 3 21 3 15" />
                            <line x1="21" y1="3" x2="14" y2="10" />
                            <line x1="3" y1="21" x2="10" y2="14" />
                          </svg>
                        )}
                      </button>

                      {/* Close Button */}
                      <button
                        type="button"
                        className="talos-win-btn talos-win-btn--close"
                        aria-label={`Close ${doc.shortTitle}`}
                        title="Close window"
                        // Focus lands in the document rather than staying on the
                        // control behind it when it opens over the sign-up modal.
                        autoFocus={isActive}
                        onClick={(e) => {
                          e.stopPropagation();
                          closeWindow(docId);
                        }}
                      >
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                          <line x1="18" y1="6" x2="6" y2="18" />
                          <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                      </button>
                    </div>
                  </div>

                  {/* Two-Column Interior Layout */}
                  <div className="talos-win-interior">
                    {/* Left Column: Sidebar Navigation */}
                    <aside className="talos-win-sidebar" aria-label={`${doc.shortTitle} sections`}>
                      <div className="talos-win-sidebar-top">
                        <div className="talos-win-sidebar-header">
                          <span className="talos-win-sidebar-eyebrow">{doc.eyebrow}</span>
                          <h3 className="talos-win-sidebar-title">{doc.shortTitle}</h3>
                        </div>

                        <nav className="talos-win-sidebar-nav" aria-label={`${doc.shortTitle} section navigation`}>
                          {doc.sections.map((sec) => {
                            const isSecActive = activeSection === sec.id;
                            return (
                              <button
                                key={sec.id}
                                type="button"
                                className={`talos-sidebar-nav-item ${isSecActive ? 'active' : ''}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  scrollToSection(docId, sec.id);
                                }}
                              >
                                <span className="talos-sidebar-nav-icon">
                                  {renderSectionIcon(sec.icon || 'overview')}
                                </span>
                                <span className="talos-sidebar-nav-label">{sec.pillLabel}</span>
                              </button>
                            );
                          })}
                        </nav>
                      </div>

                      <div className="talos-win-sidebar-footer">
                        <div className="talos-win-sidebar-note">
                          <span className="talos-win-sidebar-note-star" aria-hidden="true">✦</span>
                          <p>Our commitment to privacy, security, compliance, and responsible AI.</p>
                        </div>
                      </div>
                    </aside>

                    {/* Right Column: Scrollable Main Content Area */}
                    <main
                      ref={(el) => {
                        scrollContainersRef.current[docId] = el;
                      }}
                      className="talos-win-main-content"
                      tabIndex={0}
                      role="region"
                      aria-label={`${doc.fullTitle} content`}
                      onScroll={(e) => handleContentScroll(docId, e.currentTarget)}
                    >
                      {/* Document Header */}
                      <div className="talos-win-doc-header">
                        <span className="talos-win-eyebrow">{doc.eyebrow}</span>
                        <h1 id={`win-title-${docId}`} className="talos-win-heading">
                          {doc.fullTitle}
                        </h1>
                        <div className="talos-win-meta-row">
                          <span className="talos-win-metadata">{doc.lastUpdated}</span>
                          <span className="talos-win-meta-badge">Authoritative Policy</span>
                        </div>
                      </div>

                      {/* Summary Callout Card with Monochrome ✦ Star */}
                      <div className="talos-win-summary-card">
                        <div className="talos-win-summary-icon-wrap" aria-hidden="true">
                          <span className="talos-win-summary-star">✦</span>
                        </div>
                        <div className="talos-win-summary-body">
                          <span className="talos-win-summary-title">{doc.callout.title}</span>
                          <p className="talos-win-summary-text">{doc.callout.text}</p>
                        </div>
                      </div>

                      {/* Editorial Document Sections */}
                      <div className="talos-win-sections-list">
                        {doc.sections.map((sec) => (
                          <section
                            key={sec.id}
                            data-section-id={sec.id}
                            className="talos-win-section-block"
                          >
                            <h2 className="talos-win-section-heading">{sec.title}</h2>
                            <div className="talos-win-section-prose">{sec.content}</div>
                          </section>
                        ))}
                      </div>

                      {/* Inter-Document Launch Grid */}
                      <div className="talos-win-linked-docs-grid">
                        <div className="talos-win-linked-header">
                          <span className="talos-win-linked-title">Independent Governance &amp; Legal Policies</span>
                          <span className="talos-win-linked-subtitle">Open separately in dedicated floating windows</span>
                        </div>
                        <div className="talos-win-doc-cards">
                          {LEGAL_DOCUMENTS.filter((d) => d.id !== docId).map((subDoc) => (
                            <button
                              key={subDoc.id}
                              type="button"
                              className="talos-win-doc-card"
                              onClick={(e) => {
                                e.stopPropagation();
                                openWindow(subDoc.id);
                              }}
                            >
                              <div className="talos-win-doc-card-header">
                                <span className="talos-win-doc-card-eyebrow">{subDoc.eyebrow}</span>
                                <span className="talos-win-doc-card-arrow" aria-hidden="true">↗</span>
                              </div>
                              <span className="talos-win-doc-card-name">{subDoc.shortTitle}</span>
                              <span className="talos-win-doc-card-desc">{subDoc.fullTitle}</span>
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Bottom Status / Footer */}
                      <div className="talos-win-content-footer">
                        <span className="talos-win-footer-note">
                          Grounded in Brandzy Security &amp; Data Principles &bull; DPDP Act 2023 Compliant
                        </span>
                        <button
                          type="button"
                          className="talos-win-dismiss-btn"
                          onClick={() => closeWindow(docId)}
                        >
                          Close Document
                        </button>
                      </div>
                    </main>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          );
        })}
      </div>

      {/* Floating Bottom Dock for Policy Switcher */}
      {openWindows.length > 0 && (
        <div className="talos-legal-dock" role="navigation" aria-label="Open documents switcher">
          <div className="talos-legal-dock-inner">
            {LEGAL_DOCUMENTS.map((doc) => {
              const isWindowOpen = openWindows.includes(doc.id);
              const isMin = Boolean(minimizedMap[doc.id]);
              const isActive = activeWindowId === doc.id && !isMin;

              return (
                <button
                  key={doc.id}
                  type="button"
                  className={`talos-dock-item ${isWindowOpen ? 'is-open' : ''} ${isActive ? 'is-active' : ''} ${
                    isMin ? 'is-minimized' : ''
                  }`}
                  onClick={() => {
                    if (!isWindowOpen) {
                      openWindow(doc.id);
                    } else if (isMin) {
                      bringToFront(doc.id);
                    } else {
                      bringToFront(doc.id);
                    }
                  }}
                  title={isWindowOpen ? `${doc.shortTitle} (Click to focus)` : `Open ${doc.shortTitle}`}
                >
                  <span className="talos-dock-dot" />
                  <span className="talos-dock-label">{doc.shortTitle}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// SECTION ICONS HELPER
// ============================================================================

const renderSectionIcon = (iconType: string) => {
  switch (iconType) {
    case 'overview':
    case 'document':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="16" y1="13" x2="8" y2="13" />
          <line x1="16" y1="17" x2="8" y2="17" />
        </svg>
      );
    case 'security':
    case 'shield':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      );
    case 'compliance':
    case 'legal':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z" />
          <path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z" />
          <path d="M7 21h10" />
          <path d="M12 3v18" />
          <path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2" />
        </svg>
      );
    case 'incident':
    case 'signal':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9" />
          <path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5" />
          <circle cx="12" cy="12" r="2" />
          <path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5" />
          <path d="M19.1 4.9C23 8.8 23 15.1 19.1 19" />
        </svg>
      );
    case 'contact':
    case 'mail':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect width="20" height="16" x="2" y="4" rx="2" />
          <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
        </svg>
      );
    case 'data_flow':
    case 'database':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <ellipse cx="12" cy="5" rx="9" ry="3" />
          <path d="M3 5V19A9 3 0 0 0 21 19V5" />
          <path d="M3 12A9 3 0 0 0 21 12" />
        </svg>
      );
    case 'ai_processing':
    case 'sparkle':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" />
        </svg>
      );
    case 'third_parties':
    case 'plug':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 22v-5" />
          <path d="M9 8V2" />
          <path d="M15 8V2" />
          <path d="M18 8v5a6 6 0 0 1-12 0V8z" />
        </svg>
      );
    case 'billing':
    case 'card':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect width="20" height="14" x="2" y="5" rx="2" />
          <line x1="2" x2="22" y1="10" y2="10" />
        </svg>
      );
    case 'cookie':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5" />
          <path d="M8.5 8.5v.01" />
          <path d="M16 15.5v.01" />
          <path d="M12 12v.01" />
          <path d="M11 17v.01" />
          <path d="M7 14v.01" />
        </svg>
      );
    case 'accounts':
    case 'user':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="8" r="5" />
          <path d="M20 21a8 8 0 1 0-16 0" />
        </svg>
      );
    case 'rights':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
          <circle cx="12" cy="11" r="3" />
        </svg>
      );
    default:
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="3" />
        </svg>
      );
  }
};

// ============================================================================
// COMPLETE DOCUMENT SPECIFICATIONS & EDITORIAL CONTENT
// ============================================================================

const LEGAL_DOCUMENTS: LegalDocumentMeta[] = [
  // --------------------------------------------------------------------------
  // 1. HOW BRANDZY HANDLES YOUR DATA
  // --------------------------------------------------------------------------
  {
    id: 'data_handling',
    shortTitle: 'Data Handling',
    fullTitle: 'How Brandzy Handles Your Data',
    eyebrow: 'TRANSPARENCY',
    lastUpdated: 'Last updated: October 2026',
    routePath: '/how-brandzy-handles-your-data',
    callout: {
      icon: 'document',
      title: 'At a Glance',
      text: 'This page explains, in plain language, how data flows through Brandzy, what happens to it, and how you retain complete ownership and control.',
    },
    defaultOffset: { x: -60, y: 24 },
    sections: [
      {
        id: 'overview',
        pillLabel: 'Overview',
        icon: 'overview',
        title: '01. Architecture of Trust & Tenant Boundaries',
        content: (
          <>
            <p>
              Brandzy is an AI-powered business operator designed specifically for e-commerce brands and online sellers.
              We treat your store catalog, customer segments, sales margins, and creative assets as confidential property
              belonging exclusively to your organization.
            </p>
            <div className="talos-win-feature-grid">
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Hardened Tenant Boundaries</span>
                <span className="talos-win-feature-desc">
                  Every database query, vector search, and context retrieval enforces strict <code>organization_id</code> filters validated on the backend. Cross-tenant access is rejected at the middleware layer.
                </span>
              </div>
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Authoritative Local Store vs Cloud Mirror</span>
                <span className="talos-win-feature-desc">
                  Transaction state, execution traces, and audit records reside in the authoritative SQLite engine. Cloud Firestore is utilized strictly as an authorized mirror for cloud replication.
                </span>
              </div>
            </div>
          </>
        ),
      },
      {
        id: 'data_flow',
        pillLabel: 'DPDP Act 2023',
        icon: 'compliance',
        title: '02. India DPDP Act 2023 Readiness & Data Fiduciary Framework',
        content: (
          <>
            <p>
              In alignment with the Digital Personal Data Protection Act, 2023 (DPDP Act) and applicable statutory rules:
            </p>
            <ul>
              <li>
                <strong>Data Fiduciary Role:</strong> Brandzy acts as a Data Fiduciary, processing merchant and customer
                information solely for specified business operator capabilities authorized by the account owner.
              </li>
              <li>
                <strong>Notice &amp; Verifiable Consent:</strong> Data collection is preceded by clear notice. All consents
                are versioned and cryptographically timestamped in the Privacy &amp; Data Center.
              </li>
              <li>
                <strong>Data Principal Rights (DSR):</strong> Users possess enforceable rights to: (a) Access processing
                summaries, (b) Correct inaccurate data, (c) Request complete data erasure, and (d) Nominate representatives
                or lodge grievances.
              </li>
              <li>
                <strong>Strict Pre-Payment Minimization:</strong> Prior to confirmed payment, Brandzy collects only minimal
                parameters needed for package selection. Operational store scraping, product imports, and historical analytics
                synchronization are strictly deferred until confirmed payment and explicit authorization.
              </li>
            </ul>
          </>
        ),
      },
      {
        id: 'ai_processing',
        pillLabel: 'AI Processing',
        icon: 'ai_processing',
        title: '03. Ephemeral AI Inference & Zero Model Training',
        content: (
          <>
            <p>
              Brandzy coordinates specialist reasoning engines to analyze opportunities and draft marketing campaigns:
            </p>
            <div className="talos-win-feature-grid">
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Zero Foundation Model Training</span>
                <span className="talos-win-feature-desc">
                  Your business records, strategy documents, copy assets, and telemetry are <em>never</em> used to train public or foundational third-party LLMs.
                </span>
              </div>
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Ephemeral Task-Scoped Inference</span>
                <span className="talos-win-feature-desc">
                  Model providers receive only contextualized prompts required for the designated specialist operation under enterprise zero-data-retention agreements.
                </span>
              </div>
            </div>
          </>
        ),
      },
      {
        id: 'third_parties',
        pillLabel: 'Integrations',
        icon: 'third_parties',
        title: '04. Third-Party Integrations & Least-Privilege Scopes',
        content: (
          <>
            <p>
              All connectors (Shopify, Meta Ads, Google Analytics) are optional and enforce least-privilege permissions:
            </p>
            <ul>
              <li>
                <strong>No Fabricated Status:</strong> A connector displays &ldquo;Connected&rdquo; only if live cryptographic
                authorization and API ping checks succeed. Missing credentials show honest unconfigured requirements.
              </li>
              <li>
                <strong>Revocation:</strong> You can disconnect any integration at any time from the Privacy &amp; Data Center,
                triggering token revocation and cache purge.
              </li>
            </ul>
          </>
        ),
      },
      {
        id: 'security',
        pillLabel: 'Governance',
        icon: 'security',
        title: '05. Governed Execution & Owner Approval Gate',
        content: (
          <>
            <p>
              Brandzy operates with strict human governance. Consequential actions remain in a <code>proposed</code> state
              until explicitly authorized by an authenticated owner:
            </p>
            <div className="talos-win-loop-banner">
              <span className="talos-win-loop-step">Understand</span>
              <span className="talos-win-loop-arrow">&rarr;</span>
              <span className="talos-win-loop-step">Identify</span>
              <span className="talos-win-loop-arrow">&rarr;</span>
              <span className="talos-win-loop-step">Prioritize</span>
              <span className="talos-win-loop-arrow">&rarr;</span>
              <span className="talos-win-loop-step">Propose</span>
              <span className="talos-win-loop-arrow">&rarr;</span>
              <span className="talos-win-loop-step">Approve</span>
              <span className="talos-win-loop-arrow">&rarr;</span>
              <span className="talos-win-loop-step">Execute</span>
              <span className="talos-win-loop-arrow">&rarr;</span>
              <span className="talos-win-loop-step">Verify</span>
              <span className="talos-win-loop-arrow">&rarr;</span>
              <span className="talos-win-loop-step">Learn</span>
            </div>
            <p>
              All generated recommendations link directly to supporting observations in the immutable evidence ledger.
            </p>
          </>
        ),
      },
    ],
  },

  // --------------------------------------------------------------------------
  // 2. PRIVACY POLICY
  // --------------------------------------------------------------------------
  {
    id: 'privacy_policy',
    shortTitle: 'Privacy Policy',
    fullTitle: 'Privacy Policy',
    eyebrow: 'LEGAL',
    lastUpdated: 'Last updated: October 2026',
    routePath: '/privacy',
    callout: {
      icon: 'info',
      title: 'Summary',
      text: 'This Privacy Policy explains what data Brandzy collects, why we collect it, how we use it, and your rights under applicable laws, including the Digital Personal Data Protection Act, 2023 (DPDP Act).',
    },
    defaultOffset: { x: 0, y: 0 },
    sections: [
      {
        id: 'overview',
        pillLabel: 'Overview',
        icon: 'overview',
        title: '01. Introduction & Scope',
        content: (
          <>
            <p>
              Brandzy (&ldquo;we&rdquo;, &ldquo;us&rdquo;, or &ldquo;our&rdquo;) provides an AI-powered business marketing operator
              for e-commerce merchants and online sellers. This Privacy Policy describes how we collect, process, store,
              and safeguard information when you use our website, application, and related services.
            </p>
            <p>
              We are committed to processing your personal and business data responsibly, transparently, and in strict compliance
              with the Digital Personal Data Protection Act, 2023 (DPDP Act) and global privacy standards.
            </p>
          </>
        ),
      },
      {
        id: 'data_we_collect',
        pillLabel: 'Data We Collect',
        icon: 'data_flow',
        title: '02. Information We Collect',
        content: (
          <>
            <p>We collect information only as necessary to provide governed marketing operator capabilities:</p>
            <ul>
              <li>
                <strong>Account &amp; Identity:</strong> Name, work email address, salted password hashes, and organization affiliation.
              </li>
              <li>
                <strong>Business Context:</strong> Business name, operating industry, growth objectives, target currency, and stated operational constraints.
              </li>
              <li>
                <strong>Connected Store Data:</strong> Product catalog identifiers, titles, variants, and campaign performance imported via authorized third-party APIs (e.g. Shopify Admin API) with your explicit consent.
              </li>
              <li>
                <strong>Technical Telemetry:</strong> IP address, browser type, correlation IDs, and HTTP request logs for security and audit integrity.
              </li>
            </ul>
          </>
        ),
      },
      {
        id: 'how_we_use_data',
        pillLabel: 'Data Usage',
        icon: 'ai_processing',
        title: '03. Purposes and Legal Basis of Processing',
        content: (
          <>
            <p>We process data solely for the following specified purposes:</p>
            <ul>
              <li>Formulating grounded marketing strategies and commercial opportunity rankings.</li>
              <li>Synthesizing campaign copy variations and creative briefs based on your catalog.</li>
              <li>Administering subscription packages and server-side payment verification.</li>
              <li>Maintaining immutable evidence ledgers and verifying post-flight campaign performance.</li>
            </ul>
          </>
        ),
      },
      {
        id: 'your_rights',
        pillLabel: 'Your Rights',
        icon: 'rights',
        title: '04. Enforceable Data Principal Rights (DPDP Act)',
        content: (
          <>
            <p>
              Under the DPDP Act 2023, data principals hold enforceable rights accessible directly in the in-product Privacy &amp; Data Center:
            </p>
            <div className="talos-win-feature-grid">
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Right to Access</span>
                <span className="talos-win-feature-desc">Download a full machine-readable summary of personal and operational data held by Brandzy.</span>
              </div>
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Right to Correction</span>
                <span className="talos-win-feature-desc">Update or rectify outdated or inaccurate business and profile records in real time.</span>
              </div>
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Right to Erasure</span>
                <span className="talos-win-feature-desc">Submit a Right to Erasure request to permanently delete all tenant records and revoked sessions.</span>
              </div>
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Grievance Redressal</span>
                <span className="talos-win-feature-desc">Direct escalation to our designated Grievance Officer at <code>contact@brandzy.ai</code>.</span>
              </div>
            </div>
          </>
        ),
      },
      {
        id: 'retention',
        pillLabel: 'Retention',
        icon: 'security',
        title: '05. Retention Schedules & Cryptographic Deletion',
        content: (
          <>
            <p>
              Data is retained only during an active subscription or as mandated by statutory compliance obligations.
              Upon account termination or verified erasure request, database records are cryptographically wiped and cache keys invalidated within 30 days.
            </p>
          </>
        ),
      },
      {
        id: 'contact',
        pillLabel: 'Contact',
        icon: 'contact',
        title: '06. Security Architecture & Contact Information',
        content: (
          <>
            <p>
              We employ AES-256 encryption at rest, TLS 1.3 in transit, and role-based tenant isolation.
            </p>
            <p>
              For privacy inquiries, Data Subject Requests (DSR), or grievance redressal, contact our Privacy &amp; Trust Team at:
              <br />
              <strong>Email:</strong> <a href="mailto:contact@brandzy.ai" style={{ color: '#ffffff', textDecoration: 'underline' }}>contact@brandzy.ai</a>
            </p>
          </>
        ),
      },
    ],
  },

  // --------------------------------------------------------------------------
  // 3. TERMS OF SERVICE
  // --------------------------------------------------------------------------
  {
    id: 'terms_of_service',
    shortTitle: 'Terms of Service',
    fullTitle: 'Terms of Service',
    eyebrow: 'LEGAL',
    lastUpdated: 'Last updated: October 2026',
    routePath: '/terms',
    callout: {
      icon: 'document',
      title: 'Key Points',
      text: 'These Terms of Service govern your use of Brandzy and describe rights and responsibilities as a user and subscriber.',
    },
    defaultOffset: { x: -40, y: -24 },
    sections: [
      {
        id: 'overview',
        pillLabel: 'Acceptance',
        icon: 'overview',
        title: '01. Acceptance of Terms & Operator Scope',
        content: (
          <>
            <p>
              By accessing, registering for, or using Brandzy, you agree to be bound by these Terms of Service and all related
              policies referenced herein. If you do not agree, please do not use the services.
            </p>
          </>
        ),
      },
      {
        id: 'your_account',
        pillLabel: 'Account Security',
        icon: 'accounts',
        title: '02. Account Registration & Tenant Security',
        content: (
          <>
            <p>
              You must register with a valid work email and maintain a strong password. You are responsible for all actions
              performed under your organization tenant credentials. Cross-tenant credential sharing or unauthorized access attempts
              are strictly prohibited.
            </p>
          </>
        ),
      },
      {
        id: 'acceptable_use',
        pillLabel: 'Approval Gate',
        icon: 'security',
        title: '03. Acceptable Use & Human Approval Gate',
        content: (
          <>
            <p>
              Brandzy is an augmented operator. All consequential marketing actions—including ad publishing, budget allocation,
              and storefront copy modifications—require explicit human approval.
            </p>
            <ul>
              <li>
                <strong>Merchant Responsibility:</strong> The account owner remains solely responsible for the legal, commercial,
                and regulatory truthfulness of all published marketing assets.
              </li>
              <li>
                <strong>Prohibited Use:</strong> You may not use Brandzy to promote counterfeit merchandise, engage in deceptive
                advertising, or violate applicable consumer protection regulations.
              </li>
            </ul>
          </>
        ),
      },
      {
        id: 'subscriptions',
        pillLabel: 'Subscriptions',
        icon: 'billing',
        title: '04. Subscriptions & Deterministic Pricing',
        content: (
          <>
            <p>
              Brandzy operates on a transparent subscription model with centrally enforced deterministic pricing:
            </p>
            <div className="talos-win-feature-grid">
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Starter Plan &bull; ₹899/month</span>
                <span className="talos-win-feature-desc">Core business operating loop, opportunity ranking, and governed proposals ($199/mo international).</span>
              </div>
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Premium Plan &bull; ₹2,999/month</span>
                <span className="talos-win-feature-desc">Advanced multi-channel orchestration, live API sync, and high-frequency intelligence ($499/mo international).</span>
              </div>
            </div>
            <p>
              All payments must be verified server-side through authorized payment gateways. Under no circumstances may AI models
              override, negotiate, or alter standard subscription amounts.
            </p>
          </>
        ),
      },
      {
        id: 'liability',
        pillLabel: 'Liability',
        icon: 'compliance',
        title: '05. Service Availability & Limitation of Liability',
        content: (
          <>
            <p>
              Third-party connector functionality (Shopify, Meta Ads, Google Analytics) depends on third-party API availability.
              Brandzy is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis. In no event shall Brandzy liability
              exceed the total amount paid by the customer during the twelve (12) months preceding the incident.
            </p>
          </>
        ),
      },
    ],
  },

  // --------------------------------------------------------------------------
  // 4. COOKIE POLICY
  // --------------------------------------------------------------------------
  {
    id: 'cookie_policy',
    shortTitle: 'Cookie Policy',
    fullTitle: 'Cookie Policy',
    eyebrow: 'LEGAL',
    lastUpdated: 'Last updated: October 2026',
    routePath: '/cookies',
    callout: {
      icon: 'cookie',
      title: 'About Cookies',
      text: 'We use cookies and similar technologies to make Brandzy work properly, improve your experience, and protect authenticated sessions.',
    },
    defaultOffset: { x: 50, y: -20 },
    sections: [
      {
        id: 'overview',
        pillLabel: 'Overview',
        icon: 'overview',
        title: '01. What Are Cookies?',
        content: (
          <>
            <p>
              Cookies are small text files and secure local storage items placed on your device when you visit our website
              or sign in to your operator workspace. They ensure session stability and tenant boundary security.
            </p>
          </>
        ),
      },
      {
        id: 'essential_cookies',
        pillLabel: 'Essential Storage',
        icon: 'security',
        title: '02. Strictly Necessary Storage',
        content: (
          <>
            <p>
              These tokens are essential to the core functionality of Brandzy and cannot be disabled:
            </p>
            <ul>
              <li>
                <code>brandzy_session</code>: HttpOnly, SameSite=Lax session cookie securing your active session. It is never readable by JavaScript.
              </li>
              <li>
                <code>brandzy_csrf</code>: CSRF protection cookie paired with session mutations.
              </li>
              <li>
                <code>brandzy_active_org_id</code>: Tenant boundary identifier preventing cross-tenant leakage.
              </li>
              <li>
                <code>brandzy_cookie_consent_v1</code>: Locally recorded timestamp of your verified consent choices.
              </li>
            </ul>
          </>
        ),
      },
      {
        id: 'analytics',
        pillLabel: 'Preferences',
        icon: 'data_flow',
        title: '03. Functional Preferences',
        content: (
          <>
            <p>
              Functional cookies remember user preferences, such as your operating currency (INR vs USD) and workspace panel layouts,
              to deliver a smooth and consistent operator experience.
            </p>
          </>
        ),
      },
      {
        id: 'other_technologies',
        pillLabel: 'Zero Trackers',
        icon: 'rights',
        title: '04. Strict Prohibition of Cross-Site Ad Trackers',
        content: (
          <>
            <p>
              Brandzy strictly respects user privacy. We do not deploy cross-site advertising tracker beacons, sell browsing history
              to data brokers, or participate in invasive third-party ad retargeting networks.
            </p>
          </>
        ),
      },
    ],
  },

  // --------------------------------------------------------------------------
  // 5. BRANDZY TRUST & GOVERNANCE CENTER
  // --------------------------------------------------------------------------
  {
    id: 'trust_center',
    shortTitle: 'Trust & Governance',
    fullTitle: 'Brandzy Trust & Governance Center',
    eyebrow: 'TRUST',
    lastUpdated: 'Last updated: October 2026',
    routePath: '/trust',
    callout: {
      icon: 'shield',
      title: 'Our Commitment',
      text: 'Brandzy is built with privacy, security, and responsible AI at the core. This center provides full visibility into our governance, compliance, and security practices.',
    },
    defaultOffset: { x: 40, y: 30 },
    sections: [
      {
        id: 'overview',
        pillLabel: 'Overview',
        icon: 'overview',
        title: '01. Governance Philosophy & The Operating Loop',
        content: (
          <>
            <p>
              Brandzy operates on a principled, governed lifecycle:
            </p>
            <div className="talos-win-loop-banner">
              <span className="talos-win-loop-step">Understand</span>
              <span className="talos-win-loop-arrow">&rarr;</span>
              <span className="talos-win-loop-step">Identify</span>
              <span className="talos-win-loop-arrow">&rarr;</span>
              <span className="talos-win-loop-step">Prioritize</span>
              <span className="talos-win-loop-arrow">&rarr;</span>
              <span className="talos-win-loop-step">Propose</span>
              <span className="talos-win-loop-arrow">&rarr;</span>
              <span className="talos-win-loop-step">Approve</span>
              <span className="talos-win-loop-arrow">&rarr;</span>
              <span className="talos-win-loop-step">Execute</span>
              <span className="talos-win-loop-arrow">&rarr;</span>
              <span className="talos-win-loop-step">Verify</span>
              <span className="talos-win-loop-arrow">&rarr;</span>
              <span className="talos-win-loop-step">Learn</span>
            </div>
            <p>
              Unlike autonomous black-box bots, Brandzy enforces continuous human oversight. Consequential actions require
              explicit owner authorization before any campaign change or ad spend occurs.
            </p>
          </>
        ),
      },
      {
        id: 'security',
        pillLabel: 'Security',
        icon: 'security',
        title: '02. Security Architecture & Threat Defense',
        content: (
          <>
            <div className="talos-win-feature-grid">
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Tenant Boundary Isolation</span>
                <span className="talos-win-feature-desc">Mandatory organization ID checks on every route, query, and background worker. Cross-tenant leakage is strictly blocked.</span>
              </div>
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Authoritative SQLite Engine</span>
                <span className="talos-win-feature-desc">State, traces, and audit logs are stored in the authoritative SQLite engine. Cloud Firestore functions strictly as an authorized cloud mirror.</span>
              </div>
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Cryptographic Integrity</span>
                <span className="talos-win-feature-desc">Signed JSON Web Tokens, TLS 1.3 encryption in transit, and salted password hashes safeguard all credentials.</span>
              </div>
            </div>
          </>
        ),
      },
      {
        id: 'compliance',
        pillLabel: 'Compliance',
        icon: 'compliance',
        title: '03. Indian DPDP Act & Global Compliance Readiness',
        content: (
          <>
            <p>
              We comply with India&apos;s Digital Personal Data Protection Act, 2023:
            </p>
            <div className="talos-win-feature-grid">
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Notice &amp; Verified Consent</span>
                <span className="talos-win-feature-desc">Cryptographically timestamped consents versioned and auditable within the Privacy &amp; Data Center.</span>
              </div>
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Data Principal Rights (DSR)</span>
                <span className="talos-win-feature-desc">Direct in-product access to Data Subject Rights: Export (Access), Rectification, and complete Erasure.</span>
              </div>
              <div className="talos-win-feature-card">
                <span className="talos-win-feature-title">Zero LLM Training</span>
                <span className="talos-win-feature-desc">Merchant store catalogs, profit margins, and strategy documents are never used to train public or foundational AI models.</span>
              </div>
            </div>
          </>
        ),
      },
      {
        id: 'incident_response',
        pillLabel: 'Incident Response',
        icon: 'incident',
        title: '04. Incident Response & Security Vulnerability Reporting',
        content: (
          <>
            <p>
              We maintain a rigorous security response process. If you discover a potential vulnerability or security concern,
              please notify our Security &amp; Trust Team immediately at <code>security@brandzy.ai</code> or <code>contact@brandzy.ai</code>.
              Reports are acknowledged within 24 hours.
            </p>
          </>
        ),
      },
      {
        id: 'contact',
        pillLabel: 'Contact',
        icon: 'contact',
        title: '05. Independent Legal & Transparency Policies',
        content: (
          <>
            <p>
              Explore our complete legal and transparency documentation in dedicated floating windows below.
            </p>
          </>
        ),
      },
    ],
  },
];
