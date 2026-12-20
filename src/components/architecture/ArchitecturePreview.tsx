import { memo, useMemo } from 'react'
import type { ArchitectureGraph, ServiceNodeData, ZoneNodeData } from '@/types'
import { serviceById } from '@/data/awsServices'
import { bounds, nodeSize } from '@/utils/graph'
import { zoneStyles } from './nodes/zoneStyles'

/** معاينة ثابتة وخفيفة للتصميم (بدون React Flow) */
export const ArchitecturePreview = memo(function ArchitecturePreview({ graph, className, highlight = [] }: { graph: ArchitectureGraph; className?: string; highlight?: string[] }) {
  const { viewBox, zones, services, edges } = useMemo(() => {
    const visible = graph.nodes.filter((n) => n.type !== 'note')
    const b = bounds(visible)
    const pad = 40
    const byId = new Map(graph.nodes.map((n) => [n.id, n]))
    const center = (id: string) => {
      const n = byId.get(id)
      if (!n) return null
      const { w, h } = nodeSize(n)
      return { x: n.position.x + w / 2, y: n.position.y + h / 2 }
    }
    return {
      viewBox: `${b.x - pad} ${b.y - pad} ${Math.max(b.w + pad * 2, 400)} ${Math.max(b.h + pad * 2, 220)}`,
      zones: graph.nodes.filter((n) => n.type === 'zone'),
      services: graph.nodes.filter((n) => n.type === 'service'),
      edges: graph.edges.map((e) => ({ id: e.id, a: center(e.source), b: center(e.target) })).filter((e) => e.a && e.b) as { id: string; a: { x: number; y: number }; b: { x: number; y: number } }[],
    }
  }, [graph])

  if (services.length === 0) return <div className={className} />

  return (
    <svg viewBox={viewBox} className={className} preserveAspectRatio="xMidYMid meet" role="img" aria-hidden direction="ltr" style={{ direction: 'ltr' }}>
      <defs>
        <marker id="pv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" fill="#7C8CFF" />
        </marker>
      </defs>
      {zones.map((z) => {
        const { w, h } = nodeSize(z)
        const st = zoneStyles[(z.data as ZoneNodeData).kind]
        return <rect key={z.id} x={z.position.x} y={z.position.y} width={w} height={h} rx={18} fill={st.fill} stroke={st.stroke} strokeWidth={2} strokeDasharray={st.dashed ? '8 6' : undefined} />
      })}
      {edges.map((e) => {
        // اقطع الخط عند حدود العقدة تقريباً
        const dx = e.b.x - e.a.x
        const dy = e.b.y - e.a.y
        const len = Math.hypot(dx, dy) || 1
        const trimA = Math.min(len / 3, Math.abs(dx) > Math.abs(dy) ? 112 : 46)
        const trimB = Math.min(len / 3, Math.abs(dx) > Math.abs(dy) ? 116 : 50)
        return (
          <line
            key={e.id}
            x1={e.a.x + (dx / len) * trimA}
            y1={e.a.y + (dy / len) * trimA}
            x2={e.b.x - (dx / len) * trimB}
            y2={e.b.y - (dy / len) * trimB}
            stroke="#7C8CFF"
            strokeOpacity={0.6}
            strokeWidth={3}
            markerEnd="url(#pv-arrow)"
          />
        )
      })}
      {services.map((n) => {
        const data = n.data as ServiceNodeData
        const s = serviceById[data.serviceId]
        const { w, h } = nodeSize(n)
        const hl = highlight.includes(n.id)
        return (
          <g key={n.id}>
            <rect x={n.position.x} y={n.position.y} width={w} height={h} rx={16} fill="var(--color-card)" stroke={hl ? '#22C55E' : 'rgb(148 163 184 / 0.28)'} strokeWidth={hl ? 4 : 2} />
            {s && <image href={s.icon} className={s.category === 'general' ? 'icon-general' : undefined} x={n.position.x + w - 62} y={n.position.y + h / 2 - 24} width={48} height={48} />}
            <text x={n.position.x + w - 76} y={n.position.y + h / 2 + 8} textAnchor="end" fill="var(--color-fg)" fontSize={22} fontWeight={600} fontFamily="IBM Plex Sans Arabic, sans-serif">
              {(data.label && data.label.length < 14 ? data.label : s?.shortName) ?? data.serviceId}
            </text>
          </g>
        )
      })}
    </svg>
  )
})
