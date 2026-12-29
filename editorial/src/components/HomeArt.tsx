/**
 * Original vector artwork for the Brandzy homepage:
 *  - HeroCollage: chrome ribbon sculpture over layered art posters.
 *  - PerspectiveCollage: layered editorial portrait cut-outs.
 *  - WorkArtwork: three conceptual campaign plates.
 * All artwork is decorative and built from the approved brand palette.
 */

export function HeroCollage() {
  return (
    <svg
      className="hm-collage"
      viewBox="0 0 640 620"
      role="presentation"
      focusable="false"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="hm-chrome" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f5f5f5" />
          <stop offset="0.22" stopColor="#a3a3a3" />
          <stop offset="0.45" stopColor="#f5f5f5" />
          <stop offset="0.62" stopColor="#737373" />
          <stop offset="0.8" stopColor="#d0d0d0" />
          <stop offset="1" stopColor="#f5f5f5" />
        </linearGradient>
        <linearGradient id="hm-chrome-2" x1="1" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#202020" />
          <stop offset="0.3" stopColor="#f5f5f5" />
          <stop offset="0.55" stopColor="#737373" />
          <stop offset="0.78" stopColor="#d0d0d0" />
          <stop offset="1" stopColor="#f5f5f5" />
        </linearGradient>
        <filter id="hm-shadow" x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="0" dy="14" stdDeviation="14" floodColor="#050505" floodOpacity="0.35" />
        </filter>
        <filter id="hm-shadow-soft" x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="0" dy="8" stdDeviation="8" floodColor="#050505" floodOpacity="0.28" />
        </filter>
        <pattern id="hm-dots" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="4" cy="4" r="2.2" fill="#0062f5" />
        </pattern>
      </defs>

      {/* Colour papers behind the collage */}
      <g filter="url(#hm-shadow-soft)">
        <rect x="70" y="56" width="236" height="150" rx="6" fill="#fd7303" transform="rotate(-9 188 131)" />
        <circle cx="500" cy="120" r="86" fill="#fdc503" />
        <rect x="440" y="404" width="160" height="160" rx="8" fill="#009bf9" transform="rotate(14 520 484)" />
        <path d="M60 430 L250 380 L280 560 L90 590 Z" fill="#f92514" />
      </g>

      {/* Small print card with colour blocks */}
      <g filter="url(#hm-shadow-soft)" transform="rotate(-8 128 262)">
        <rect x="58" y="190" width="150" height="182" rx="6" fill="#f8f6ed" />
        <rect x="70" y="202" width="126" height="60" fill="#009bf9" />
        <rect x="70" y="202" width="42" height="60" fill="#0062f5" />
        <circle cx="150" cy="232" r="16" fill="#fdc503" />
        <rect x="70" y="274" width="104" height="10" fill="#111111" />
        <rect x="70" y="292" width="80" height="10" fill="#f92514" />
        <rect x="70" y="314" width="126" height="6" fill="#d0d0d0" />
        <rect x="70" y="328" width="96" height="6" fill="#d0d0d0" />
        <rect x="70" y="348" width="44" height="12" fill="#fd7303" />
      </g>

      {/* Poster: MAKE NOISE */}
      <g filter="url(#hm-shadow)" transform="rotate(-11 170 466)">
        <rect x="58" y="352" width="228" height="228" rx="6" fill="#f8f6ed" />
        <rect x="76" y="370" width="192" height="84" fill="#f92514" />
        <text x="90" y="404" fontFamily="Manrope, sans-serif" fontWeight="800" fontSize="34" fill="#f8f6ed" letterSpacing="-1">MAKE</text>
        <text x="90" y="440" fontFamily="Manrope, sans-serif" fontWeight="800" fontSize="38" fill="#fdc503" letterSpacing="-1">NOISE.</text>
        <rect x="76" y="466" width="84" height="84" fill="url(#hm-dots)" />
        <circle cx="204" cy="508" r="42" fill="#fd7303" />
        <path d="M204 478 l30 52 h-60 Z" fill="#0062f5" />
        <rect x="168" y="566" width="100" height="8" fill="#111111" />
      </g>

      {/* Poster: top right */}
      <g filter="url(#hm-shadow)" transform="rotate(9 480 250)">
        <rect x="382" y="150" width="196" height="214" rx="6" fill="#f8f6ed" />
        <rect x="382" y="150" width="196" height="38" fill="#0062f5" />
        <circle cx="420" cy="169" r="9" fill="#fdc503" />
        <rect x="440" y="163" width="80" height="12" fill="#f8f6ed" />
        <rect x="398" y="204" width="164" height="54" fill="#fdc503" />
        <text x="412" y="242" fontFamily="Manrope, sans-serif" fontWeight="800" fontSize="24" fill="#111111" letterSpacing="-0.5">BOLD IDEAS</text>
        <rect x="398" y="272" width="76" height="76" fill="#009bf9" />
        <path d="M504 348 L556 272 L556 348 Z" fill="#fd7303" />
        <rect x="398" y="360" width="110" height="8" fill="#111111" />
      </g>

      {/* Chrome ribbon sculpture: two intertwined loops */}
      <g filter="url(#hm-shadow)" fill="none" strokeLinecap="round">
        <path
          d="M232 188 C 356 92, 508 156, 462 290 C 428 390, 262 408, 206 306 C 160 222, 236 150, 328 184 C 430 222, 486 322, 398 420 C 336 490, 224 468, 194 388"
          stroke="url(#hm-chrome)"
          strokeWidth="64"
        />
        <path
          d="M232 188 C 356 92, 508 156, 462 290 C 428 390, 262 408, 206 306 C 160 222, 236 150, 328 184 C 430 222, 486 322, 398 420 C 336 490, 224 468, 194 388"
          stroke="#f5f5f5"
          strokeWidth="10"
          opacity="0.6"
          transform="translate(-10 -12)"
        />
        <path
          d="M372 408 C 456 312, 420 196, 312 214 C 214 230, 208 356, 302 386 C 388 414, 470 340, 442 244"
          stroke="url(#hm-chrome-2)"
          strokeWidth="52"
        />
        <path
          d="M372 408 C 456 312, 420 196, 312 214 C 214 230, 208 356, 302 386 C 388 414, 470 340, 442 244"
          stroke="#202020"
          strokeWidth="26"
          opacity="0.22"
          transform="translate(8 14)"
        />
        <path
          d="M236 182 C 356 90, 506 154, 460 286"
          stroke="#f5f5f5"
          strokeWidth="14"
          opacity="0.75"
        />
      </g>

      {/* Foreground paper accents */}
      <g filter="url(#hm-shadow-soft)">
        <rect x="486" y="430" width="86" height="86" rx="10" fill="#fdc503" transform="rotate(-12 529 473)" />
        <circle cx="82" cy="150" r="30" fill="#009bf9" />
        <path d="M560 60 l42 74 h-84 Z" fill="#f92514" transform="rotate(8 560 97)" />
        <rect x="292" y="522" width="126" height="46" rx="6" fill="#f8f6ed" transform="rotate(-5 355 545)" />
        <circle cx="314" cy="545" r="10" fill="#0062f5" />
        <rect x="334" y="538" width="62" height="6" fill="#111111" />
        <rect x="334" y="550" width="44" height="6" fill="#a3a3a3" />
      </g>
    </svg>
  );
}

