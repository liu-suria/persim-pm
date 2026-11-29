import { useMemo, useState } from 'react';
import type { PageGraphEdge, PageGraphNode } from '../../lib/api';

/**
 * v2.15 link diagram for the page graph (formerly the 「跨端流转与检查」 tab): one lane per
 * endpoint, pages stacked in directory order, curved arrows for jumps and a red stub for dead links.
 * Selection is shared with the page graph's inspector; hover only highlights.
 */
export interface DiagramColumn {
  key: string;
  endpointName: string;
  nodes: PageGraphNode[];
}

const NODE_W = 190;
const NODE_H = 58;
const GAP_X = 64;
const GAP_Y = 18;
const PAD_X = 20;
const LANE_HEAD = 34;
const LANE_PAD_Y = 22;
const LANE_GAP = 16;
const ARC_ROOM = 26;

const BRAND = 'var(--color-brand)';
const DANGER = '#e11d48';
const WARN = '#f59e0b';

function needsAttention(node: PageGraphNode): boolean {
  return node.isOrphan || node.isDeadEnd || Boolean(node.isUnfiled);
}

function attentionLabel(node: PageGraphNode): string {
  if (node.isOrphan) return ' · 孤岛页';
  if (node.isDeadEnd) return ' · 死胡同';
  if (node.isUnfiled) return ' · 未归档';
  return '';
}

