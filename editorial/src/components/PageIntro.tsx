import type { ReactNode } from 'react';

import { issue } from '../content';
import { Reveal } from './Reveal';
import { ContourLines } from './ContourLines';

interface PageIntroProps {
  kicker: string;
  title: string;
  deck?: string;
  folio?: string;
  children?: ReactNode;
}

export function PageIntro({ kicker, title, deck, folio = '01', children }: PageIntroProps) {
  return (
    <section className="page-intro surface-dark">
      <ContourLines className="page-intro__contours" prism />
      <span className="page-intro__folio" aria-hidden="true">
        {folio}
      </span>
      <div className="container page-intro__inner">
        <Reveal className="page-intro__main">
          <p className="kicker">{kicker}</p>
          <h1>{title}</h1>
        </Reveal>
        <Reveal className="page-intro__side" delay={0.08}>
          {deck && <p className="page-intro__deck">{deck}</p>}
          {children}
          <div className="page-intro__edition">
            <span>{issue.journal}</span>
            <span>
              {issue.label} — {issue.year}
            </span>
          </div>
        </Reveal>
      </div>
      <div className="colour-ribbon page-intro__ribbon" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>
    </section>
  );
}
