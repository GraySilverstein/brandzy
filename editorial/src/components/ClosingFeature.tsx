import { Link } from 'react-router-dom';

import { usePointerGlow } from '../lib/pointerGlow';
import { Reveal } from './Reveal';
import { ArrowUpRight } from './Icons';
import { ContourLines } from './ContourLines';
import { ContactGrid } from './ContactGrid';

interface ClosingFeatureProps {
  kicker?: string;
  title?: string;
  body?: string;
  ctaLabel?: string;
  ctaHref?: string;
}

export function ClosingFeature({
  kicker = 'The Next Edition',
  title = 'The next edition starts with you.',
  body = 'Share a little about your business, your goals and what kind of help you are looking for. We will reply with a clear next step, not a sales script.',
  ctaLabel = "Let's Talk",
  ctaHref = '/contact',
}: ClosingFeatureProps) {
  const sectionRef = usePointerGlow<HTMLElement>();

  return (
    <section ref={sectionRef} className="closing-feature" aria-labelledby="closing-feature-title">
      <ContourLines className="closing-feature__contours" prism />
      <div className="container closing-feature__inner">
        <div className="closing-feature__top">
          <p className="kicker kicker--on-blue">{kicker}</p>
          <p className="closing-feature__issue">Issue 01 / Contact / Back cover</p>
        </div>
        <span className="closing-feature__mark" aria-hidden="true">
          06
        </span>
        <Reveal>
          <h2 id="closing-feature-title" className="closing-feature__title">
            {title}
          </h2>
        </Reveal>
        <div className="closing-feature__row">
          <Reveal className="closing-feature__copy" delay={0.08}>
            <p>{body}</p>
            <p className="closing-feature__points">
              A reply from a real person, usually within two working days · A short conversation about goals and
              scope · A clear proposal with deliverables, timeline and fees.
            </p>
          </Reveal>
          <Reveal className="closing-feature__action" delay={0.14}>
            <Link to={ctaHref} className="btn btn--paper-on-blue btn--large">
              {ctaLabel} <ArrowUpRight />
            </Link>
          </Reveal>
        </div>
        <Reveal className="closing-feature__contact" delay={0.18}>
          <ContactGrid variant="closing" />
        </Reveal>
        <div className="closing-feature__footer" aria-hidden="true">
          <span>Strategy</span>
          <span>Creativity</span>
          <span>Digital</span>
          <span className="closing-feature__arrow">↗</span>
        </div>
      </div>
    </section>
  );
}
