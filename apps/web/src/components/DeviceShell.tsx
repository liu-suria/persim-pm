import type { ReactNode } from 'react';
import {
  assertShellProfile,
  shellContentSize,
  type ShellProfile,
  type ViewportRenderMode,
} from '@persim/shared';

export interface DeviceShellProps {
  shell: ShellProfile;
  mode?: ViewportRenderMode;
  scale?: number;
  className?: string;
  children: ReactNode;
}

function bezelMetrics(shell: ShellProfile): {
  bezelPx: number;
  outerRadiusClass: string;
  innerRadiusClass: string;
  isPhone: boolean;
  isDesktop: boolean;
} {
  const isDesktop = shell.device === 'desktop' || (shell.safeTop === 0 && !shell.homeIndicator);
  if (isDesktop) {
    return {
      bezelPx: 1,
      outerRadiusClass: 'rounded-xl border border-[#dfe5e9]',
      innerRadiusClass: 'rounded-[11px]',
      isPhone: false,
      isDesktop: true,
    };
  }
  const isTablet = shell.device === 'ipad' || shell.width >= 700;
  if (isTablet) {
    return {
      bezelPx: 6,
      outerRadiusClass: 'rounded-[24px] border-[6px] border-[#242832]',
      innerRadiusClass: 'rounded-[18px]',
      isPhone: false,
      isDesktop: false,
    };
  }
  return {
    bezelPx: 8,
    outerRadiusClass: 'rounded-[44px] border-[8px] border-[#242832]',
    innerRadiusClass: 'rounded-[36px]',
    isPhone: true,
    isDesktop: false,
  };
}

export function DeviceStatusBar({
  shell,
  showDynamicIsland,
}: {
  shell: ShellProfile;
  showDynamicIsland: boolean;
}) {
  const isLight = shell.statusbar === 'light';
  const fgClass = isLight ? 'text-white' : 'text-[#111318]';
  const bgClass = isLight ? 'bg-[#111318]' : 'bg-white';

  return (
    <div
      data-persim-statusbar={shell.statusbar}
      className={`relative flex w-full shrink-0 select-none items-center justify-between px-6 ${bgClass} ${fgClass}`}
      style={{ height: shell.safeTop }}
    >
      <span className="text-[14px] font-semibold leading-none tracking-[-0.02em] tabular-nums">
        9:41
      </span>

      {showDynamicIsland && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-[10px] h-[23px] w-[92px] -translate-x-1/2 rounded-full bg-[#111318] ring-1 ring-white/10"
        />
      )}

      <div className="flex items-center gap-1.5" aria-hidden="true">
        <svg width="16" height="11" viewBox="0 0 17 12" fill="none">
          <rect x="0.5" y="8" width="2.8" height="3.5" rx="0.8" fill="currentColor" />
          <rect x="4.7" y="5.8" width="2.8" height="5.7" rx="0.8" fill="currentColor" />
          <rect x="8.9" y="3.4" width="2.8" height="8.1" rx="0.8" fill="currentColor" />
          <rect x="13.1" y="1" width="2.8" height="10.5" rx="0.8" fill="currentColor" />
        </svg>
        <svg width="15" height="11" viewBox="0 0 16 12" fill="none">
          <path d="M8 9.2a1.35 1.35 0 1 0 0 2.7 1.35 1.35 0 0 0 0-2.7Z" fill="currentColor" />
          <path d="M4.9 7.3a4.4 4.4 0 0 1 6.2 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <path d="M2.2 4.6a8.2 8.2 0 0 1 11.6 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        <svg width="23" height="11" viewBox="0 0 25 12" fill="none">
          <rect x="0.75" y="1" width="21" height="10" rx="2.6" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.2" />
          <rect x="2.4" y="2.6" width="17.7" height="6.8" rx="1.4" fill="currentColor" />
          <path d="M23.1 4.2c.65.25 1.1.95 1.1 1.8s-.45 1.55-1.1 1.8V4.2Z" fill="currentColor" fillOpacity="0.45" />
        </svg>
      </div>
    </div>
  );
}

