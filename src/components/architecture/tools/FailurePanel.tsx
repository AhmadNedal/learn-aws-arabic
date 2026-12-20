import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Globe2, RotateCcw, ShieldAlert, Wrench, X, XCircle, Zap } from 'lucide-react'
import type { ArchNode, ZoneNode } from '@/types'
import { useArchitectureStore } from '@/store/architectureStore'
import { toast } from '@/store/uiStore'
import { FAILABLE_ZONES, simulateFailure, singlePointsOfFailure, type FailureFix, type NodeStatus } from '@/services/failureSimulator'
import { applyChanges, cleanGraph, nodeDisplayName, serviceNodes } from '@/utils/graph'
import { serviceById } from '@/data/awsServices'
import { IconButton } from '@/components/common/Button'
import type { FailureOverlay } from '../canvas/CanvasContext'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

/** يدير حالة محاكاة الأعطال ويعيد ما يُرسم على المخطط */
export function useFailureSimulation(active: boolean) {
  const nodes = useArchitectureStore((s) => s.nodes)
  const edges = useArchitectureStore((s) => s.edges)
  const [failedNodes, setFailedNodes] = useState<Set<string>>(new Set())
  const [failedZones, setFailedZones] = useState<Set<string>>(new Set())
  const [genericAz, setGenericAz] = useState(false)
  const [region, setRegion] = useState(false)

  useEffect(() => {
    if (!active) {
      setFailedNodes(new Set())
      setFailedZones(new Set())
      setGenericAz(false)
      setRegion(false)
    }
  }, [active])

  const shape = useMemo(() => (active ? JSON.stringify(cleanGraph({ nodes, edges })) : ''), [active, nodes, edges])
  const graph = useMemo(() => (shape ? JSON.parse(shape) : null), [shape])
  const zones = useMemo(() => (graph ? (graph.nodes as ArchNode[]).filter((n): n is ZoneNode => n.type === 'zone' && FAILABLE_ZONES.has(n.data.kind)) : []), [graph])
  const spof = useMemo(() => (graph ? singlePointsOfFailure(graph) : []), [graph])
  const result = useMemo(
    () =>
      graph
        ? simulateFailure(graph, {
            nodes: failedNodes,
            zones: failedZones,
            genericAz,
            region,
          })
        : null,
    [graph, failedNodes, failedZones, genericAz, region],
  )

  const overlay: FailureOverlay | null = useMemo(() => {
    if (!active || !result) return null
    return {
      status: result.status,
      reasons: result.reasons,
      failedNodes,
      failedZones,
      spof: new Set(spof),
      failableZones: new Set(zones.map((z) => z.id)),
    }
  }, [active, result, failedNodes, failedZones, spof, zones])

  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  }

  return {
    graph,
    result,
    spof,
    zones,
    failedNodes,
    failedZones,
    genericAz,
    region,
    overlay,
    toggleNode: (id: string) => {
      const n = (graph?.nodes as ArchNode[] | undefined)?.find((x) => x.id === id)
      if (!n || n.type !== 'service' || serviceById[n.data.serviceId]?.traits.includes('actor')) return
      setFailedNodes((s) => toggle(s, id))
    },
    toggleZone: (id: string) => {
      if (!zones.some((z) => z.id === id)) return
      setFailedZones((s) => toggle(s, id))
    },
    setGenericAz: (v: boolean) => {
      setGenericAz(v)
      if (v) setRegion(false)
    },
    setRegion: (v: boolean) => {
      setRegion(v)
      if (v) setGenericAz(false)
    },
    reset: () => {
      setFailedNodes(new Set())
      setFailedZones(new Set())
      setGenericAz(false)
      setRegion(false)
    },
  }
}

export type FailureSimulation = ReturnType<typeof useFailureSimulation>

const LEVEL_STYLE = {
  none: 'border-line bg-tint/[0.03] text-muted',
  survived: 'border-success/40 bg-success/10 text-success-fg',
  partial: 'border-warning/40 bg-warning/10 text-warning-fg',
  total: 'border-danger/45 bg-danger/12 text-danger-fg',
} as const

const STATUS_DOT: Record<NodeStatus, string> = {
  down: 'bg-danger',
  unreachable: 'bg-danger/60',
  affected: 'bg-warning',
  degraded: 'bg-success',
  ok: 'bg-tint/30',
}

