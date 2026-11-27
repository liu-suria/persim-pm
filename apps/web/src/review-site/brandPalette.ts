type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function luminance([r, g, b]: Rgb): number {
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
const INK: Rgb = [28, 25, 23];

/** Palette derived from the project's brand colour, with AA text contrast guaranteed. */
export function reviewLoginPalette(brandColor: string) {
  const brand = hexToRgb(brandColor);
  // Brand colour darkened until it reads as text on the pale hero / white form (≥ 4.5:1).
  let ink = brand;
  for (let t = 0.1; contrast(ink, WHITE) < 4.5 && t <= 1; t += 0.1) ink = mix(brand, BLACK, t).map(Math.round) as Rgb;
  // Button: brand fill, label colour picked for contrast; very light brands get darkened.
  let button = brand;
  for (let t = 0.1; Math.max(contrast(button, WHITE), contrast(button, INK)) < 4.5 && t <= 1; t += 0.1) {
    button = mix(brand, BLACK, t).map(Math.round) as Rgb;
  }
  const onButton = contrast(button, WHITE) >= contrast(button, INK) ? '#ffffff' : '#1c1917';
  return {
    brand: brandColor,
    ink: rgbToHex(ink),
    button: rgbToHex(button),
    onButton,
    wash: rgbToHex(mix(WHITE, brand, 0.07)),
    tint: rgbToHex(mix(WHITE, brand, 0.16)),
    line: rgbToHex(mix(WHITE, brand, 0.32)),
    ring: `${brandColor}33`,
  };
}

