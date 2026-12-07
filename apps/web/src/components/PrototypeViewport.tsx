import { useMemo, type ReactEventHandler, type Ref } from 'react';
import {
  defaultShellProfile,
  shellContentSize,
  type EndpointKind,
  type PrototypeFormat,
  type ShellProfile,
  type ViewportRenderMode,
} from '@persim/shared';
import { DeviceShell } from './DeviceShell';
import { IsolatedPrototypeFrame } from './IsolatedPrototypeFrame';

export interface PrototypeViewportPage {
  id: string;
  endpointKind: EndpointKind;
  format: PrototypeFormat;
}

export interface PrototypeViewportProps {
  page: PrototypeViewportPage;
  shell?: ShellProfile;
  mode?: ViewportRenderMode;
  scale?: number;
  src?: string;
  srcDoc?: string;
  pageSource?: string;
  title: string;
  frameId?: string;
  viewKey?: string;
  className?: string;
  iframeClassName?: string;
  iframeRef?: Ref<HTMLIFrameElement>;
  sandbox?: string;
  interactive?: boolean;
  onLoad?: ReactEventHandler<HTMLIFrameElement>;
}

function appendViewParam(src: string | undefined, viewKey: string | undefined): string | undefined {
  if (!src || !viewKey) return src;
  const trimmed = viewKey.trim();
  if (!trimmed) return src;
  try {
    const isAbsolute = /^https?:\/\//i.test(src);
    const url = new URL(src, isAbsolute ? undefined : 'http://persim.local');
    if (!url.searchParams.has('view')) {
      url.searchParams.set('view', trimmed);
    }
    return isAbsolute ? url.toString() : `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return src;
  }
}

/**
 * Unified prototype iframe host (§2.1).
 * - `format === 'v1'`: passes straight through to `IsolatedPrototypeFrame` without
 *   outer device chrome so legacy v1 pages have zero visual regression.
 * - `format === 'v2'`: wraps a safe-area iframe (`height = deviceHeight - safeTop - safeBottom`)
 *   inside `DeviceShell` for `device` / `thumbnail` modes, or bare iframe for `bare`.
 */
export function PrototypeViewport({
  page,
  shell,
  mode = 'device',
  scale = 1,
  src,
  srcDoc,
  pageSource,
  title,
  frameId,
  viewKey,
  className = '',
  iframeClassName = '',
  iframeRef,
  sandbox,
  interactive = true,
  onLoad,
}: PrototypeViewportProps) {
  const resolvedShell = useMemo(
    () => shell ?? defaultShellProfile(page.endpointKind),
    [shell, page.endpointKind]
  );

  const effectiveSrc = useMemo(
    () => (page.format === 'v2' ? appendViewParam(src, viewKey) : src),
    [page.format, src, viewKey]
  );

  const nonInteractive = !interactive || mode === 'thumbnail';
  const baseFrameClass = `block h-full w-full border-0 bg-white ${
    nonInteractive ? 'pointer-events-none select-none' : ''
  } ${iframeClassName}`.trim();

  const renderFrame = (dimensions?: { width: number; height: number }) => {
    const sizeStyle = dimensions
      ? { width: dimensions.width, height: dimensions.height }
      : undefined;

    if (sandbox !== undefined) {
      return (
        <iframe
          ref={iframeRef}
          src={effectiveSrc}
          srcDoc={srcDoc}
          title={title}
          sandbox={sandbox}
          referrerPolicy="no-referrer"
          tabIndex={nonInteractive ? -1 : undefined}
          className={baseFrameClass}
          style={sizeStyle}
          data-prototype-frame={page.id}
          data-prototype-format={page.format}
          data-prototype-frame-id={frameId}
          data-prototype-view={viewKey}
          onLoad={onLoad}
        />
      );
    }

    return (
      <IsolatedPrototypeFrame
        ref={iframeRef}
        src={effectiveSrc}
        srcDoc={srcDoc}
        pageSource={pageSource}
        title={title}
        tabIndex={nonInteractive ? -1 : undefined}
        className={baseFrameClass}
        style={sizeStyle}
        data-prototype-format={page.format}
        data-prototype-frame-id={frameId}
        data-prototype-view={viewKey}
        onLoad={onLoad}
      />
    );
  };

  // Dual-track v1 passthrough: zero outer chrome, preserves legacy mobile-chrome behavior.
  if (page.format === 'v1') {
    return (
      <div
        data-persim-viewport="v1"
        data-persim-viewport-mode={mode}
        className={`relative h-full w-full overflow-hidden bg-white ${className}`.trim()}
      >
        {renderFrame()}
      </div>
    );
  }

  // v2 atomic prototype: iframe fills the safe content area inside DeviceShell.
  const contentSize = mode === 'bare' ? undefined : shellContentSize(resolvedShell);

  return (
    <DeviceShell shell={resolvedShell} mode={mode} scale={scale} className={className}>
      {renderFrame(contentSize)}
    </DeviceShell>
  );
}
