import { useEffect, useMemo, useRef, useState } from 'react'
import { useReactFlow } from '@xyflow/react'
import { AlertTriangle, CheckCircle2, ChevronDown, Gauge, Pause, Play, RotateCcw, TrendingUp, Wrench, X, XCircle } from 'lucide-react'
import type { ArchitectureGraph, ServiceNode } from '@/types'
import { useArchitectureStore } from '@/store/architectureStore'
import { toast } from '@/store/uiStore'
import { countUnits, simulateLoad, TICK_MIN, TICKS, USER_STEPS, RPS_PER_USER, type LoadFix, type LoadScenario, type NodeLoad } from '@/services/loadSimulator'
import { applyChanges, cleanGraph, nodeDisplayName, serviceNodes } from '@/utils/graph'
import { IconButton } from '@/components/common/Button'
import type { LoadOverlay } from '../canvas/CanvasContext'
import { LOAD_COLOR } from './loadColors'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const TICK_MS = 220
const fmt = (n: number) => Math.round(n).toLocaleString('en-US')
export const minuteLabel = (m: number) => `${Math.floor(m)}:${m % 1 ? '30' : '00'}`

/** يدير حالة محاكاة الضغط ويعيد ما يُرسم على المخطط */
export function useLoadSimulation(active: boolean) {
  const nodes = useArchitectureStore((s) => s.nodes)
  const edges = useArchitectureStore((s) => s.edges)
  const [usersStep, setUsersStep] = useState(5)
  const [scenario, setScenario] = useState<LoadScenario>('ramp')
  const [tick, setTick] = useState(0)
  const [playing, setPlaying] = useState(false)

  const shape = useMemo(() => (active ? JSON.stringify(cleanGraph({ nodes, edges })) : ''), [active, nodes, edges])
  const graph = useMemo<ArchitectureGraph | null>(() => (shape ? JSON.parse(shape) : null), [shape])
  const users = USER_STEPS[usersStep]
  const result = useMemo(() => (graph ? simulateLoad(graph, users, scenario) : null), [graph, users, scenario])

  // كل تغيير في المدخلات أو التصميم يعيد المحاكاة من البداية
  useEffect(() => {
    if (!active) {
      setPlaying(false)
      return
    }
    setTick(0)
    setPlaying(true)
  }, [active, result])

  useEffect(() => {
    if (!playing) return
    const h = window.setInterval(() => {
      setTick((x) => {
        if (x >= TICKS) {
          setPlaying(false)
          return x
        }
        return x + 1
      })
    }, TICK_MS)
    return () => window.clearInterval(h)
  }, [playing])

  const current = result?.ticks[Math.min(tick, (result?.ticks.length ?? 1) - 1)] ?? null
  const overlay: LoadOverlay | null = useMemo(() => {
    if (!active || !result || !current) return null
    return { nodes: current.nodes, edges: current.edges, maxEdge: Math.max(1, ...[...current.edges.values()]), onPath: new Set(result.onPath) }
  }, [active, result, current])

  return {
    graph,
    result,
    current,
    tick,
    usersStep,
    users,
    scenario,
    playing,
    overlay,
    setUsersStep,
    setScenario,
    setTick: (v: number) => {
      setPlaying(false)
      setTick(Math.max(0, Math.min(TICKS, v)))
    },
    play: () => {
      if (tick >= TICKS) setTick(0)
      setPlaying(true)
    },
    pause: () => setPlaying(false),
    restart: () => {
      setTick(0)
      setPlaying(true)
    },
  }
}

export type LoadSimulation = ReturnType<typeof useLoadSimulation>

