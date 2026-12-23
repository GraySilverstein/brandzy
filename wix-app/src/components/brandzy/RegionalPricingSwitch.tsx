import React, { useEffect, useState } from "react";

interface RegionalPlan {
  planKey: string;
  displayName: string;
  currency: "INR" | "USD";
  monthlyMinorUnits: number;
  designedFor: string;
  exclusions: string[];
}

export default function RegionalPricingSwitch() {
  const [region, setRegion] = useState<"IN" | "INTL">("IN");
  const [plans, setPlans] = useState<RegionalPlan[]>([]);

  useEffect(() => {
    let active = true;
    fetch(`/api/pricing/regional/${region}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && Array.isArray(data?.plans)) setPlans(data.plans);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [region]);

  function formatMoney(minor: number, currency: "INR" | "USD") {
    if (minor === 0) return "Free";
    const major = minor / 100;
    return currency === "INR"
      ? `₹${major.toLocaleString("en-IN")}/mo`
      : `$${major.toLocaleString("en-US")}/mo`;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="eyebrow">Regional Economics</p>
          <h2 className="font-editorial mt-2 text-[clamp(1.5rem,2.6vw,2.1rem)] font-normal text-white">
            Transparent dual-currency tier comparison
          </h2>
        </div>
        <div className="inline-flex rounded-full border border-white/12 bg-white/[0.04] p-1">
          {(["IN", "INTL"] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRegion(r)}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold tracking-wider uppercase transition-colors cursor-pointer ${
                region === r ? "bg-[#D5D0C8] text-[#050407]" : "text-white/60 hover:text-white"
              }`}
            >
              {r === "IN" ? "India (INR)" : "Global (USD)"}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {plans.map((p) => (
          <div key={p.planKey} className="flex flex-col justify-between rounded-2xl border border-white/12 bg-white/[0.04] p-5 transition-colors hover:border-white/25">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/50">{p.planKey}</p>
              <h3 className="mt-1.5 text-lg font-semibold text-white">{p.displayName}</h3>
              <p className="mt-3 font-heading text-2xl font-bold text-white">
                {formatMoney(p.monthlyMinorUnits, p.currency)}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-white/65">{p.designedFor}</p>
            </div>
            {p.exclusions.length > 0 && (
              <p className="mt-4 border-t border-white/8 pt-3 text-[11px] text-white/50">
                Not included: {p.exclusions.join(", ")}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