function Portrait({
  x,
  y,
  rotate,
  bg,
  skin,
  hair,
  ink,
}: {
  x: number;
  y: number;
  rotate: number;
  bg: string;
  skin: string;
  hair: string;
  ink: string;
}) {
  return (
    <g transform={`rotate(${rotate} ${x + 86} ${y + 106})`} filter="url(#hm-shadow-soft)">
      <rect x={x} y={y} width="172" height="212" rx="4" fill="#f8f6ed" />
      <rect x={x + 10} y={y + 10} width="152" height="176" fill={bg} />
      <g transform={`translate(${x + 10} ${y + 10})`}>
        {/* shoulders */}
        <path d="M16 176 C 16 128, 50 110, 76 110 C 102 110, 136 128, 136 176 Z" fill={ink} />
        {/* neck */}
        <rect x="60" y="86" width="32" height="34" rx="12" fill={skin} />
        {/* head */}
        <ellipse cx="76" cy="62" rx="34" ry="40" fill={skin} />
        {/* hair */}
        <path d="M42 58 C 40 24, 60 14, 78 14 C 102 14, 114 34, 110 62 C 100 42, 84 36, 66 38 C 54 40, 46 48, 42 58 Z" fill={hair} />
        {/* collar */}
        <path d="M48 118 L76 142 L104 118 L96 176 L56 176 Z" fill={bg} opacity="0.9" />
      </g>
      <rect x={x + 10} y={y + 194} width="74" height="7" fill="#111111" />
    </g>
  );
}

