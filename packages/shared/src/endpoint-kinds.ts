/**
 * The kinds of product endpoint the workbench offers, and the one rule for which device form each is
 * built for. New and changed endpoints must use one of ENDPOINT_KINDS (owner decision 2026-12-04);
 * rows stored earlier may hold older free-form names, so the rule also reads them (web, web_admin,
 * pc, admin, console, portal as desktop; pad as tablet); everything else is a phone. Every screen, lint rule and
 * starter kit that treats an endpoint as a phone, a tablet or a desktop asks endpointFormFactor rather
 * than listing kinds.
 */
export const ENDPOINT_KINDS = ['mobile', 'desktop', 'miniprogram', 'h5', 'tablet', 'car_hmi', 'pos', 'dashboard', 'iot_screen'] as const;

export type KnownEndpointKind = (typeof ENDPOINT_KINDS)[number];

/** A stored endpoint kind; rows from before the fixed list may hold other strings. */
export type EndpointKind = KnownEndpointKind | (string & {});

/** Whether a value is one of the kinds a new or changed endpoint may use. */
export function isEndpointKind(value: unknown): value is KnownEndpointKind {
  return typeof value === 'string' && (ENDPOINT_KINDS as readonly string[]).includes(value);
}

/** The API's answer to a kind outside ENDPOINT_KINDS. */
export function unknownEndpointKindError(kind: string): string {
  return `不支持的产品端类型：${kind.slice(0, 40)}。可选：${ENDPOINT_KINDS.join('、')}`;
}

const DESKTOP_ALIASES: ReadonlySet<string> = new Set(['desktop', 'dashboard', 'web', 'web_admin', 'pc', 'admin', 'console', 'portal']);
const TABLET_ALIASES: ReadonlySet<string> = new Set(['tablet', 'pad', 'car_hmi', 'pos', 'iot_screen']);

export type EndpointFormFactor = 'phone' | 'tablet' | 'desktop';

export function endpointFormFactor(kind: string | null | undefined): EndpointFormFactor {
  if (DESKTOP_ALIASES.has(kind ?? '')) return 'desktop';
  if (TABLET_ALIASES.has(kind ?? '')) return 'tablet';
  return 'phone';
}

/**
 * The kind a prototype page is gated and rendered as. A page bound to no endpoint is treated as a
 * desktop page everywhere (save gate and render shell alike), so both agree on its rules and frame.
 */
export function pageEndpointKind(kind: string | null | undefined): EndpointKind {
  const value = typeof kind === 'string' ? kind.trim() : '';
  return value || 'desktop';
}

/** Which UI library family an endpoint's starter kit, component codes and package endpoints use. */
export type UiLibraryFamily = 'app' | 'admin';

/**
 * A kind for a row being copied in from elsewhere (project bundles): a listed kind stays, anything
 * else becomes the listed kind of the same device form, so imports cannot add kinds outside the list.
 */
export function importedEndpointKind(raw: unknown): KnownEndpointKind {
  const kind = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!kind) return 'desktop';
  if (isEndpointKind(kind)) return kind;
  const form = endpointFormFactor(kind);
  return form === 'desktop' ? 'desktop' : form === 'tablet' ? 'tablet' : 'mobile';
}

export function uiLibraryFamily(kind: string | null | undefined): UiLibraryFamily {
  return endpointFormFactor(kind) === 'phone' ? 'app' : 'admin';
}
