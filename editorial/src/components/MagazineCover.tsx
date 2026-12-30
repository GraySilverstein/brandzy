import { WorkArtwork, type WorkVariant } from './HomeArt';
import type { CSSProperties } from 'react';

type MagazineVariant = WorkVariant;

const VARIANT_STYLE: Record<MagazineVariant, { cover: string; spine: string; ink: string; meta: string }> = {
  aether: { cover: '#fdc503', spine: '#0062f5', ink: '#111111', meta: 'rgba(17,17,17,0.85)' },
  nexus: { cover: '#0062f5', spine: '#009bf9', ink: '#f8f6ed', meta: 'rgba(248,246,237,0.85)' },
  kinetic: { cover: '#f92514', spine: '#111111', ink: '#f8f6ed', meta: 'rgba(248,246,237,0.85)' },
};

export function MagazineCover({
  variant,
  num,
  title,
  tag,
}: {
  variant: MagazineVariant;
  num: string;
  title: string;
  tag: string;
}) {
  const style = VARIANT_STYLE[variant];
  return (
    <div className="hm-mag" aria-hidden="true">
      <div
        className="hm-mag__object"
        style={
          {
            ['--mag-cover' as string]: style.cover,
            ['--mag-spine' as string]: style.spine,
            ['--mag-ink' as string]: style.ink,
            ['--mag-meta' as string]: style.meta,
          } as CSSProperties
        }
      >
        <span className="hm-mag__shadow" />
        <span className="hm-mag__edges" />
        <span className="hm-mag__spine" />
        <div className="hm-mag__cover">
          <div className="hm-mag__cover-art">
            <WorkArtwork variant={variant} />
          </div>
          <span className="hm-mag__num">No. {num}</span>
          <span className="hm-mag__meta">Brandzy Studio / Conceptual study</span>
          <h4 className="hm-mag__cover-title">
            {title.replace(' — ', '\n')}
          </h4>
          <span className="hm-mag__tag">{tag}</span>
        </div>
      </div>
    </div>
  );
}
