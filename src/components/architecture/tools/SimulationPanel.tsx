import { useEffect, useMemo, useRef, useState } from 'react'
import { useReactFlow } from '@xyflow/react'
import { AlertTriangle, ChevronsLeft, ChevronsRight, CornerDownLeft, Pause, Play, RotateCcw, Route, X } from 'lucide-react'
import { useArchitectureStore } from '@/store/architectureStore'
import { buildSimulation, type Simulation } from '@/services/requestSimulator'
import { cleanGraph, nodeDisplayName, serviceNodes } from '@/utils/graph'
import { IconButton } from '@/components/common/Button'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import type { SimOverlay } from '../canvas/CanvasContext'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const SPEEDS = { slow: 2600, normal: 1700, fast: 950 } as const
type Speed = keyof typeof SPEEDS

/** يدير حالة محاكاة الطلب ويعيد ما يُرسم على المخطط */
export function useRequestSimulation(active: boolean) {
  const nodes = useArchitectureStore((s) => s.nodes)
  const edges = useArchitectureStore((s) => s.edges)
  const [startId, setStartId] = useState<string | null>(null)
  const [index, setIndex] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<Speed>('normal')
  const [tick, setTick] = useState(0)

  // نبني المحاكاة من شكل التصميم فقط (بدون التحديد والقياسات)
  const shape = useMemo(() => (active ? JSON.stringify(cleanGraph({ nodes, edges })) : ''), [active, nodes, edges])
  const sim: Simulation | null = useMemo(() => {
    if (!shape) return null
    return buildSimulation(JSON.parse(shape), startId)
  }, [shape, startId])

  useEffect(() => {
    if (!active) {
      setIndex(-1)
      setPlaying(false)
      setStartId(null)
    }
  }, [active])

  // التقدم التلقائي أثناء التشغيل
  useEffect(() => {
    if (!playing || !sim) return
    if (index >= sim.steps.length - 1) {
      setPlaying(false)
      return
    }
    const h = window.setTimeout(
      () => {
        setIndex((i) => i + 1)
        setTick((k) => k + 1)
      },
      index < 0 ? 250 : SPEEDS[speed],
    )
    return () => window.clearTimeout(h)
  }, [playing, index, sim, speed])

  const go = (i: number) => {
    if (!sim) return
    setIndex(Math.max(-1, Math.min(sim.steps.length - 1, i)))
    setTick((k) => k + 1)
  }

  const overlay: SimOverlay | null = useMemo(() => {
    if (!active || !sim) return null
    const done = sim.steps.slice(0, Math.max(0, index + 1))
    const step = index >= 0 ? sim.steps[index] : null
    const visitedNodes = new Set<string>(sim.startIds)
    for (const s of done) {
      visitedNodes.add(s.from)
      visitedNodes.add(s.to)
    }
    return {
      activeEdge: step?.edgeId ?? null,
      activeNode: step ? step.to : (sim.startIds[0] ?? null),
      startNodes: new Set(sim.startIds),
      visitedNodes,
      visitedEdges: new Set(done.slice(0, -1).map((s) => s.edgeId)),
      stepMs: Math.round(SPEEDS[speed] * 0.75),
      tick,
    }
  }, [active, sim, index, speed, tick])

  return {
    sim,
    index,
    playing,
    speed,
    overlay,
    setSpeed,
    play: () => {
      if (!sim) return
      if (index >= sim.steps.length - 1) {
        setIndex(-1)
        setTick((k) => k + 1)
      }
      setPlaying(true)
    },
    pause: () => setPlaying(false),
    next: () => {
      setPlaying(false)
      go(index + 1)
    },
    prev: () => {
      setPlaying(false)
      go(index - 1)
    },
    restart: () => {
      setPlaying(false)
      go(-1)
    },
    startFrom: (id: string) => {
      setPlaying(false)
      setStartId(id)
      setIndex(-1)
      setTick((k) => k + 1)
    },
  }
}

export type RequestSimulation = ReturnType<typeof useRequestSimulation>

