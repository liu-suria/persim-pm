/**
 * The kinds of product endpoint the workbench offers, and the one rule for which device form each is
 * built for. The API stores any short kind string, so the rule also reads the older free-form names
 * (web, pc, admin, console, portal as desktop; pad as tablet); everything else is a phone. Every screen, lint rule and starter kit that treats
 * an endpoint as a phone, a tablet or a desktop asks endpointFormFactor rather than listing kinds.
 */
export const ENDPOINT_KINDS = ['mobile', 'desktop', 'miniprogram', 'h5', 'tablet'] as const;

/** A stored endpoint kind; unknown strings from older rows are still accepted and treated as phones. */
export type EndpointKind = (typeof ENDPOINT_KINDS)[number] | (string & {});

const DESKTOP_ALIASES: ReadonlySet<string> = new Set(['desktop', 'web', 'pc', 'admin', 'console', 'portal']);

export type EndpointFormFactor = 'phone' | 'tablet' | 'desktop';

export function endpointFormFactor(kind: string | null | undefined): EndpointFormFactor {
  if (DESKTOP_ALIASES.has(kind ?? '')) return 'desktop';
  if (kind === 'tablet' || kind === 'pad') return 'tablet';
  return 'phone';
}

/** Which UI library family an endpoint's starter kit, component codes and package endpoints use. */
export type UiLibraryFamily = 'app' | 'admin';

export function uiLibraryFamily(kind: string | null | undefined): UiLibraryFamily {
  return endpointFormFactor(kind) === 'phone' ? 'app' : 'admin';
}
