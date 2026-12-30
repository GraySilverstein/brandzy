import React from "react";
import type { ServiceIllustrationKey } from "../../lib/services-catalog";

interface Props {
  kind: ServiceIllustrationKey;
  compact?: boolean;
}

/**
 * Refined monochrome line-art visuals giving each Brandzy service a distinct
 * architectural identity over pure #000000 without clipart or neon clutter.
 */
export default function ServiceIllustration({ kind, compact = false }: Props) {
  const heightClass = compact ? "h-24" : "h-44 sm:h-52";

  return (
    <div
      className={`relative flex w-full items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-[#050505] ${heightClass}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 240 120"
        className="h-full w-full max-w-[260px] text-white/80"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {kind === "seo" && (
          <>
            <line x1="24" y1="96" x2="216" y2="96" strokeOpacity="0.2" />
            <line x1="24" y1="72" x2="216" y2="72" strokeOpacity="0.1" />
            <line x1="24" y1="48" x2="216" y2="48" strokeOpacity="0.1" />
            <path d="M36 90 L76 74 L112 78 L152 46 L192 26" stroke="#FFFFFF" strokeWidth="1.6" />
            <circle cx="152" cy="46" r="18" stroke="#D5D0C8" strokeOpacity="0.65" />
            <circle cx="192" cy="26" r="4" fill="#D5D0C8" stroke="none" />
            <line x1="165" y1="59" x2="184" y2="78" stroke="#D5D0C8" strokeOpacity="0.7" />
          </>
        )}

        {kind === "affiliate" && (
          <>
            <circle cx="120" cy="60" r="14" stroke="#FFFFFF" strokeWidth="1.5" />
            <circle cx="52" cy="34" r="9" strokeOpacity="0.65" />
            <circle cx="188" cy="34" r="9" strokeOpacity="0.65" />
            <circle cx="52" cy="86" r="9" strokeOpacity="0.65" />
            <circle cx="188" cy="86" r="9" strokeOpacity="0.65" />
            <path d="M61 37 L107 55 M179 37 L133 55 M61 83 L107 65 M179 83 L133 65" stroke="#D5D0C8" strokeOpacity="0.6" strokeDasharray="3 4" />
            <circle cx="120" cy="60" r="4" fill="#D5D0C8" stroke="none" />
          </>
        )}

        {kind === "social" && (
          <>
            <rect x="44" y="28" width="66" height="44" rx="8" strokeOpacity="0.55" />
            <rect x="130" y="48" width="66" height="44" rx="8" stroke="#FFFFFF" strokeWidth="1.5" />
            <path d="M110 50 L130 68" stroke="#D5D0C8" strokeOpacity="0.7" />
            <line x1="58" y1="44" x2="94" y2="44" strokeOpacity="0.4" />
            <line x1="58" y1="54" x2="84" y2="54" strokeOpacity="0.25" />
            <path d="M148 70 l6 6 12-12" stroke="#D5D0C8" strokeWidth="1.5" />
            <circle cx="182" cy="62" r="3" fill="#D5D0C8" stroke="none" />
          </>
        )}

        {kind === "video" && (
          <>
            <rect x="46" y="24" width="148" height="72" rx="10" stroke="#FFFFFF" strokeOpacity="0.75" />
            <polygon points="110,44 110,76 138,60" stroke="#D5D0C8" strokeWidth="1.6" fill="rgba(213,208,200,0.08)" />
            <line x1="60" y1="84" x2="180" y2="84" strokeOpacity="0.25" />
            <line x1="60" y1="84" x2="122" y2="84" stroke="#D5D0C8" strokeWidth="2" />
            <circle cx="122" cy="84" r="3" fill="#FFFFFF" stroke="none" />
          </>
        )}

        {kind === "analytics" && (
          <>
            <line x1="36" y1="94" x2="204" y2="94" strokeOpacity="0.3" />
            <rect x="52" y="64" width="20" height="30" rx="2" strokeOpacity="0.45" />
            <rect x="84" y="48" width="20" height="46" rx="2" strokeOpacity="0.65" />
            <rect x="116" y="56" width="20" height="38" rx="2" strokeOpacity="0.5" />
            <rect x="148" y="30" width="20" height="64" rx="2" stroke="#FFFFFF" fill="rgba(245,242,236,0.08)" />
            <rect x="180" y="40" width="12" height="54" rx="2" strokeOpacity="0.35" />
            <path d="M46 62 L94 40 L126 48 L158 22" stroke="#D5D0C8" strokeWidth="1.4" />
          </>
        )}

        {kind === "content" && (
          <>
            <rect x="58" y="18" width="124" height="84" rx="8" stroke="#FFFFFF" strokeOpacity="0.7" />
            <line x1="78" y1="38" x2="140" y2="38" stroke="#FFFFFF" strokeWidth="1.8" />
            <line x1="78" y1="54" x2="162" y2="54" strokeOpacity="0.45" />
            <line x1="78" y1="66" x2="154" y2="66" strokeOpacity="0.35" />
            <line x1="78" y1="78" x2="132" y2="78" stroke="#D5D0C8" strokeOpacity="0.7" />
            <circle cx="158" cy="38" r="4" fill="#D5D0C8" stroke="none" />
          </>
        )}

        {kind === "email" && (
          <>
            <rect x="44" y="28" width="152" height="68" rx="8" stroke="#FFFFFF" strokeOpacity="0.75" />
            <path d="M46 32 L120 68 L194 32" stroke="#D5D0C8" strokeWidth="1.5" />
            <line x1="72" y1="80" x2="168" y2="80" strokeOpacity="0.2" />
            <circle cx="192" cy="30" r="5" fill="#D5D0C8" stroke="#000000" strokeWidth="1.5" />
          </>
        )}

        {kind === "sem" && (
          <>
            <circle cx="120" cy="60" r="38" strokeOpacity="0.22" />
            <circle cx="120" cy="60" r="24" strokeOpacity="0.48" />
            <circle cx="120" cy="60" r="10" stroke="#FFFFFF" strokeWidth="1.5" />
            <line x1="120" y1="12" x2="120" y2="34" stroke="#D5D0C8" />
            <line x1="120" y1="86" x2="120" y2="108" stroke="#D5D0C8" />
            <line x1="72" y1="60" x2="94" y2="60" stroke="#D5D0C8" />
            <line x1="146" y1="60" x2="168" y2="60" stroke="#D5D0C8" />
            <circle cx="120" cy="60" r="3" fill="#D5D0C8" stroke="none" />
          </>
        )}

        {kind === "branding" && (
          <>
            <polygon points="120,20 162,60 120,100 78,60" stroke="#FFFFFF" strokeWidth="1.5" />
            <polygon points="120,38 144,60 120,82 96,60" stroke="#D5D0C8" strokeOpacity="0.65" />
            <line x1="44" y1="60" x2="72" y2="60" strokeOpacity="0.25" />
            <line x1="168" y1="60" x2="196" y2="60" strokeOpacity="0.25" />
            <circle cx="120" cy="60" r="4" fill="#D5D0C8" stroke="none" />
          </>
        )}

        {kind === "website" && (
          <>
            <rect x="38" y="22" width="164" height="76" rx="8" stroke="#FFFFFF" strokeOpacity="0.72" />
            <line x1="38" y1="38" x2="202" y2="38" strokeOpacity="0.3" />
            <circle cx="52" cy="30" r="2" fill="currentColor" stroke="none" fillOpacity="0.5" />
            <circle cx="62" cy="30" r="2" fill="currentColor" stroke="none" fillOpacity="0.35" />
            <rect x="54" y="50" width="60" height="36" rx="4" stroke="#D5D0C8" strokeOpacity="0.65" />
            <rect x="126" y="50" width="60" height="14" rx="3" strokeOpacity="0.4" />
            <rect x="126" y="72" width="60" height="14" rx="3" strokeOpacity="0.28" />
          </>
        )}

        {kind === "influencer" && (
          <>
            <circle cx="120" cy="44" r="14" stroke="#FFFFFF" strokeWidth="1.5" />
            <path d="M92 92 C92 74 148 74 148 92" stroke="#FFFFFF" strokeOpacity="0.75" />
            <path d="M68 44 A52 52 0 0 1 82 22" stroke="#D5D0C8" strokeOpacity="0.55" />
            <path d="M172 44 A52 52 0 0 0 158 22" stroke="#D5D0C8" strokeOpacity="0.55" />
            <circle cx="64" cy="60" r="6" strokeOpacity="0.45" />
            <circle cx="176" cy="60" r="6" strokeOpacity="0.45" />
          </>
        )}

        {kind === "performance" && (
          <>
            <path d="M36 86 Q80 84 106 58 T188 26" stroke="#FFFFFF" strokeWidth="1.7" />
            <path d="M36 92 Q86 90 124 72 T202 44" stroke="#D5D0C8" strokeOpacity="0.4" strokeDasharray="3 4" />
            <line x1="188" y1="26" x2="188" y2="94" strokeOpacity="0.18" />
            <circle cx="188" cy="26" r="5" fill="#D5D0C8" stroke="#000000" strokeWidth="1.5" />
            <circle cx="106" cy="58" r="3" fill="#FFFFFF" stroke="none" />
            <line x1="36" y1="94" x2="204" y2="94" strokeOpacity="0.25" />
          </>
        )}
      </svg>
    </div>
  );
}