export function WeChatCapsule({ shell }: { shell: ShellProfile }) {
  const isLight = shell.statusbar === 'light';
  const width = shell.capsuleInset > 0 ? shell.capsuleInset : 87;
  const height = shell.capsuleHeight > 0 ? shell.capsuleHeight : 30;
  const navBarCenterOffset = Math.max(4, Math.round((44 - height) / 2));

  return (
    <div
      data-persim-capsule="miniprogram"
      aria-hidden="true"
      className={`pointer-events-none absolute right-[10px] z-20 flex select-none items-center justify-evenly rounded-full border backdrop-blur-sm ${
        isLight
          ? 'border-white/25 bg-black/30 text-white'
          : 'border-black/10 bg-white/80 text-[#111318]'
      }`}
      style={{ top: shell.safeTop + navBarCenterOffset, width, height }}
    >
      {/* 3-dot more menu icon */}
      <svg width="18" height="10" viewBox="0 0 18 10" fill="none">
        <circle cx="3.5" cy="5" r="1.4" fill="currentColor" />
        <circle cx="9" cy="5" r="2" fill="currentColor" />
        <circle cx="14.5" cy="5" r="1.4" fill="currentColor" />
      </svg>
      <span
        className={`h-4 w-px ${isLight ? 'bg-white/25' : 'bg-black/15'}`}
      />
      {/* Concentric circle close icon */}
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="8" cy="8" r="2.3" fill="currentColor" />
      </svg>
    </div>
  );
}

export function HomeIndicator({ shell }: { shell: ShellProfile }) {
  const isLight = shell.statusbar === 'light';
  return (
    <div
      data-persim-home-indicator="true"
      aria-hidden="true"
      className={`flex w-full shrink-0 select-none items-end justify-center pb-[7px] ${
        isLight ? 'bg-[#111318]' : 'bg-white'
      }`}
      style={{ height: shell.safeBottom }}
    >
      <div
        className={`h-[4.5px] w-[128px] rounded-full ${
          isLight ? 'bg-white/85' : 'bg-[#111318]/80'
        }`}
      />
    </div>
  );
}

/**
 * External device shell for v2 atomic prototypes (§2.1).
 * Renders bezel, iOS Dynamic Island status bar, Home Indicator, and — STRICTLY
 * ONLY for `miniprogram` endpoints — the WeChat capsule overlay.
 */
export function DeviceShell({
  shell,
  mode = 'device',
  scale = 1,
  className = '',
  children,
}: DeviceShellProps) {
  // Enforce iron rule (§2.1): non-miniprogram endpoints must never enable capsule.
  assertShellProfile(shell.kind, shell);
  const showCapsule = shell.kind === 'miniprogram' && shell.capsule === true;

  if (mode === 'bare') {
    return (
      <div
        data-persim-device-shell={shell.kind}
        data-persim-shell-mode="bare"
        className={`relative h-full w-full overflow-hidden bg-white ${className}`}
      >
        {children}
      </div>
    );
  }

  const { bezelPx, outerRadiusClass, innerRadiusClass, isPhone, isDesktop } = bezelMetrics(shell);
  const content = shellContentSize(shell);
  const outerWidth = shell.width + bezelPx * 2;
  const outerHeight = shell.height + bezelPx * 2;
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const scaledW = Math.round(outerWidth * safeScale);
  const scaledH = Math.round(outerHeight * safeScale);
  const shadowClass =
    mode === 'thumbnail'
      ? 'shadow-xs'
      : 'shadow-[0_12px_28px_rgba(32,36,44,0.12)]';

  return (
    <div
      data-persim-device-shell={shell.kind}
      data-persim-shell-mode={mode}
      className={`relative shrink-0 overflow-hidden ${className}`}
      style={{ width: scaledW, height: scaledH }}
    >
      <div
        className={`box-border overflow-hidden bg-white ${outerRadiusClass} ${shadowClass}`}
        style={{
          width: outerWidth,
          height: outerHeight,
          transform: safeScale === 1 ? undefined : `scale(${safeScale})`,
          transformOrigin: 'top left',
        }}
      >
        <div
          className={`relative flex flex-col overflow-hidden bg-white ${innerRadiusClass}`}
          style={{ width: shell.width, height: shell.height }}
        >
          {shell.safeTop > 0 && (
            <DeviceStatusBar shell={shell} showDynamicIsland={isPhone && shell.safeTop >= 44} />
          )}

          <div
            data-persim-content-area="true"
            className="relative min-h-0 flex-1 overflow-hidden bg-white"
            style={{ width: content.width, height: content.height }}
          >
            {children}
          </div>

          {!isDesktop && showCapsule && <WeChatCapsule shell={shell} />}

          {shell.homeIndicator && shell.safeBottom > 0 && <HomeIndicator shell={shell} />}
        </div>
      </div>
    </div>
  );
}
