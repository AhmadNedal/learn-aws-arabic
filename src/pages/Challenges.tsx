import { Link } from 'react-router'
import { ArrowLeft, Award, Clock, Trophy, Wrench } from 'lucide-react'
import { challenges } from '@/data/challenges'
import { fixChallenges, fixKey } from '@/data/fixChallenges'
import { fixPillars } from '@/services/fixEvaluator'
import { useLearningStore } from '@/store/learningStore'
import { Badge, DifficultyBadge, PageHeader } from '@/components/common/ui'
import { t } from '@/localization'

function Card({
  to,
  icon,
  tone,
  title,
  text,
  difficulty,
  minutes,
  result,
  extra,
}: {
  to: string
  icon: React.ReactNode
  tone: string
  title: string
  text: string
  difficulty: React.ComponentProps<typeof DifficultyBadge>['level']
  minutes: number
  result?: { best: number; passed: boolean }
  extra?: React.ReactNode
}) {
  return (
    <Link to={to} className="card group flex flex-col p-6 transition-colors hover:border-line-strong">
      <div className="flex items-start justify-between gap-3">
        <span className={`flex size-11 items-center justify-center rounded-xl ${tone}`}>{icon}</span>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {result?.passed && (
            <Badge tone="success" icon={<Award className="size-3.5" />}>
              {t.challenges.solved}
            </Badge>
          )}
          <DifficultyBadge level={difficulty} />
        </div>
      </div>
      <h3 className="mt-4 text-lg font-semibold leading-relaxed">{title}</h3>
      <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-muted">{text}</p>
      {extra}
      <div className="mt-auto flex items-center justify-between pt-5 text-sm">
        <span className="flex items-center gap-1.5 text-muted">
          <Clock className="size-4" />
          {t.common.minutesCount(minutes)}
        </span>
        {result ? (
          <span className="text-muted">
            {t.challenges.best}: <span className="font-semibold text-fg tabular-nums">{result.best}</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 font-medium text-aws">
            {t.challenges.start}
            <ArrowLeft className="size-4 transition-transform group-hover:-translate-x-1" />
          </span>
        )}
      </div>
    </Link>
  )
}

function Section({ id, icon, title, hint, children }: { id: string; icon: React.ReactNode; title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="mb-12" aria-labelledby={id}>
      <div className="mb-5 flex items-start gap-3">
        {icon}
        <div>
          <h2 id={id} className="text-xl font-semibold">
            {title}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">{hint}</p>
        </div>
      </div>
      <div className="grid gap-5 md:grid-cols-2">{children}</div>
    </section>
  )
}

export default function Challenges() {
  const results = useLearningStore((s) => s.challengeResults)
  return (
    <div>
      <PageHeader title={t.challenges.title} subtitle={t.challenges.subtitle} />
      <Section id="fix-section" icon={<Wrench className="mt-1 size-5 text-accent" />} title={t.challenges.fixSection} hint={t.challenges.fixSectionHint}>
        {fixChallenges.map((c) => (
          <Card
            key={c.id}
            to={`/challenges/fix/${c.id}`}
            icon={<Wrench className="size-5 text-accent" />}
            tone="bg-accent/10"
            title={c.title}
            text={c.scenario}
            difficulty={c.difficulty}
            minutes={c.minutes}
            result={results[fixKey(c.id)]}
            extra={
              <div className="mt-3 flex flex-wrap gap-1.5" data-fix-card={c.id}>
                <Badge tone="warning">{t.fix.problemsCount(c.problems.length)}</Badge>
                {fixPillars(c).map((p) => (
                  <Badge key={p}>{t.fix.pillars[p]}</Badge>
                ))}
              </div>
            }
          />
        ))}
      </Section>
      <Section id="build-section" icon={<Trophy className="mt-1 size-5 text-warning" />} title={t.challenges.buildSection} hint={t.challenges.buildSectionHint}>
        {challenges.map((c) => (
          <Card
            key={c.id}
            to={`/challenges/${c.id}`}
            icon={<Trophy className="size-5 text-warning" />}
            tone="bg-warning/10"
            title={c.title}
            text={c.scenario}
            difficulty={c.difficulty}
            minutes={c.minutes}
            result={results[c.id]}
          />
        ))}
      </Section>
    </div>
  )
}
