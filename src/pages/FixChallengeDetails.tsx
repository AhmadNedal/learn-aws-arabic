import { useMemo } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowRight, CheckCircle2, Clock, Play, ShieldCheck, Wrench } from 'lucide-react'
import { fixChallengeById, fixKey } from '@/data/fixChallenges'
import { fixChallengeGraph, fixPillars } from '@/services/fixEvaluator'
import { useLearningStore } from '@/store/learningStore'
import { useArchitectureStore } from '@/store/architectureStore'
import { ArchitecturePreview } from '@/components/architecture/ArchitecturePreview'
import { Badge, Card, DifficultyBadge, EmptyState } from '@/components/common/ui'
import { Button, ButtonLink } from '@/components/common/Button'
import { t } from '@/localization'

export default function FixChallengeDetails() {
  const { fixId = '' } = useParams()
  const navigate = useNavigate()
  const c = fixChallengeById[fixId]
  const result = useLearningStore((s) => s.challengeResults[fixKey(fixId)])
  const active = useArchitectureStore((s) => s.challengeId === fixKey(fixId))
  const graph = useMemo(() => (c ? fixChallengeGraph(c) : null), [c])

  if (!c || !graph) return <EmptyState icon={<Wrench className="size-5" />} title={t.challenges.notFound} action={<ButtonLink to="/challenges">{t.challenges.backToChallenges}</ButtonLink>} />

  return (
    <div>
      <Link to="/challenges" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowRight className="size-4" />
        {t.challenges.backToChallenges}
      </Link>

      <Card className="mb-6 p-6 sm:p-8">
        <div className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
          <div className="max-w-3xl">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Badge tone="accent" icon={<Wrench className="size-3.5" />}>
                {t.fix.badge}
              </Badge>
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
            <h2 className="mt-5 mb-1.5 text-sm font-semibold text-muted">{t.fix.scenario}</h2>
            <p className="leading-loose text-fg/90">{c.scenario}</p>
          </div>
          <Button variant="primary" size="lg" icon={<Play className="size-4.5" />} onClick={() => navigate(`/builder?fix=${c.id}`)} data-start-fix>
            {active ? t.fix.resume : result ? t.challenges.retry : t.fix.start}
          </Button>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="overflow-hidden lg:col-span-2">
          <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
            <h2 className="font-semibold">{t.fix.preview}</h2>
            <Badge tone="warning">{t.fix.problemsCount(c.problems.length)}</Badge>
          </div>
          <div className="relative aspect-[16/8] bg-bg-2" data-fix-preview>
            <ArchitecturePreview graph={graph} className="absolute inset-0 size-full p-5" />
          </div>
        </Card>
        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">{t.fix.pillarsTitle}</h2>
            <div className="flex flex-wrap gap-1.5">
              {fixPillars(c).map((p) => (
                <Badge key={p}>{t.fix.pillars[p]}</Badge>
              ))}
            </div>
          </Card>
          <Card className="p-5">
            <h2 className="mb-3 flex items-center gap-2 font-semibold">
              <ShieldCheck className="size-4.5 text-success" />
              {t.fix.keepTitle}
            </h2>
            <ul className="space-y-2">
              {c.keep.map((k) => (
                <li key={k.label} className="flex items-start gap-2 text-sm leading-relaxed">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                  {k.label}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      <Card className="mt-5 p-5">
        <h2 className="mb-3 font-semibold">{t.fix.howItWorks}</h2>
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {t.fix.steps.map((s, i) => (
            <li key={s} className="flex items-start gap-2.5 text-sm leading-relaxed">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent/15 text-xs font-semibold text-accent-fg">{i + 1}</span>
              {s}
            </li>
          ))}
        </ol>
      </Card>
    </div>
  )
}
