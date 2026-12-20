import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router'
import { Check, ChevronLeft, ChevronRight, Clock, Flag, LayoutGrid, LogOut, X } from 'lucide-react'
import { examById, questionById, type ExamId } from '@/data/exams'
import { isCorrect, useExamSession } from '@/services/examEngine'
import { ask, toast } from '@/store/uiStore'
import { Button, IconButton } from '@/components/common/Button'
import { ProgressBar } from '@/components/common/ui'
import { GlossaryText } from '@/components/glossary/GlossaryText'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

function formatClock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

export default function ExamRunner() {
  const { examId } = useParams()
  const navigate = useNavigate()
  const session = useExamSession((s) => s.session)
  const { select, check, toggleFlag, go, finish } = useExamSession.getState()
  const [now, setNow] = useState(() => Date.now())
  const [mapOpen, setMapOpen] = useState(false)
  // بعد التسليم ننتقل للنتيجة، فلا نعيد التوجيه لصفحة الامتحان عندما تختفي الجلسة
  const finishing = useRef(false)

  const exam = examById[examId as ExamId]
  const active = session && session.examId === examId ? session : null

  const submit = useCallback(
    (timedOut = false) => {
      finishing.current = true
      const attempt = finish(timedOut)
      if (!attempt) {
        finishing.current = false
        return
      }
      if (timedOut) toast(t.exams.timeUp, 'info')
      navigate(`/exams/${attempt.examId}/attempts/${attempt.id}`, { replace: true })
    },
    [finish, navigate],
  )

  // المؤقت: التسليم تلقائياً عند انتهاء الوقت
  useEffect(() => {
    if (!active?.deadline) return
    const h = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(h)
  }, [active?.deadline])
  useEffect(() => {
    if (active?.deadline && now >= active.deadline) submit(true)
  }, [now, active?.deadline, submit])

  const qid = active?.questionIds[active.index]
  const question = qid ? questionById[qid] : undefined
  const order = useMemo(() => (qid && active ? active.order[qid] : []), [qid, active])
  const selected = (qid && active?.answers[qid]) || []
  const checked = Boolean(qid && active?.checked[qid])
  const multi = (question?.answers.length ?? 1) > 1
  const last = active ? active.index === active.questionIds.length - 1 : false

  const confirmFinish = useCallback(async () => {
    if (!active) return
    const unanswered = active.questionIds.filter((id) => !active.answers[id]?.length).length
    const r = await ask({ title: t.exams.finishTitle, message: t.exams.finishText(unanswered, active.flagged.length), confirmLabel: t.exams.finishConfirm })
    if (r === 'confirm') submit(false)
  }, [active, submit])

  const next = useCallback(() => {
    if (!active || !qid) return
    // في وضع التعلم نتحقق أولاً ثم ننتقل
    if (active.feedback && !checked && selected.length) return check(qid)
    if (last) return void confirmFinish()
    go(active.index + 1)
  }, [active, qid, checked, selected.length, last, check, go, confirmFinish])

  // اختصارات لوحة المفاتيح
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!active || !qid || document.querySelector('[role="dialog"]')) return
      const n = Number(e.key)
      if (n >= 1 && n <= order.length) {
        select(qid, order[n - 1])
        e.preventDefault()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        next()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, qid, order, select, next])

  if (!exam) return <Navigate to="/exams" replace />
  if (!active || !question || !qid) return finishing.current ? null : <Navigate to={`/exams/${exam.id}`} replace />

  const remaining = active.deadline ? active.deadline - now : null
  const answeredCount = active.questionIds.filter((id) => active.answers[id]?.length).length
  const correctNow = checked && isCorrect(question, selected)
  const flagged = active.flagged.includes(qid)

  const navigator = (
    <div>
      <div className="mb-3 grid grid-cols-8 gap-1.5 sm:grid-cols-10 lg:grid-cols-6" data-navigator>
        {active.questionIds.map((id, i) => {
          const answered = Boolean(active.answers[id]?.length)
          const isFlag = active.flagged.includes(id)
          const isChecked = active.feedback && active.checked[id]
          const ok = isChecked && isCorrect(questionById[id], active.answers[id])
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                go(i)
                setMapOpen(false)
              }}
              aria-label={t.exams.questionOf(i + 1, active.questionIds.length)}
              aria-current={i === active.index}
              className={cn(
                'relative flex h-8 items-center justify-center rounded-lg border text-[0.74rem] tabular-nums transition-colors',
                i === active.index
                  ? 'border-aws bg-aws-soft font-semibold text-fg'
                  : isChecked
                    ? ok
                      ? 'border-success/40 bg-success/10 text-success'
                      : 'border-danger/40 bg-danger/10 text-danger'
                    : answered
                      ? 'border-accent/40 bg-accent-soft text-fg'
                      : 'border-line text-muted hover:text-fg',
              )}
            >
              {i + 1}
              {isFlag && <span className="absolute -top-1 -left-1 size-2.5 rounded-full bg-warning ring-2 ring-[var(--color-bg)]" />}
            </button>
          )
        })}
      </div>
      <div className="flex flex-wrap gap-3 text-[0.7rem] text-subtle">
        <span className="flex items-center gap-1">
          <span className="size-2.5 rounded-sm bg-accent-soft ring-1 ring-accent/40" />
          {t.exams.legendAnswered}
        </span>
        <span className="flex items-center gap-1">
          <span className="size-2.5 rounded-full bg-warning" />
          {t.exams.legendFlagged}
        </span>
        <span className="flex items-center gap-1">
          <span className="size-2.5 rounded-sm bg-aws-soft ring-1 ring-aws" />
          {t.exams.legendCurrent}
        </span>
      </div>
    </div>
  )

  return (
    <div className="mx-auto max-w-5xl" data-exam-runner={active.mode}>
      {/* الشريط العلوي */}
      <div className="sticky top-16 z-20 -mx-4 mb-5 flex flex-wrap items-center gap-3 border-b border-line bg-bg/90 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
        <div className="min-w-0">
          <div className="text-[0.74rem] text-subtle">
            <span className="font-mono" dir="ltr">
              {exam.code}
            </span>{' '}
            · {t.exams.modes[active.mode]}
          </div>
          <div className="text-sm font-semibold">{t.exams.questionOf(active.index + 1, active.questionIds.length)}</div>
        </div>
        <div className="hidden min-w-32 flex-1 sm:block">
          <ProgressBar value={(answeredCount / active.questionIds.length) * 100} tone="accent" />
        </div>
        {remaining !== null && (
          <div
            className={cn('flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-mono text-sm tabular-nums', remaining < 5 * 60_000 ? 'border-danger/40 bg-danger-tint text-danger-fg' : 'border-line')}
            aria-label={t.exams.timeLeft}
            role="timer"
            dir="ltr"
            data-timer
          >
            <Clock className="size-4" />
            {formatClock(remaining)}
          </div>
        )}
        <div className="ms-auto flex items-center gap-1.5">
          <IconButton label={t.exams.navigator} onClick={() => setMapOpen(!mapOpen)} className="lg:hidden" active={mapOpen}>
            <LayoutGrid className="size-4" />
          </IconButton>
          <Button size="sm" variant="primary" onClick={confirmFinish} data-finish>
            {t.exams.finish}
          </Button>
          <IconButton
            label={t.exams.exit}
            onClick={async () => {
              const r = await ask({ title: t.exams.exitTitle, message: t.exams.exitText, confirmLabel: t.exams.exit })
              if (r === 'confirm') navigate(`/exams/${exam.id}`)
            }}
          >
            <LogOut className="size-4" />
          </IconButton>
        </div>
      </div>

      {mapOpen && <div className="card mb-5 p-4 lg:hidden">{navigator}</div>}

      <div className="grid gap-6 lg:grid-cols-[1fr_260px]">
        <div>
          <div className="card p-5 sm:p-7" data-question={qid}>
            <div className="mb-4 flex items-start justify-between gap-3">
              <span className="text-[0.74rem] text-subtle">{exam.domains.find((d) => d.id === question.domain)?.name}</span>
              <button
                type="button"
                onClick={() => toggleFlag(qid)}
                aria-pressed={flagged}
                className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-[0.76rem] transition-colors', flagged ? 'bg-warning/15 text-warning' : 'text-muted hover:text-fg')}
                data-flag
              >
                <Flag className={cn('size-3.5', flagged && 'fill-current')} />
                {flagged ? t.exams.unflag : t.exams.flag}
              </button>
            </div>
            <h1 className="text-[1.05rem] leading-loose font-medium">
              <GlossaryText text={question.question} />
            </h1>
            {multi && <p className="mt-1 text-[0.8rem] font-medium text-accent">{t.exams.chooseTwo}</p>}

            <div className="mt-5 space-y-2.5" role={multi ? 'group' : 'radiogroup'}>
              {order.map((oi, pos) => {
                const isSel = selected.includes(oi)
                const isAns = question.answers.includes(oi)
                const reveal = checked
                return (
                  <button
                    key={oi}
                    type="button"
                    role={multi ? 'checkbox' : 'radio'}
                    aria-checked={isSel}
                    disabled={checked}
                    onClick={() => select(qid, oi)}
                    className={cn(
                      'flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-start text-[0.9rem] leading-relaxed transition-colors',
                      reveal && isAns
                        ? 'border-success/60 bg-success/[0.08]'
                        : reveal && isSel
                          ? 'border-danger/60 bg-danger/[0.08]'
                          : isSel
                            ? 'border-accent/70 bg-accent-soft'
                            : 'border-line hover:border-line-strong hover:bg-tint/[0.02]',
                      checked && 'cursor-default',
                    )}
                    data-option={pos}
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex size-6 shrink-0 items-center justify-center border text-[0.72rem] font-semibold',
                        multi ? 'rounded-md' : 'rounded-full',
                        isSel ? 'border-accent bg-accent text-[#0b0f1f]' : 'border-line-strong text-muted',
                      )}
                    >
                      {reveal && isAns ? <Check className="size-3.5" /> : reveal && isSel ? <X className="size-3.5" /> : pos + 1}
                    </span>
                    <span className="flex-1">{question.options[oi]}</span>
                  </button>
                )
              })}
            </div>

            {checked && (
              <div className={cn('mt-5 rounded-xl border p-4', correctNow ? 'border-success/30 bg-success-tint' : 'border-danger/30 bg-danger-tint')} data-feedback={correctNow ? 'correct' : 'wrong'}>
                <div className={cn('mb-1.5 flex items-center gap-1.5 text-sm font-semibold', correctNow ? 'text-success-fg' : 'text-danger-fg')}>
                  {correctNow ? <Check className="size-4" /> : <X className="size-4" />}
                  {correctNow ? t.exams.correct : t.exams.wrong}
                </div>
                <p className="text-[0.86rem] leading-relaxed text-body">
                  <GlossaryText text={question.explanation} />
                </p>
              </div>
            )}
          </div>

          <div className="mt-4 flex items-center justify-between gap-3">
            <Button variant="ghost" icon={<ChevronRight className="size-4" />} onClick={() => go(active.index - 1)} disabled={active.index === 0}>
              {t.exams.prev}
            </Button>
            <p className="hidden text-center text-[0.72rem] text-subtle md:block">{t.exams.shortcuts}</p>
            {active.feedback && !checked ? (
              <Button variant="accent" onClick={() => check(qid)} disabled={selected.length !== question.answers.length} data-check>
                {t.exams.check}
              </Button>
            ) : last ? (
              <Button variant="primary" onClick={confirmFinish}>
                {t.exams.finish}
              </Button>
            ) : (
              <Button variant="secondary" iconEnd={<ChevronLeft className="size-4" />} onClick={() => go(active.index + 1)} data-next>
                {t.exams.next}
              </Button>
            )}
          </div>
        </div>

        <aside className="hidden lg:block">
          <div className="card sticky top-24 p-4">
            <h2 className="mb-3 text-sm font-semibold">{t.exams.navigator}</h2>
            {navigator}
          </div>
        </aside>
      </div>
    </div>
  )
}
