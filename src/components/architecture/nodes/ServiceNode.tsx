import { memo } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import { AlertTriangle, ShieldCheck, TrendingUp, Unplug, XCircle } from 'lucide-react'
import type { ServiceNode as ServiceNodeType } from '@/types'
import { serviceById } from '@/data/awsServices'
import { categoryColor } from '@/data/categories'
import { useCanvas } from '../canvas/CanvasContext'
import { cn } from '@/utils/cn'
import { LOAD_COLOR } from '../tools/loadColors'
import { t } from '@/localization'

const SIDES = [
  { id: 'r', pos: Position.Right },
  { id: 'l', pos: Position.Left },
  { id: 't', pos: Position.Top },
  { id: 'b', pos: Position.Bottom },
] as const

const STATUS = {
  down: { card: '!border-danger bg-danger-tint', badge: 'bg-danger/20 text-danger-fg', Icon: XCircle },
  unreachable: { card: '!border-danger/60 border-dashed', badge: 'bg-danger/12 text-danger-fg', Icon: Unplug },
  affected: { card: '!border-warning', badge: 'bg-warning/15 text-warning-fg', Icon: AlertTriangle },
  degraded: { card: '!border-success', badge: 'bg-success/15 text-success-fg', Icon: ShieldCheck },
} as const

/** شارات صغيرة تعكس أهم الإعدادات */
function configBadges(serviceId: string, c: Record<string, unknown>): string[] {
  const out: string[] = []
  if (c.multiAz === true) out.push('Multi-AZ')
  if (c.autoScaling === true) out.push('Auto Scaling')
  if (serviceId === 'ec2' && Number(c.count) > 1) out.push(`×${c.count}`)
  if (serviceId === 'elb' && typeof c.type === 'string') out.push(String(c.type).toUpperCase())
  if (c.publiclyAccessible === true) out.push('Public')
  if (c.dlq === true) out.push('DLQ')
  return out.slice(0, 3)
}

