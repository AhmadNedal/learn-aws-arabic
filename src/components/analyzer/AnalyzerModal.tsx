import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { motion } from 'framer-motion'
import { PolarAngleAxis, PolarGrid, Radar, RadarChart, ResponsiveContainer } from 'recharts'
import { AlertTriangle, Bot, Check, CheckCircle2, CircleDashed, FlaskConical, Info, Lightbulb, ListChecks, RotateCcw, Sparkles, Wand2, X } from 'lucide-react'
import type { AnalysisResult, ArchitectureGraph, Pillar, Priority, Recommendation, Severity } from '@/types'
import { useArchitectureStore } from '@/store/architectureStore'
import { useUserStore } from '@/store/userStore'
import { useLearningStore } from '@/store/learningStore'
import { analyzeArchitecture, type AnalysisNotice } from '@/services/aiAnalyzer'
import { analyzeWithRules, overallScore } from '@/services/architectureValidator'
import { serviceById } from '@/data/awsServices'
import { Modal } from '@/components/common/overlays'
import { Button } from '@/components/common/Button'
import { Badge, ProgressBar, ProgressRing } from '@/components/common/ui'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { ReadOnlyFlow } from './ReadOnlyFlow'
import { toast } from '@/store/uiStore'
import { applyChanges, cleanGraph, cloneGraph, nodeDisplayName, serviceNodes } from '@/utils/graph'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

type Tab = keyof typeof t.analyzer.tabs
type Decision = 'accepted' | 'rejected'

const PILLARS: Pillar[] = ['security', 'reliability', 'performance', 'scalability', 'cost', 'operations']
const sevTone: Record<Severity, 'danger' | 'warning' | 'accent' | 'neutral'> = { critical: 'danger', high: 'warning', medium: 'accent', low: 'neutral' }
const prTone: Record<Priority, 'danger' | 'aws' | 'neutral'> = { essential: 'danger', recommended: 'aws', optional: 'neutral' }

function scoreColor(v: number) {
  return v >= 80 ? '#22C55E' : v >= 60 ? '#FF9900' : '#F43F5E'
}

/** يطبق التوصيات غير المرفوضة على نسخة من التصميم */
export function buildProposed(graph: ArchitectureGraph, recs: Recommendation[], include: (r: Recommendation) => boolean) {
  let g = cloneGraph(graph)
  const added: string[] = []
  for (const r of recs) {
    if (!include(r) || r.changes.length === 0) continue
    const res = applyChanges(g, r.changes, r.id)
    g = res.graph
    added.push(...res.added)
  }
  const highlight = new Set<string>([...added, ...g.edges.filter((e) => e.data?.highlight).map((e) => e.id)])
  return { graph: g, highlight, added }
}

function Loading() {
  const [step, setStep] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => setStep((s) => Math.min(s + 1, t.analyzer.analyzingSteps.length - 1)), 650)
    return () => window.clearInterval(id)
  }, [])
  return (
    <div className="flex flex-col items-center justify-center px-6 py-20">
      <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 3, ease: 'linear' }} className="mb-6 flex size-14 items-center justify-center rounded-2xl bg-accent-soft">
        <Sparkles className="size-6 text-accent" />
      </motion.div>
      <h3 className="text-lg font-semibold">{t.analyzer.analyzing}</h3>
      <ul className="mt-6 space-y-2.5">
        {t.analyzer.analyzingSteps.map((s, i) => (
          <li key={s} className={cn('flex items-center gap-2.5 text-sm transition-colors', i <= step ? 'text-fg' : 'text-subtle')}>
            {i < step ? <CheckCircle2 className="size-4 text-success" /> : i === step ? <CircleDashed className="size-4 animate-spin text-accent" /> : <CircleDashed className="size-4" />}
            {s}
          </li>
        ))}
      </ul>
    </div>
  )
}

