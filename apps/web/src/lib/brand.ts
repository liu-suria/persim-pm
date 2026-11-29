import { ensureContrast, mixHex, readableOn } from '@persim/shared';

/** The project owns the swatch. Its initial or icon must remain visible on it. */
export function brandBadgeStyle(backgroundColor: string) {
  return { backgroundColor, color: readableOn(backgroundColor) };
}

export function reviewLoginPalette(brand: string) {
  const wash = mixHex('#ffffff', brand, 0.07);
  const ink = ensureContrast(brand, '#ffffff', 4.5);
  return {
    brand,
    ink,
    label: `light-dark(${ensureContrast(brand, wash, 4.5)}, color-mix(in oklab, ${brand} 36%, white))`,
    button: brand,
    onButton: readableOn(brand),
    wash: `light-dark(${wash}, color-mix(in oklab, ${brand} 9%, #231f20))`,
    tint: `light-dark(${mixHex('#ffffff', brand, 0.16)}, color-mix(in oklab, ${brand} 17%, #231f20))`,
    line: `light-dark(${mixHex('#ffffff', brand, 0.32)}, color-mix(in oklab, ${brand} 30%, #49423c))`,
    ring: `${brand}33`,
  };
}
