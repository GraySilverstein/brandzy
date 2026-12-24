import type { ReactNode } from 'react';

interface SectionHeadProps {
  kicker: string;
  title: string;
  deck?: string;
  action?: ReactNode;
  id?: string;
}

export function SectionHead({ kicker, title, deck, action, id }: SectionHeadProps) {
  return (
    <div className="section-head">
      <div className="section-head__main">
        <p className="kicker">{kicker}</p>
        <h2 id={id}>{title}</h2>
      </div>
      {(deck || action) && (
        <div className="section-head__side">
          {deck && <p>{deck}</p>}
          {action}
        </div>
      )}
    </div>
  );
}
