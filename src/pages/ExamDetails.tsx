import { useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { ArrowRight, Check, Clock, Play, RotateCcw, Target, Timer, Zap } from 'lucide-react'
import { examById, type ExamId } from '@/data/exams'
import { isMistake, useLearningStore } from '@/store/learningStore'
import { useExamSession, type StartOptions } from '@/services/examEngine'
import { ask } from '@/store/uiStore'
import { Badge, Card, ProgressBar } from '@/components/common/ui'
import { Button } from '@/components/common/Button'
import { Toggle } from '@/components/common/ui'
import { timeAgo } from '@/utils/format'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const COUNTS = [10, 20, 30]

export default function ExamDetails() {
  const { examId } = useParams()
  const exam = examById[examId as ExamId]
  const navigate = useNavigate()
  const attempts = useLearningStore((s) => s.examAttempts).filter((a) => a.examId === examId)
  const mistakes = useLearningStore((s) => s.examMistakes)
  const session = useExamSession((s) => s.session)
  const start = useExamSession((s) => s.start)
  const discard = useExamSession((s) => s.discard)
  const [domains, setDomains] = useState<string[]>([])
  const [count, setCount] = useState(10)
  const [timed, setTimed] = useState(false)
  const [feedback, setFeedback] = useState(true)

  if (!exam) return <Navigate to="/exams" replace />
  const mistakeCount = exam.bank.filter((q) => isMistake(mistakes, q.id)).length
  const running = session?.examId === exam.id

  const begin = async (opts: StartOptions) => {
    if (session) {
      const r = await ask({ title: t.exams.replaceTitle, message: t.exams.replaceText, confirmLabel: t.exams.replaceConfirm, danger: true })
      if (r !== 'confirm') return
    }
    if (start(exam.id, opts)) navigate(`/exams/${exam.id}/run`)
  }

  const toggleDomain = (id: string) => setDomains((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]))

  return (
    <div>
      <Link to="/exams" className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowRight className="size-4" />
        {t.exams.title}
      </Link>
      <div className="mb-6">
        <div className="font-mono text-sm text-subtle">
          <bdi>{exam.code}</bdi>
        </div>
        <h1 className="mt-1 text-2xl font-bold">
          <bdi>{exam.name}</bdi>
        </h1>
        <p className="mt-1 text-muted">{exam.arabicName}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Badge icon={<Clock className="size-3.5" />}>{t.exams.minutes(exam.minutes)}</Badge>
          <Badge>{t.exams.questions(exam.questionCount)}</Badge>
          <Badge tone="aws">{t.exams.passing(exam.passingScore)}</Badge>
        </div>
      </div>

      {running && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-warning/30 bg-warning-tint px-4 py-3" data-resume>
          <RotateCcw className="size-5 text-warning" />
          <span className="flex-1 text-sm font-medium text-warning-fg">
            {t.exams.resume} ({t.exams.modes[session.mode]})
          </span>
          <Button size="sm" variant="primary" onClick={() => navigate(`/exams/${exam.id}/run`)}>
            {t.exams.resumeBtn}
          </Button>
          <Button size="sm" variant="ghost" onClick={discard}>
            {t.exams.discard}
          </Button>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="flex flex-col p-6">
          <span className="mb-3 flex size-10 items-center justify-center rounded-xl bg-aws-soft">
            <Timer className="size-5 text-aws" />
          </span>
          <h2 className="font-semibold">{t.exams.fullTitle}</h2>
          <p className="mt-1.5 mb-5 text-sm leading-relaxed text-muted">{t.exams.fullText(exam.questionCount, exam.minutes)}</p>
          <Button variant="primary" className="mt-auto" icon={<Play className="size-4" />} onClick={() => begin({ mode: 'full' })} data-start-full>
            {t.exams.startFull}
          </Button>
        </Card>

        <Card className="flex flex-col p-6">
          <span className="mb-3 flex size-10 items-center justify-center rounded-xl bg-accent-soft">
            <Zap className="size-5 text-accent" />
          </span>
          <h2 className="font-semibold">{t.exams.practiceTitle}</h2>
          <p className="mt-1.5 mb-4 text-sm leading-relaxed text-muted">{t.exams.practiceText}</p>
          <div className="mb-3 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setDomains([])}
              className={cn('rounded-full border px-2.5 py-1 text-[0.74rem]', domains.length === 0 ? 'border-accent/50 bg-accent-soft text-fg' : 'border-line text-muted hover:text-fg')}
            >
              {t.exams.allDomains}
            </button>
            {exam.domains.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => toggleDomain(d.id)}
                aria-pressed={domains.includes(d.id)}
                className={cn('rounded-full border px-2.5 py-1 text-[0.74rem]', domains.includes(d.id) ? 'border-accent/50 bg-accent-soft text-fg' : 'border-line text-muted hover:text-fg')}
              >
                {d.name}
              </button>
            ))}
          </div>
          <div className="mb-3 flex items-center gap-2 text-sm">
            <span className="text-muted">{t.exams.count}</span>
            {COUNTS.map((c) => (
              <button key={c} type="button" onClick={() => setCount(c)} className={cn('h-8 w-10 rounded-lg border text-[0.8rem] tabular-nums', count === c ? 'border-accent/50 bg-accent-soft' : 'border-line text-muted')}>
                {c}
              </button>
            ))}
          </div>
          <div className="mb-5 space-y-2 text-sm">
            <label className="flex items-center justify-between gap-2">
              <span className="text-muted">{t.exams.feedback}</span>
              <Toggle checked={feedback} onChange={setFeedback} label={t.exams.feedback} />
            </label>
            <label className="flex items-center justify-between gap-2">
              <span className="text-muted">{t.exams.timed}</span>
              <Toggle checked={timed} onChange={setTimed} label={t.exams.timed} />
            </label>
          </div>
          <Button variant="accent" className="mt-auto" icon={<Play className="size-4" />} onClick={() => begin({ mode: 'practice', domains, count, timed, feedback })} data-start-practice>
            {t.exams.startPractice}
          </Button>
        </Card>

        <Card className="flex flex-col p-6">
          <span className="mb-3 flex size-10 items-center justify-center rounded-xl bg-warning/10">
            <Target className="size-5 text-warning" />
          </span>
          <h2 className="font-semibold">{t.exams.mistakesTitle}</h2>
          <p className="mt-1.5 mb-4 text-sm leading-relaxed text-muted">{t.exams.mistakesText}</p>
          <p className="mb-5 text-sm font-medium">
            {mistakeCount ? (
              t.exams.mistakes(mistakeCount)
            ) : (
              <span className="flex items-center gap-1.5 text-success">
                <Check className="size-4" />
                {t.exams.noMistakes}
              </span>
            )}
          </p>
          <Button variant="secondary" className="mt-auto" disabled={!mistakeCount} onClick={() => begin({ mode: 'mistakes', feedback: true })} data-start-mistakes>
            {t.exams.startMistakes}
          </Button>
        </Card>
      </div>

      <div className="mt-8 grid gap-5 lg:grid-cols-2">
        <Card className="p-6">
          <h2 className="font-semibold">{t.exams.domains}</h2>
          <p className="mt-1 mb-4 text-[0.78rem] text-subtle">{t.exams.domainsNote}</p>
          <ul className="space-y-3">
            {exam.domains.map((d) => (
              <li key={d.id}>
                <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                  <span>
                    {d.name}{' '}
                    <span className="text-[0.74rem] text-subtle" dir="ltr">
                      ({d.englishName})
                    </span>
                  </span>
                  <span className="font-semibold tabular-nums">{d.weight}%</span>
                </div>
                <ProgressBar value={d.weight * 2.5} tone="accent" />
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-6">
          <h2 className="mb-4 font-semibold">{t.exams.history}</h2>
          {attempts.length === 0 ? (
            <p className="text-sm text-muted">{t.exams.noHistory}</p>
          ) : (
            <ul className="divide-y divide-line" data-history>
              {[...attempts].reverse().map((a) => (
                <li key={a.id}>
                  <Link to={`/exams/${exam.id}/attempts/${a.id}`} className="flex items-center gap-3 py-2.5 text-sm hover:text-fg">
                    <span className={cn('size-2 shrink-0 rounded-full', a.passed ? 'bg-success' : 'bg-warning')} />
                    <span className="flex-1">
                      {t.exams.modes[a.mode]} · <span className="text-muted">{timeAgo(a.finishedAt)}</span>
                    </span>
                    <span className="tabular-nums text-muted">
                      {a.correct}/{a.total}
                    </span>
                    <span className="w-12 text-end font-semibold tabular-nums">{a.scaled}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}
