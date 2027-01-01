import { useEffect, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, Clock, FlaskConical, GraduationCap, Lightbulb, Trophy, Workflow } from 'lucide-react'
import type { Lesson, LessonBlock, LessonType } from '@/types'
import { pathById } from '@/data/learningPaths'
import { labDone, type LabKey } from '@/data/labs'
import { challengeById } from '@/data/challenges'
import { serviceById } from '@/data/awsServices'
import { useLearningStore } from '@/store/learningStore'
import { Card, DifficultyBadge, EmptyState, ProgressRing } from '@/components/common/ui'
import { ButtonLink } from '@/components/common/Button'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { pathProgress } from '@/utils/personalize'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const typeIcon: Record<LessonType, typeof BookOpen> = { concept: Lightbulb, service: BookOpen, practice: Workflow, challenge: Trophy, lab: FlaskConical }

function lessonLink(l: Lesson) {
  if (l.serviceId) return `/services/${l.serviceId}`
  if (l.templateId) return `/builder?template=${l.templateId}`
  if (l.challengeId) return `/challenges/${l.challengeId}`
  if (l.lab) return `${l.lab.route}?group=${l.lab.group}`
  return null
}

/** Rich lesson content: paragraphs, code samples (always left to right) and tips */
function LessonBody({ blocks }: { blocks: LessonBlock[] }) {
  return (
    <div className="mt-3 space-y-3">
      {blocks.map((b, i) =>
        b.kind === 'text' ? (
          <p key={i} className="text-[0.92rem] leading-loose text-fg/90">
            {b.text}
          </p>
        ) : b.kind === 'tip' ? (
          <div key={i} className="flex gap-2 rounded-xl border border-aws/30 bg-aws-soft/40 p-3 text-[0.88rem] leading-relaxed text-fg/90">
            <Lightbulb className="mt-0.5 size-4 shrink-0 text-aws" />
            <span>{b.text}</span>
          </div>
        ) : (
          <figure key={i} className="overflow-hidden rounded-xl border border-line bg-[#0b0e14]">
            {b.caption && <figcaption className="border-b border-line px-3 py-1.5 text-xs text-muted">{b.caption}</figcaption>}
            <pre dir="ltr" className="overflow-x-auto px-4 py-3 text-start font-mono text-[0.8rem] leading-relaxed text-fg">
              <code>{b.code}</code>
            </pre>
          </figure>
        ),
      )}
    </div>
  )
}

