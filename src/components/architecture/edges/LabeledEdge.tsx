import { memo, useEffect, useRef } from 'react'
import { BaseEdge, EdgeLabelRenderer, getBezierPath, Position, useInternalNode, type EdgeProps, type InternalNode } from '@xyflow/react'
import type { ArchEdge } from '@/types'
import { useArchitectureStore } from '@/store/architectureStore'
import { getRelation } from '@/data/relations'
import { serviceById } from '@/data/awsServices'
import { useCanvas } from '../canvas/CanvasContext'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

/* حواف عائمة: تُحسب نقطة الاتصال من شكل العقدة، فتبقى الأسهم صحيحة مهما كان اتجاه التصميم */
function size(n: InternalNode) {
  return { w: n.measured.width ?? 216, h: n.measured.height ?? 84 }
}

function intersection(node: InternalNode, other: InternalNode) {
  const { w, h } = size(node)
  const o = size(other)
  const hw = w / 2
  const hh = h / 2
  const x2 = node.internals.positionAbsolute.x + hw
  const y2 = node.internals.positionAbsolute.y + hh
  const x1 = other.internals.positionAbsolute.x + o.w / 2
  const y1 = other.internals.positionAbsolute.y + o.h / 2
  const xx1 = (x1 - x2) / (2 * hw) - (y1 - y2) / (2 * hh)
  const yy1 = (x1 - x2) / (2 * hw) + (y1 - y2) / (2 * hh)
  const a = 1 / (Math.abs(xx1) + Math.abs(yy1) || 1)
  const xx3 = a * xx1
  const yy3 = a * yy1
  return { x: hw * (xx3 + yy3) + x2, y: hh * (-xx3 + yy3) + y2 }
}

function side(node: InternalNode, p: { x: number; y: number }): Position {
  const { w, h } = size(node)
  const nx = Math.round(node.internals.positionAbsolute.x)
  const ny = Math.round(node.internals.positionAbsolute.y)
  const px = Math.round(p.x)
  const py = Math.round(p.y)
  if (px <= nx + 1) return Position.Left
  if (px >= nx + w - 1) return Position.Right
  if (py <= ny + 1) return Position.Top
  if (py >= ny + h - 1) return Position.Bottom
  return Position.Top
}