function RecommendationCard({ rec, decision, onDecide, compact }: { rec: Recommendation; decision?: Decision; onDecide: (d: Decision | undefined) => void; compact?: boolean }) {
  return (
    <div className={cn('rounded-2xl border p-5 transition-colors', decision === 'accepted' ? 'border-success/40 bg-success/[0.04]' : decision === 'rejected' ? 'border-line opacity-60' : 'border-line bg-card')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-aws-soft">
            <Lightbulb className="size-4 text-aws" />
          </span>
          <div>
            <h4 className="font-semibold">{rec.title}</h4>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <Badge tone={prTone[rec.priority]}>{t.analyzer.priority[rec.priority]}</Badge>
              <Badge>
                {t.analyzer.effortLabel}: {t.analyzer.effort[rec.difficulty]}
              </Badge>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {decision ? (
            <>
              <Badge tone={decision === 'accepted' ? 'success' : 'neutral'}>{decision === 'accepted' ? t.analyzer.accepted : t.analyzer.rejected}</Badge>
              <Button size="sm" variant="ghost" onClick={() => onDecide(undefined)}>
                {t.analyzer.undoDecision}
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => onDecide('rejected')}>
                {t.analyzer.reject}
              </Button>
              <Button size="sm" variant="secondary" className="border-success/30 text-success hover:bg-success/10" icon={<Check className="size-3.5" />} onClick={() => onDecide('accepted')}>
                {t.analyzer.accept}
              </Button>
            </>
          )}
        </div>
      </div>
      {!compact && (
        <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="mb-1 text-xs font-medium text-subtle">{t.analyzer.problem}</dt>
            <dd className="leading-relaxed">{rec.problem}</dd>
          </div>
          <div>
            <dt className="mb-1 text-xs font-medium text-subtle">{t.analyzer.why}</dt>
            <dd className="leading-relaxed text-muted">{rec.why}</dd>
          </div>
          <div>
            <dt className="mb-1 text-xs font-medium text-subtle">{t.analyzer.solution}</dt>
            <dd className="leading-relaxed">{rec.solution}</dd>
          </div>
          <div>
            <dt className="mb-1 text-xs font-medium text-subtle">{t.analyzer.benefit}</dt>
            <dd className="leading-relaxed text-muted">{rec.benefit}</dd>
          </div>
          {rec.services.length > 0 && (
            <div className="sm:col-span-2">
              <dt className="mb-1.5 text-xs font-medium text-subtle">{t.analyzer.suggestedServices}</dt>
              <dd className="flex flex-wrap gap-1.5">
                {rec.services.map((id) =>
                  serviceById[id] ? (
                    <Link key={id} to={`/services/${id}`} className="flex items-center gap-1.5 rounded-lg border border-line py-1 ps-1 pe-2.5 text-xs hover:border-line-strong">
                      <ServiceIcon serviceId={id} size={18} />
                      <bdi dir="ltr">{serviceById[id].shortName}</bdi>
                    </Link>
                  ) : null,
                )}
              </dd>
            </div>
          )}
          {rec.changes.length === 0 && <p className="text-xs text-subtle sm:col-span-2">{t.analyzer.advisory}</p>}
        </dl>
      )}
    </div>
  )
}