export default function LearningPathDetails() {
  const { pathId = '' } = useParams()
  const { hash } = useLocation()
  const path = pathById[pathId]
  const completed = useLearningStore((s) => s.completedLessons)
  const labMissions = useLearningStore((s) => s.labMissions)
  const toggle = useLearningStore((s) => s.toggleLesson)
  const setLast = useLearningStore((s) => s.setLastLesson)
  const [expanded, setExpanded] = useState<string | null>(hash ? hash.slice(1) : null)

  useEffect(() => {
    if (hash) window.setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 100)
  }, [hash])

  if (!path) return <EmptyState icon={<GraduationCap className="size-5" />} title={t.paths.notFound} action={<ButtonLink to="/paths">{t.paths.backToPaths}</ButtonLink>} />

  const pr = pathProgress(path, completed)

  return (
    <div>
      <Link to="/paths" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowRight className="size-4" />
        {t.paths.backToPaths}
      </Link>

      <Card className="mb-8 flex flex-col gap-6 p-6 sm:p-8 md:flex-row md:items-center">
        <div className="flex-1">
          <DifficultyBadge level={path.difficulty} />
          <h1 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl">{path.title}</h1>
          <p className="mt-2 max-w-2xl leading-relaxed text-muted">{path.description}</p>
          <div className="mt-4 flex flex-wrap gap-4 text-sm text-muted">
            <span className="flex items-center gap-1.5">
              <Clock className="size-4" />
              {t.paths.duration}: {t.common.hoursCount(path.hours)}
            </span>
            <span>
              {path.modules.length} {t.paths.modules}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <ProgressRing value={pr.percent} size={96} stroke={8} color={pr.percent === 100 ? '#22C55E' : '#FF9900'}>
            <span className="text-xl font-bold tabular-nums">{pr.percent}%</span>
          </ProgressRing>
          <div className="text-sm text-muted">
            <div className="font-medium text-fg">{t.paths.progress}</div>
            <span className="tabular-nums">
              {pr.done} / {pr.total}
            </span>
          </div>
        </div>
      </Card>

      {pr.percent === 100 && <div className="mb-6 rounded-2xl border border-success/30 bg-success/[0.06] px-5 py-4 text-success">{t.paths.pathDone}</div>}

      <div className="grid gap-8 lg:grid-cols-[1fr_300px]">
        <div className="space-y-6">
          <h2 className="text-lg font-semibold">{t.paths.modules}</h2>
          {path.modules.map((m, mi) => {
            const done = m.lessons.filter((l) => completed[l.id]).length
            return (
              <Card key={m.id} className="overflow-hidden">
                <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
                  <div className="flex items-center gap-3">
                    <span className="flex size-8 items-center justify-center rounded-lg bg-tint/[0.05] text-sm font-semibold tabular-nums">{mi + 1}</span>
                    <h3 className="font-semibold">
                      <bdi>{m.title}</bdi>
                    </h3>
                  </div>
                  <span className="text-xs text-muted tabular-nums">
                    {done} / {m.lessons.length}
                  </span>
                </div>
                <ul className="divide-y divide-line">
                  {m.lessons.map((l) => {
                    const Icon = typeIcon[l.type]
                    const isDone = Boolean(completed[l.id])
                    const link = lessonLink(l)
                    const open = expanded === l.id
                    return (
                      <li key={l.id} id={l.id} className="scroll-mt-24">
                        <div className={cn('flex items-center gap-3 px-5 py-3.5', hash === `#${l.id}` && 'bg-aws-soft/40')}>
                          <button
                            onClick={() => toggle(path.id, l.id, l.serviceId)}
                            aria-label={isDone ? t.paths.markUndone : t.paths.markDone}
                            title={isDone ? t.paths.markUndone : t.paths.markDone}
                            className={cn('flex size-6 shrink-0 items-center justify-center rounded-full border transition-colors', isDone ? 'border-success bg-success text-[#052e16]' : 'border-line-strong hover:border-success')}
                          >
                            {isDone && <Check className="size-3.5" strokeWidth={3} />}
                          </button>
                          {l.serviceId ? <ServiceIcon serviceId={l.serviceId} size={28} /> : <Icon className="size-5 shrink-0 text-muted" />}
                          <div className="min-w-0 flex-1">
                            <div className={cn('text-[0.92rem] font-medium', isDone && 'text-muted line-through decoration-white/20')}>
                              <bdi>{l.title}</bdi>
                            </div>
                            <div className="mt-0.5 flex items-center gap-2 text-xs text-subtle">
                              <span>{t.paths.lessonTypes[l.type]}</span>
                              <span>·</span>
                              <span>{t.common.minutesCount(l.minutes)}</span>
                              {l.lab &&
                                (() => {
                                  const p = labDone((l.lab.route === '/docker-lab' ? 'docker' : 'k8s') as LabKey, labMissions, l.lab.group)
                                  return (
                                    <>
                                      <span>·</span>
                                      <span className={cn(p.done === p.total && 'text-success')} data-lab-progress>
                                        {t.paths.labMissions(p.done, p.total)}
                                      </span>
                                    </>
                                  )
                                })()}
                            </div>
                          </div>
                          {l.summary || l.body ? (
                            <button onClick={() => setExpanded(open ? null : l.id)} className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-accent hover:bg-accent-soft" aria-expanded={open}>
                              {t.paths.openLesson}
                              <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
                            </button>
                          ) : (
                            link && (
                              <Link to={link} onClick={() => setLast(path.id, l.id)} className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-accent hover:bg-accent-soft">
                                {t.paths.openLesson}
                                <ArrowLeft className="size-3.5" />
                              </Link>
                            )
                          )}
                        </div>
                        {open && (l.summary || l.body) && (
                          <div className="px-5 pb-5">
                            <div className="rounded-xl border border-line bg-bg-2 p-4 text-[0.92rem] leading-loose text-fg/90">
                              {l.summary}
                              {l.body && <LessonBody blocks={l.body} />}
                            </div>
                            {!isDone && (
                              <button onClick={() => toggle(path.id, l.id)} className="mt-3 inline-flex items-center gap-1.5 text-sm text-success hover:underline">
                                <Check className="size-4" />
                                {t.paths.markDone}
                              </button>
                            )}
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </Card>
            )
          })}
        </div>

        <aside className="space-y-6">
          <Card className="p-5">
            <h3 className="mb-3 text-sm font-semibold">{t.paths.relatedServices}</h3>
            <div className="flex flex-wrap gap-2">
              {path.services.map((id) => (
                <Link key={id} to={`/services/${id}`} className="flex items-center gap-1.5 rounded-lg border border-line py-0.5 ps-0.5 pe-2 text-xs hover:border-line-strong">
                  <ServiceIcon serviceId={id} size={22} />
                  <bdi dir="ltr">{serviceById[id]?.shortName}</bdi>
                  {completed[`svc-${id}`] && <Check className="size-3 text-success" />}
                </Link>
              ))}
            </div>
          </Card>
          {path.challenges.length > 0 && (
            <Card className="p-5">
              <h3 className="mb-3 text-sm font-semibold">{t.paths.practicalChallenges}</h3>
              <div className="space-y-2">
                {path.challenges.map((id) => (
                  <Link key={id} to={`/challenges/${id}`} className="flex items-start gap-2.5 rounded-lg p-2 hover:bg-tint/[0.03]">
                    <Trophy className="mt-0.5 size-4 shrink-0 text-warning" />
                    <span className="text-sm leading-relaxed">{challengeById[id]?.title}</span>
                  </Link>
                ))}
              </div>
            </Card>
          )}
        </aside>
      </div>
    </div>
  )
}
