// REFERENCE detail surface: price/billing/duration block + fees + perks + terms + the shipped SubscribeButton, on
// the @theme tokens. Correct and complete; per the skill's model you design and build your own
// (the plan itself arrives as an SSR-fetched DTO prop; the purchase control is SubscribeButton).
import SubscribeButton from "./SubscribeButton";
import type { PlanDetail } from "../../wix/pricing-plans/types";

export default function PlanDetailView({ plan }: { plan: PlanDetail }) {
  return (
    <div>
      <p>
        <span className="font-heading text-4xl font-bold tracking-tight text-white">{plan.price}</span>
        {plan.billing && <span className="ml-2 text-white/60">{plan.billing}</span>}
        {plan.duration && <span className="text-white/60"> · valid {plan.duration}</span>}
      </p>
      {/* Fees are part of the price — under it, before the CTA, never hidden. */}
      {plan.fees.map((fee) => (
        <p key={fee.name + fee.amount} className="mt-1 text-sm text-white/60">
          + {fee.amount} {fee.name}
        </p>
      ))}
      {plan.freeTrialDays !== null && (
        <p className="mt-1 text-sm text-white/60">{plan.freeTrialDays}-day free trial</p>
      )}

      {plan.perks.length > 0 && (
        <ul className="mt-6 space-y-2.5">
          {plan.perks.map((perk) => (
            <li key={perk} className="flex gap-2.5 text-sm text-white/85">
              <span className="text-[#EDE5D8]" aria-hidden="true">
                ✓
              </span>
              <span>{perk}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-8">
        <SubscribeButton plan={plan} className="brandzy-btn-primary h-12 px-8 text-sm">
          {plan.free ? "Get this plan" : `Subscribe · ${plan.price}`}
        </SubscribeButton>
      </div>

      {plan.termsAndConditions && (
        <div className="mt-10 border-t border-white/12 pt-5">
          <p className="eyebrow">Terms &amp; conditions</p>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-white/60">
            {plan.termsAndConditions}
          </p>
        </div>
      )}
    </div>
  );
}
