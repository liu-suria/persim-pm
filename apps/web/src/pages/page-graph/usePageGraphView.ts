import type { PageGraphResponse } from '@persim/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { saveTextFile } from '../../lib/download';
import { errorText } from '@persim/shared';

export type GraphSource = NonNullable<PageGraphResponse['view']>;
type ExportFormat = 'markdown' | 'json';

interface GraphQuery {
  source: GraphSource;
  endpointId: string;
  requirementId: string;
}

const initialQuery: GraphQuery = { source: 'live', endpointId: '', requirementId: '' };

interface GraphView {
  query: GraphQuery;
  shown: { query: GraphQuery; graph: PageGraphResponse } | null;
  loading: boolean;
  failure: { query: GraphQuery; message: string } | null;
}

function sameQuery(a: GraphQuery, b: GraphQuery) {
  return a.source === b.source && a.endpointId === b.endpointId && a.requirementId === b.requirementId;
}

function lostAccess(error: unknown): error is ApiError {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

/** A returned catalog belongs to the version the server actually served. */
function resolveQuery(query: GraphQuery, graph: PageGraphResponse): GraphQuery {
  const { versionEndpoints, versionRequirements } = graph;
  return {
    source: graph.view ?? 'live',
    endpointId: versionEndpoints && !versionEndpoints.some(ep => ep.id === query.endpointId) ? '' : query.endpointId,
    requirementId: versionRequirements && !versionRequirements.some(req => req.id === query.requirementId) ? '' : query.requirementId,
  };
}

export function usePageGraphView(projectId: string, slug: string, notify: (message: string, tone: 'success' | 'error') => void) {
  const [view, setView] = useState<GraphView>({ query: initialQuery, shown: null, loading: true, failure: null });
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const currentView = useRef(view);
  currentView.current = view;
  const graphRequest = useRef<AbortController | null>(null);
  const download = useRef<AbortController | null>(null);
  const mounted = useRef(false);

  const cancelDownload = useCallback(() => {
    download.current?.abort();
    download.current = null;
    setExporting(null);
  }, []);

  const load = useCallback(async (requested: GraphQuery, reason: 'read' | 'draft-write' | 'invalidated' = 'read') => {
    if (!mounted.current) return;
    graphRequest.current?.abort();
    if (reason !== 'draft-write') cancelDownload();
    const controller = new AbortController();
    graphRequest.current = controller;
    setView(prev => ({ query: requested, shown: reason === 'invalidated' ? null : prev.shown, loading: true, failure: null }));
    let query = requested;
    try {
      // Re-read only when a filter disappeared in the returned version. Each pass removes a filter.
      while (!controller.signal.aborted) {
        const graph = await api.getPageGraph(projectId, {
          endpointId: query.endpointId, requirementId: query.requirementId,
          published: query.source === 'published', signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const accepted = resolveQuery(query, graph);
        if (reason === 'draft-write' && !sameQuery(accepted, requested)) cancelDownload();
        if (accepted.endpointId === query.endpointId && accepted.requirementId === query.requirementId) {
          setView({ query: accepted, shown: { query: accepted, graph }, loading: false, failure: null });
          return;
        }
        query = accepted;
        setView({ query: accepted, shown: null, loading: true, failure: null });
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (lostAccess(error)) cancelDownload();
      const message = errorText(error, '加载页面关系网失败');
      setView(prev => {
        const shown = lostAccess(error) ? null : prev.shown;
        return { query: shown?.query ?? query, shown, loading: false, failure: { query, message } };
      });
    }
  }, [projectId, cancelDownload]);

  useEffect(() => {
    mounted.current = true;
    void load(initialQuery);
    return () => {
      mounted.current = false;
      graphRequest.current?.abort();
      download.current?.abort();
    };
  }, [load]);

  const graph = view.shown?.graph ?? null;
  const snapshotId = graph?.view === 'published' ? graph.publishedVersionId : null;
  const exportBlocked = view.loading || !graph || (graph.view === 'published' && !snapshotId);

  async function exportMenu(format: ExportFormat) {
    if (exportBlocked || download.current) return;
    const controller = new AbortController();
    download.current = controller;
    setExporting(format);
    try {
      const text = await api.fetchMenuBlueprint(projectId, format, snapshotId ?? null, controller.signal);
      if (controller.signal.aborted) return;
      const base = (slug || projectId) + '-menu-blueprint';
      saveTextFile(text, format === 'markdown' ? base + '.md' : base + '.json',
        format === 'markdown' ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8');
      notify(snapshotId ? `已导出 ${graph.publishedVersionLabel || '当前'} 发布版菜单路由` : '已导出草稿版菜单路由', 'success');
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 409) {
        notify(/撤回/.test(error.message)
          ? '已发布版本已撤回，这次没有导出。正在重新载入页面关系网，请确认后再导出'
          : '已发布版本有更新，这次没有导出。正在载入新版本，请确认后再导出', 'error');
        void load(view.query, 'invalidated');
      } else if (lostAccess(error)) {
        graphRequest.current?.abort();
        const message = error.message;
        setView({ query: view.query, shown: null, loading: false, failure: { query: view.query, message } });
      } else {
        notify(errorText(error, '导出菜单路由失败'), 'error');
      }
    } finally {
      if (download.current === controller && !controller.signal.aborted) {
        download.current = null;
        setExporting(null);
      }
    }
  }

  return {
    query: view.query, graph, loading: view.loading, failure: view.failure?.message,
    select: (patch: Partial<GraphQuery>) => {
      const next = { ...view.query, ...patch };
      if (!sameQuery(next, view.query)) {
        void load(next);
      }
    },
    canEdit: view.shown?.graph.view === 'live' && sameQuery(view.query, view.shown.query),
    refresh: () => load(view.query),
    refreshAfterDraftWrite: () => {
      // The write changed only the live graph. A pinned snapshot download can continue.
      const latest = currentView.current;
      if (latest.shown && latest.query.source === 'live') return load(latest.query, 'draft-write');
    },
    retry: () => load(view.failure?.query ?? view.query),
    exportBlocked, exportMenu, exporting,
  };
}