export function PerspectiveCollage() {
  return (
    <svg
      className="hm-portraits"
      viewBox="0 0 620 520"
      role="presentation"
      focusable="false"
      aria-hidden="true"
    >
      <defs>
        <filter id="hm-p-shadow" x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="0" dy="10" stdDeviation="10" floodColor="#050505" floodOpacity="0.22" />
        </filter>
        <pattern id="hm-p-dots" width="14" height="14" patternUnits="userSpaceOnUse">
          <circle cx="4" cy="4" r="2" fill="#111111" />
        </pattern>
      </defs>
      <circle cx="330" cy="250" r="210" fill="#0062f5" />
      <path d="M60 420 C 160 300, 300 210, 500 170" fill="none" stroke="#f92514" strokeWidth="26" strokeLinecap="round" />
      <rect x="430" y="300" width="150" height="150" rx="10" fill="#009bf9" transform="rotate(12 505 375)" />
      <circle cx="110" cy="120" r="56" fill="#fd7303" />
      <rect x="470" y="40" width="96" height="96" fill="url(#hm-p-dots)" />
      <Portrait x={110} y={70} rotate={-8} bg="#009bf9" skin="#f8f6ed" hair="#111111" ink="#0062f5" />
      <Portrait x={330} y={40} rotate={7} bg="#fd7303" skin="#fdc503" hair="#111111" ink="#111111" />
      <Portrait x={56} y={250} rotate={-4} bg="#f92514" skin="#d0d0d0" hair="#202020" ink="#111111" />
      <Portrait x={392} y={252} rotate={5} bg="#2ab625" skin="#f8f6ed" hair="#0062f5" ink="#111111" />
      <g transform="rotate(-5 260 468)" filter="url(#hm-p-shadow)">
        <rect x="184" y="432" width="196" height="62" rx="6" fill="#f8f6ed" />
        <circle cx="216" cy="463" r="13" fill="#0062f5" />
        <rect x="240" y="450" width="114" height="9" fill="#111111" />
        <rect x="240" y="468" width="82" height="8" fill="#737373" />
      </g>
    </svg>
  );
}

export type WorkVariant = 'aether' | 'nexus' | 'kinetic';

