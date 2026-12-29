import React, { useState } from "react";
import { BRANDZY_SERVICES, type BrandzyService } from "../../lib/services-catalog";
import ServiceIllustration from "./ServiceIllustration";

type FilterKey = "all" | "core" | "additional" | "available" | "key_pending" | "planned";

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: "all", label: `All (${BRANDZY_SERVICES.length})` },
  { key: "core", label: `Core (${BRANDZY_SERVICES.filter((s) => s.group === "core").length})` },
  { key: "additional", label: `Additional (${BRANDZY_SERVICES.filter((s) => s.group === "additional").length})` },
  { key: "available", label: `Available (${BRANDZY_SERVICES.filter((s) => s.status === "available").length})` },
  { key: "key_pending", label: `Ready · Key Pending (${BRANDZY_SERVICES.filter((s) => s.status === "key_pending").length})` },
  { key: "planned", label: `Planned (${BRANDZY_SERVICES.filter((s) => s.status === "planned").length})` },
];

function statusDotClass(status: BrandzyService["status"]) {
  if (status === "available") return "bg-[#1f832e]";
  if (status === "key_pending") return "bg-[#D5D0C8]";
  return "bg-white/25";
}

export default function ServicesCatalogView() {
  const [filter, setFilter] = useState<FilterKey>("all");

  const visible = BRANDZY_SERVICES.filter((s) => {
    if (filter === "all") return true;
    if (filter === "core" || filter === "additional") return s.group === filter;
    return s.status === filter;
  });

  function onFilterKeyDown(e: React.KeyboardEvent, idx: number) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const nextIdx =
      e.key === "ArrowRight"
        ? (idx + 1) % FILTERS.length
        : (idx - 1 + FILTERS.length) % FILTERS.length;
    setFilter(FILTERS[nextIdx].key);
  }

  return (
    <div className="space-y-10">
      {/* Filter strip */}
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
        <div
          className="bz-tab-strip w-fit max-w-full"
          role="tablist"
          aria-label="Filter Brandzy services"
        >
          {FILTERS.map((f, idx) => {
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(f.key)}
                onKeyDown={(e) => onFilterKeyDown(e, idx)}
                className={`bz-tab ${active ? "is-active" : ""}`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-white/55">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#1f832e]" aria-hidden="true" />
            Available now
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#D5D0C8]" aria-hidden="true" />
            Ready · Key Pending
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-white/25" aria-hidden="true" />
            Planned
          </span>
        </div>
      </div>

      {/* Responsive service grid */}
      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3" role="tabpanel">
        {visible.map((svc) => (
          <article
            key={svc.slug}
            className="brandzy-card-dark bz-glow-card flex h-full flex-col justify-between p-6"
          >
            <div>
              <ServiceIllustration kind={svc.illustration} compact={true} />

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                <span className="font-heading text-[11px] font-bold uppercase tracking-[0.16em] text-white/45">
                  {svc.num} · {svc.group === "core" ? "Core Service" : "Additional"}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] px-2.5 py-0.5 text-[10.5px] font-medium text-white/80">
                  <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass(svc.status)}`} aria-hidden="true" />
                  {svc.statusLabel}
                </span>
              </div>

              <h2 className="mt-3 font-heading text-xl font-semibold tracking-[-0.02em] text-white">
                <a
                  href={`/services/${svc.slug}`}
                  className="no-underline transition-colors hover:text-[#F5F2EC]"
                >
                  {svc.title}
                </a>
              </h2>

              <p className="mt-2 text-[14.5px] leading-relaxed text-white/65">
                {svc.summary}
              </p>

              <ul className="mt-5 space-y-1.5 border-t border-white/8 pt-4">
                {svc.deliverables.slice(0, 3).map((d) => (
                  <li key={d} className="flex items-start gap-2 text-xs leading-relaxed text-white/60">
                    <span className="mt-1 h-1 w-1 flex-shrink-0 rounded-full bg-white/45" aria-hidden="true" />
                    <span>{d}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-7 flex flex-wrap items-center gap-2.5 pt-1">
              <a href={`/services/${svc.slug}`} className="brandzy-btn-primary h-10 flex-1 px-4 text-xs sm:text-[13px]">
                <span>Learn More</span>
                <svg className="bz-arrow" width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </a>
              <a href={`/services/${svc.slug}#enquire`} className="brandzy-btn-secondary h-10 px-4 text-xs sm:text-[13px]">
                {svc.status === "planned" ? "Join Scoping" : "Get Started"}
              </a>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
