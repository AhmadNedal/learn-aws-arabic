import { useMemo, useState } from 'react'
import { CheckCircle2, ChevronDown, CircleDashed, CloudOff, Wrench } from 'lucide-react'
import { useArchitectureStore } from '@/store/architectureStore'
import { toast } from '@/store/uiStore'
import { DR_STRATEGIES, formatMinutes, formatRange, prepareStrategy, simulateDisaster, type DrEstimate, type DrStrategy } from '@/services/drSimulator'
import { estimateCost, formatUsd } from '@/services/costEstimator'
import { cleanGraph } from '@/utils/graph'
import { Modal } from '@/components/common/overlays'
import { Badge, EmptyState } from '@/components/common/ui'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const TARGETS = [15, 60, 240, 1440] as const
type Strat = Exclude<DrStrategy, 'none'>

function Metric({ label, hint, value, tone }: { label: string; hint: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl bg-tint/[0.04] px-3 py-2.5">
      <div className="text-[0.7rem] font-semibold text-subtle">{label}</div>
      <div className={cn('mt-0.5 text-[1.05rem] font-bold', tone)}>{value}</div>
      <div className="text-[0.66rem] text-muted">{hint}</div>
    </div>
  )
}

function Timeline({ e }: { e: DrEstimate }) {
  return (
    <ol className="relative space-y-3 ps-5 before:absolute before:inset-y-1 before:start-[7px] before:w-px before:bg-line-strong" data-dr-timeline>
      {e.timeline.map((x) => (
        <li key={x.minute + x.text} className="relative text-[0.8rem] leading-relaxed">
          <span className="absolute -start-5 top-1.5 size-3.5 rounded-full border-2 border-accent bg-panel-2" />
          <span className="me-2 rounded bg-accent/12 px-1.5 py-0.5 text-[0.68rem] font-semibold text-accent-fg">{x.minute === 0 ? 'لحظة الكارثة' : `بعد ${formatMinutes(x.minute)}`}</span>
          {x.text}
        </li>
      ))}
    </ol>
  )
}

