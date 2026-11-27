import { useMemo } from 'react';

interface WatermarkOverlayProps {
  text?: string | null;
}

export function WatermarkOverlay({ text }: WatermarkOverlayProps) {
  const cleanText = (text ?? '').trim();

  const backgroundImage = useMemo(() => {
    if (!cleanText) return null;
    const escaped = cleanText
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">
      <g transform="translate(160 100) rotate(-24)">
        <text x="0" y="0" text-anchor="middle" dominant-baseline="middle"
          fill="#1c1917" fill-opacity="0.065"
          font-family="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
          font-size="14" font-weight="600" letter-spacing="1.2">${escaped}</text>
      </g>
    </svg>`;

    return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
  }, [cleanText]);

  if (!backgroundImage) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-30 select-none"
      style={{
        backgroundImage,
        backgroundRepeat: 'repeat',
        backgroundPosition: '0 0',
      }}
    />
  );
}
