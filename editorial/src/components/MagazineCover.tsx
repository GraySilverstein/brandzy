import { WorkArtwork, type WorkVariant } from './HomeArt';
import type { CSSProperties } from 'react';

type MagazineVariant = WorkVariant;

const VARIANT_STYLE: Record<MagazineVariant, { cover: string; spine: string; ink: string; meta: string }> = {
  aether: { cover: '#fdc503', spine: '#0062f5', ink: '#f8f6ed', meta: 'rgba(248,246,237,0.9)' },
  nexus: { cover: '#0062f5', spine: '#009bf9', ink: '#f8f6ed', meta: 'rgba(248,246,237,0.9)' },
  kinetic: { cover: '#f92514', spine: '#111111', ink: '#f8f6ed', meta: 'rgba(248,246,237,0.9)' },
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
        data-variant={variant}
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
        <span className="hm-mag__stack" />
        <span className="hm-mag__spine" />
        <span className="hm-mag__edges" />
        <div className="hm-mag__cover">
          <div className="hm-mag__cover-art">
            <WorkArtwork variant={variant} />
          </div>
          <span className="hm-mag__shade" />
          <span className="hm-mag__meta">Brandzy Studio / Issue {num}</span>
          <span className="hm-mag__num">No. {num}</span>
          <div className="hm-mag__cover-lines">
            <span className="hm-mag__tag">{tag}</span>
            <h4 className="hm-mag__cover-title">{title.replace(' — ', '\n')}</h4>
            <span className="hm-mag__issue">Volume {num} — 2026</span>
          </div>
        </div>
      </div>
    </div>
  );
}