export function DisasterModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nodes = useArchitectureStore((s) => s.nodes)
  const edges = useArchitectureStore((s) => s.edges)
  const replaceGraph = useArchitectureStore((s) => s.replaceGraph)
  const [target, setTarget] = useState<(typeof TARGETS)[number]>(60)
  const [view, setView] = useState<DrStrategy | null>(null)
  const [showHow, setShowHow] = useState(false)
  const graph = useMemo(() => cleanGraph({ nodes, edges }), [nodes, edges])
  const r = useMemo(() => (open ? simulateDisaster(graph) : null), [open, graph])
  const monthly = useMemo(() => (open ? estimateCost(graph).total : 0), [open, graph])
  const shown: DrStrategy = view ?? r?.current ?? 'none'
  const shownEstimate = r ? (shown === 'none' ? r.currentEstimate : r.estimates[shown]) : null

  const prepare = (s: Strat) => {
    const st = useArchitectureStore.getState()
    replaceGraph(prepareStrategy(cleanGraph({ nodes: st.nodes, edges: st.edges }), s))
    setView(s)
    toast(t.tools.dr.applied)
  }

  return (
    <Modal open={open} onClose={onClose} size="xl" title={t.tools.dr.title} description={t.tools.dr.subtitle}>
      {!r || r.empty ? (
        <EmptyState icon={<CloudOff className="size-5" />} title={t.tools.dr.empty} className="m-6" />
      ) : (
        <div className="space-y-5 p-5 sm:p-6" data-dr-current={r.current}>
          <section className="rounded-2xl border border-line bg-card p-4">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h3 className="font-semibold">{t.tools.dr.current}</h3>
              <Badge tone={r.current === 'none' ? 'danger' : r.current === 'backup' ? 'warning' : 'success'}>
                {t.tools.dr.strategies[r.current].ar} · <bdi dir="ltr">{t.tools.dr.strategies[r.current].en}</bdi>
              </Badge>
            </div>
            <p className="mb-3 text-sm text-muted">{r.current === 'none' ? t.tools.dr.noDr : t.tools.dr.currentIs(t.tools.dr.strategies[r.current].ar)}</p>
            <div className="grid grid-cols-2 gap-2">
              <Metric label={t.tools.dr.rto} hint={t.tools.dr.rtoHint} value={formatRange(r.currentEstimate.rto)} tone={r.currentEstimate.rto[1] > target ? 'text-danger-fg' : 'text-success-fg'} />
              <Metric label={t.tools.dr.rpo} hint={t.tools.dr.rpoHint} value={r.hasData ? formatRange(r.currentEstimate.rpo) : formatMinutes(0)} />
            </div>
            {r.currentEstimate.notes.map((n) => (
              <p key={n} className="mt-2 text-[0.74rem] text-warning-fg">
                {n}
              </p>
            ))}
          </section>

          <section>
            <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-semibold">{t.tools.dr.compare}</h3>
              <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={t.tools.dr.requiredRto}>
                <span className="text-[0.72rem] text-subtle">{t.tools.dr.requiredRto}:</span>
                {TARGETS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={target === m}
                    onClick={() => setTarget(m)}
                    className={cn('rounded-lg border px-2 py-0.5 text-[0.72rem]', target === m ? 'border-accent/60 bg-accent/15 text-fg' : 'border-line text-muted hover:text-fg')}
                    data-dr-target={m}
                  >
                    {t.tools.dr.targets[m]}
                  </button>
                ))}
              </div>
            </div>
            <p className="mb-3 text-[0.72rem] text-muted">{t.tools.dr.requiredHint}</p>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              {DR_STRATEGIES.map((s) => {
                const e = r.estimates[s]
                const meets = e.rto[1] <= target
                const name = t.tools.dr.strategies[s]
                const extra = monthly * ((e.cost[0] + e.cost[1]) / 2)
                return (
                  <article key={s} className={cn('flex flex-col rounded-2xl border p-3.5', shown === s ? 'border-accent/60 bg-accent/[0.05]' : 'border-line bg-card')} data-dr-strategy={s} data-ready={e.ready}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[0.9rem] font-semibold">{name.ar}</div>
                        <div className="text-[0.68rem] text-subtle" dir="ltr">
                          {name.en}
                        </div>
                      </div>
                      {r.current === s && <Badge tone="success">{t.tools.dr.current}</Badge>}
                    </div>
                    <p className="mt-1.5 text-[0.74rem] leading-relaxed text-muted">{name.text}</p>
                    <dl className="mt-2.5 space-y-1 text-[0.76rem]">
                      <div className="flex justify-between gap-2">
                        <dt className="text-subtle">{t.tools.dr.rtoLabel}</dt>
                        <dd className="font-medium">{formatRange(e.rto)}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-subtle">{t.tools.dr.rpoLabel}</dt>
                        <dd className="font-medium">{formatRange(e.rpo)}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-subtle">{t.tools.dr.costExtra}</dt>
                        <dd className="font-medium">
                          <bdi dir="ltr">
                            +{Math.round(e.cost[0] * 100)}–{Math.round(e.cost[1] * 100)}%
                          </bdi>
                          {monthly > 0 && (
                            <span className="block text-end text-[0.66rem] text-muted">
                              ≈ <bdi dir="ltr">{formatUsd(extra)}</bdi>
                            </span>
                          )}
                        </dd>
                      </div>
                    </dl>
                    <Badge tone={meets ? 'success' : 'danger'} className="mt-2 self-start">
                      {meets ? t.tools.dr.meets : t.tools.dr.notMeets}
                    </Badge>
                    <div className="mt-3 text-[0.7rem] font-semibold text-subtle">{e.ready ? t.tools.dr.ready : t.tools.dr.missing}</div>
                    <ul className="mt-1 space-y-1">
                      {e.requirements.map((q) => (
                        <li key={q.id} className="flex items-start gap-1.5 text-[0.72rem] leading-relaxed">
                          {q.met ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" /> : <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-subtle" />}
                          <span className={q.met ? 'text-muted' : ''}>{q.text}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-auto flex flex-wrap gap-1.5 pt-3">
                      <button type="button" onClick={() => setView(s)} className="rounded-lg border border-line px-2 py-1 text-[0.7rem] text-muted hover:text-fg" data-dr-view={s}>
                        {shown === s ? t.tools.dr.chosen : t.tools.dr.timeline}
                      </button>
                      {!e.ready && (
                        <button type="button" onClick={() => prepare(s)} className="inline-flex items-center gap-1 rounded-lg bg-aws-soft px-2 py-1 text-[0.7rem] font-medium text-aws hover:bg-aws/20" data-dr-prepare={s}>
                          <Wrench className="size-3" />
                          {t.tools.dr.apply}
                        </button>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          </section>

          {shownEstimate && (
            <section className="rounded-2xl border border-line bg-card p-4">
              <h3 className="mb-3 font-semibold">
                {t.tools.dr.timeline} <span className="text-sm font-normal text-muted">({t.tools.dr.strategies[shown].ar})</span>
              </h3>
              <Timeline e={shownEstimate} />
            </section>
          )}

          <section>
            <button type="button" onClick={() => setShowHow(!showHow)} className="flex items-center gap-1 text-[0.76rem] text-muted hover:text-fg" aria-expanded={showHow}>
              <ChevronDown className={cn('size-3.5 transition-transform', showHow && 'rotate-180')} />
              {t.tools.dr.assumptions}
            </button>
            {showHow && (
              <ul className="mt-1.5 list-disc space-y-1 ps-5 text-[0.74rem] leading-relaxed text-muted">
                {t.tools.dr.assumptionList.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Modal>
  )
}