export function SimulationPanel({ s, onClose }: { s: RequestSimulation; onClose: () => void }) {
  const nodes = useArchitectureStore((st) => st.nodes)
  const { fitView } = useReactFlow()
  const [follow, setFollow] = useState(true)
  const lastFocus = useRef<string>('')
  const sim = s.sim
  const step = sim && s.index >= 0 ? sim.steps[s.index] : null
  const finished = Boolean(sim && sim.steps.length > 0 && s.index === sim.steps.length - 1 && !s.playing)
  const byId = useMemo(() => new Map(serviceNodes({ nodes, edges: [] }).map((n) => [n.id, n])), [nodes])
  const name = (id: string) => {
    const n = byId.get(id)
    return n ? nodeDisplayName(n) : ''
  }
  const sid = (id: string) => byId.get(id)?.data.serviceId ?? ''

  // الكاميرا تتبع الخطوة الحالية
  useEffect(() => {
    if (!follow || !step) return
    const key = `${step.from}>${step.to}`
    if (lastFocus.current === key) return
    lastFocus.current = key
    const narrow = window.innerWidth < 768
    fitView({
      nodes: [{ id: step.from }, { id: step.to }],
      padding: narrow ? { bottom: '58%', top: '6%', x: '8%' } : { bottom: '300px', top: '80px', x: '160px' },
      duration: 500,
      maxZoom: 1,
    })
  }, [follow, step, fitView])

  const startNames = sim ? sim.startIds.map(name).filter(Boolean).join(' و') : ''

  return (
    <div className="pointer-events-auto absolute inset-x-3 bottom-3 mx-auto max-w-[560px] rounded-2xl border border-aws/30 bg-panel/95 shadow-[0_20px_60px_-20px_rgb(0_0_0/0.8)] backdrop-blur" data-panel="simulation">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <span className="flex size-7 items-center justify-center rounded-lg bg-aws-soft">
          <Route className="size-4 text-aws" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">{t.tools.sim.title}</div>
          <div className="truncate text-[0.72rem] text-muted">{sim?.steps.length ? `${t.tools.sim.startsFrom(startNames)} · ${t.tools.sim.hint}` : t.tools.sim.hint}</div>
        </div>
        <IconButton label={t.tools.sim.close} onClick={onClose}>
          <X className="size-4" />
        </IconButton>
      </div>

      {!sim || sim.steps.length === 0 ? (
        <p className="px-4 py-5 text-center text-sm text-muted">{t.tools.sim.empty}</p>
      ) : (
        <>
          <div className="min-h-[112px] px-4 py-3" aria-live="polite">
            {step ? (
              <div>
                <div className="mb-2 flex items-center justify-between gap-2 text-[0.7rem] text-subtle">
                  <span>{t.tools.sim.step(s.index + 1, sim.steps.length)}</span>
                  {step.branch && (
                    <span className="inline-flex items-center gap-1 text-accent">
                      <CornerDownLeft className="size-3" />
                      {t.tools.sim.branch(step.fromName)}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <ServiceIcon serviceId={sid(step.from)} size={26} />
                  <span className="truncate text-[0.82rem] font-medium">{step.fromName}</span>
                  <span className="shrink-0 text-aws">←</span>
                  <ServiceIcon serviceId={sid(step.to)} size={26} />
                  <span className="truncate text-[0.82rem] font-semibold text-fg">{step.toName}</span>
                  {step.label && <span className="ms-auto shrink-0 rounded-full border border-aws/40 bg-aws-tint px-2 py-0.5 text-[0.66rem] text-aws-fg">{step.label}</span>}
                </div>
                <p className="mt-2 text-[0.8rem] leading-relaxed text-body">{step.text}</p>
                {step.role && (
                  <p className="mt-1 text-[0.74rem] text-muted">
                    <bdi>{step.toName}</bdi>: {step.role}
                  </p>
                )}
                {step.warning && (
                  <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-warning/10 px-2.5 py-1.5 text-[0.74rem] text-warning-fg">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                    <span>
                      {t.tools.sim.warning}: {step.warning}
                    </span>
                  </p>
                )}
                {finished && (
                  <div className="mt-2 rounded-lg border border-success/30 bg-success/10 px-2.5 py-1.5 text-[0.74rem] text-success-fg">
                    {t.tools.sim.done(s.overlay?.visitedNodes.size ?? 0)}
                    {sim.unreached.length > 0 && (
                      <div className="mt-1 text-warning-fg">
                        {t.tools.sim.unreached} {sim.unreached.map(name).join('، ')}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <p className="py-6 text-center text-sm text-muted">{t.tools.sim.ready}</p>
            )}
          </div>

          <div className="h-1 bg-tint/[0.05]">
            <div className="h-full bg-aws transition-[width] duration-300" style={{ width: `${((s.index + 1) / sim.steps.length) * 100}%` }} />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 px-3 py-2">
            <IconButton label={t.tools.sim.restart} onClick={s.restart} disabled={s.index < 0}>
              <RotateCcw className="size-4" />
            </IconButton>
            <IconButton label={t.tools.sim.prev} onClick={s.prev} disabled={s.index < 0}>
              <ChevronsRight className="size-4" />
            </IconButton>
            <button
              type="button"
              onClick={s.playing ? s.pause : s.play}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-aws px-4 text-[0.82rem] font-semibold text-[#151005] transition-colors hover:bg-[#ffad33]"
              data-sim-play
            >
              {s.playing ? <Pause className="size-4" /> : <Play className="size-4" />}
              {s.playing ? t.tools.sim.pause : t.tools.sim.play}
            </button>
            <IconButton label={t.tools.sim.next} onClick={s.next} disabled={s.index >= sim.steps.length - 1}>
              <ChevronsLeft className="size-4" />
            </IconButton>
            <div className="ms-auto flex items-center gap-1 text-[0.7rem]">
              <span className="text-subtle">{t.tools.sim.speed}</span>
              {(Object.keys(SPEEDS) as Speed[]).map((k) => (
                <button key={k} type="button" onClick={() => s.setSpeed(k)} className={cn('rounded-md px-1.5 py-0.5 transition-colors', s.speed === k ? 'bg-tint/10 text-fg' : 'text-muted hover:text-fg')}>
                  {t.tools.sim.speeds[k]}
                </button>
              ))}
            </div>
            <label className="flex w-full cursor-pointer items-center gap-1.5 px-1 pt-0.5 text-[0.7rem] text-muted">
              <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} className="accent-[#FF9900]" />
              {t.tools.sim.follow}
            </label>
          </div>
        </>
      )}
    </div>
  )
}
