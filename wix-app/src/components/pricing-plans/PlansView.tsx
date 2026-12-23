// REFERENCE pricing surface: plan cards in a grid on the @theme tokens. Correct and
// complete; per the skill's model you design and build your own on usePlans, with the shipped
// SubscribeButton as each card's purchase control.
import type { ComponentType, ReactNode } from "react";
import { usePlans } from "../../hooks/pricing-plans/usePlans";
import SubscribeButton from "./SubscribeButton";
import type { PlanSummary } from "../../wix/pricing-plans/types";

export interface LinkLikeProps {
  href: string;
  className?: string;
  children?: ReactNode;
}

const PlainLink = ({ href, className, children }: LinkLikeProps) => (
  <a href={href} className={className}>
    {children}
  </a>
);

export interface PlanCardProps {
  plan: PlanSummary;
  planHref?: (slug: string) => string;
  LinkComponent?: ComponentType<LinkLikeProps>;
  variant?: "dark" | "stone";
}

export function PlanCard({
  plan,
  planHref = (slug) => `/plans/${slug}`,
  LinkComponent = PlainLink,
  variant = "dark",
}: PlanCardProps) {
  const isStone = variant === "stone";
  return (
    <div
      className={`${isStone ? "brandzy-card-light" : "brandzy-card-dark"} flex h-full flex-col p-6`}
    >
      <p
        className={`text-[11px] font-bold uppercase tracking-[0.16em] ${
          isStone ? "text-[#4A4741]" : "text-white/50"
        }`}
      >
        {plan.free ? "Start Free" : "Plan"}
      </p>
      <p
        className={`mt-2 text-lg font-semibold ${
          isStone ? "text-[#26241F]" : "text-white"
        }`}
      >
        {plan.name}
      </p>
      {plan.description && (
        <p
          className={`mt-1 text-sm ${
            isStone ? "text-[#4A4741]" : "text-white/65"
          }`}
        >
          {plan.description}
        </p>
      )}
      <p className="mt-5">
        <span
          className={`font-heading text-3xl font-bold tracking-tight ${
            isStone ? "text-[#050407]" : "text-white"
          }`}
        >
          {plan.price}
        </span>
        {plan.billing && (
          <span
            className={`ml-1.5 text-sm ${
              isStone ? "text-[#4A4741]" : "text-white/60"
            }`}
          >
            {plan.billing}
          </span>
        )}
        {plan.duration && (
          <span
            className={`text-sm ${
              isStone ? "text-[#4A4741]" : "text-white/60"
            }`}
          >
            {" "}
            · valid {plan.duration}
          </span>
        )}
      </p>
      {/* Fees are part of the price — under it, before the CTA, never hidden. */}
      {plan.fees.map((fee) => (
        <p
          key={fee.name + fee.amount}
          className={`mt-1 text-sm ${
            isStone ? "text-[#4A4741]" : "text-white/60"
          }`}
        >
          + {fee.amount} {fee.name}
        </p>
      ))}
      {plan.freeTrialDays !== null && (
        <p
          className={`mt-1 text-xs font-medium ${
            isStone ? "text-[#4A4741]" : "text-white/60"
          }`}
        >
          {plan.freeTrialDays}-day free trial
        </p>
      )}
      {plan.perks.length > 0 && (
        <ul className="mt-5 space-y-2.5">
          {plan.perks.map((perk) => (
            <li
              key={perk}
              className={`flex gap-2.5 text-sm ${
                isStone ? "text-[#26241F]" : "text-white/85"
              }`}
            >
              <span
                className={isStone ? "text-[#26241F]" : "text-[#EDE5D8]"}
                aria-hidden="true"
              >
                ✓
              </span>
              <span>{perk}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-auto grid gap-2.5 pt-7">
        <SubscribeButton
          plan={plan}
          assignedText={null}
          className={
            isStone
              ? "brandzy-btn-dark w-full text-sm"
              : "brandzy-btn-primary w-full text-sm"
          }
        />
        <LinkComponent
          href={planHref(plan.slug)}
          className={
            isStone
              ? "inline-flex h-11 w-full items-center justify-center rounded-full border border-[#26241F]/25 px-5 text-sm font-medium text-[#26241F] no-underline transition-colors hover:border-[#26241F]/60 hover:bg-[#26241F]/5"
              : "brandzy-btn-secondary w-full text-sm"
          }
        >
          View details
        </LinkComponent>
      </div>
    </div>
  );
}

export interface PlansViewProps {
  initialPlans?: PlanSummary[];
  emptyMessage?: string;
  planHref?: PlanCardProps["planHref"];
  LinkComponent?: ComponentType<LinkLikeProps>;
  CardComponent?: ComponentType<PlanCardProps>;
}

export default function PlansView({
  initialPlans,
  emptyMessage = "No plans yet — check back soon.",
  planHref,
  LinkComponent,
  CardComponent = PlanCard,
}: PlansViewProps) {
  const { plans, error } = usePlans({ initialPlans });

  return (
    <div>
      {error && (
        <p className="mb-4 rounded-xl border border-red-400/30 bg-red-950/35 px-4 py-3 text-sm text-red-200">
          {error}
        </p>
      )}
      {plans === null ? (
        <div
          className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4"
          aria-busy="true"
        >
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="h-80 animate-pulse rounded-2xl bg-white/[0.05]" />
          ))}
        </div>
      ) : plans.length === 0 ? (
        <p className="py-16 text-center text-white/60">{emptyMessage}</p>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
          {plans.map((p, idx) => (
            <CardComponent
              key={p.id}
              plan={p}
              planHref={planHref}
              LinkComponent={LinkComponent}
              variant={idx === 0 || idx === 2 ? "stone" : "dark"}
            />
          ))}
        </div>
      )}
    </div>
  );
}
