import React, { useState } from 'react';

type TabKey = 'profile' | 'priorities' | 'campaigns' | 'creative' | 'approval';

export const TalosProductPreview: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabKey>('profile');

  return (
    <section id="product-preview" className="talos-preview-section" aria-labelledby="preview-title">
      <div className="talos-preview-container">
        <div className="talos-preview-header">
          <p className="talos-eyebrow talos-eyebrow--dark">A LOOK AT THE APPROACH</p>
          <h2 id="preview-title" className="talos-preview-headline">
            From business understanding to a plan you can act on.
          </h2>
          <p className="talos-preview-subtext">
            Brandzy is being developed around a workflow that connects business context with marketing priorities and creative execution.
          </p>
        </div>

        {/* Prototype Interface Mockup */}
        <div className="talos-prototype-window">
          {/* Top Window Bar */}
          <div className="talos-prototype-chrome">
            <div className="talos-prototype-dots">
              <span className="talos-prototype-dot"></span>
              <span className="talos-prototype-dot"></span>
              <span className="talos-prototype-dot"></span>
            </div>
            <div className="talos-prototype-badge">
              <span>Concept Prototype / Design Preview</span>
            </div>
            <div className="talos-prototype-meta">
              <span>Brandzy Operating Environment</span>
            </div>
          </div>

          {/* Interactive Concept Navigation */}
          <div className="talos-prototype-tabs" role="tablist" aria-label="Workflow Concept Navigation">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'profile'}
              className={`talos-prototype-tab ${activeTab === 'profile' ? 'active' : ''}`}
              onClick={() => setActiveTab('profile')}
            >
              <span className="tab-num">01</span>
              <span>Business Profile</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'priorities'}
              className={`talos-prototype-tab ${activeTab === 'priorities' ? 'active' : ''}`}
              onClick={() => setActiveTab('priorities')}
            >
              <span className="tab-num">02</span>
              <span>Marketing Priorities</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'campaigns'}
              className={`talos-prototype-tab ${activeTab === 'campaigns' ? 'active' : ''}`}
              onClick={() => setActiveTab('campaigns')}
            >
              <span className="tab-num">03</span>
              <span>Campaign Plans</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'creative'}
              className={`talos-prototype-tab ${activeTab === 'creative' ? 'active' : ''}`}
              onClick={() => setActiveTab('creative')}
            >
              <span className="tab-num">04</span>
              <span>Creative Outputs</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'approval'}
              className={`talos-prototype-tab ${activeTab === 'approval' ? 'active' : ''}`}
              onClick={() => setActiveTab('approval')}
            >
              <span className="tab-num">05</span>
              <span>Owner Approval</span>
            </button>
          </div>

          {/* Tab Content Display */}
          <div className="talos-prototype-screen">
            {activeTab === 'profile' && (
              <div className="talos-screen-grid">
                <div className="talos-screen-card">
                  <div className="talos-screen-card__header">
                    <h4>The Offer & Economics</h4>
                    <span className="status-pill status-pill--sync">Catalog Connected</span>
                  </div>
                  <div className="talos-screen-spec-row">
                    <span className="spec-label">Core Category:</span>
                    <span className="spec-val">Ceramic tableware & lifestyle homeware</span>
                  </div>
                  <div className="talos-screen-spec-row">
                    <span className="spec-label">Target Margin:</span>
                    <span className="spec-val">68% blended contribution margin</span>
                  </div>
                  <div className="talos-screen-spec-row">
                    <span className="spec-label">Hero SKU:</span>
                    <span className="spec-val">Architectural stoneware pour-over set</span>
                  </div>
                </div>

                <div className="talos-screen-card">
                  <div className="talos-screen-card__header">
                    <h4>Customer & Brand Voice</h4>
                    <span className="status-pill status-pill--active">Profiled</span>
                  </div>
                  <div className="talos-screen-spec-row">
                    <span className="spec-label">Audience:</span>
                    <span className="spec-val">Design-conscious homeowners & slow-living consumers</span>
                  </div>
                  <div className="talos-screen-spec-row">
                    <span className="spec-label">Brand Tone:</span>
                    <span className="spec-val">Restrained, direct, honest, architectural</span>
                  </div>
                  <div className="talos-screen-spec-row">
                    <span className="spec-label">Key Constraint:</span>
                    <span className="spec-val">No discount-heavy promotions; preserve premium positioning</span>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'priorities' && (
              <div className="talos-screen-list">
                <div className="talos-priority-item talos-priority-item--focus">
                  <div className="talos-priority-rank">P1</div>
                  <div className="talos-priority-info">
                    <h4>Reactivate Repeat Customers for Fall Collection Launch</h4>
                    <p>Focus channel attention on existing buyer email journeys rather than cold paid acquisition.</p>
                  </div>
                  <span className="talos-priority-badge">High Impact / Immediate</span>
                </div>

                <div className="talos-priority-item">
                  <div className="talos-priority-rank">P2</div>
                  <div className="talos-priority-info">
                    <h4>Clarify Artisanal Craftsmanship Differentiation</h4>
                    <p>Highlight local small-batch glazing techniques on product pages to reduce customer hesitance on price.</p>
                  </div>
                  <span className="talos-priority-badge">Brand Authority</span>
                </div>

                <div className="talos-priority-item talos-priority-item--muted">
                  <div className="talos-priority-rank">Deprioritized</div>
                  <div className="talos-priority-info">
                    <h4>TikTok Short-Form Trends</h4>
                    <p>Mismatched to core buying demographic and production capacity at this stage.</p>
                  </div>
                  <span className="talos-priority-badge talos-priority-badge--skip">Avoided Noise</span>
                </div>
              </div>
            )}

            {activeTab === 'campaigns' && (
              <div className="talos-screen-campaigns">
                <div className="talos-campaign-card">
                  <div className="talos-campaign-card__badge">Campaign 01</div>
                  <h3>"Form & Substance" Editorial Narrative</h3>
                  <p>A 3-part subscriber story walking through studio provenance, material origin, and morning ritual setups.</p>
                  <div className="talos-campaign-meta">
                    <span>Priority Alignment: <strong>P1 Fall Collection</strong></span>
                    <span>Scheduled Horizon: <strong>Oct 28 – Nov 14</strong></span>
                  </div>
                </div>

                <div className="talos-campaign-card">
                  <div className="talos-campaign-card__badge">Campaign 02</div>
                  <h3>Direct Founder Note Series</h3>
                  <p>Short, conversational reflections on material durability, honest production costs, and why design lasts.</p>
                  <div className="talos-campaign-meta">
                    <span>Priority Alignment: <strong>P2 Differentiation</strong></span>
                    <span>Scheduled Horizon: <strong>Weekly Dispatch</strong></span>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'creative' && (
              <div className="talos-screen-creative">
                <div className="talos-creative-specimen">
                  <div className="specimen-header">
                    <span className="specimen-tag">Subject Line Draft 01</span>
                    <span className="specimen-voice">Tone: Quiet, Direct</span>
                  </div>
                  <div className="specimen-headline">
                    The objects we keep around us every morning.
                  </div>
                  <div className="specimen-body">
                    We spent six months formulating a raw stoneware glaze that cools with a distinct mineral matte texture. It isn’t meant to be precious—it’s made to be used every day.
                  </div>
                  <div className="specimen-footer">
                    <span>Target Audience: <strong>Repeat Buyers</strong></span>
                    <span>CTA Destination: <strong>Stoneware Collection</strong></span>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'approval' && (
              <div className="talos-screen-approval">
                <div className="talos-approval-box">
                  <div className="talos-approval-icon" aria-hidden="true">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                      <polyline points="9 11 12 14 22 4" />
                    </svg>
                  </div>
                  <div className="talos-approval-details">
                    <h3>Owner Governance & Review Protocol</h3>
                    <p>
                      Brandzy structures the strategy and prepares the drafts. You evaluate the direction, adjust the words, and make the final call before anything goes out into the world.
                    </p>
                    <div className="talos-approval-checklist">
                      <div className="check-item checked">
                        <span className="check-box">&#10003;</span>
                        <span>Brand tone conforms to founder voice</span>
                      </div>
                      <div className="check-item checked">
                        <span className="check-box">&#10003;</span>
                        <span>Zero unsupported pricing or automated promotions</span>
                      </div>
                      <div className="check-item pending">
                        <span className="check-box">&bull;</span>
                        <span>Awaiting founder final confirmation before scheduling</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