export function AnalyzerModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const level = useUserStore((s) => s.level)
  const goals = useUserStore((s) => s.goals)
  const aiMode = useUserStore((s) => s.aiMode)
  const recordActivity = useLearningStore((s) => s.recordActivity)
  const replaceGraph = useArchitectureStore((s) => s.replaceGraph)

  const [graph, setGraph] = useState<ArchitectureGraph | null>(null)
  const [result, setResult] = useState<AnalysisResult | null>(null)
  const [notice, setNotice] = useState<AnalysisNotice>(null)
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<Tab>('overview')
  const [decisions, setDecisions] = useState<Record<string, Decision | undefined>>({})

  const run = useCallback(async () => {
    const st = useArchitectureStore.getState()
    const g = cleanGraph({ nodes: st.nodes, edges: st.edges })
    setGraph(g)
    setLoading(true)
    setResult(null)
    setDecisions({})
    setTab('overview')
    const started = Date.now()
    const outcome = await analyzeArchitecture(g, level, goals, aiMode)
    // مدة دنيا قصيرة حتى لا تومض الشاشة
    const wait = Math.max(0, 1400 - (Date.now() - started))
    window.setTimeout(() => {
      setResult(outcome.result)
      setNotice(outcome.notice)
      setLoading(false)
      recordActivity('analysis')
    }, wait)
  }, [level, goals, aiMode, recordActivity])

  useEffect(() => {
    if (open) run()
  }, [open, run])

  const proposed = useMemo(() => (graph && result ? buildProposed(graph, result.recommendations, (r) => decisions[r.id] !== 'rejected') : null), [graph, result, decisions])
  const proposedScores = useMemo(() => (proposed && result?.mode === 'demo' ? analyzeWithRules(proposed.graph, level, goals).scores : null), [proposed, result, level, goals])

  const acceptedRecs = result?.recommendations.filter((r) => decisions[r.id] === 'accepted') ?? []

  const apply = (recs: Recommendation[]) => {
    const withChanges = recs.filter((r) => r.changes.length > 0)
    if (withChanges.length === 0) {
      toast(t.analyzer.nothingToApply, 'info')
      return
    }
    const st = useArchitectureStore.getState()
    const res = buildProposed(cleanGraph({ nodes: st.nodes, edges: st.edges }), withChanges, () => true)
    const final = { nodes: res.graph.nodes, edges: res.graph.edges.map((e) => ({ ...e, data: { label: e.data?.label ?? '' } })) }
    replaceGraph(final)
    toast(t.analyzer.applied(withChanges.length))
    onClose()
  }

  const nodeName = (id: string) => {
    const n = graph ? serviceNodes(graph).find((x) => x.id === id) : undefined
    return n ? nodeDisplayName(n) : ''
  }

  const overall = result ? overallScore(result.scores) : 0

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="full"
      className="h-[92vh]"
      title={
        <span className="flex flex-wrap items-center gap-2.5">
          <Sparkles className="size-5 text-accent" />
          {t.analyzer.title}
          {result && (result.mode === 'ai' ? <Badge tone="accent" icon={<Bot className="size-3.5" />}>{t.analyzer.aiBadge}</Badge> : <Badge tone="warning" icon={<FlaskConical className="size-3.5" />}>{t.analyzer.demoBadge}</Badge>)}
        </span>
      }
      description={t.analyzer.disclaimer}
      footer={
        result && (
          <>
            <Button variant="ghost" icon={<RotateCcw className="size-4" />} onClick={run}>
              {t.analyzer.reanalyze}
            </Button>
            <div className="flex-1" />
            <Button variant="secondary" onClick={() => apply(acceptedRecs)} disabled={acceptedRecs.length === 0} icon={<Check className="size-4" />}>
              {t.analyzer.applyAccepted(acceptedRecs.length)}
            </Button>
            <Button variant="primary" onClick={() => apply(result.recommendations.filter((r) => decisions[r.id] !== 'rejected'))} disabled={result.recommendations.length === 0} icon={<Wand2 className="size-4" />}>
              {t.analyzer.applyAll}
            </Button>
          </>
        )
      }
    >
      {loading || !result || !graph ? (
        <Loading />
      ) : (
        <div className="flex h-full min-h-0 flex-col">
          {(result.mode === 'demo' || notice) && (
            <div className="mx-6 mt-5 flex items-start gap-3 rounded-xl border border-warning/25 bg-warning/[0.06] px-4 py-3 text-sm leading-relaxed">
              <Info className="mt-0.5 size-4 shrink-0 text-warning" />
              <div>
                {notice === 'failed' && <p className="mb-1 font-medium">{t.analyzer.aiFailed}</p>}
                {notice === 'invalid' && <p className="mb-1 font-medium">{t.analyzer.invalidAi}</p>}
                {result.mode === 'demo' && <p className="text-muted">{t.analyzer.demoNotice}</p>}
              </div>
            </div>
          )}

          <div className="mt-4 flex gap-1 overflow-x-auto border-b border-line px-6" role="tablist">
            {(Object.keys(t.analyzer.tabs) as Tab[]).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={cn('relative shrink-0 px-3.5 py-3 text-sm transition-colors', tab === k ? 'font-medium text-fg' : 'text-muted hover:text-fg')}
              >
                {t.analyzer.tabs[k]}
                {k === 'issues' && result.issues.length > 0 && <span className="ms-1.5 rounded-full bg-tint/[0.08] px-1.5 text-[0.7rem] tabular-nums">{result.issues.length}</span>}
                {k === 'recommendations' && result.recommendations.length > 0 && <span className="ms-1.5 rounded-full bg-tint/[0.08] px-1.5 text-[0.7rem] tabular-nums">{result.recommendations.length}</span>}
                {tab === k && <motion.span layoutId="an-tab" className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-aws" />}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
            {tab === 'overview' && (
              <div className="grid gap-6 lg:grid-cols-3">
                <div className="space-y-6 lg:col-span-2">
                  <section>
                    <h3 className="mb-2 font-semibold">{t.analyzer.overviewTitle}</h3>
                    <p className="leading-loose text-fg/90">{result.summary}</p>
                  </section>
                  {result.dataFlow.length > 0 && (
                    <section>
                      <h3 className="mb-3 font-semibold">{t.analyzer.dataFlowTitle}</h3>
                      <ol className="space-y-2">
                        {result.dataFlow.map((step, i) => (
                          <li key={i} className="flex gap-3 rounded-xl border border-line bg-card px-4 py-3 text-sm leading-relaxed">
                            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent tabular-nums">{i + 1}</span>
                            <span>{step}</span>
                          </li>
                        ))}
                      </ol>
                    </section>
                  )}
                </div>
                <div className="space-y-6">
                  <div className="card flex items-center gap-5 p-5">
                    <ProgressRing value={overall} size={84} stroke={7} color={scoreColor(overall)}>
                      <span className="text-xl font-bold tabular-nums">{overall}</span>
                    </ProgressRing>
                    <div>
                      <div className="font-semibold">{t.analyzer.overallScore}</div>
                      <div className="text-sm text-muted">{t.analyzer.issuesCount(result.issues.length)}</div>
                    </div>
                  </div>
                  {result.assumptions.length > 0 && (
                    <section className="card p-5">
                      <h3 className="mb-2 text-sm font-semibold">{t.analyzer.assumptions}</h3>
                      <ul className="list-disc space-y-1.5 ps-4 text-[0.82rem] leading-relaxed text-muted">
                        {result.assumptions.map((a) => (
                          <li key={a}>{a}</li>
                        ))}
                      </ul>
                    </section>
                  )}
                  {result.learningResources.length > 0 && (
                    <section className="card p-5">
                      <h3 className="mb-3 text-sm font-semibold">{t.analyzer.learningTitle}</h3>
                      <div className="space-y-2">
                        {result.learningResources.map((l) => (
                          <Link key={l.serviceId} to={`/services/${l.serviceId}`} className="flex items-start gap-2.5 rounded-lg p-1.5 hover:bg-tint/[0.03]">
                            <ServiceIcon serviceId={l.serviceId} size={26} />
                            <span className="text-[0.8rem] leading-relaxed">
                              <bdi dir="ltr" className="font-medium">
                                {serviceById[l.serviceId]?.name}
                              </bdi>
                              <span className="block text-muted">{l.reason}</span>
                            </span>
                          </Link>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              </div>
            )}

            {tab === 'scores' && (
              <div className="grid gap-6 lg:grid-cols-5">
                <div className="card flex flex-col items-center justify-center p-6 lg:col-span-2">
                  <div className="h-72 w-full" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <RadarChart data={PILLARS.map((p) => ({ pillar: t.analyzer.pillars[p], value: result.scores[p] }))} outerRadius="72%">
                        <PolarGrid stroke="rgb(148 163 184 / 0.18)" />
                        <PolarAngleAxis dataKey="pillar" tick={{ fill: 'var(--color-body)', fontSize: 12, fontFamily: 'IBM Plex Sans Arabic' }} />
                        <Radar dataKey="value" stroke="#FF9900" fill="#FF9900" fillOpacity={0.22} strokeWidth={2} />
                      </RadarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-2 text-sm text-muted">
                    {t.analyzer.overallScore}: <span className="font-semibold text-fg tabular-nums">{overall}</span> {t.analyzer.scoreOutOf}
                  </div>
                </div>
                <div className="space-y-3 lg:col-span-3">
                  {PILLARS.map((p) => (
                    <div key={p} className="card p-4">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="font-medium">{t.analyzer.pillars[p]}</span>
                        <span className="font-semibold tabular-nums" style={{ color: scoreColor(result.scores[p]) }}>
                          {result.scores[p]}
                          <span className="text-xs font-normal text-subtle"> / 100</span>
                        </span>
                      </div>
                      <ProgressBar value={result.scores[p]} tone={result.scores[p] >= 80 ? 'success' : result.scores[p] >= 60 ? 'aws' : 'accent'} />
                      {result.scoreNotes[p] && <p className="mt-2 text-[0.8rem] leading-relaxed text-muted">{result.scoreNotes[p]}</p>}
                    </div>
                  ))}
                  <p className="text-xs text-subtle">{t.analyzer.disclaimer}</p>
                </div>
              </div>
            )}

            {tab === 'issues' &&
              (result.issues.length === 0 ? (
                <div className="flex flex-col items-center py-16 text-center">
                  <CheckCircle2 className="mb-3 size-10 text-success" />
                  <p className="text-muted">{t.analyzer.noIssues}</p>
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {result.issues.map((i) => (
                    <div key={i.id} className="card p-5">
                      <div className="flex items-start gap-3">
                        <AlertTriangle className={cn('mt-0.5 size-5 shrink-0', i.severity === 'critical' ? 'text-danger' : i.severity === 'high' ? 'text-warning' : 'text-accent')} />
                        <div className="min-w-0">
                          <h4 className="font-semibold leading-relaxed">{i.title}</h4>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            <Badge tone={sevTone[i.severity]}>{t.analyzer.severity[i.severity]}</Badge>
                            <Badge>{t.analyzer.pillars[i.pillar]}</Badge>
                          </div>
                          <p className="mt-2.5 text-sm leading-relaxed text-muted">{i.description}</p>
                          {i.nodeIds.length > 0 && (
                            <div className="mt-2.5 flex flex-wrap gap-1.5">
                              {i.nodeIds.slice(0, 4).map((id) => (
                                <span key={id} className="rounded-md bg-tint/[0.05] px-2 py-0.5 text-[0.72rem] text-muted">
                                  <bdi>{nodeName(id)}</bdi>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ))}

            {tab === 'recommendations' &&
              (result.recommendations.length === 0 ? (
                <p className="py-16 text-center text-muted">{t.analyzer.noRecommendations}</p>
              ) : (
                <div className="space-y-3">
                  {result.recommendations.map((r) => (
                    <RecommendationCard key={r.id} rec={r} decision={decisions[r.id]} onDecide={(d) => setDecisions({ ...decisions, [r.id]: d })} />
                  ))}
                </div>
              ))}

            {tab === 'improved' && proposed && (
              <div className="flex h-full min-h-[520px] flex-col gap-4">
                <p className="text-sm text-muted">{t.analyzer.compareHint}</p>
                <div className="grid min-h-[380px] flex-1 gap-4 lg:grid-cols-2">
                  <div className="flex min-h-[320px] flex-col overflow-hidden rounded-2xl border border-line bg-bg">
                    <div className="flex items-center justify-between border-b border-line px-4 py-2.5 text-sm font-medium">
                      {t.analyzer.currentDesign}
                      <span className="text-xs text-muted tabular-nums">{overall} / 100</span>
                    </div>
                    <div className="min-h-0 flex-1">
                      <ReadOnlyFlow graph={graph} />
                    </div>
                  </div>
                  <div className="flex min-h-[320px] flex-col overflow-hidden rounded-2xl border border-success/30 bg-bg">
                    <div className="flex items-center justify-between border-b border-line px-4 py-2.5 text-sm font-medium">
                      <span className="flex items-center gap-2">
                        <Sparkles className="size-4 text-success" />
                        {t.analyzer.proposedDesign}
                      </span>
                      {proposedScores && <span className="text-xs text-success tabular-nums">≈ {overallScore(proposedScores)} / 100</span>}
                    </div>
                    <div className="min-h-0 flex-1">
                      <ReadOnlyFlow graph={proposed.graph} highlight={proposed.highlight} />
                    </div>
                  </div>
                </div>
                <div className="card p-5">
                  <h3 className="mb-2 font-semibold">{t.analyzer.whyBetter}</h3>
                  <p className="text-sm leading-loose text-muted">{result.improvedExplanation}</p>
                  {proposedScores && (
                    <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                      {PILLARS.map((p) => (
                        <div key={p} className="rounded-xl border border-line px-3 py-2.5">
                          <div className="text-[0.72rem] text-muted">{t.analyzer.pillars[p]}</div>
                          <div className="mt-0.5 text-sm font-semibold tabular-nums">
                            <span className="text-subtle">{result.scores[p]}</span>
                            <span className="mx-1 text-subtle">←</span>
                            <span style={{ color: scoreColor(proposedScores[p]) }}>{proposedScores[p]}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'plan' && (
              <div>
                <h3 className="mb-4 flex items-center gap-2 font-semibold">
                  <ListChecks className="size-5 text-muted" />
                  {t.analyzer.planTitle}
                </h3>
                <div className="grid gap-4 lg:grid-cols-3">
                  {(['essential', 'recommended', 'optional'] as Priority[]).map((p) => {
                    const items = result.recommendations.filter((r) => r.priority === p)
                    return (
                      <div key={p} className="rounded-2xl border border-line bg-bg-2 p-4">
                        <div className="mb-3 flex items-center justify-between">
                          <Badge tone={prTone[p]}>{t.analyzer.priority[p]}</Badge>
                          <span className="text-xs text-muted tabular-nums">{items.length}</span>
                        </div>
                        <div className="space-y-2">
                          {items.length === 0 && <p className="py-4 text-center text-xs text-subtle">—</p>}
                          {items.map((r, i) => (
                            <div key={r.id} className={cn('rounded-xl border bg-card p-3', decisions[r.id] === 'accepted' ? 'border-success/40' : decisions[r.id] === 'rejected' ? 'border-line opacity-50' : 'border-line')}>
                              <div className="flex items-start gap-2">
                                <span className="text-xs text-subtle tabular-nums">{i + 1}.</span>
                                <div className="min-w-0 flex-1">
                                  <div className="text-sm leading-relaxed font-medium">{r.title}</div>
                                  <div className="mt-1 text-xs text-muted">
                                    {t.analyzer.effortLabel}: {t.analyzer.effort[r.difficulty]}
                                  </div>
                                </div>
                                {decisions[r.id] !== 'accepted' && decisions[r.id] !== 'rejected' && (
                                  <button className="rounded-md p-1 text-success hover:bg-success/10" aria-label={t.analyzer.accept} onClick={() => setDecisions({ ...decisions, [r.id]: 'accepted' })}>
                                    <Check className="size-4" />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}
