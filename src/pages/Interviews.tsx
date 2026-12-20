import { Link } from 'react-router'
import { ArrowLeft, Award, BriefcaseBusiness, Clock, Users } from 'lucide-react'
import { interviews, interviewKey } from '@/data/interviews'
import { useLearningStore } from '@/store/learningStore'
import { Badge, DifficultyBadge, PageHeader } from '@/components/common/ui'
import { t } from '@/localization'

export default function Interviews() {
  const results = useLearningStore((s) => s.challengeResults)
  return (
    <div>
      <PageHeader title={t.interviews.title} subtitle={t.interviews.subtitle} />
      <div className="grid gap-5 md:grid-cols-2">
        {interviews.map((q) => {
          const r = results[interviewKey(q.id)]
          return (
            <Link key={q.id} to={`/interviews/${q.id}`} className="card group flex flex-col p-6 transition-colors hover:border-line-strong" data-interview-card={q.id}>
              <div className="flex items-start justify-between gap-3">
                <span className="flex size-11 items-center justify-center rounded-xl bg-sky-500/10">
                  <BriefcaseBusiness className="size-5 text-sky-fg" />
                </span>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {r?.passed && (
                    <Badge tone="success" icon={<Award className="size-3.5" />}>
                      {t.challenges.solved}
                    </Badge>
                  )}
                  <DifficultyBadge level={q.difficulty} />
                </div>
              </div>
              <h2 className="mt-4 text-lg leading-relaxed font-semibold">{q.title}</h2>
              <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-muted">{q.prompt}</p>
              <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-5 text-sm">
                <span className="flex items-center gap-3 text-muted">
                  <span className="flex items-center gap-1.5">
                    <Clock className="size-4" />
                    {t.interviews.minutes(q.minutes)}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Users className="size-4" />
                    <bdi dir="ltr">{q.peakUsers.toLocaleString('en-US')}</bdi>
                  </span>
                </span>
                {r ? (
                  <span className="text-muted">
                    {t.interviews.best}: <span className="font-semibold text-fg tabular-nums">{r.best}</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-medium text-aws">
                    {t.interviews.start}
                    <ArrowLeft className="size-4 transition-transform group-hover:-translate-x-1" />
                  </span>
                )}
              </div>
            </Link>
          )
        })}
      </div>
    </div>
  )
}
