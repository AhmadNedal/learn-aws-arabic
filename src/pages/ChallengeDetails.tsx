import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowRight, Clock, Eye, Flag, ListChecks, Lock, Play, ShieldAlert, Target, Trophy } from 'lucide-react'
import { challengeById } from '@/data/challenges'
import { serviceById } from '@/data/awsServices'
import { useLearningStore } from '@/store/learningStore'
import { Badge, Card, DifficultyBadge, EmptyState } from '@/components/common/ui'
import { Button, ButtonLink } from '@/components/common/Button'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { t } from '@/localization'

function List({ title, items, icon }: { title: string; items: string[]; icon: React.ReactNode }) {
  return (
    <Card className="p-5">
      <h2 className="mb-3 flex items-center gap-2 font-semibold">
        {icon}
        {title}
      </h2>
      <ul className="space-y-2">
        {items.map((x) => (
          <li key={x} className="flex items-start gap-2.5 text-sm leading-relaxed">
            <span className="mt-2 block size-1.5 shrink-0 rounded-full bg-aws" />
            {x}
          </li>
        ))}
      </ul>
    </Card>
  )
}

export default function ChallengeDetails() {
  const { challengeId = '' } = useParams()
  const navigate = useNavigate()
  const c = challengeById[challengeId]
  const result = useLearningStore((s) => s.challengeResults[challengeId])
  const [reveal, setReveal] = useState(false)

  if (!c) return <EmptyState icon={<Trophy className="size-5" />} title={t.challenges.notFound} action={<ButtonLink to="/challenges">{t.challenges.backToChallenges}</ButtonLink>} />

  return (
    <div>
      <Link to="/challenges" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowRight className="size-4" />
        {t.challenges.backToChallenges}
      </Link>

      <Card className="mb-8 p-6 sm:p-8">
        <div className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
          <div className="max-w-3xl">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <DifficultyBadge level={c.difficulty} />
              <Badge icon={<Clock className="size-3.5" />}>
                {t.challenges.estimated}: {t.common.minutesCount(c.minutes)}
              </Badge>
              {result && (
                <Badge tone={result.passed ? 'success' : 'warning'}>
                  {t.challenges.best}: {result.best}
                </Badge>
              )}
            </div>
            <h1 className="text-2xl leading-relaxed font-bold tracking-tight sm:text-3xl">{c.title}</h1>
            <h2 className="mt-5 mb-1.5 text-sm font-semibold text-muted">{t.challenges.scenario}</h2>
            <p className="leading-loose text-fg/90">{c.scenario}</p>
          </div>
          <Button variant="primary" size="lg" icon={<Play className="size-4.5" />} onClick={() => navigate(`/builder?challenge=${c.id}`)}>
            {result ? t.challenges.retry : t.challenges.start}
          </Button>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-3">
        <List title={t.challenges.requirements} items={c.requirements} icon={<ListChecks className="size-4.5 text-aws" />} />
        <List title={t.challenges.constraints} items={c.constraints} icon={<ShieldAlert className="size-4.5 text-danger" />} />
        <List title={t.challenges.objectives} items={c.objectives} icon={<Target className="size-4.5 text-accent" />} />
      </div>

      <Card className="mt-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 font-semibold">
            <Flag className="size-4.5 text-muted" />
            {t.challenges.suggested}
          </h2>
          {!reveal && (
            <Button size="sm" variant="secondary" icon={<Eye className="size-4" />} onClick={() => setReveal(true)}>
              {t.challenges.revealSuggested}
            </Button>
          )}
        </div>
        {reveal ? (
          <div className="mt-4 flex flex-wrap gap-2">
            {c.suggestedServices.map((id) => (
              <Link key={id} to={`/services/${id}`} className="flex items-center gap-2 rounded-xl border border-line py-1 ps-1 pe-3 text-sm hover:border-line-strong">
                <ServiceIcon serviceId={id} size={26} />
                <bdi dir="ltr">{serviceById[id]?.shortName}</bdi>
              </Link>
            ))}
          </div>
        ) : (
          <p className="mt-3 flex items-center gap-2 text-sm text-muted">
            <Lock className="size-4" />
            {t.challenges.hiddenSuggested}
          </p>
        )}
      </Card>
    </div>
  )
}