export function WorkArtwork({ variant }: { variant: WorkVariant }) {
  if (variant === 'aether') {
    return (
      <svg className="hm-work-art" viewBox="0 0 800 520" role="presentation" focusable="false" aria-hidden="true">
        <defs>
          <linearGradient id="hm-a-chrome" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#f8f6ed" />
            <stop offset="0.4" stopColor="#a3a3a3" />
            <stop offset="0.7" stopColor="#202020" />
            <stop offset="1" stopColor="#d0d0d0" />
          </linearGradient>
          <filter id="hm-a-shadow" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="16" stdDeviation="16" floodColor="#050505" floodOpacity="0.28" />
          </filter>
        </defs>
        <rect width="800" height="520" fill="#fdc503" />
        <circle cx="590" cy="140" r="150" fill="#0062f5" />
        <rect x="40" y="360" width="230" height="120" fill="#009bf9" />
        <path d="M40 40 H280 V120 H40 Z" fill="#fd7303" />
        <g filter="url(#hm-a-shadow)">
          <path d="M250 300 C 250 140, 550 140, 550 300" fill="none" stroke="url(#hm-a-chrome)" strokeWidth="46" strokeLinecap="round" />
          <path d="M250 300 C 250 164, 550 164, 550 300" fill="none" stroke="#f8f6ed" strokeWidth="9" strokeLinecap="round" opacity="0.7" />
          <rect x="196" y="266" width="118" height="176" rx="54" fill="#111111" />
          <rect x="212" y="286" width="86" height="136" rx="40" fill="#202020" />
          <rect x="224" y="296" width="26" height="116" rx="13" fill="#0062f5" />
          <rect x="486" y="266" width="118" height="176" rx="54" fill="#111111" />
          <rect x="502" y="286" width="86" height="136" rx="40" fill="#202020" />
          <rect x="550" y="296" width="26" height="116" rx="13" fill="#f92514" />
        </g>
        <g fill="none" stroke="#f8f6ed" strokeWidth="5" strokeLinecap="round" opacity="0.8">
          <path d="M640 250 q 30 -26 60 0" />
          <path d="M652 282 q 22 -20 44 0" />
          <path d="M104 240 q 26 -22 52 0" />
        </g>
        <rect x="600" y="400" width="150" height="16" fill="#f8f6ed" />
        <rect x="600" y="428" width="96" height="16" fill="#111111" />
      </svg>
    );
  }
  if (variant === 'nexus') {
    return (
      <svg className="hm-work-art" viewBox="0 0 800 520" role="presentation" focusable="false" aria-hidden="true">
        <defs>
          <linearGradient id="hm-n-glass" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#f8f6ed" stopOpacity="0.95" />
            <stop offset="1" stopColor="#009bf9" stopOpacity="0.85" />
          </linearGradient>
          <linearGradient id="hm-n-bar" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#0062f5" />
            <stop offset="1" stopColor="#009bf9" />
          </linearGradient>
        </defs>
        <rect width="800" height="520" fill="#f8f6ed" />
        <rect x="0" y="0" width="800" height="64" fill="#111111" />
        <circle cx="120" cy="440" r="120" fill="#2ab625" />
        <path d="M520 0 H800 V220 Z" fill="#fdc503" />
        <g>
          <rect x="160" y="310" width="86" height="170" rx="14" fill="url(#hm-n-bar)" />
          <rect x="272" y="240" width="86" height="240" rx="14" fill="#009bf9" />
          <rect x="384" y="180" width="86" height="300" rx="14" fill="#0062f5" />
          <rect x="496" y="110" width="86" height="370" rx="14" fill="#2ab625" />
          <rect x="608" y="150" width="86" height="330" rx="14" fill="#fd7303" />
          <path d="M170 290 L310 210 L430 150 L540 84" fill="none" stroke="#f92514" strokeWidth="12" strokeLinecap="round" />
          <circle cx="540" cy="84" r="20" fill="#f92514" />
        </g>
        <g>
          <circle cx="160" cy="150" r="74" fill="url(#hm-n-glass)" />
          <circle cx="140" cy="128" r="20" fill="#f8f6ed" opacity="0.75" />
          <circle cx="330" cy="96" r="44" fill="#fdc503" />
          <circle cx="680" cy="88" r="58" fill="#f92514" opacity="0.92" />
        </g>
        <rect x="40" y="470" width="160" height="14" fill="#111111" />
        <rect x="220" y="470" width="90" height="14" fill="#737373" />
      </svg>
    );
  }
  return (
    <svg className="hm-work-art" viewBox="0 0 800 520" role="presentation" focusable="false" aria-hidden="true">
      <defs>
        <linearGradient id="hm-k-car" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fd7303" />
          <stop offset="1" stopColor="#f92514" />
        </linearGradient>
        <linearGradient id="hm-k-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#111111" />
          <stop offset="1" stopColor="#0062f5" />
        </linearGradient>
      </defs>
      <rect width="800" height="520" fill="url(#hm-k-sky)" />
      <g fill="#f8f6ed" opacity="0.14">
        <rect x="40" y="40" width="120" height="320" />
        <rect x="180" y="90" width="90" height="270" />
        <rect x="560" y="30" width="150" height="330" />
        <rect x="730" y="110" width="50" height="250" />
      </g>
      <g fill="#009bf9" opacity="0.55">
        <rect x="60" y="90" width="18" height="18" />
        <rect x="100" y="90" width="18" height="18" />
        <rect x="60" y="130" width="18" height="18" />
        <rect x="600" y="80" width="24" height="24" />
        <rect x="650" y="130" width="24" height="24" />
      </g>
      <rect x="0" y="360" width="800" height="160" fill="#202020" />
      <g stroke="#fdc503" strokeWidth="6" opacity="0.85">
        <path d="M20 430 H250" />
        <path d="M0 462 H180" stroke="#009bf9" />
        <path d="M430 410 H790" stroke="#fdc503" />
        <path d="M520 448 H800" stroke="#009bf9" />
      </g>
      <g transform="translate(210 240)">
        <path d="M20 140 L70 70 C 84 50, 108 40, 136 40 H 266 C 296 40, 320 52, 336 74 L 382 140 H 410 C 424 140, 436 152, 436 166 V 190 H 0 V 166 C 0 152, 8 140, 20 140 Z" fill="url(#hm-k-car)" />
        <path d="M104 74 C 112 62, 126 56, 142 56 H 242 C 262 56, 276 64, 288 78 L 318 118 H 74 Z" fill="#111111" />
        <path d="M170 56 H 242 C 256 56, 266 62, 274 72 L 292 100 H 170 Z" fill="#009bf9" />
        <circle cx="104" cy="192" r="36" fill="#111111" />
        <circle cx="104" cy="192" r="16" fill="#d0d0d0" />
        <circle cx="340" cy="192" r="36" fill="#111111" />
        <circle cx="340" cy="192" r="16" fill="#d0d0d0" />
        <rect x="392" y="140" width="34" height="12" fill="#fdc503" />
      </g>
      <g fill="#f8f6ed">
        <rect x="40" y="40" width="200" height="18" />
        <rect x="40" y="70" width="130" height="12" fill="#fdc503" />
      </g>
    </svg>
  );
}