/** منحنى الطلبات القادمة مقابل الناجحة عبر الوقت */
function Chart({ s }: { s: LoadSimulation }) {
  const ref = useRef<SVGSVGElement>(null)
  const ticks = s.result?.ticks ?? []
  if (!ticks.length) return null
  const W = 300
  const H = 84
  const max = Math.max(1, ...ticks.map((x) => x.offered)) * 1.08
  const x = (i: number) => (i / TICKS) * W
  const y = (v: number) => H - (v / max) * H
  const line = (k: 'offered' | 'succeeded') => ticks.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join(' ')
  const area = `${line('succeeded')} L${x(ticks.length - 1)},${H} L0,${H} Z`
  const gap = `${line('offered')} ${ticks
    .slice()
    .reverse()
    .map((p, j) => `L${x(ticks.length - 1 - j).toFixed(1)},${y(p.succeeded).toFixed(1)}`)
    .join(' ')} Z`
  const seek = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    // المحور الزمني من اليسار لليمين حتى مع الواجهة العربية، مثل أي رسم بياني زمني
    s.setTick(Math.round(((clientX - r.left) / r.width) * TICKS))
  }
  return (
    <div dir="ltr">
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="h-[84px] w-full cursor-crosshair touch-none overflow-visible"
        preserveAspectRatio="none"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          seek(e.clientX)
        }}
        onPointerMove={(e) => e.buttons === 1 && seek(e.clientX)}
        role="img"
        aria-label={`${t.tools.load.chartOffered} / ${t.tools.load.chartSucceeded}`}
        data-load-chart
      >
        <path d={area} className="fill-success/15" />
        <path d={gap} className="fill-danger/25" />
        <path d={line('succeeded')} className="fill-none stroke-success" strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
        <path d={line('offered')} className="fill-none stroke-muted" strokeWidth={1.2} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
        <line x1={x(s.tick)} x2={x(s.tick)} y1={0} y2={H} className="stroke-aws" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mt-1 flex items-center justify-between text-[0.64rem] text-subtle">
        <span className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <span className="h-0 w-3 border-t border-dashed border-muted" />
            {t.tools.load.chartOffered}
          </span>
          <span className="flex items-center gap-1">
            <span className="h-0.5 w-3 rounded bg-success" />
            {t.tools.load.chartSucceeded}
          </span>
        </span>
        <span dir="ltr" className="font-mono">
          0:00 → {minuteLabel(TICKS * TICK_MIN)}
        </span>
      </div>
    </div>
  )
}

function Stat({ label, value, unit, tone }: { label: string; value: string; unit?: string; tone?: string }) {
  return (
    <div className="rounded-xl bg-tint/[0.04] px-2.5 py-2">
      <div className="text-[0.64rem] text-subtle">{label}</div>
      <div className={cn('mt-0.5 font-mono text-[0.95rem] font-semibold tabular-nums', tone)} dir="ltr">
        {value}
        {unit && <span className="ms-0.5 font-sans text-[0.62rem] font-normal text-muted">{unit}</span>}
      </div>
    </div>
  )
}

function UtilBar({ n }: { n: NodeLoad }) {
  const pct = n.capacity === Infinity ? 0 : Math.min(100, n.util * 100)
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-tint/[0.08]">
      <div className={cn('h-full rounded-full transition-[width] duration-200', LOAD_COLOR[n.status].bar)} style={{ width: `${Math.max(pct, n.load > 0 ? 3 : 0)}%` }} />
    </div>
  )
}

