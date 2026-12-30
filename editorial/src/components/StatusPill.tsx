import type { Service } from '../content';

export function StatusPill({ status, label }: { status: Service['status']; label: string }) {
  return (
    <span className="status-pill" data-status={status}>
      <span className="status-pill__dot" aria-hidden="true" />
      {label}
    </span>
  );
}
