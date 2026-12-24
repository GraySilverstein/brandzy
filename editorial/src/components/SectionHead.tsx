import type { ReactNode } from 'react';

interface SectionHeadProps {
  kicker: string;
  title: string;
  deck?: string;
  action?: ReactNode;
  id?: string;
  folio?: string;
}

export function SectionHead({ kicker, title, deck, action, id, folio }: SectionHeadProps) {
  return (
    <div className={`section-head${folio ? ' section-head--folio' : ''}`}>
      {folio && (
        <span className="section-head__folio" aria-hidden="true">
          {folio}
        </span>
      )}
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
