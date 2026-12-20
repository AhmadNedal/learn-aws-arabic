import { useMemo } from 'react'
import { Link } from 'react-router'
import { ArrowLeft, Clock, Layers, Sparkles } from 'lucide-react'
import { useUserStore } from '@/store/userStore'
import { useLearningStore } from '@/store/learningStore'
import { Badge, DifficultyBadge, PageHeader, ProgressBar } from '@/components/common/ui'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { pathProgress, recommendedPaths } from '@/utils/personalize'
import { t } from '@/localization'

export default function LearningPaths() {
  const level = useUserStore((s) => s.level)
  const goals = useUserStore((s) => s.goals)
  const completed = useLearningStore((s) => s.completedLessons)
  const ordered = useMemo(() => recommendedPaths(level, goals), [level, goals])
  const recommendedIds = new Set(ordered.slice(0, 2).map((p) => p.id))

  return (
    <div>
      <PageHeader title={t.paths.title} subtitle={t.paths.subtitle} />
      <div className="grid gap-5 lg:grid-cols-2">
        {ordered.map((p) => {
          const pr = pathProgress(p, completed)
          return (
            <Link key={p.id} to={`/paths/${p.id}`} className="card group flex flex-col p-6 transition-colors hover:border-line-strong">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <DifficultyBadge level={p.difficulty} />
                {recommendedIds.has(p.id) && (
                  <Badge tone="aws" icon={<Sparkles className="size-3.5" />}>
                    {t.paths.recommended}
                  </Badge>
                )}
              </div>
              <h2 className="text-lg font-semibold">{p.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted">{p.description}</p>
              <div className="mt-4 flex flex-wrap gap-4 text-sm text-muted">
                <span className="flex items-center gap-1.5">
                  <Clock className="size-4" />
                  {t.paths.duration}: {t.common.hoursCount(p.hours)}
                </span>
                <span className="flex items-center gap-1.5">
                  <Layers className="size-4" />
                  {p.modules.length} {t.paths.modules}
                </span>
              </div>
              <div className="mt-4 flex -space-x-1.5 space-x-reverse" dir="rtl">
                {p.services.slice(0, 8).map((id) => (
                  <span key={id} className="rounded-[10px] ring-2 ring-card">
                    <ServiceIcon serviceId={id} size={28} />
                  </span>
                ))}
              </div>
              <div className="mt-auto pt-6">
                <div className="mb-2 flex justify-between text-xs text-muted">
                  <span>{t.paths.progress}</span>
                  <span className="tabular-nums">
                    {pr.done} / {pr.total} · {pr.percent}%
                  </span>
                </div>
                <ProgressBar value={pr.percent} tone={pr.percent === 100 ? 'success' : 'aws'} />
                <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-aws">
                  {pr.done === 0 ? t.paths.start : t.paths.continue}
                  <ArrowLeft className="size-4 transition-transform group-hover:-translate-x-1" />
                </span>
              </div>
            </Link>
          )
        })}
      </div>
    </div>
  )
}
