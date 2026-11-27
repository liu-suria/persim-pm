import { useId } from 'react';

/**
 * v2.7.14 original persimmon (柿子) artwork for the workbench login. Pure inline SVG, no
 * external images. Palette follows the brand persimmon tokens in index.css.
 */

/** Small brand mark: a persimmon on a warm tile (follows the 1.9.x workbench icon). */
export function PersimmonMark({ className = 'h-10 w-10' }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="16" fill="#fff3e8" />
      <path d="M14 30c-5 15 4 26 18 26s23-11 18-26c-3-10-12-12-18-7-6-5-15-3-18 7Z" fill="#e8642c" />
      <path d="M21 33c-2 4-2 8 0 11" fill="none" stroke="#ffc58f" strokeWidth="4" strokeLinecap="round" />
      <path d="M32 25c-4-8-12-10-17-8 2 6 9 9 17 8Zm0 0c4-8 12-10 17-8-2 6-9 9-17 8Z" fill="#3f7a52" />
      <path d="M32 24c-1-6 0-11 3-15" fill="none" stroke="#5a4632" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

function Fruit({ id, shadow = true }: { id: string; shadow?: boolean }) {
  return (
    <g>
      {shadow && <ellipse cx="160" cy="280" rx="96" ry="11" fill="#a8562a" opacity="0.14" />}
      {/* body */}
      <path
        d="M160 98C205 92 262 112 272 168C281 222 236 268 160 268C84 268 39 222 48 168C58 112 115 92 160 98Z"
        fill={`url(#${id}-body)`}
      />
      {/* soft lobe grooves */}
      <g fill="none" stroke="#9c3514" strokeOpacity="0.09" strokeWidth="2.5" strokeLinecap="round">
        <path d="M160 112C152 164 152 214 160 260" />
        <path d="M118 112C94 152 92 210 116 254" />
        <path d="M202 112C226 152 228 210 204 254" />
      </g>
      {/* glossy highlight */}
      <ellipse cx="108" cy="156" rx="26" ry="42" transform="rotate(-24 108 156)" fill={`url(#${id}-gloss)`} />
      <ellipse cx="96" cy="196" rx="6" ry="9" transform="rotate(-24 96 196)" fill="#fff" opacity="0.35" />
      {/* calyx */}
      <path d="M160 104C152 92 156 80 166 76C171 87 169 98 160 104Z" fill="#2d5c3c" />
      <path d="M160 104C140 87 111 89 96 104C115 117 142 117 160 104Z" fill="#3f7a52" />
      <path d="M160 104C180 87 209 89 224 104C205 117 178 117 160 104Z" fill="#3f7a52" />
      <path d="M160 104C145 112 137 129 141 142C156 135 165 121 160 104Z" fill="#4d8c5f" />
      <path d="M160 104C175 112 183 129 179 142C164 135 155 121 160 104Z" fill="#4d8c5f" />
      <circle cx="160" cy="104" r="7" fill="#2d5c3c" />
      {/* stem + leaf */}
      <path d="M160 100C158 85 162 71 173 60" fill="none" stroke="#5a4632" strokeWidth="6" strokeLinecap="round" />
      <path d="M173 61C191 39 223 34 242 43C228 64 197 72 173 61Z" fill="#5b9a62" />
      <path d="M178 60C198 52 218 47 236 45" fill="none" stroke="#3f7a52" strokeWidth="2" strokeLinecap="round" />
    </g>
  );
}

/** Hero illustration: a large persimmon with a small companion, orbit rings and sparkles. */
export function PersimmonHero({ className = '' }: { className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      viewBox="0 0 360 320"
      className={className}
      role="img"
      aria-label="一颗熟透的柿子"
      focusable="false"
    >
      <defs>
        <radialGradient id={`${id}-body`} cx="38%" cy="36%" r="72%">
          <stop offset="0" stopColor="#ffc27a" />
          <stop offset="0.32" stopColor="#f78b3b" />
          <stop offset="0.7" stopColor="#e5602a" />
          <stop offset="1" stopColor="#b9411d" />
        </radialGradient>
        <radialGradient id={`${id}-gloss`}>
          <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* orbit rings */}
      <g fill="none" stroke="#edbf9a">
        <circle cx="200" cy="170" r="150" strokeOpacity="0.45" />
        <circle cx="200" cy="170" r="118" strokeOpacity="0.3" strokeDasharray="3 7" />
      </g>

      {/* companion persimmon */}
      <g transform="translate(-6 196) scale(0.36)">
        <Fruit id={id} />
      </g>

      {/* main persimmon (floats gently unless reduced motion is requested) */}
      <g className="motion-safe:animate-[persimmon-float_7s_ease-in-out_infinite]">
        <g transform="translate(36 6)">
          <Fruit id={id} />
        </g>
      </g>

      {/* sparkles */}
      <g fill="#e8642c">
        <path d="M318 62l5 13 13 5-13 5-5 13-5-13-13-5 13-5Z" />
        <path d="M44 74l3 8 8 3-8 3-3 8-3-8-8-3 8-3Z" opacity="0.6" />
        <circle cx="330" cy="236" r="4" opacity="0.5" />
      </g>
    </svg>
  );
}
