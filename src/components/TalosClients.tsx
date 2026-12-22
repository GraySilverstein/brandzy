import React, { useState } from 'react';

export interface EcosystemPlatform {
  id: string;
  name: string;
  explanation: string;
  image: string;
  iconSvg: React.ReactNode;
}

const ECOSYSTEM_PLATFORMS: EcosystemPlatform[] = [
  {
    id: 'shopify',
    name: 'Shopify',
    explanation: 'Connect product, inventory, and sales data to inform marketing decisions.',
    image: '/assets/peach/frame-1707479969.jpg',
    iconSvg: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
        <path d="M15.42 2.68c-.02-.12-.13-.21-.25-.21h-2.14l-1.39 1.4-.64-.64a.27.27 0 0 0-.37 0l-1.4 1.4-2.82.87c-.1.03-.17.11-.18.21l-1.6 13.9a.27.27 0 0 0 .2.29l10.42 2.94c.02 0 .04.01.07.01.09 0 .18-.05.22-.14l5.12-11.23a.27.27 0 0 0-.11-.35L15.42 2.68zm-4.3 2.12l.85-.85 1.14 1.14-.85.85-1.14-1.14zm-.89.89l1.14 1.14-.85.85-1.14-1.14.85-.85z" />
      </svg>
    ),
  },
  {
    id: 'instagram',
    name: 'Instagram',
    explanation: 'Coordinate social content and supported publishing workflows.',
    image: '/showcase/content.jpg',
    iconSvg: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
        <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
        <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
        <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
      </svg>
    ),
  },
  {
    id: 'meta_ads',
    name: 'Meta Ads',
    explanation: 'Understand advertising performance and identify relevant campaign opportunities.',
    image: '/assets/peach/frame-1707479758-1.jpg',
    iconSvg: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
        <path d="M12 12c-2-3-4-5-7-5a5 5 0 0 0 0 10c3 0 5-2 7-5m0 0c2-3 4-5 7-5a5 5 0 0 1 0 10c-3 0-5-2-7-5" />
      </svg>
    ),
  },
  {
    id: 'klaviyo',
    name: 'Klaviyo',
    explanation: 'Align email and SMS marketing with relevant audiences and products.',
    image: '/showcase/retention.jpg',
    iconSvg: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
        <polygon points="12 2 2 22 22 22" />
      </svg>
    ),
  },
  {
    id: 'google_ads',
    name: 'Google Ads',
    explanation: 'Evaluate search advertising against acquisition goals.',
    image: '/assets/peach/frame-1707479970.jpg',
    iconSvg: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
        <path d="M21.35 11.1h-9.17v2.98h5.27c-.23 1.22-.92 2.26-1.95 2.96v2.46h3.16c1.85-1.7 2.92-4.21 2.92-7.19 0-.41-.04-.81-.1-1.21z" />
        <path d="M12.18 21c2.65 0 4.88-.88 6.51-2.39l-3.16-2.46c-.88.59-2 .94-3.35.94-2.58 0-4.76-1.74-5.54-4.08H3.36v2.54C5 18.78 8.35 21 12.18 21z" />
        <path d="M6.64 13.01a5.45 5.45 0 0 1 0-3.02V7.45H3.36a9.98 9.98 0 0 0 0 9.1l3.28-2.54z" />
        <path d="M12.18 6.91c1.44 0 2.74.5 3.76 1.47l2.82-2.82C17.05 4.01 14.82 3 12.18 3 8.35 3 5 5.22 3.36 8.45l3.28 2.54c.78-2.34 2.96-4.08 5.54-4.08z" />
      </svg>
    ),
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    explanation: 'Align short-form content with products and audience.',
    image: '/assets/peach/frame-1707479758-2.jpg',
    iconSvg: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
        <path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5" />
      </svg>
    ),
  },
  {
    id: 'woocommerce',
    name: 'WooCommerce',
    explanation: 'Bring supported store data into the shared business context.',
    image: '/showcase/campaigns.jpg',
    iconSvg: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
        <circle cx="9" cy="21" r="1" />
        <circle cx="20" cy="21" r="1" />
        <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
      </svg>
    ),
  },
  {
    id: 'telemetry',
    name: 'Telemetry',
    explanation: 'Monitor real application reliability, usage, and verified outcomes.',
    image: '/assets/peach/frame-1707479971.jpg',
    iconSvg: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
      </svg>
    ),
  },
];

export const TalosClients: React.FC = () => {
  const [activePlatformId, setActivePlatformId] = useState<string | null>(null);

  const toggleActiveCard = (id: string) => {
    setActivePlatformId((prev) => (prev === id ? null : id));
  };

  return (
    <section className="pwb-flex-grid-wrap talos-clients-wrap" id="ilwyn-2-2-2-2" aria-labelledby="ispyh-2-2-2-3-2-5">
      <div className="pwb-flex-grid-wrap talos-clients-header-wrap talos-reveal" id="i1lwz-5-2-2-2">
        <div className="pwb-flex-grid-wrap talos-clients-title-box" id="i1lwz-2-6-2-5">
          <h4 className="pw-user-text-style-47248e95-3515-4423-8189-0bbe15d8728f talos-eyebrow" id="ispyh-2-3-2-3-2-2-2-3-2-2-5">
            CHANNELS &amp; ECOSYSTEM
          </h4>
          <h2 className="pw-user-text-style-9711fa5c-ea00-4752-8af0-945c28ef776e talos-clients-heading" id="ispyh-2-2-2-3-2-5">
            Connected across your storefront, ad networks, and channels.
          </h2>
          <p className="talos-clients-subtext" style={{ fontSize: '16px', color: 'rgba(255, 255, 255, 0.55)', maxWidth: '640px', lineHeight: 1.5, marginTop: '4px' }}>
            Brandzy connects to your core platforms to ground strategy and execution in verified business truth.
          </p>
        </div>
      </div>

      <div className="talos-clients-grid-container talos-reveal talos-delay-1" id="i1lwz-5-2-2-2-2">
        <div className="talos-connected-apps-grid">
          {ECOSYSTEM_PLATFORMS.map((platform) => {
            const isActive = activePlatformId === platform.id;

            return (
              <div
                key={platform.id}
                className={`talos-connected-app-card platform--${platform.id} ${isActive ? 'is-active' : ''}`}
                onClick={() => toggleActiveCard(platform.id)}
                onMouseEnter={() => setActivePlatformId(platform.id)}
                onMouseLeave={() => setActivePlatformId(null)}
                tabIndex={0}
                role="button"
                aria-label={`${platform.name} integration details`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    toggleActiveCard(platform.id);
                  }
                }}
              >
                {/* 1. Substantial Artwork Area (Consistent with Feature Cards) */}
                <div className="talos-app-card-media">
                  <img
                    className="talos-app-card-img"
                    src={platform.image}
                    alt={platform.name}
                    loading="lazy"
                  />
                  
                  {/* Atmospheric Depth Gradient */}
                  <div className="talos-app-media-overlay" />
                  
                  {/* Platform Icon Badge on Artwork (Monochrome) */}
                  <div className="talos-app-media-icon" aria-hidden="true">
                    {platform.iconSvg}
                  </div>
                </div>

                {/* 2. Clear Title Beneath Artwork & Benefit Description */}
                <div className="talos-app-card-body">
                  <h3 className="talos-app-card-title">{platform.name}</h3>
                  <p className="talos-app-card-explanation">{platform.explanation}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
