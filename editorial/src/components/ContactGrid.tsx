import { CONTACT_COLUMNS } from '../../shared/contact-config.mjs';
import { ArrowUpRight } from './Icons';

export type ContactGridVariant = 'footer' | 'panel' | 'closing' | 'mobile';

interface ContactGridProps {
  variant: ContactGridVariant;
  className?: string;
}

/**
 * Four-column contact directory shared by the footer, Contact page,
 * The Next Edition closing feature and mobile navigation.
 */
export function ContactGrid({ variant, className = '' }: ContactGridProps) {
  return (
    <div className={`contact-grid contact-grid--${variant}${className ? ` ${className}` : ''}`}>
      {CONTACT_COLUMNS.map((channel) => (
        <div key={channel.id} className="contact-grid__column">
          <p className="contact-grid__heading">{channel.heading}</p>
          <a
            href={channel.href}
            className="contact-grid__link"
            aria-label={channel.ariaLabel}
            data-contact-id={channel.id}
            {...(channel.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          >
            <span>{channel.label}</span>
            {channel.external && <ArrowUpRight className="contact-grid__arrow" />}
          </a>
        </div>
      ))}
    </div>
  );
}
