import { memo } from 'react'
import { NodeResizer, type NodeProps } from '@xyflow/react'
import type { ZoneNode as ZoneNodeType } from '@/types'
import { useArchitectureStore } from '@/store/architectureStore'
import { useCanvas } from '../canvas/CanvasContext'
import { zoneStyles } from './zoneStyles'
import { t } from '@/localization'

export const ZoneNode = memo(function ZoneNode({ id, data, selected }: NodeProps<ZoneNodeType>) {
  const { readOnly, failure } = useCanvas()
  const takeSnapshot = useArchitectureStore((s) => s.takeSnapshot)
  const st = zoneStyles[data.kind]
  const failed = Boolean(failure?.failedZones.has(id))
  const failable = Boolean(failure?.failableZones.has(id))
  return (
    <div
      className="relative size-full rounded-[18px] transition-[background,border-color] duration-200"
      title={failable ? t.tools.failure.hint : undefined}
      data-zone-failed={failed || undefined}
      style={{
        border: `${selected || failed ? 2 : 1.5}px ${st.dashed && !failed ? 'dashed' : 'solid'} ${failed ? '#ef4444' : selected ? '#FF9900' : st.stroke}`,
        background: failed ? 'rgb(239 68 68 / 0.1)' : st.fill,
        cursor: failable ? 'pointer' : undefined,
      }}
    >
      {!readOnly && <NodeResizer isVisible={selected} minWidth={180} minHeight={120} onResizeStart={() => takeSnapshot()} />}
      <div dir="rtl" className="zone-handle absolute -top-px right-4 flex -translate-y-1/2 cursor-grab items-center gap-1.5 rounded-lg border bg-panel px-2 py-0.5 active:cursor-grabbing" style={{ borderColor: st.stroke }}>
        {st.icon && <img src={st.icon} alt="" className="size-4 rounded-[3px]" draggable={false} />}
        <span className="text-[0.72rem] leading-5 font-medium whitespace-nowrap" style={{ color: st.text }}>
          {data.label}
        </span>
        {failed && <span className="rounded bg-danger/25 px-1 text-[0.62rem] leading-4 font-semibold text-danger-fg">{t.tools.failure.failedBadge}</span>}
      </div>
    </div>
  )
})