export function LoadPanel({ s, onClose, docked = false }: { s: LoadSimulation; onClose: () => void; docked?: boolean }) {
  const replaceGraph = useArchitectureStore((st) => st.replaceGraph)
  const { fitView } = useReactFlow()
  const [showHow, setShowHow] = useState(false)
  const r = s.result
  const cur = s.current
  const services = s.graph ? serviceNodes(s.graph) : []
  const byId = new Map<string, ServiceNode>(services.map((n) => [n.id, n]))
  const name = (id: string | null) => {
    const n = id ? byId.get(id) : undefined
    return n ? nodeDisplayName(n) : ''
  }

  const apply = (fix: LoadFix) => {
    const st = useArchitectureStore.getState()
    replaceGraph(applyChanges({ nodes: st.nodes, edges: st.edges }, fix.changes).graph)
    toast(t.tools.load.fixApplied)
  }

  const headline = useMemo(() => {
    if (!r || r.empty) return null
    const hot = r.onPath.find((id) => (r.peak.get(id)?.util ?? 0) >= 0.9 && (byId.get(id)?.data.serviceId ?? '') !== 'users')
    if (r.worstSuccess >= 0.995) return { level: hot ? 'warn' : 'ok', text: hot ? t.tools.load.survivedHot(name(hot)) : t.tools.load.survived }
    const pct = `${Math.round(r.finalSuccess * 100)}%`
    if (r.finalSuccess >= 0.995) return { level: 'warn', text: t.tools.load.recovered(minuteLabel(r.firstFailure ?? 0), name(r.bottleneck)) }
    return { level: 'bad', text: t.tools.load.failing(minuteLabel(r.firstFailure ?? 0), name(r.bottleneck), pct) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r])

  const list = r ? [...r.onPath].sort((a, b) => (r.peak.get(b)?.util ?? 0) - (r.peak.get(a)?.util ?? 0)) : []
  const fixable = r?.fixes ?? []
  const visibleEvents = r ? r.events.filter((e) => e.minute <= (cur?.minute ?? 0)) : []

  return (
    <div
      className={cn(
        'flex flex-col overflow-hidden',
        docked
          ? 'h-full border-t-2 border-accent/60'
          : 'pointer-events-auto absolute inset-x-3 bottom-3 mx-auto max-h-[55%] max-w-[560px] rounded-2xl border border-accent/30 bg-panel/95 shadow-[0_20px_60px_-20px_rgb(0_0_0/0.8)] backdrop-blur',
      )}
      data-panel="load"
    >
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <span className="flex size-7 items-center justify-center rounded-lg bg-accent/15">
          <Gauge className="size-4 text-accent-fg" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">{t.tools.load.title}</div>
          <div className="text-[0.7rem] leading-snug text-muted">{t.tools.load.hint}</div>
        </div>
        <IconButton label={t.tools.load.close} onClick={onClose}>
          <X className="size-4" />
        </IconButton>
      </div>

      {!r || r.empty ? (
        <p className="px-4 py-6 text-center text-sm leading-relaxed text-muted">{t.tools.load.empty}</p>
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
          {/* المدخلات */}
          <section className="space-y-3">
            <div>
              <div className="mb-1 flex items-baseline justify-between gap-2">
                <label htmlFor="load-users" className="text-[0.72rem] font-semibold text-subtle">
                  {t.tools.load.users}
                </label>
                <span className="text-[0.8rem] font-semibold" data-load-users>
                  {t.tools.load.usersValue(fmt(s.users))}
                </span>
              </div>
              <input
                id="load-users"
                type="range"
                min={0}
                max={USER_STEPS.length - 1}
                step={1}
                value={s.usersStep}
                onChange={(e) => s.setUsersStep(Number(e.target.value))}
                className="w-full accent-[var(--color-aws)]"
                aria-valuetext={t.tools.load.usersValue(fmt(s.users))}
              />
              <div className="text-[0.66rem] text-muted">{t.tools.load.rpsValue(fmt(s.users * RPS_PER_USER))}</div>
            </div>
            <div>
              <div className="mb-1 text-[0.72rem] font-semibold text-subtle">{t.tools.load.scenario}</div>
              <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label={t.tools.load.scenario}>
                {(['ramp', 'spike', 'steady'] as LoadScenario[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={s.scenario === k}
                    title={t.tools.load.scenarioHint[k]}
                    onClick={() => s.setScenario(k)}
                    className={cn(
                      'rounded-lg border px-1.5 py-1.5 text-[0.72rem] transition-colors',
                      s.scenario === k ? 'border-accent/60 bg-accent/15 text-fg' : 'border-line text-muted hover:border-line-strong hover:text-fg',
                    )}
                    data-scenario={k}
                  >
                    {t.tools.load.scenarios[k]}
                  </button>
                ))}
              </div>
              <p className="mt-1 text-[0.66rem] leading-relaxed text-muted">{t.tools.load.scenarioHint[s.scenario]}</p>
            </div>
          </section>

          {/* التشغيل والمنحنى */}
          <section className="rounded-xl border border-line p-3">
            <div className="mb-2 flex items-center gap-2">
              <button
                type="button"
                onClick={s.playing ? s.pause : s.play}
                className="inline-flex items-center gap-1.5 rounded-lg bg-aws px-2.5 py-1 text-[0.74rem] font-semibold text-[#151005] hover:bg-[#ffad33]"
                data-load-play
              >
                {s.playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                {s.playing ? t.tools.load.pause : t.tools.load.play}
              </button>
              <IconButton label={t.tools.load.restart} onClick={s.restart}>
                <RotateCcw className="size-3.5" />
              </IconButton>
              <span className="ms-auto text-[0.74rem] text-muted" data-load-minute>
                {t.tools.load.minuteWord}{' '}
                <span className="font-mono tabular-nums" dir="ltr">
                  {minuteLabel(cur?.minute ?? 0)}
                </span>
              </span>
            </div>
            <Chart s={s} />
            <input type="range" min={0} max={TICKS} value={s.tick} onChange={(e) => s.setTick(Number(e.target.value))} className="mt-1 w-full accent-[var(--color-aws)]" aria-label={t.tools.load.timeline} dir="ltr" />
          </section>

          {/* الأرقام الحالية */}
          {cur && (
            <section className="grid grid-cols-3 gap-1.5" data-load-stats>
              <Stat label={t.tools.load.offered} value={fmt(cur.offered)} unit={t.tools.load.perSecond} />
              <Stat
                label={t.tools.load.success}
                value={`${(Math.floor(cur.success * 1000) / 10).toFixed(cur.success >= 0.995 ? 0 : 1)}%`}
                tone={cur.success >= 0.995 ? 'text-success-fg' : cur.success >= 0.9 ? 'text-warning-fg' : 'text-danger-fg'}
              />
              <Stat label={t.tools.load.latency} value={fmt(cur.latency)} unit={t.tools.load.ms} tone={cur.latency > 400 ? 'text-danger-fg' : cur.latency > 150 ? 'text-warning-fg' : undefined} />
              {cur.backlog >= 1 && (
                <div className="col-span-3">
                  <Stat label={t.tools.load.backlog} value={fmt(cur.backlog)} unit={t.tools.load.messages} tone="text-accent-fg" />
                </div>
              )}
            </section>
          )}

          {/* الخلاصة */}
          {headline && (
            <div
              className={cn(
                'flex items-start gap-1.5 rounded-xl border px-3 py-2.5 text-[0.78rem] leading-relaxed font-medium',
                headline.level === 'ok'
                  ? 'border-success/40 bg-success/10 text-success-fg'
                  : headline.level === 'warn'
                    ? 'border-warning/40 bg-warning/10 text-warning-fg'
                    : 'border-danger/45 bg-danger/12 text-danger-fg',
              )}
              data-load-headline={headline.level}
            >
              {headline.level === 'ok' ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
              ) : headline.level === 'warn' ? (
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              ) : (
                <XCircle className="mt-0.5 size-4 shrink-0" />
              )}
              <span>{headline.text}</span>
            </div>
          )}

          {/* الخدمات */}
          <section>
            <h4 className="mb-1.5 text-[0.72rem] font-semibold text-subtle">{t.tools.load.services}</h4>
            <ul className="space-y-1.5">
              {list.map((id) => {
                const n = cur?.nodes.get(id)
                if (!n) return null
                const scalable = n.maxUnits > 1 || n.units > 1
                return (
                  <li key={id}>
                    <button
                      type="button"
                      onClick={() => fitView({ nodes: [{ id }], padding: 1.6, duration: 350, maxZoom: 1 })}
                      className={cn('w-full rounded-lg px-2.5 py-1.5 text-start hover:bg-tint/[0.05]', id === r.bottleneck ? 'bg-danger/[0.07]' : 'bg-tint/[0.03]')}
                      data-load-node={n.status}
                    >
                      <div className="flex items-center gap-1.5 text-[0.76rem] font-medium">
                        <span className={cn('size-2 shrink-0 rounded-full', LOAD_COLOR[n.status].dot)} />
                        <span className="truncate">{name(id)}</span>
                        {id === r.bottleneck && <span className="shrink-0 rounded bg-danger/15 px-1 text-[0.6rem] text-danger-fg">{t.tools.load.bottleneck}</span>}
                        <span className={cn('ms-auto shrink-0 text-[0.66rem]', LOAD_COLOR[n.status].text)}>{t.tools.load.status[n.status]}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <div className="flex-1">
                          <UtilBar n={n} />
                        </div>
                        <span className="w-10 shrink-0 text-end font-mono text-[0.64rem] text-muted tabular-nums" dir="ltr">
                          {n.capacity === Infinity ? '—' : `${Math.round(n.util * 100)}%`}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between text-[0.64rem] text-muted">
                        <span dir="ltr" className="font-mono">
                          {fmt(n.load)} {t.tools.load.perSecond}
                        </span>
                        {scalable && (
                          <span className="flex items-center gap-1">
                            {n.pending > 0 && <TrendingUp className="size-3 text-accent-fg" />}
                            {n.unit} {t.tools.load.units(n.units, n.maxUnits)}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[0.68rem] leading-relaxed text-muted">{r.reasons.get(id)}</p>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>

          {/* Auto Scaling */}
          <section>
            <h4 className="mb-1.5 text-[0.72rem] font-semibold text-subtle">{t.tools.load.scaling}</h4>
            {r.events.length === 0 ? (
              <p className="text-[0.7rem] text-muted">{t.tools.load.noScaling}</p>
            ) : (
              <ul className="space-y-1" data-load-events>
                {visibleEvents.slice(-8).map((e, i) => (
                  <li key={i} className="flex items-start gap-1.5 text-[0.7rem] leading-relaxed">
                    <TrendingUp className="mt-0.5 size-3 shrink-0 text-accent-fg" />
                    <span>
                      {t.tools.load.scaleEvent(minuteLabel(e.minute), name(e.nodeId), countUnits(e.added, cur?.nodes.get(e.nodeId)?.unit ?? ''))}
                      {e.ready > e.minute && <span className="text-subtle"> · {t.tools.load.readyAt(minuteLabel(e.ready))}</span>}
                    </span>
                  </li>
                ))}
                {visibleEvents.length === 0 && <li className="text-[0.7rem] text-muted">…</li>}
              </ul>
            )}
          </section>

          {/* الاقتراحات */}
          {fixable.length > 0 && (
            <section>
              <h4 className="mb-1.5 text-[0.72rem] font-semibold text-subtle">{t.tools.load.fixes}</h4>
              <ul className="space-y-2">
                {fixable.map((x) => (
                  <li key={x.title} className="rounded-xl border border-line bg-tint/[0.02] p-2.5">
                    <div className="text-[0.78rem] font-semibold">{x.title}</div>
                    <p className="mt-0.5 text-[0.72rem] leading-relaxed text-muted">{x.text}</p>
                    {x.changes.length > 0 && (
                      <button type="button" onClick={() => apply(x)} className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-aws-soft px-2 py-1 text-[0.7rem] font-medium text-aws hover:bg-aws/20" data-load-fix>
                        <Wrench className="size-3" />
                        {t.tools.load.applyFix}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <button type="button" onClick={() => setShowHow(!showHow)} className="flex items-center gap-1 text-[0.72rem] font-medium text-muted hover:text-fg" aria-expanded={showHow}>
              <ChevronDown className={cn('size-3.5 transition-transform', showHow && 'rotate-180')} />
              {t.tools.load.howCalculated}
            </button>
            {showHow && (
              <ul className="mt-1.5 list-disc space-y-1 ps-4 text-[0.68rem] leading-relaxed text-muted">
                {t.tools.load.assumptions.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
