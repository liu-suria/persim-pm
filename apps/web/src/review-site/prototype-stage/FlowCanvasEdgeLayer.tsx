import type { FlowEdgeType } from '@persim/shared';
import { EDGE_STYLE_META } from './flow-dag-layout';
import type { computeEdgeGeometries } from './flow-edge-routing';
import type { computePortalLayout } from './flow-portal-layout';
import { edgeLabelText } from './flow-canvas-cards';

type EdgeGeometry = ReturnType<typeof computeEdgeGeometries>[number];
type PortalBlock = ReturnType<typeof computePortalLayout>['blocks'][number];

/** Orthogonal edges, their arrow markers and the dashed connectors to cross-flow blocks, plus the edge pills. */
export function FlowCanvasEdgeLayer({ width, height, edgeGeometries, portalBlocks, selectedNodeId }: {
  width: number;
  height: number;
  edgeGeometries: EdgeGeometry[];
  portalBlocks: PortalBlock[];
  selectedNodeId: string | null;
}) {
  return (
    <>
      <svg width={width} height={height} className="pointer-events-none absolute inset-0 overflow-visible">
        <defs>
          {(Object.keys(EDGE_STYLE_META) as FlowEdgeType[]).map(type => {
            const style = EDGE_STYLE_META[type];
            return (
              <g key={type}>
                <marker
                  id={style.markerId}
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="6.5"
                  markerHeight="6.5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.4 L 8.8 5 L 0 8.6 z" fill={style.stroke} />
                </marker>
                <marker
                  id={style.activeMarkerId}
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.4 L 8.8 5 L 0 8.6 z" fill={style.activeStroke} />
                </marker>
              </g>
            );
          })}
        </defs>

        {edgeGeometries.map(({ edge, geom }) => {
          const style = EDGE_STYLE_META[edge.edgeType] ?? EDGE_STYLE_META.main;
          const isConnectedToSelection =
            Boolean(selectedNodeId) &&
            (edge.sourceNodeId === selectedNodeId || edge.targetNodeId === selectedNodeId);
          return (
            <path
              key={edge.id}
              d={geom.d}
              fill="none"
              stroke={isConnectedToSelection ? style.activeStroke : style.stroke}
              strokeWidth={isConnectedToSelection ? 2.2 : 1.75}
              strokeDasharray={style.dasharray}
              markerEnd={`url(#${isConnectedToSelection ? style.activeMarkerId : style.markerId})`}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        })}

        {/* Cross-Flow Portal Dashed Indigo Connectors */}
        {portalBlocks.map(pb => (
          <path
            key={`line:${pb.key}`}
            d={pb.pathD}
            fill="none"
            stroke="#6366f1"
            strokeWidth={1.85}
            strokeDasharray="6 4"
            markerEnd="url(#flow-arrow-loop)"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </svg>

      {/* Crisp White Condition / Trigger Pill Labels */}
      {edgeGeometries.map(({ edge, geom }) => {
        const style = EDGE_STYLE_META[edge.edgeType] ?? EDGE_STYLE_META.main;
        const labelText = edgeLabelText(edge);
        if (!labelText) return null;
        return (
          <div
            key={`lbl:${edge.id}`}
            className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2"
            style={{ left: geom.labelX, top: geom.labelY }}
          >
            <span
              className="inline-block max-w-[140px] truncate rounded-full border px-2 py-0.5 text-[10px] font-semibold shadow-2xs"
              style={{
                backgroundColor: style.pillBg,
                borderColor: style.pillBorder,
                color: style.pillText,
              }}
              title={labelText}
            >
              {labelText}
            </span>
          </div>
        );
      })}
    </>
  );
}
