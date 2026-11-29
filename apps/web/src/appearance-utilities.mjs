import plugin from 'tailwindcss/plugin';

// Project accents and legacy review colours can be arbitrary. Keep their hue,
// alpha and Tailwind variant ordering, and choose lightness by the paint's role.
// Application-owned surface/ink tokens already resolve the scheme themselves.
const surfaces = 'min(max(l, .27), .53, calc(1.71 - 1.45 * l))';
const ink = 'clamp(.77, calc(1.03 - .33 * l), .96)';
const outlines = 'clamp(.36, calc(1.25 - .9 * l), .74)';

export default plugin(({ matchUtilities, theme }) => {
  const colors = Object.fromEntries(Object.entries(theme('colors')).flatMap(([family, shades]) =>
    typeof shades === 'string' ? [[family, shades]] :
      Object.entries(shades).map(([step, value]) => [`${family}-${step}`, value])
  ));

  const labelAccents = new Set(Object.entries(colors)
    .filter(([name]) => /^(?:amber|cyan|emerald|fuchsia|indigo|orange|red|rose|sky|teal|violet)-(?:500|600)$/.test(name))
    .map(([, value]) => value));
  labelAccents.add(colors.brand);
  labelAccents.add(colors['brand-ink']);

  function paint(property, lightness, value) {
    if (['currentColor', 'inherit', 'transparent'].includes(value) ||
        /var\(--(?:surface-|ink-|border-warm|brand-persimmon-)/.test(value)) return {};
    // White labels on solid buttons and artwork retain their specified white.
    if (property === 'color' && value === colors.white) return {};
    // Muted utility text still carries labels and instructions. The original
    // neutral 400 steps are only 2.6:1 against white.
    const muted = property === 'color' && [
      colors['stone-400'], colors['stone-500'], colors['slate-400'], colors['slate-500'],
      '#94a3b8', '#a8a29e', '#64748b',
    ].includes(value);
    let light = value;
    if (muted) light = 'var(--muted-label, #69645f)';
    if (property === 'color' && labelAccents.has(value)) light = `oklch(from ${value} min(l, .47) c h)`;
    return { [property]: `light-dark(${light}, oklch(from ${value} ${lightness} c h))` };
  }

  const roles = {
    bg: ['background-color', surfaces],
    from: ['--tw-gradient-from', surfaces],
    via: ['--tw-gradient-via', surfaces],
    to: ['--tw-gradient-to', surfaces],
    text: ['color', ink],
    border: ['border-color', outlines],
    ring: ['--tw-ring-color', outlines],
    outline: ['outline-color', outlines],
  };
  for (const [utility, [property, lightness]] of Object.entries(roles)) {
    matchUtilities({ [utility]: (value) => paint(property, lightness, value) }, { values: colors, type: 'color' });
  }
  matchUtilities({
    divide: (value) => ({ '& > :not(:last-child)': paint('border-color', outlines, value) }),
  }, { values: colors, type: 'color' });
});