export const LabeledEdge = memo(function LabeledEdge({ id, source, target, data, selected, markerEnd, style }: EdgeProps<ArchEdge>) {
  const s = useInternalNode(source)
  const tg = useInternalNode(target)
  const { readOnly, highlight, editingEdgeId, setEditingEdgeId, explain, sim, failure, load } = useCanvas()
  const updateLabel = useArchitectureStore((st) => st.updateEdgeLabel)
  const inputRef = useRef<HTMLInputElement>(null)
  const editing = editingEdgeId === id && !readOnly

  useEffect(() => {
    if (editing) inputRef.current?.focus()
  }, [editing])

  if (!s || !tg) return null
  const sp = intersection(s, tg)
  const tp = intersection(tg, s)
  const [path, lx, ly] = getBezierPath({
    sourceX: sp.x,
    sourceY: sp.y,
    sourcePosition: side(s, sp),
    targetX: tp.x,
    targetY: tp.y,
    targetPosition: side(tg, tp),
    curvature: 0.3,
  })
  const isNew = highlight.has(id) || data?.highlight
  const sid = (n: typeof s) => (n?.type === 'service' ? (n.data as { serviceId: string }).serviceId : '')
  const name = (n: typeof s) => serviceById[sid(n)]?.name ?? ''
  const relation = sid(s) && sid(tg) ? getRelation(sid(s), sid(tg), name(s), name(tg)) : null
  const simActive = sim?.activeEdge === id
  const simVisited = Boolean(sim?.visitedEdges.has(id))
  const broken = failure ? ['down', 'unreachable'].includes(failure.status.get(target) ?? '') || failure.status.get(source) === 'down' : false
  // في وضع الشرح (وللخطوة الحالية في المحاكاة) نعرض وصف العلاقة حتى لو لم يكتبه المستخدم
  const label = data?.label || ((explain || simActive) && relation?.known ? relation.label : '')
  // محاكاة الضغط: سماكة الخط حسب عدد الطلبات، ولونه حسب حالة الخدمة التي يصلها
  const flow = load ? (load.edges.get(id) ?? 0) : 0
  const flowWidth = load && flow > 0 ? 1.6 + 4.4 * (Math.log10(1 + flow) / Math.log10(1 + load.maxEdge)) : 0
  const flowStatus = load?.nodes.get(target)?.status
  const flowStroke = flowStatus === 'overloaded' ? 'rgb(244 63 94 / 0.9)' : flowStatus === 'hot' ? 'rgb(245 158 11 / 0.9)' : 'rgb(124 140 255 / 0.85)'
  const stroke = load ? (flow > 0 ? flowStroke : 'rgb(148 163 184 / 0.35)') : simActive ? '#FF9900' : simVisited ? 'rgb(255 153 0 / 0.6)' : broken ? 'rgb(239 68 68 / 0.75)' : selected ? '#FF9900' : isNew && readOnly ? '#22C55E' : 'rgb(124 140 255 / 0.7)'

  const commit = (value: string) => {
    if (value !== label) updateLabel(id, value.trim())
    setEditingEdgeId(null)
  }

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        className={cn('edge-path', load && flow > 0 && 'edge-flow')}
        interactionWidth={22}
        style={{
          ...style,
          strokeWidth: load ? flowWidth || 1.4 : simActive ? 2.8 : selected ? 2.4 : 1.8,
          stroke,
          strokeDasharray: load ? (flow > 0 ? '8 6' : '3 5') : broken ? '5 5' : isNew && readOnly ? '6 5' : undefined,
          opacity: (sim && !simActive && !simVisited) || (load && flow <= 0) ? 0.35 : 1,
          transition: 'stroke 200ms, opacity 200ms',
        }}
      />
      {simActive && (
        <circle key={sim!.tick} r={6} fill="#FF9900" style={{ filter: 'drop-shadow(0 0 6px rgb(255 153 0 / 0.9))' }} data-sim-dot>
          <animateMotion dur={`${sim!.stepMs}ms`} repeatCount="1" fill="freeze" path={path} />
        </circle>
      )}
      {(label || editing) && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan pointer-events-auto absolute"
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
            onDoubleClick={(e) => {
              e.stopPropagation()
              if (!readOnly) setEditingEdgeId(id)
            }}
          >
            {editing ? (
              <input
                ref={inputRef}
                dir="rtl"
                defaultValue={label}
                placeholder={t.builder.edgeLabelPlaceholder}
                className="h-7 w-44 rounded-lg border border-aws bg-panel px-2 text-center text-[0.72rem] text-fg outline-none"
                onBlur={(e) => commit(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (e.key === 'Enter') commit((e.target as HTMLInputElement).value)
                  if (e.key === 'Escape') setEditingEdgeId(null)
                }}
              />
            ) : (
              <div
                dir="rtl"
                title={relation ? relation.text + (relation.warning ? `\n⚠ ${relation.warning}` : '') : undefined}
                className={cn(
                  'max-w-[180px] truncate rounded-full border px-2.5 py-0.5 text-[0.68rem] leading-5 shadow-sm transition-opacity',
                  sim && !simActive && !simVisited && 'opacity-30',
                  simActive && '!border-aws !bg-aws-tint !text-aws-fg',
                  relation?.warning && !selected && '!border-warning/60 !text-warning-fg',
                  selected ? 'border-aws/60 bg-aws-tint text-aws-fg' : isNew && readOnly ? 'border-success/40 bg-success-tint text-success-fg' : 'border-[rgb(124_140_255/0.3)] bg-panel text-accent-fg',
                )}
              >
                {label}
              </div>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
})
