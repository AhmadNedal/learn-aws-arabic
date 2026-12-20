import { useMemo, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { ArrowRight, Award, BookOpen, Check, Clock, Flag, RotateCcw, Target, X } from 'lucide-react'
import { examById, questionById, type ExamId } from '@/data/exams'
import { serviceById } from '@/data/awsServices'
import { useLearningStore } from '@/store/learningStore'
import { domainBreakdown, isCorrect, useExamSession } from '@/services/examEngine'
import { Badge, Card, EmptyState, ProgressBar, ProgressRing } from '@/components/common/ui'
import { Button } from '@/components/common/Button'
import { GlossaryText } from '@/components/glossary/GlossaryText'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

type Filter = keyof typeof t.exams.filters

const minutesOf = (ms: number) => Math.max(1, Math.round(ms / 60000))

export default function ExamResult() {
  const { examId, attemptId } = useParams()
  const navigate = useNavigate()
  const attempt = useLearningStore((s) => s.examAttempts.find((a) => a.id === attemptId))
  const start = useExamSession((s) => s.start)
  const [filter, setFilter] = useState<Filter>('all')
  const exam = examById[examId as ExamId]

  const items = useMemo(() => {
    if (!attempt) return []
    return attempt.questionIds
      .map((id, i) => ({ i, q: questionById[id], sel: attempt.answers[id] ?? [], order: attempt.order[id] }))
      .filter((x) => x.q)
      .map((x) => ({ ...x, ok: isCorrect(x.q, x.sel), flagged: attempt.flagged.includes(x.q.id) }))
  }, [attempt])

  if (!exam) return <Navigate to="/exams" replace />
  if (!attempt) return <EmptyState icon={<Target className="size-5" />} title={t.exams.notFound} action={<Button onClick={() => navigate(`/exams/${exam.id}`)}>{t.exams.backToExam}</Button>} />

  const percent = Math.round((attempt.correct / Math.max(1, attempt.total)) * 100)
  const breakdown = domainBreakdown(attempt).filter((d) => d.total > 0)
  const weakest = [...breakdown].sort((a, b) => a.correct / a.total - b.correct / b.total)[0]
  const wrongCount = items.filter((x) => !x.ok && x.sel.length > 0).length
  const shown = items.filter((x) => (filter === 'wrong' ? !x.ok && x.sel.length > 0 : filter === 'flagged' ? x.flagged : filter === 'unanswered' ? x.sel.length === 0 : true))

  const retry = (mode: 'full' | 'mistakes') => {
    if (start(exam.id, mode === 'full' ? { mode: attempt.mode === 'full' ? 'full' : 'practice', count: attempt.total, feedback: attempt.mode !== 'full' } : { mode: 'mistakes', feedback: true }))
      navigate(`/exams/${exam.id}/run`)
  }

  return (
    <div data-exam-result>
      <Link to={`/exams/${exam.id}`} className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowRight className="size-4" />
        {t.exams.backToExam}
      </Link>

      <Card className="mb-6 p-6 sm:p-8">
        <div className="flex flex-col gap-6 md:flex-row md:items-center">
          <ProgressRing value={percent} size={128} stroke={10} color={attempt.passed ? '#22C55E' : '#F59E0B'}>
            <div className="text-center">
              <div className="text-3xl font-bold tabular-nums" data-percent>
                {percent}%
              </div>
              <div className="text-[0.7rem] text-muted">
                {attempt.correct}/{attempt.total}
              </div>
            </div>
          </ProgressRing>
          <div className="flex-1">
            <div className="text-sm text-subtle">
              <span className="font-mono" dir="ltr">
                {exam.code}
              </span>{' '}
              · {t.exams.modes[attempt.mode]}
            </div>
            <h1 className="mt-1 flex flex-wrap items-center gap-3 text-2xl font-bold">
              {t.exams.resultTitle}
              <Badge tone={attempt.passed ? 'success' : 'warning'} icon={attempt.passed ? <Award className="size-3.5" /> : undefined}>
                {attempt.passed ? t.exams.passed : t.exams.failed}
              </Badge>
            </h1>
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <span>
                <span className="text-muted">{t.exams.scaled}: </span>
                <span className="font-semibold tabular-nums" data-scaled>
                  {attempt.scaled}
                </span>
                <span className="text-muted">/1000</span>
              </span>
              <span className="flex items-center gap-1.5 text-muted">
                <Clock className="size-4" />
                {t.exams.duration}: {t.exams.minutes(minutesOf(attempt.finishedAt - attempt.startedAt))}
              </span>
              {attempt.timedOut && <span className="text-warning">{t.exams.timedOut}</span>}
            </div>
            <p className="mt-2 text-[0.76rem] leading-relaxed text-subtle">{t.exams.scaledNote(exam.passingScore)}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" icon={<RotateCcw className="size-4" />} onClick={() => retry('full')}>
                {t.exams.retry}
              </Button>
              {wrongCount > 0 && (
                <Button variant="secondary" icon={<Target className="size-4" />} onClick={() => retry('mistakes')} data-practice-mistakes>
                  {t.exams.practiceMistakes}
                </Button>
              )}
            </div>
          </div>
        </div>
      </Card>

      {breakdown.length > 1 && (
        <Card className="mb-6 p-6">
          <h2 className="mb-4 font-semibold">{t.exams.byDomain}</h2>
          <ul className="space-y-3.5">
            {breakdown.map((d) => {
              const p = Math.round((d.correct / d.total) * 100)
              return (
                <li key={d.domain.id}>
                  <div className="mb-1 flex items-center justify-between text-sm">
                    <span>{d.domain.name}</span>
                    <span className="tabular-nums text-muted">
                      {d.correct}/{d.total} · <span className="font-semibold text-fg">{p}%</span>
                    </span>
                  </div>
                  <ProgressBar value={p} tone={p >= 72 ? 'success' : p >= 50 ? 'accent' : 'aws'} />
                </li>
              )
            })}
          </ul>
          {weakest && weakest.correct < weakest.total && <p className="mt-4 text-sm text-warning">{t.exams.weakest(weakest.domain.name)}</p>}
        </Card>
      )}

      <h2 className="mb-3 text-lg font-semibold">{t.exams.review}</h2>
      <div className="mb-4 flex flex-wrap gap-2" role="tablist">
        {(Object.keys(t.exams.filters) as Filter[]).map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={filter === f}
            onClick={() => setFilter(f)}
            className={cn('rounded-full border px-3 py-1 text-sm', filter === f ? 'border-accent/50 bg-accent-soft' : 'border-line text-muted hover:text-fg')}
          >
            {t.exams.filters[f]}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-muted">{t.exams.empty}</p>
      ) : (
        <ol className="space-y-4" data-review>
          {shown.map(({ i, q, sel, order, ok, flagged }) => (
            <li key={q.id} className={cn('card p-5', !ok && 'border-danger/25')} data-review-item={ok ? 'ok' : 'wrong'}>
              <div className="mb-2 flex items-center gap-2 text-[0.74rem] text-subtle">
                <span className={cn('flex size-5 items-center justify-center rounded-full', ok ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger')}>
                  {ok ? <Check className="size-3" /> : <X className="size-3" />}
                </span>
                {i + 1} · {exam.domains.find((d) => d.id === q.domain)?.name}
                {flagged && <Flag className="size-3.5 fill-current text-warning" />}
              </div>
              <p className="leading-relaxed font-medium">
                <GlossaryText text={q.question} />
              </p>
              <ul className="mt-3 space-y-1.5">
                {(order ?? q.options.map((_, k) => k)).map((oi) => {
                  const isAns = q.answers.includes(oi)
                  const isSel = sel.includes(oi)
                  return (
                    <li key={oi} className={cn('flex items-start gap-2 rounded-lg px-3 py-2 text-[0.86rem]', isAns ? 'bg-success/[0.08] text-fg' : isSel ? 'bg-danger/[0.08]' : 'text-muted')}>
                      <span className="mt-0.5 shrink-0">{isAns ? <Check className="size-4 text-success" /> : isSel ? <X className="size-4 text-danger" /> : <span className="inline-block size-4" />}</span>
                      <span className="flex-1">{q.options[oi]}</span>
                      {isSel && <span className="shrink-0 text-[0.7rem] text-subtle">{t.exams.yourAnswer}</span>}
                    </li>
                  )
                })}
              </ul>
              {sel.length === 0 && <p className="mt-2 text-[0.78rem] text-warning">{t.exams.noAnswer}</p>}
              <div className="mt-3 rounded-xl bg-tint/[0.03] px-4 py-3 text-[0.84rem] leading-relaxed text-body">
                <span className="font-semibold text-fg">{t.exams.explanation}: </span>
                <GlossaryText text={q.explanation} />
              </div>
              {q.services && q.services.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {q.services
                    .filter((s) => serviceById[s]?.learnable)
                    .map((s) => (
                      <Link key={s} to={`/services/${s}`} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-0.5 text-[0.74rem] text-muted hover:text-fg">
                        <BookOpen className="size-3.5" />
                        {serviceById[s].shortName}
                      </Link>
                    ))}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
