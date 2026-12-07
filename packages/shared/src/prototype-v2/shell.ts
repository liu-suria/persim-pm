import { endpointFormFactor, type EndpointKind } from '../endpoint-kinds.js';
import type { ShellProfile } from './contract.js';

/**
 * Default device shell parameters for an endpoint kind (§2.1).
 * Only `miniprogram` enables the WeChat-style top-right capsule.
 */
export function defaultShellProfile(kind: EndpointKind): ShellProfile {
  if (kind === 'miniprogram') {
    return {
      kind: 'miniprogram',
      device: 'iphone-15',
      width: 390,
      height: 844,
      safeTop: 46,
      safeBottom: 22,
      capsule: true,
      capsuleInset: 87,
      capsuleHeight: 30,
      statusbar: 'dark',
      homeIndicator: true,
    };
  }

  const form = endpointFormFactor(kind);
  if (form === 'desktop') {
    return {
      kind,
      device: 'desktop',
      width: 1440,
      height: 900,
      safeTop: 0,
      safeBottom: 0,
      capsule: false,
      capsuleInset: 0,
      capsuleHeight: 0,
      statusbar: 'dark',
      homeIndicator: false,
    };
  }

  if (form === 'tablet') {
    return {
      kind,
      device: 'ipad',
      width: 1024,
      height: 768,
      safeTop: 24,
      safeBottom: 20,
      capsule: false,
      capsuleInset: 0,
      capsuleHeight: 0,
      statusbar: 'dark',
      homeIndicator: true,
    };
  }

  // Phone form factor without capsule (mobile, h5, etc.)
  return {
    kind,
    device: 'iphone-15',
    width: 390,
    height: 844,
    safeTop: 46,
    safeBottom: 22,
    capsule: false,
    capsuleInset: 0,
    capsuleHeight: 0,
    statusbar: 'dark',
    homeIndicator: true,
  };
}

/**
 * Validates shell profile invariants (§2.1, §6.1).
 * Throws if a non-miniprogram endpoint enables the capsule or if geometry is invalid.
 */
export function assertShellProfile(kind: EndpointKind, profile: ShellProfile): void {
  if (kind !== 'miniprogram' && profile.capsule) {
    throw new Error(`capsule is only allowed on miniprogram endpoints (received kind="${kind}")`);
  }
  if (!Number.isFinite(profile.width) || profile.width <= 0) {
    throw new Error(`ShellProfile.width must be a positive number (received ${String(profile.width)})`);
  }
  if (!Number.isFinite(profile.height) || profile.height <= 0) {
    throw new Error(`ShellProfile.height must be a positive number (received ${String(profile.height)})`);
  }
  if (!Number.isFinite(profile.safeTop) || profile.safeTop < 0) {
    throw new Error(`ShellProfile.safeTop must be >= 0 (received ${String(profile.safeTop)})`);
  }
  if (!Number.isFinite(profile.safeBottom) || profile.safeBottom < 0) {
    throw new Error(`ShellProfile.safeBottom must be >= 0 (received ${String(profile.safeBottom)})`);
  }
  if (profile.safeTop + profile.safeBottom >= profile.height) {
    throw new Error(
      `ShellProfile safe areas (${profile.safeTop} + ${profile.safeBottom}) must be smaller than height (${profile.height})`,
    );
  }
  if (!Number.isFinite(profile.capsuleInset) || profile.capsuleInset < 0) {
    throw new Error(`ShellProfile.capsuleInset must be >= 0 (received ${String(profile.capsuleInset)})`);
  }
  if (!Number.isFinite(profile.capsuleHeight) || profile.capsuleHeight < 0) {
    throw new Error(`ShellProfile.capsuleHeight must be >= 0 (received ${String(profile.capsuleHeight)})`);
  }
  if (profile.statusbar !== 'light' && profile.statusbar !== 'dark') {
    throw new Error(`ShellProfile.statusbar must be "light" or "dark" (received "${String(profile.statusbar)}")`);
  }
}

/** Inner iframe viewport dimensions after subtracting top/bottom safe areas (§2.1). */
export function shellContentSize(profile: ShellProfile): { width: number; height: number } {
  return {
    width: profile.width,
    height: Math.max(0, profile.height - profile.safeTop - profile.safeBottom),
  };
}

/** CSS custom properties injected into the iframe document for shell avoidance (§2.1). */
export function shellCssVars(profile: ShellProfile): Record<string, string> {
  return {
    '--persim-capsule-inset': `${profile.capsule ? profile.capsuleInset : 0}px`,
    '--persim-capsule-height': `${profile.capsule ? profile.capsuleHeight : 0}px`,
    '--persim-safe-top': `${profile.safeTop}px`,
    '--persim-safe-bottom': `${profile.safeBottom}px`,
  };
}