export const ServiceNode = memo(function ServiceNode({ id, data, selected }: NodeProps<ServiceNodeType>) {
  const { readOnly, highlight, explain, sim, failure, load, flagged } = useCanvas()
  const s = serviceById[data.serviceId]
  if (!s) return null
  const isNew = highlight.has(id)
  const badges = configBadges(data.serviceId, data.config ?? {})
  const accent = categoryColor[s.category]
  const actor = s.traits.includes('actor')

  // محاكاة الطلب
  const simState = sim ? (sim.activeNode === id ? 'active' : sim.visitedNodes.has(id) ? 'visited' : sim.startNodes.has(id) ? 'start' : 'idle') : null
  // محاكاة الأعطال
  const fStatus = failure && !actor ? failure.status.get(id) : undefined
  const fReason = failure?.reasons.get(id)
  const isSpof = Boolean(failure?.spof.has(id))
  const statusMeta = fStatus && fStatus !== 'ok' ? STATUS[fStatus] : null
  // محاكاة الضغط
  const lState = load && !actor ? load.nodes.get(id) : undefined
  const offPath = Boolean(load && !actor && !load.onPath.has(id))
  const flag = flagged?.get(id)

  return (
    <div
      dir="rtl"
      className={cn(
        'group relative w-[216px] rounded-2xl border bg-card shadow-[var(--shadow-soft)] transition-[border-color,box-shadow] duration-150',
        selected ? 'border-aws shadow-[0_0_0_3px_rgb(255_153_0/0.18)]' : 'border-[rgb(148_163_184/0.2)] hover:border-[rgb(148_163_184/0.38)]',
        isNew && 'border-success shadow-[0_0_0_3px_rgb(34_197_94/0.2)]',
        (sim || failure) && 'cursor-pointer',
        simState === 'active' && '!border-aws shadow-[0_0_0_5px_rgb(255_153_0/0.22),0_0_34px_-4px_rgb(255_153_0/0.5)]',
        (simState === 'visited' || simState === 'start') && '!border-aws/55',
        simState === 'idle' && 'opacity-40',
        statusMeta?.card,
        offPath && 'opacity-40',
        lState?.status === 'overloaded' && '!border-danger shadow-[0_0_0_4px_rgb(244_63_94/0.18)]',
        lState?.status === 'hot' && '!border-warning',
        flag && '!border-warning shadow-[0_0_0_4px_rgb(245_158_11/0.25)]',
      )}
      title={fReason ?? flag}
      data-sim={simState ?? undefined}
      data-status={fStatus ?? undefined}
      data-load={lState?.status}
      data-flagged={flag ? 'true' : undefined}
    >
      {flag && <span className="pointer-events-none absolute -inset-[4px] animate-pulse rounded-[19px] border-2 border-warning/60" />}
      {simState === 'active' && <span className="pointer-events-none absolute -inset-[3px] animate-ping rounded-[18px] border-2 border-aws/40 [animation-duration:1.6s]" />}
      <span className="absolute inset-y-3 start-0 w-[3px] rounded-full" style={{ background: accent }} />
      <div className="flex items-center gap-3 px-3.5 py-3">
        <span
          className={cn('flex size-11 shrink-0 items-center justify-center overflow-hidden', s.category === 'general' || data.serviceId === 'natgateway' ? 'rounded-xl bg-tint/[0.06] p-1.5' : 'rounded-[10px]')}
        >
          <img src={s.icon} alt="" className={cn('size-full', s.category === 'general' && 'icon-general', fStatus === 'down' && 'opacity-50 grayscale')} draggable={false} />
        </span>
        <div className="min-w-0 flex-1">
          {data.label ? (
            <>
              <div className="truncate text-[0.82rem] leading-5 font-semibold text-fg">{data.label}</div>
              <div className="truncate text-[0.7rem] leading-4 text-muted">
                <bdi dir="ltr">{s.shortName}</bdi>
              </div>
            </>
          ) : (
            <>
              <div className="truncate text-[0.82rem] leading-5 font-semibold text-fg">
                <bdi dir="ltr">{s.name.length > 16 ? s.shortName : s.name}</bdi>
              </div>
              <div className="truncate text-[0.7rem] leading-4 text-muted">{s.role}</div>
            </>
          )}
        </div>
      </div>
      {explain && (
        <div className="border-t border-tint/[0.05] px-3.5 py-2 text-[0.68rem] leading-[1.6] text-accent-fg">
          {s.thirdParty && <span className="me-1 rounded bg-[#0EA5E9]/15 px-1 text-[0.6rem] text-sky-fg">{t.builder.thirdPartyBadge}</span>}
          {s.description}
        </div>
      )}
      {(badges.length > 0 || isNew || statusMeta || isSpof) && (
        <div className="flex flex-wrap gap-1 border-t border-tint/[0.05] px-3 py-1.5">
          {statusMeta && (
            <span className={cn('inline-flex items-center gap-1 rounded-md px-1.5 text-[0.64rem] leading-4 font-semibold', statusMeta.badge)}>
              <statusMeta.Icon className="size-3" />
              {t.tools.failure.status[fStatus!]}
            </span>
          )}
          {isSpof && !statusMeta && <span className="rounded-md bg-warning/15 px-1.5 text-[0.62rem] leading-4 font-medium text-warning">{t.tools.failure.spofBadge}</span>}
          {isNew && <span className="rounded-md bg-success/15 px-1.5 text-[0.62rem] leading-4 font-medium text-success">{t.analyzer.addedBadge}</span>}
          {badges.map((b) => (
            <span key={b} dir="ltr" className={cn('rounded-md px-1.5 text-[0.62rem] leading-4 font-medium', b === 'Public' ? 'bg-danger/15 text-danger' : 'bg-tint/[0.06] text-muted')}>
              {b}
            </span>
          ))}
        </div>
      )}
      {lState && !offPath && (
        <div className="border-t border-tint/[0.05] px-3 py-1.5" data-load-strip>
          <div className="flex items-center justify-between gap-2 text-[0.62rem] leading-4">
            <span className={cn('font-semibold', LOAD_COLOR[lState.status].text)}>{t.tools.load.status[lState.status]}</span>
            <span className="flex items-center gap-1 font-mono text-muted" dir="ltr">
              {lState.pending > 0 && <TrendingUp className="size-3 text-accent-fg" aria-label={t.tools.load.scalingBadge} />}
              {(lState.maxUnits > 1 || lState.units > 1) && <span>×{lState.units}</span>}
              {lState.capacity !== Infinity && <span>{Math.round(lState.util * 100)}%</span>}
            </span>
          </div>
          {lState.capacity !== Infinity && (
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-tint/[0.08]">
              <div className={cn('h-full rounded-full transition-[width] duration-200', LOAD_COLOR[lState.status].bar)} style={{ width: `${Math.min(100, Math.max(lState.util * 100, lState.load > 0 ? 3 : 0))}%` }} />
            </div>
          )}
          {lState.backlog >= 1 && (
            <div className="mt-0.5 text-[0.6rem] text-accent-fg">
              {t.tools.load.backlog}: <span dir="ltr">{Math.round(lState.backlog).toLocaleString('en-US')}</span>
            </div>
          )}
        </div>
      )}
      {SIDES.map((h) => (
        <Handle key={h.id} id={h.id} type="source" position={h.pos} isConnectable={!readOnly} className={readOnly ? '!opacity-0' : ''} />
      ))}
    </div>
  )
})