export function PageFlowDiagram({
  columns,
  edges,
  selectedNodeId,
  onSelectNode,
}: {
  columns: DiagramColumn[];
  edges: PageGraphEdge[];
  selectedNodeId: string | null;
  onSelectNode: (node: PageGraphNode) => void;
}) {
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  // One horizontal band per endpoint. Inside a band, pages sit in columns by how many jumps they are from an
  // entry page (a page nothing in the band links to), so arrows read left → right; jumps back arc above.
  const layout = useMemo(() => {
    const positions = new Map<string, { x: number; y: number }>();
    const lanes: Array<{ key: string; label: string; y: number; height: number }> = [];
    // Pre-index node -> column index & intra-column edges once in O(N + E) instead of O(C * E)
    const nodeColIdx = new Map<string, number>();
    columns.forEach((col, colIdx) => {
      for (const n of col.nodes) nodeColIdx.set(n.id, colIdx);
    });
    const edgesByCol = new Map<number, PageGraphEdge[]>();
    for (const e of edges) {
      if (!e.targetPageId || e.broken || e.sourcePageId === e.targetPageId) continue;
      const srcCol = nodeColIdx.get(e.sourcePageId);
      if (srcCol !== undefined && srcCol === nodeColIdx.get(e.targetPageId)) {
        const list = edgesByCol.get(srcCol);
        if (list) list.push(e);
        else edgesByCol.set(srcCol, [e]);
      }
    }

    let y = 8;
    let maxCols = 1;
    columns.forEach((col, colIdx) => {
      const next = new Map<string, string[]>();
      const hasIncoming = new Set<string>();
      for (const e of edgesByCol.get(colIdx) ?? []) {
        const adj = next.get(e.sourcePageId);
        if (adj) adj.push(e.targetPageId!);
        else next.set(e.sourcePageId, [e.targetPageId!]);
        hasIncoming.add(e.targetPageId!);
      }
      const depth = new Map<string, number>();
      const walk = (starts: string[]) => {
        const queue = starts.filter((id) => !depth.has(id));
        queue.forEach((id) => depth.set(id, 0));
        while (queue.length) {
          const id = queue.shift()!;
          for (const to of next.get(id) ?? []) {
            if (depth.has(to)) continue;
            depth.set(to, depth.get(id)! + 1);
            queue.push(to);
          }
        }
      };
      walk(col.nodes.filter((n) => !hasIncoming.has(n.id)).map((n) => n.id));
      // Pages only reachable inside a loop: start from the first one in directory order.
      for (const n of col.nodes) if (!depth.has(n.id)) walk([n.id]);

      const byDepth = new Map<number, string[]>();
      for (const n of col.nodes) {
        const d = depth.get(n.id) ?? 0;
        byDepth.set(d, [...(byDepth.get(d) ?? []), n.id]);
      }
      const rows = Math.max(1, ...Array.from(byDepth.values(), (list) => list.length));
      maxCols = Math.max(maxCols, byDepth.size ? Math.max(...byDepth.keys()) + 1 : 1);
      const top = y + LANE_HEAD + ARC_ROOM;
      byDepth.forEach((list, d) => {
        list.forEach((id, row) => {
          positions.set(id, { x: PAD_X + 14 + d * (NODE_W + GAP_X), y: top + row * (NODE_H + GAP_Y) });
        });
      });
      const height = LANE_HEAD + ARC_ROOM + rows * (NODE_H + GAP_Y) - GAP_Y + LANE_PAD_Y;
      lanes.push({ key: col.key, label: `${col.endpointName} (${col.nodes.length})`, y, height });
      y += height + LANE_GAP;
    });
    const width = Math.max(640, PAD_X * 2 + 28 + maxCols * NODE_W + (maxCols - 1) * GAP_X + 40);
    return { positions, lanes, width, height: Math.max(200, y) };
  }, [columns, edges]);

  // Only jumps between drawn pages; a target outside the current filter is left out (its source keeps the count).
  const drawnEdges = useMemo(
    () => edges.filter((e) => !e.broken && e.targetPageId && layout.positions.has(e.sourcePageId) && layout.positions.has(e.targetPageId)),
    [edges, layout]
  );
  // Dead links have no target to draw to: they show as a red badge on the page that holds them.
  const brokenBySource = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const e of edges) {
      if (e.broken) map.set(e.sourcePageId, [...(map.get(e.sourcePageId) ?? []), e.targetCode || '未知目标']);
    }
    return map;
  }, [edges]);

  const focusId = selectedNodeId || hoveredNodeId;
  const neighborIds = useMemo(() => {
    if (!focusId) return null;
    const ids = new Set<string>([focusId]);
    for (const e of drawnEdges) {
      if (e.sourcePageId === focusId && e.targetPageId) ids.add(e.targetPageId);
      if (e.targetPageId === focusId) ids.add(e.sourcePageId);
    }
    return ids;
  }, [focusId, drawnEdges]);

  return (
    <div className="rounded-2xl border border-line bg-white overflow-hidden">
      <div className="px-4 py-2.5 border-b border-line/80 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-stone-900">按产品端分行，从左到右是跳转顺序 · 点页面看详情</span>
        <div className="flex items-center gap-3 text-[11px] text-stone-500">
          <span className="inline-flex items-center gap-1">
            <span className="w-3 h-0.5 bg-brand inline-block" /> 跳转（虚线：返回或同级）
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" /> 有断链
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm border border-amber-400 bg-amber-50 inline-block" /> 孤岛页 / 死胡同 / 未归档
          </span>
        </div>
      </div>

      <div className="overflow-auto max-h-[72vh] p-4 bg-canvas/50">
        <svg
          width={layout.width}
          height={layout.height}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="ui-graph block mx-auto"
          role="img"
          aria-label="页面跳转连线图"
        >
          <defs>
            <marker id="pg-arrow-ok" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" style={{ fill: BRAND }} />
            </marker>
          </defs>

          {layout.lanes.map((lane) => (
            <g key={lane.key}>
              <rect x={PAD_X} y={lane.y} width={layout.width - PAD_X * 2} height={lane.height} rx={14} fill="var(--surface-card)" stroke="var(--border-warm)" strokeWidth={1} />
              <text x={PAD_X + 14} y={lane.y + 22} fontSize={12} fontWeight={700} fill="var(--ink-secondary)">
                {lane.label}
              </text>
            </g>
          ))}

          {drawnEdges.map((edge) => {
            const from = layout.positions.get(edge.sourcePageId)!;
            const connected = focusId != null && (edge.sourcePageId === focusId || edge.targetPageId === focusId);
            const opacity = focusId ? (connected ? 1 : 0.15) : 0.85;
            const strokeWidth = connected ? 2.6 : 1.75;
            const x1 = from.x + NODE_W;
            const y1 = from.y + NODE_H / 2;
            const to = layout.positions.get(edge.targetPageId!)!;
            const forward = to.x > from.x + 1;
            const d = forward
              ? (() => {
                  const x2 = to.x;
                  const y2 = to.y + NODE_H / 2;
                  const cx = (x1 + x2) / 2;
                  return `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
                })()
              : (() => {
                  // A jump back (or within one column) arcs over the top of both pages.
                  const sx = from.x + NODE_W / 2;
                  const tx = to.x + NODE_W / 2 + (Math.abs(to.x - from.x) < 1 ? 24 : 0);
                  const peak = Math.min(from.y, to.y) - ARC_ROOM + 4;
                  return `M ${sx} ${from.y} C ${sx} ${peak}, ${tx} ${peak}, ${tx} ${to.y}`;
                })();
            return (
              <path
                key={edge.id}
                d={d}
                fill="none"
                style={{ stroke: BRAND }}
                strokeWidth={strokeWidth}
                strokeDasharray={forward ? undefined : '6 4'}
                markerEnd="url(#pg-arrow-ok)"
                opacity={opacity}
              />
            );
          })}

          {columns.flatMap((col) =>
            col.nodes.map((node) => {
              const pos = layout.positions.get(node.id)!;
              const attention = needsAttention(node);
              const selected = selectedNodeId === node.id;
              const hovered = hoveredNodeId === node.id;
              const opacity = neighborIds ? (neighborIds.has(node.id) ? 1 : 0.4) : 1;
              const title = node.title.length > 15 ? `${node.title.slice(0, 15)}…` : node.title;
              return (
                <g
                  key={node.id}
                  className="cursor-pointer"
                  opacity={opacity}
                  tabIndex={0}
                  role="button"
                  aria-label={`${node.code} ${node.title}`}
                  aria-pressed={selected}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId((curr) => (curr === node.id ? null : curr))}
                  onClick={() => onSelectNode(node)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectNode(node);
                    }
                  }}
                >
                  <rect
                    x={pos.x}
                    y={pos.y}
                    width={NODE_W}
                    height={NODE_H}
                    rx={10}
                    fill={selected ? 'var(--brand-persimmon-soft)' : attention ? 'light-dark(#fffbeb, #403424)' : 'var(--surface-subtle)'}
                    style={{ stroke: selected || hovered ? BRAND : attention ? WARN : 'var(--border-warm)' }}
                    strokeWidth={selected || hovered ? 2.2 : 1.25}
                  />
                  <text x={pos.x + 12} y={pos.y + 24} fontSize={12} fontWeight={600} fill="var(--ink-primary)">
                    {title}
                  </text>
                  <text x={pos.x + 12} y={pos.y + 44} fontSize={10} fill={attention ? 'light-dark(#92400e, #f7c584)' : 'var(--ink-muted)'}>
                    {node.code || node.entryFile}
                    {attentionLabel(node)}
                  </text>
                  {brokenBySource.has(node.id) && (
                    <g>
                      <title>{`断链：${brokenBySource.get(node.id)!.join('、')}`}</title>
                      <circle cx={pos.x + NODE_W - 2} cy={pos.y + 2} r={9} fill={DANGER} />
                      <text x={pos.x + NODE_W - 2} y={pos.y + 6} fontSize={10} fontWeight={700} fill="#ffffff" textAnchor="middle">
                        {brokenBySource.get(node.id)!.length}
                      </text>
                    </g>
                  )}
                </g>
              );
            })
          )}
        </svg>
      </div>
    </div>
  );
}
