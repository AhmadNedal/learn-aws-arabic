import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowRight, BriefcaseBusiness, ChevronDown, Clock, MessageCircleQuestion, Play, Users } from 'lucide-react'
import { interviewById, interviewKey } from '@/data/interviews'
import { useLearningStore } from '@/store/learningStore'
import { useArchitectureStore } from '@/store/architectureStore'
import { Badge, Card, DifficultyBadge, EmptyState } from '@/components/common/ui'
import { Button, ButtonLink } from '@/components/common/Button'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

export function Clarifications({ items, compact = false }: { items: { q: string; a: string }[]; compact?: boolean }) {
  const [open, setOpen] = useState<Set<number>>(new Set())
  return (
    <ul className={cn('space-y-2', compact && 'space-y-1.5')}>
      {items.map((x, i) => {
        const shown = open.has(i)
        return (
          <li key={x.q}>
            <button
              type="button"
              onClick={() => setOpen(new Set(shown ? [...open].filter((k) => k !== i) : [...open, i]))}
              className="flex w-full items-start gap-2 rounded-xl border border-line px-3 py-2 text-start text-sm hover:border-line-strong"
              aria-expanded={shown}
              data-clarify={i}
            >
              <MessageCircleQuestion className="mt-0.5 size-4 shrink-0 text-accent" />
              <span className="flex-1">
                <span className="font-medium">{x.q}</span>
                {shown && <span className="mt-1 block text-muted">{x.a}</span>}
              </span>
              <ChevronDown className={cn('mt-0.5 size-4 shrink-0 text-muted transition-transform', shown && 'rotate-180')} />
            </button>
          </li>
        )
      })}
    </ul>
  )
}

export function RequirementLists({ functional, nonFunctional }: { functional: string[]; nonFunctional: string[] }) {
  const list = (title: string, items: string[], dot: string) => (
    <div>
      <h3 className="mb-2 text-sm font-semibold text-muted">{title}</h3>
      <ul className="space-y-1.5">
        {items.map((x) => (
          <li key={x} className="flex items-start gap-2 text-sm leading-relaxed">
            <span className={cn('mt-2 block size-1.5 shrink-0 rounded-full', dot)} />
            {x}
          </li>
        ))}
      </ul>
    </div>
  )
  return (
    <div className="grid gap-5 md:grid-cols-2">
      {list(t.interviews.functional, functional, 'bg-aws')}
      {list(t.interviews.nonFunctional, nonFunctional, 'bg-accent')}
    </div>
  )
}

export default function InterviewDetails() {
  const { interviewId = '' } = useParams()
  const navigate = useNavigate()
  const q = interviewById[interviewId]
  const result = useLearningStore((s) => s.challengeResults[interviewKey(interviewId)])
  const active = useArchitectureStore((s) => s.challengeId === interviewKey(interviewId))
  if (!q) return <EmptyState icon={<BriefcaseBusiness className="size-5" />} title={t.interviews.notFound} action={<ButtonLink to="/interviews">{t.interviews.back}</ButtonLink>} />
  return (
    <div>
      <Link to="/interviews" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowRight className="size-4" />
        {t.interviews.back}
      </Link>
      <Card className="mb-6 p-6 sm:p-8">
        <div className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
          <div className="max-w-3xl">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <DifficultyBadge level={q.difficulty} />
              <Badge icon={<Clock className="size-3.5" />}>{t.interviews.minutes(q.minutes)}</Badge>
              <Badge icon={<Users className="size-3.5" />}>{t.interviews.peak(q.peakUsers.toLocaleString('en-US'))}</Badge>
              {result && (
                <Badge tone={result.passed ? 'success' : 'warning'}>
                  {t.interviews.best}: {result.best}
                </Badge>
              )}
            </div>
            <h1 className="text-2xl leading-relaxed font-bold tracking-tight sm:text-3xl">{q.title}</h1>
            <p className="mt-4 leading-loose text-fg/90">{q.prompt}</p>
          </div>
          <Button variant="primary" size="lg" icon={<Play className="size-4.5" />} onClick={() => navigate(`/builder?interview=${q.id}`)} data-start-interview>
            {active ? t.interviews.resume : result ? t.interviews.retry : t.interviews.start}
          </Button>
        </div>
      </Card>
      <Card className="mb-5 p-6">
        <RequirementLists functional={q.functional} nonFunctional={q.nonFunctional} />
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-6">
          <h2 className="mb-1 font-semibold">{t.interviews.clarifyTitle}</h2>
          <p className="mb-3 text-sm text-muted">{t.interviews.clarifyHint}</p>
          <Clarifications items={q.clarifications} />
        </Card>
        <Card className="p-6">
          <h2 className="mb-3 font-semibold">{t.interviews.howTitle}</h2>
          <ol className="space-y-2.5">
            {t.interviews.how.map((s, i) => (
              <li key={s} className="flex items-start gap-2.5 text-sm leading-relaxed">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-sky-500/15 text-xs font-semibold text-sky-fg">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </div>
  )
}