export function FailurePanel({ f, onClose, docked = false }: { f: FailureSimulation; onClose: () => void; docked?: boolean }) {
  const replaceGraph = useArchitectureStore((s) => s.replaceGraph)
  const r = f.result
  const services = f.graph ? serviceNodes(f.graph) : []
  const byId = new Map(services.map((n) => [n.id, n]))
  const name = (id: string) => {
    const n = byId.get(id)
    return n ? nodeDisplayName(n) : ''
  }
  const anyFailure = f.failedNodes.size > 0 || f.failedZones.size > 0 || f.genericAz || f.region
  const affected = r ? services.filter((n) => r.status.get(n.id) !== 'ok' && !serviceById[n.data.serviceId]?.traits.includes('actor')) : []
  const order: NodeStatus[] = ['down', 'unreachable', 'affected', 'degraded']
  affected.sort((a, b) => order.indexOf(r!.status.get(a.id)!) - order.indexOf(r!.status.get(b.id)!))

  const apply = (fixes: FailureFix[]) => {
    const st = useArchitectureStore.getState()
    const changes = fixes.flatMap((x) => x.changes)
    if (!changes.length) return
    replaceGraph(applyChanges({ nodes: st.nodes, edges: st.edges }, changes).graph)
    toast(fixes.length > 1 ? t.tools.failure.fixesApplied(fixes.length) : t.tools.failure.fixApplied)
  }
  const fixable = r?.fixes.filter((x) => x.changes.length > 0) ?? []

  return (
    <div
      className={cn(
        'flex flex-col overflow-hidden',
        docked
          ? 'h-full border-t-2 border-danger/50'
          : 'pointer-events-auto absolute inset-x-3 bottom-3 mx-auto max-h-[50%] max-w-[560px] rounded-2xl border border-danger/30 bg-panel/95 shadow-[0_20px_60px_-20px_rgb(0_0_0/0.8)] backdrop-blur',
      )}
      data-panel="failure"
    >
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <span className="flex size-7 items-center justify-center rounded-lg bg-danger/15">
          <Zap className="size-4 text-danger-fg" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">{t.tools.failure.title}</div>
          <div className="text-[0.7rem] leading-snug text-muted">{t.tools.failure.hint}</div>
        </div>
        <IconButton label={t.tools.failure.close} onClick={onClose}>
          <X className="size-4" />
        </IconButton>
      </div>

      {services.filter((n) => !serviceById[n.data.serviceId]?.traits.includes('actor')).length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted">{t.tools.failure.empty}</p>
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
          {/* سيناريوهات */}
          <section>
            <h4 className="mb-2 text-[0.72rem] font-semibold text-subtle">{t.tools.failure.scenarios}</h4>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => f.setGenericAz(!f.genericAz)}
                title={t.tools.failure.azOutageHint}
                aria-pressed={f.genericAz}
                className={cn(
                  'rounded-xl border px-2.5 py-2 text-start text-[0.76rem] transition-colors',
                  f.genericAz ? 'border-danger/60 bg-danger/15 text-fg' : 'border-line hover:border-line-strong hover:bg-tint/[0.03]',
                )}
              >
                <ShieldAlert className="mb-1 size-4 text-danger-fg" />
                {t.tools.failure.azOutage}
              </button>
              <button
                type="button"
                onClick={() => f.setRegion(!f.region)}
                title={t.tools.failure.regionOutageHint}
                aria-pressed={f.region}
                className={cn(
                  'rounded-xl border px-2.5 py-2 text-start text-[0.76rem] transition-colors',
                  f.region ? 'border-danger/60 bg-danger/15 text-fg' : 'border-line hover:border-line-strong hover:bg-tint/[0.03]',
                )}
              >
                <Globe2 className="mb-1 size-4 text-danger-fg" />
                {t.tools.failure.regionOutage}
              </button>
            </div>
            {f.zones.length > 0 && (
              <div className="mt-2">
                <div className="mb-1 text-[0.68rem] text-subtle">{t.tools.failure.zonesInDesign}</div>
                <div className="flex flex-wrap gap-1.5">
                  {f.zones.map((z) => (
                    <button
                      key={z.id}
                      type="button"
                      onClick={() => f.toggleZone(z.id)}
                      aria-pressed={f.failedZones.has(z.id)}
                      className={cn('rounded-full border px-2.5 py-0.5 text-[0.7rem] transition-colors', f.failedZones.has(z.id) ? 'border-danger/60 bg-danger/15 text-danger-fg' : 'border-line text-muted hover:text-fg')}
                    >
                      {z.data.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {anyFailure && (
              <button type="button" onClick={f.reset} className="mt-2 inline-flex items-center gap-1 text-[0.72rem] text-muted hover:text-fg">
                <RotateCcw className="size-3" />
                {t.tools.failure.reset}
              </button>
            )}
          </section>

          {/* نقاط الفشل الوحيدة */}
          {!anyFailure && (
            <section>
              <h4 className="mb-1.5 text-[0.72rem] font-semibold text-subtle">{t.tools.failure.spof}</h4>
              {f.spof.length ? (
                <>
                  <p className="mb-2 text-[0.74rem] text-muted">{t.tools.failure.spofHint}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {f.spof.map((id) => (
                      <button key={id} type="button" onClick={() => f.toggleNode(id)} className="rounded-full border border-warning/40 bg-warning/10 px-2.5 py-0.5 text-[0.7rem] text-warning-fg hover:bg-warning/20">
                        {name(id)}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="flex items-start gap-1.5 text-[0.74rem] text-success-fg">
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
                  {t.tools.failure.noSpof}
                </p>
              )}
            </section>
          )}

          {/* النتيجة */}
          {r && anyFailure && (
            <section data-failure-level={r.level}>
              <div className={cn('rounded-xl border px-3 py-2.5 text-[0.8rem] font-medium leading-relaxed', LEVEL_STYLE[r.level])}>
                <div className="flex items-start gap-1.5">
                  {r.level === 'survived' ? (
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                  ) : r.level === 'total' ? (
                    <XCircle className="mt-0.5 size-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  )}
                  <span>{r.headline}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5 text-[0.68rem] font-normal">
                  {order.map((k) =>
                    r.counts[k] ? (
                      <span key={k} className="inline-flex items-center gap-1 rounded-full bg-tint/[0.08] px-2 py-0.5">
                        <span className={cn('size-1.5 rounded-full', STATUS_DOT[k])} />
                        {t.tools.failure.status[k]}: {r.counts[k]}
                      </span>
                    ) : null,
                  )}
                </div>
              </div>

              {affected.length > 0 && (
                <div className="mt-3">
                  <h4 className="mb-1.5 text-[0.72rem] font-semibold text-subtle">{t.tools.failure.details}</h4>
                  <ul className="space-y-1.5">
                    {affected.map((n) => {
                      const st = r.status.get(n.id)!
                      return (
                        <li key={n.id} className="rounded-lg bg-tint/[0.03] px-2.5 py-1.5">
                          <div className="flex items-center gap-1.5 text-[0.76rem] font-medium">
                            <span className={cn('size-2 shrink-0 rounded-full', STATUS_DOT[st])} />
                            <span className="truncate">{nodeDisplayName(n)}</span>
                            <span className="ms-auto shrink-0 text-[0.66rem] text-muted">{t.tools.failure.status[st]}</span>
                          </div>
                          <p className="mt-0.5 text-[0.7rem] leading-relaxed text-muted">{r.reasons.get(n.id)}</p>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )}

              {r.fixes.length > 0 && (
                <div className="mt-3">
                  <div className="mb-1.5 flex items-center justify-between">
                    <h4 className="text-[0.72rem] font-semibold text-subtle">{t.tools.failure.fixes}</h4>
                    {fixable.length > 1 && (
                      <button type="button" onClick={() => apply(fixable)} className="text-[0.7rem] font-medium text-aws hover:underline">
                        {t.tools.failure.applyAll}
                      </button>
                    )}
                  </div>
                  <ul className="space-y-2">
                    {r.fixes.map((x) => (
                      <li key={x.nodeId + x.title} className="rounded-xl border border-line bg-tint/[0.02] p-2.5">
                        <div className="text-[0.78rem] font-semibold">{x.title}</div>
                        <p className="mt-0.5 text-[0.72rem] leading-relaxed text-muted">{x.text}</p>
                        {x.changes.length > 0 && (
                          <button
                            type="button"
                            onClick={() => apply([x])}
                            className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-aws-soft px-2 py-1 text-[0.7rem] font-medium text-aws hover:bg-aws/20"
                            data-apply-fix
                          >
                            <Wrench className="size-3" />
                            {t.tools.failure.applyFix}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  )
}
