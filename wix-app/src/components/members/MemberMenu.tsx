// Header account control styled for Brandzy's floating pill navigation.
// Mount client:only="react" — it reads browser Wix Members session state.
import type { ComponentType, ReactNode } from "react";
import { useMember } from "../../hooks/members/useMember";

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

export interface MemberMenuProps {
  accountHref?: string;
  LinkComponent?: ComponentType<LinkLikeProps>;
  /** Compact mode shows a subtle "Sign in" link beside a separate primary CTA pill. */
  compact?: boolean;
}

export default function MemberMenu({
  accountHref = "/account",
  LinkComponent = PlainLink,
  compact = false,
}: MemberMenuProps) {
  const { member, loggedIn, loading, logout } = useMember();

  if (loading) {
    return (
      <span
        className={`inline-block animate-pulse rounded-full bg-white/10 ${compact ? "h-5 w-12" : "h-9 w-[86px]"}`}
        aria-hidden="true"
      />
    );
  }

  if (!loggedIn) {
    if (compact) {
      return (
        <a
          href="/login"
          className="whitespace-nowrap px-2 font-heading text-[13.5px] font-medium text-white/75 no-underline transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 focus-visible:rounded-full"
        >
          Sign in
        </a>
      );
    }
    return (
      <a href="/login" className="brandzy-btn-primary brandzy-btn-nav">
        <span>Sign in</span>
        <svg className="bz-arrow" width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </a>
    );
  }

  return (
    <span className="flex items-center gap-1.5">
      <LinkComponent
        href={accountHref}
        className="flex h-8 items-center gap-1.5 rounded-full border border-white/14 bg-white/[0.06] pl-1 pr-3 text-[12.5px] font-medium text-white no-underline transition-colors hover:border-white/30 hover:bg-white/10"
      >
        {member?.photoUrl ? (
          <img
            src={member.photoUrl}
            alt=""
            className="h-6 w-6 rounded-full object-cover"
          />
        ) : (
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#D5D0C8] text-[10px] font-bold text-black">
            {(member?.displayName ?? "M").slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="max-w-[90px] truncate">{member?.displayName ?? "Account"}</span>
      </LinkComponent>
      <button
        type="button"
        onClick={() => void logout()}
        className="h-8 cursor-pointer whitespace-nowrap rounded-full px-2 text-[12.5px] font-medium text-white/60 transition-colors hover:bg-white/[0.06] hover:text-white"
      >
        Log out
      </button>
    </span>
  );
}
