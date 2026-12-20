import { useEffect, useState } from 'react'
import { Bot, CheckCircle2, Lightbulb, Loader2, Sparkles, XCircle } from 'lucide-react'
import type { ArchitectureGraph, Level } from '@/types'
import type { InterviewQuestion, RubricArea } from '@/data/interviews'
import { askInterviewer, interviewerAvailable, type InterviewEvaluation, type InterviewerError } from '@/services/interviewEngine'
import type { InterviewFeedback } from '@/services/interviewSchema'
import { Modal } from '@/components/common/overlays'
import { Button, ButtonLink } from '@/components/common/Button'
import { Badge, ProgressRing } from '@/components/common/ui'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const AREAS: RubricArea[] = ['requirements', 'scale', 'reliability', 'data', 'security', 'cost']
const ERR: Record<InterviewerError, string> = { unavailable: t.interviews.aiUnavailable, rate_limited: t.interviews.aiRateLimited, failed: t.interviews.aiFailed, invalid: t.interviews.aiInvalid }

function Bullets({ title, items, tone }: { title: string; items: string[]; tone: string }) {
  if (!items.length) return null
  return (
    <div>
      <h4 className={cn('mb-1 text-[0.78rem] font-semibold', tone)}>{title}</h4>
      <ul className="list-disc space-y-1 ps-5 text-[0.84rem] leading-relaxed">
        {items.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </div>
  )
}

export function InterviewResultModal({
  open,
  onClose,
  q,
  ev,
  graph,
  notes,
  level,
}: {
  open: boolean
  onClose: () => void
  q: InterviewQuestion | null
  ev: InterviewEvaluation | null
  graph: ArchitectureGraph | null
  notes: string
  level: Level
}) {
  const [available, setAvailable] = useState<boolean | null>(null)
  const [state, setState] = useState<{ loading: boolean; feedback: InterviewFeedback | null; error: InterviewerError | null }>({ loading: false, feedback: null, error: null })
  useEffect(() => {
    if (!open) return
    setState({ loading: false, feedback: null, error: null })
    let alive = true
    void interviewerAvailable().then((ok) => alive && setAvailable(ok))
    return () => {
      alive = false
    }
  }, [open, ev])
  if (!q || !ev) return null
  const passed = ev.score >= 70
  const color = passed ? '#22C55E' : '#FF9900'
  const ask = async () => {
    if (!graph) return
    setState({ loading: true, feedback: null, error: null })
    const r = await askInterviewer(q, graph, ev, notes, level)
    setState(r.ok ? { loading: false, feedback: r.feedback, error: null } : { loading: false, feedback: null, error: r.error })
  }
  const showFallback = available === false || state.error === 'unavailable'
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={t.interviews.resultTitle}
      description={q.title}
      footer={
        <>
          <ButtonLink to="/interviews" variant="ghost">
            {t.interviews.another}
          </ButtonLink>
          <Button variant="primary" onClick={onClose}>
            {t.interviews.backToDesign}
          </Button>
        </>
      }
    >
      <div className="space-y-6 p-5 sm:p-6" data-iv-result={ev.score}>
        <section>
          <div className="flex flex-col items-center gap-5 sm:flex-row">
            <ProgressRing value={ev.score} size={100} stroke={9} color={color}>
              <div className="text-center">
                <div className="text-2xl font-bold tabular-nums">{ev.score}</div>
                <div className="text-[0.62rem] text-muted">/ 100</div>
              </div>
            </ProgressRing>
            <div className="flex-1 text-center sm:text-start">
              <h3 className="font-semibold">{t.interviews.autoTitle}</h3>
              <p className="text-[0.78rem] text-muted">{t.interviews.autoHint}</p>
              <p className={cn('mt-2 text-sm', ev.load.success >= 0.99 ? 'text-success-fg' : 'text-danger-fg')} data-iv-load>
                {t.interviews.loadResult(ev.load.users.toLocaleString('en-US'), `${Math.round(ev.load.success * 1000) / 10}%`)}
                {ev.load.success < 0.99 && ev.load.bottleneck && <span className="block text-[0.76rem]">{t.interviews.bottleneck(ev.load.bottleneck)}</span>}
              </p>
            </div>
          </div>
          <div className="mt-4 space-y-3">
            {AREAS.map((area) => {
              const items = ev.items.filter((x) => x.area === area)
              if (!items.length) return null
              return (
                <div key={area}>
                  <h4 className="mb-1 text-[0.74rem] font-semibold text-subtle">{t.interviews.areas[area]}</h4>
                  <ul className="space-y-1">
                    {items.map((x) => (
                      <li key={x.id} className="flex items-start gap-2 rounded-lg bg-tint/[0.03] px-2.5 py-1.5 text-[0.82rem]" data-iv-item={x.passed ? 'pass' : 'fail'}>
                        {x.passed ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-danger" />}
                        <span>
                          <span className="font-medium">{x.title}</span>
                          {!x.passed && <span className="block text-[0.76rem] text-muted">{x.why}</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })}
          </div>
        </section>

        <section className="rounded-2xl border border-accent/30 bg-accent/[0.04] p-4" data-iv-ai>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Bot className="size-4.5 text-accent-fg" />
            <h3 className="font-semibold">{t.interviews.aiTitle}</h3>
            <Badge tone="accent" icon={<Sparkles className="size-3" />}>
              {t.interviews.aiBadge}
            </Badge>
          </div>
          {state.feedback ? (
            <div className="space-y-3" data-iv-feedback>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={state.feedback.verdict === 'no-hire' ? 'danger' : state.feedback.verdict === 'lean-hire' ? 'warning' : 'success'}>{t.interviews.verdicts[state.feedback.verdict]}</Badge>
                <span className="font-mono text-sm tabular-nums">{Math.round(state.feedback.score)}/100</span>
                <span className="text-[0.7rem] text-subtle">{t.interviews.verdictNote}</span>
              </div>
              <p className="text-[0.86rem] leading-relaxed">{state.feedback.summary}</p>
              <Bullets title={t.interviews.strengths} items={state.feedback.strengths} tone="text-success-fg" />
              <Bullets title={t.interviews.concerns} items={state.feedback.concerns} tone="text-warning-fg" />
              <Bullets title={t.interviews.followUps} items={state.feedback.followUps} tone="text-accent-fg" />
              <Bullets title={t.interviews.nextSteps} items={state.feedback.nextSteps} tone="text-muted" />
            </div>
          ) : showFallback ? (
            <div className="space-y-3" data-iv-fallback>
              <p className="text-[0.82rem] leading-relaxed text-muted">{t.interviews.aiUnavailable}</p>
              <Bullets title={t.interviews.followUps} items={q.followUps} tone="text-accent-fg" />
            </div>
          ) : (
            <div className="space-y-2">
              {state.error && <p className="text-[0.82rem] text-danger-fg">{ERR[state.error]}</p>}
              <Button
                variant="accent"
                size="sm"
                onClick={ask}
                disabled={state.loading || available === null}
                icon={state.loading ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                data-iv-ask
              >
                {state.loading ? t.interviews.aiLoading : t.interviews.aiAsk}
              </Button>
            </div>
          )}
        </section>

        <section>
          <h3 className="mb-2 flex items-center gap-1.5 font-semibold">
            <Lightbulb className="size-4.5 text-warning" />
            {t.interviews.keyIdeas}
          </h3>
          <ul className="list-disc space-y-1.5 ps-5 text-[0.86rem] leading-relaxed">
            {q.keyIdeas.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </section>

        <section>
          <h3 className="mb-1 text-sm font-semibold text-muted">{t.interviews.yourNotes}</h3>
          {notes.trim() ? <p className="text-[0.84rem] leading-relaxed whitespace-pre-wrap">{notes}</p> : <p className="text-[0.8rem] text-warning-fg">{t.interviews.noNotes}</p>}
        </section>
      </div>
    </Modal>
  )
}
