import { useEffect, useState } from 'react';

/**
 * v2.7.13: renders a QR code as inline SVG (no innerHTML). The encoder is loaded on demand so
 * it stays out of the main bundle; it only runs when a QR code is actually shown.
 */
export function QrCode({ value, size = 168, label }: { value: string; size?: number; label: string }) {
  const [matrix, setMatrix] = useState<boolean[][] | null>(null);

  useEffect(() => {
    let alive = true;
    void import('uqr').then(({ encode }) => {
      if (alive) setMatrix(encode(value, { ecc: 'M', border: 2 }).data);
    });
    return () => {
      alive = false;
    };
  }, [value]);

  if (!matrix) {
    return <div className="animate-pulse rounded-lg bg-stone-100" style={{ width: size, height: size }} aria-hidden />;
  }
  const n = matrix.length;
  const d = matrix
    .flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : '')))
    .join('');
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${n} ${n}`}
      shapeRendering="crispEdges"
      className="ui-fade rounded-lg border border-line bg-white"
    >
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#1c1917" />
    </svg>
  );
}
