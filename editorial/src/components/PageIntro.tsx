import type { ReactNode } from 'react';

import { issue } from '../content';
import { Reveal } from './Reveal';

interface PageIntroProps {
  kicker: string;
  title: string;
  deck?: string;
  children?: ReactNode;
}

export function PageIntro({ kicker, title, deck, children }: PageIntroProps) {
  return (
    <section className="page-intro surface-dark">
      <div className="container page-intro__inner">
        <Reveal className="page-intro__main">
          <p className="kicker kicker--light">{kicker}</p>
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
    </section>
  );
}
