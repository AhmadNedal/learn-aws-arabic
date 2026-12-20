import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { BookOpen, CalendarDays, Check, ClipboardCheck, Flame, ImageDown, Share2, Timer, Wrench, X } from 'lucide-react'
import { dailyFor, isCorrect } from '@/data/daily'
import { serviceById } from '@/data/awsServices'
import { useLearningStore } from '@/store/learningStore'
import { useBadgeContext } from '@/hooks/useAchievements'
import { toast } from '@/store/uiStore'
import { questionStory, resultStory, shareImage, SITE_HOST } from '@/services/dailyStory'
import { Badge, Card, DifficultyBadge, PageHeader } from '@/components/common/ui'
import { Button, ButtonLink } from '@/components/common/Button'
import { GlossaryText } from '@/components/glossary/GlossaryText'
import { dateKey } from '@/utils/format'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const dateFmt = new Intl.DateTimeFormat('ar', { weekday: 'long', day: 'numeric', month: 'long', numberingSystem: 'latn' })
const dayFmt = new Intl.DateTimeFormat('ar', { weekday: 'short', numberingSystem: 'latn' })

function useNow() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(id)
  }, [])
  return now
}

const pad = (n: number) => String(n).padStart(2, '0')

export default function Daily() {
  const now = useNow()
  const key = dateKey(now)
  const d = useMemo(() => dailyFor(key), [key])
  const answer = useLearningStore((s) => s.daily?.[key])
  const daily = useLearningStore((s) => s.daily)
  const answerDaily = useLearningStore((s) => s.answerDaily)
  const { streak } = useBadgeContext()
  const [picked, setPicked] = useState<number[]>([])
  const [busy, setBusy] = useState<'result' | 'question' | null>(null)

  useEffect(() => setPicked([]), [key])

  const q = d.question
  const multi = q.answers.length > 1
  const done = !!answer
  const selected = done ? answer.picks : picked
  const domain = d.exam.domains.find((x) => x.id === q.domain)
  const dateLabel = dateFmt.format(now)

  const midnight = new Date(now)
  midnight.setHours(24, 0, 0, 0)
  const left = Math.max(0, Math.floor((midnight.getTime() - now.getTime()) / 1000))
  const countdown = `${pad(Math.floor(left / 3600))}:${pad(Math.floor((left % 3600) / 60))}:${pad(left % 60)}`

  const week = useMemo(() => {
    const out: { key: string; label: string; state: 'correct' | 'wrong' | 'missed' | 'today' }[] = []
    const base = new Date()
    for (let i = 6; i >= 0; i--) {
      const day = new Date(base)
      day.setDate(day.getDate() - i)
      const k = dateKey(day)
      const a = daily?.[k]
      out.push({ key: k, label: dayFmt.format(day), state: a ? (a.correct ? 'correct' : 'wrong') : i === 0 ? 'today' : 'missed' })
    }
    return out
  }, [key, daily])

  const toggle = (oi: number) => {
    if (done) return
    if (!multi) return setPicked([oi])
    setPicked((p) => (p.includes(oi) ? p.filter((x) => x !== oi) : p.length >= q.answers.length ? [...p.slice(1), oi] : [...p, oi]))
  }

  const submit = () => {
    if (picked.length !== q.answers.length) return
    answerDaily(key, { questionId: q.id, picks: picked, correct: isCorrect(q, picked) })
  }

  const share = async (kind: 'result' | 'question') => {
    if (busy) return
    setBusy(kind)
    try {
      const blob = kind === 'result' && answer ? await resultStory(d, dateLabel, { correct: answer.correct, streak: Math.max(1, streak.current) }) : await questionStory(d, dateLabel)
      const res = await shareImage(blob, `sahaba-daily-${d.number}${kind === 'question' ? '-question' : ''}.png`, `${t.daily.shareText(d.number)} https://${SITE_HOST}/daily`)
      if (res === 'downloaded') toast(t.daily.downloaded)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        eyebrow={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="aws" icon={<CalendarDays className="size-3.5" />}>
              {t.daily.number(d.number)}
            </Badge>
            <span className="text-[0.8rem] text-muted">{dateLabel}</span>
          </div>
        }
        title={t.daily.title}
        subtitle={t.daily.subtitle}
        actions={
          <div className="flex items-center gap-2 rounded-xl border border-aws/25 bg-aws-soft px-3.5 py-2 text-sm font-medium text-aws" data-daily-streak>
            <Flame className="size-4" />
            {t.daily.streak(streak.current)}
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-5 sm:p-7 lg:col-span-2" data-daily-card>
          <div className="mb-4 flex flex-wrap items-center gap-2 text-[0.76rem]">
            <Badge tone="accent">
              <bdi dir="ltr">{d.exam.code}</bdi>
            </Badge>
            {domain && <span className="text-muted">{domain.name}</span>}
          </div>
          <h2 className="text-[1.08rem] leading-loose font-medium" data-daily-question>
            <GlossaryText text={q.question} />
          </h2>
          {multi && <p className="mt-1 text-[0.8rem] font-medium text-accent">{t.daily.chooseMany(q.answers.length)}</p>}

          <div className="mt-5 space-y-2.5" role={multi ? 'group' : 'radiogroup'}>
            {d.order.map((oi, pos) => {
              const isSel = selected.includes(oi)
              const isAns = q.answers.includes(oi)
              return (
                <button
                  key={oi}
                  type="button"
                  role={multi ? 'checkbox' : 'radio'}
                  aria-checked={isSel}
                  disabled={done}
                  onClick={() => toggle(oi)}
                  data-daily-option={pos}
                  className={cn(
                    'flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-start text-[0.9rem] leading-relaxed transition-colors',
                    done && isAns
                      ? 'border-success/60 bg-success/[0.08]'
                      : done && isSel
                        ? 'border-danger/60 bg-danger/[0.08]'
                        : isSel
                          ? 'border-accent/70 bg-accent-soft'
                          : 'border-line hover:border-line-strong hover:bg-tint/[0.02]',
                    done && 'cursor-default',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 flex size-6 shrink-0 items-center justify-center border text-[0.72rem] font-semibold',
                      multi ? 'rounded-md' : 'rounded-full',
                      isSel ? 'border-accent bg-accent text-[#0b0f1f]' : 'border-line-strong text-muted',
                    )}
                  >
                    {done && isAns ? <Check className="size-3.5" /> : done && isSel ? <X className="size-3.5" /> : pos + 1}
                  </span>
                  <span className="flex-1">{q.options[oi]}</span>
                </button>
              )
            })}
          </div>

          {!done ? (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <Button variant="ghost" size="sm" onClick={() => share('question')} disabled={!!busy} icon={<ImageDown className="size-4" />} data-daily-story>
                {busy === 'question' ? t.daily.making : t.daily.questionStory}
              </Button>
              <Button variant="accent" onClick={submit} disabled={picked.length !== q.answers.length} data-daily-submit>
                {t.daily.submit}
              </Button>
            </div>
          ) : (
            <>
              <div className={cn('mt-5 rounded-xl border p-4', answer.correct ? 'border-success/30 bg-success-tint' : 'border-danger/30 bg-danger-tint')} data-daily-feedback={answer.correct ? 'correct' : 'wrong'}>
                <div className={cn('mb-1.5 flex items-center gap-1.5 text-sm font-semibold', answer.correct ? 'text-success-fg' : 'text-danger-fg')}>
                  {answer.correct ? <Check className="size-4" /> : <X className="size-4" />}
                  {answer.correct ? t.daily.correct : t.daily.wrong}
                </div>
                <p className="text-[0.86rem] leading-relaxed text-body">
                  <GlossaryText text={q.explanation} />
                </p>
                {q.services && q.services.some((s) => serviceById[s]?.learnable) && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-[0.72rem] text-subtle">{t.daily.related}:</span>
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
              </div>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                <Button variant="ghost" size="sm" onClick={() => share('question')} disabled={!!busy} icon={<ImageDown className="size-4" />} data-daily-story>
                  {busy === 'question' ? t.daily.making : t.daily.questionStory}
                </Button>
                <Button variant="primary" onClick={() => share('result')} disabled={!!busy} icon={<Share2 className="size-4" />} data-daily-share>
                  {busy === 'result' ? t.daily.making : t.daily.shareResult}
                </Button>
              </div>
            </>
          )}
        </Card>

        <div className="space-y-6">
          <Card className="p-5">
            <div className="flex items-center gap-2 text-[0.8rem] text-muted">
              <Timer className="size-4" />
              {t.daily.next}
            </div>
            <div dir="ltr" className="mt-1 text-end font-mono text-2xl font-semibold tabular-nums" data-daily-countdown>
              {countdown}
            </div>
            <div className="mt-5 text-[0.8rem] text-muted">{t.daily.week}</div>
            <div className="mt-2 grid grid-cols-7 gap-1.5" data-daily-week>
              {week.map((w) => (
                <div key={w.key} className="flex flex-col items-center gap-1">
                  <span
                    title={w.state === 'correct' ? t.daily.weekCorrect : w.state === 'wrong' ? t.daily.weekWrong : t.daily.weekMissed}
                    className={cn(
                      'flex size-8 items-center justify-center rounded-lg border',
                      w.state === 'correct' && 'border-success/40 bg-success/15 text-success',
                      w.state === 'wrong' && 'border-danger/40 bg-danger/10 text-danger',
                      w.state === 'missed' && 'border-line bg-tint/[0.03]',
                      w.state === 'today' && 'border-aws/50 border-dashed',
                    )}
                  >
                    {w.state === 'correct' ? <Check className="size-4" /> : w.state === 'wrong' ? <X className="size-4" /> : null}
                  </span>
                  <span className="text-[0.64rem] text-subtle">{w.label}</span>
                </div>
              ))}
            </div>
            <p className="mt-4 text-[0.76rem] text-subtle">{t.daily.total(Object.keys(daily ?? {}).length)}</p>
          </Card>

          <Card className="p-5" data-daily-fix>
            <div className="flex items-center gap-2 text-[0.8rem] font-semibold">
              <Wrench className="size-4 text-aws" />
              {t.daily.fixTitle}
            </div>
            <p className="mt-1 text-[0.76rem] leading-relaxed text-muted">{t.daily.fixText}</p>
            <h3 className="mt-3 font-semibold">{d.fix.title}</h3>
            <div className="mt-1.5 flex items-center gap-2 text-[0.76rem] text-muted">
              <DifficultyBadge level={d.fix.difficulty} />
              <span>{t.common.minutesCount(d.fix.minutes)}</span>
            </div>
            <ButtonLink to={`/challenges/fix/${d.fix.id}`} variant="secondary" size="sm" className="mt-4 w-full">
              {t.daily.fixOpen}
            </ButtonLink>
          </Card>

          <Link to={`/exams/${d.exam.id}`} className="flex items-center gap-2 rounded-xl border border-line px-4 py-3 text-[0.8rem] text-muted transition-colors hover:border-line-strong hover:text-fg">
            <ClipboardCheck className="size-4 text-accent" />
            {t.daily.practice}
          </Link>
        </div>
      </div>
    </div>
  )
}
