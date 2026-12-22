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
          <h2 className="mt-1 text-2xl font-medium text-[#EDE5D8]">
            Transparent dual-currency tier comparison
          </h2>
        </div>
        <div className="inline-flex rounded-full border border-border bg-[#050407]/70 p-1">
          {(["IN", "INTL"] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRegion(r)}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold tracking-wider uppercase transition-colors cursor-pointer ${
                region === r ? "bg-[#EDE5D8] text-[#0B0A0D]" : "text-[#A6A096] hover:text-[#EDE5D8]"
              }`}
            >
              {r === "IN" ? "India (INR)" : "Global (USD)"}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {plans.map((p) => (
          <div key={p.planKey} className="brandzy-glass-soft flex flex-col justify-between rounded-2xl p-5">
            <div>
              <p className="text-xs uppercase tracking-widest text-[#C6A47E]">{p.planKey}</p>
              <h3 className="mt-1 text-lg font-medium text-[#EDE5D8]">{p.displayName}</h3>
              <p className="mt-3 text-2xl font-bold text-[#EDE5D8]">
                {formatMoney(p.monthlyMinorUnits, p.currency)}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-[#A6A096]">{p.designedFor}</p>
            </div>
            {p.exclusions.length > 0 && (
              <p className="mt-4 border-t border-border/60 pt-3 text-[11px] text-[#A6A096]">
                Not included: {p.exclusions.join(", ")}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
