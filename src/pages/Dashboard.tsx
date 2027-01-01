import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip as ReTooltip, XAxis, YAxis } from 'recharts'
import { Activity, ArrowLeft, Award, BookOpen, Boxes, CalendarDays, CheckCircle2, Clock, FlaskConical, Flame, FolderKanban, GraduationCap, LayoutTemplate, Play, ShipWheel, Sparkles, Trophy, Workflow } from 'lucide-react'
import { cn } from '@/utils/cn'
import { useUserStore } from '@/store/userStore'
import { badges } from '@/data/badges'
import { useBadgeContext } from '@/hooks/useAchievements'
import { useLearningStore } from '@/store/learningStore'
import { useArchitectureStore } from '@/store/architectureStore'
import { serviceById } from '@/data/awsServices'
import { learningPaths, pathLessons } from '@/data/learningPaths'
import { dailyFor } from '@/data/daily'
import { LAB_ROUTES, labDone, type LabKey } from '@/data/labs'
import { useLabStore } from '@/store/labStore'
import { Badge, Card, DifficultyBadge, EmptyState, ProgressBar, ProgressRing, SectionTitle } from '@/components/common/ui'
import { ButtonLink } from '@/components/common/Button'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { ArchitecturePreview } from '@/components/architecture/ArchitecturePreview'
import { nextLesson, pathProgress, recommendedPaths, suggestedChallenges, suggestedServices } from '@/utils/personalize'
import { dateKey, timeAgo } from '@/utils/format'
import { t } from '@/localization'
import type { Lesson } from '@/types'

function lessonLink(pathId: string, l: Lesson) {
  if (l.serviceId) return `/services/${l.serviceId}`
  if (l.templateId) return `/builder?template=${l.templateId}`
  if (l.challengeId) return `/challenges/${l.challengeId}`
  return `/paths/${pathId}#${l.id}`
}

/** بطاقة تحدّي اليوم: السؤال وحالته */
function DailyCard() {
  const key = dateKey()
  const d = useMemo(() => dailyFor(key), [key])
  const answer = useLearningStore((s) => s.daily?.[key])
  return (
    <Link to="/daily" className="group block" data-daily-dashboard>
      <Card className="flex flex-col gap-4 p-5 transition-colors group-hover:border-line-strong sm:flex-row sm:items-center">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-aws-soft">
          <CalendarDays className="size-6 text-aws" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-aws">{t.daily.number(d.number)}</span>
            {answer ? (
              <Badge tone={answer.correct ? 'success' : 'neutral'} icon={<CheckCircle2 className="size-3.5" />}>
                {t.daily.cardDone}
              </Badge>
            ) : (
              <span className="text-subtle">{t.daily.card}</span>
            )}
          </div>
          <p className="mt-1.5 line-clamp-2 text-[0.92rem] leading-relaxed">{d.question.question}</p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-aws">
          {answer ? t.daily.seeExplanation : t.daily.answerNow}
          <ArrowLeft className="size-4 transition-transform group-hover:-translate-x-1" />
        </span>
      </Card>
    </Link>
  )
}

/** The two terminal labs with their progress; the one used last comes first */
function LabsCard() {
  const owned = useLearningStore((s) => s.labMissions)
  const sessions = useLabStore((s) => s.sessions)
  const labs: { key: LabKey; icon: typeof Boxes; title: string }[] = [
    { key: 'docker', icon: Boxes, title: t.dashboard.labDocker },
    { key: 'k8s', icon: ShipWheel, title: t.dashboard.labK8s },
  ]
  labs.sort((a, b) => (sessions[b.key]?.at ?? 0) - (sessions[a.key]?.at ?? 0))
  return (
    <section data-labs-dashboard>
      <SectionTitle icon={<FlaskConical className="size-4" />}>{t.dashboard.labsTitle}</SectionTitle>
      <div className="grid gap-4 sm:grid-cols-2">
        {labs.map(({ key, icon: Icon, title }) => {
          const p = labDone(key, owned)
          const started = p.done > 0 || Boolean(sessions[key]?.state)
          const finished = p.done === p.total
          return (
            <Link key={key} to={LAB_ROUTES[key]} className="group block" data-lab-card={key}>
              <Card className="flex h-full flex-col gap-3 p-5 transition-colors group-hover:border-line-strong">
                <div className="flex items-center gap-3">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-aws-soft">
                    <Icon className="size-5.5 text-aws" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-semibold">{title}</h3>
                    <div className="text-xs text-muted">{t.paths.labMissions(p.done, p.total)}</div>
                  </div>
                  {finished && <CheckCircle2 className="size-5 text-success" />}
                </div>
                <ProgressBar value={(p.done / p.total) * 100} />
                <span className="inline-flex items-center gap-1.5 text-sm font-medium text-aws">
                  {finished ? t.dashboard.labReview : started ? t.dashboard.labContinue : t.dashboard.labStart}
                  <ArrowLeft className="size-4 transition-transform group-hover:-translate-x-1" />
                </span>
              </Card>
            </Link>
          )
        })}
      </div>
    </section>
  )
}

function Stat({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number | string; tone: string }) {
  return (
    <Card className="flex items-center gap-4 p-5">
      <span className={`flex size-11 items-center justify-center rounded-xl ${tone}`}>{icon}</span>
      <div>
        <div className="text-2xl font-bold tabular-nums">{value}</div>
        <div className="text-sm text-muted">{label}</div>
      </div>
    </Card>
  )
}

function StreakStrip() {
  const ctx = useBadgeContext()
  const owned = useLearningStore((s) => s.badges) ?? {}
  const recent = badges.filter((b) => owned[b.id]).sort((a, b) => owned[b.id] - owned[a.id]).slice(0, 4)
  return (
    <Link to="/achievements" className="card flex flex-wrap items-center gap-4 p-4 transition-colors hover:border-line-strong" data-streak-strip>
      <span className={cn('flex size-11 items-center justify-center rounded-xl', ctx.streak.current ? 'bg-aws/15' : 'bg-tint/[0.05]')}>
        <Flame className={cn('size-5', ctx.streak.current ? 'text-aws' : 'text-subtle')} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm text-muted">{t.achievements.dashboardStreak}</div>
        <div className="font-semibold">{t.achievements.days(ctx.streak.current)}</div>
        <div className={cn('text-[0.76rem]', ctx.todayActive ? 'text-success-fg' : 'text-warning-fg')}>{ctx.todayActive ? t.achievements.todayDone : ctx.streak.current ? t.achievements.todayNot : t.achievements.startToday}</div>
      </div>
      <div className="flex items-center gap-1.5">
        {recent.map((b) => {
          const Icon = b.icon
          return (
            <span key={b.id} title={b.title} className="flex size-9 items-center justify-center rounded-full bg-aws/10 ring-1 ring-aws/30">
              <Icon className="size-4 text-aws" />
            </span>
          )
        })}
      </div>
      <span className="inline-flex items-center gap-1 text-sm font-medium text-aws">
        {t.achievements.viewAll}
        <ArrowLeft className="size-4" />
      </span>
    </Link>
  )
}

export default function Dashboard() {
  const navigate = useNavigate()
  const user = useUserStore()
  const learning = useLearningStore()
  const arch = useArchitectureStore()

  const paths = useMemo(() => recommendedPaths(user.level, user.goals), [user.level, user.goals])
  const mainPath = paths[0]
  const upcoming = nextLesson(mainPath, learning.completedLessons)
  const mainProgress = pathProgress(mainPath, learning.completedLessons)

  const totals = useMemo(() => {
    const lessons = new Set(learningPaths.flatMap((p) => pathLessons(p).map((l) => l.id)))
    const done = [...lessons].filter((id) => learning.completedLessons[id]).length
    return { done, total: lessons.size }
  }, [learning.completedLessons])

  const recent = useMemo(() => Object.values(arch.saved).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3), [arch.saved])
  const learned = Object.keys(learning.learnedServices).filter((id) => serviceById[id])
  const suggestions = suggestedServices(user.services, user.allServices, user.goals, learning.learnedServices)
  const challengeList = suggestedChallenges(user.level, user.goals, learning.challengeResults).slice(0, 3)
  const solvedCount = Object.values(learning.challengeResults).filter((r) => r.passed).length

  const weekly = useMemo(() => {
    const days: { key: string; label: string; count: number }[] = []
    for (let i = 6; i >= 0; i--) {
      const d = new Date()
      d.setDate(d.getDate() - i)
      days.push({ key: dateKey(d), label: t.dashboard.days[d.getDay()], count: 0 })
    }
    for (const a of learning.activity) {
      const day = days.find((d) => d.key === a.date)
      if (day) day.count++
    }
    return days
  }, [learning.activity])
  const weeklyTotal = weekly.reduce((s, d) => s + d.count, 0)

  const hasDraft = arch.nodes.length > 0
  const lastSaved = recent[0]

  return (
    <div className="space-y-8">
      {/* الترحيب */}
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-3 flex items-center gap-2">
            <Badge tone="aws" icon={<Award className="size-3.5" />}>
              {t.dashboard.level}: {t.levels[user.level]}
            </Badge>
          </div>
          <h1 className="text-[1.9rem] font-bold tracking-tight">{t.dashboard.greeting(user.name)}</h1>
          <p className="mt-1.5 text-muted">{t.dashboard.greetingSub}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ButtonLink to="/templates" variant="secondary" icon={<LayoutTemplate className="size-4" />}>
            {t.dashboard.browseTemplates}
          </ButtonLink>
          <ButtonLink to="/builder" variant="primary" icon={<Workflow className="size-4" />}>
            {t.dashboard.openBuilder}
          </ButtonLink>
        </div>
      </div>

      {/* تحدّي اليوم */}
      <DailyCard />

      {/* أكمل من حيث توقفت */}
      <section>
        <SectionTitle icon={<Play className="size-4" />}>{t.dashboard.continueTitle}</SectionTitle>
        <div className="grid gap-4 lg:grid-cols-5">
          <Card className="group relative overflow-hidden lg:col-span-3">
            {hasDraft || lastSaved ? (
              <button className="flex h-full w-full flex-col text-start sm:flex-row" onClick={() => navigate(hasDraft ? '/builder' : `/builder?arch=${lastSaved!.id}`)}>
                <div className="grid-bg relative h-44 shrink-0 border-b border-line bg-bg-2 sm:h-auto sm:w-[46%] sm:border-e sm:border-b-0">
                  <ArchitecturePreview graph={hasDraft ? { nodes: arch.nodes, edges: arch.edges } : lastSaved!} className="absolute inset-0 size-full p-4" />
                </div>
                <div className="flex flex-1 flex-col p-6">
                  <span className="text-xs text-subtle">{t.dashboard.continueArchitecture}</span>
                  <h3 className="mt-1 text-lg font-semibold">{hasDraft ? arch.name : lastSaved!.name}</h3>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
                    <span>{t.common.servicesCount((hasDraft ? arch.nodes : lastSaved!.nodes).filter((n) => n.type === 'service').length)}</span>
                    <span className="text-subtle">•</span>
                    <span className="flex items-center gap-1">
                      <Clock className="size-3.5" />
                      {timeAgo(hasDraft ? arch.lastOpenedAt || Date.now() : lastSaved!.updatedAt)}
                    </span>
                    {hasDraft && arch.dirty && <Badge tone="warning">{t.builder.unsaved}</Badge>}
                  </div>
                  <span className="mt-auto inline-flex items-center gap-1.5 pt-5 text-sm font-medium text-aws">
                    {t.common.continue}
                    <ArrowLeft className="size-4 transition-transform group-hover:-translate-x-1" />
                  </span>
                </div>
              </button>
            ) : (
              <div className="flex h-full flex-col items-start justify-center gap-3 p-7">
                <span className="flex size-11 items-center justify-center rounded-xl bg-aws-soft">
                  <Sparkles className="size-5 text-aws" />
                </span>
                <h3 className="text-lg font-semibold">{t.dashboard.continueEmptyTitle}</h3>
                <p className="max-w-md text-sm leading-relaxed text-muted">{t.dashboard.continueEmptyText}</p>
                <div className="mt-2 flex gap-2">
                  <ButtonLink to="/builder" variant="primary" size="sm">
                    {t.dashboard.openBuilder}
                  </ButtonLink>
                  <ButtonLink to="/templates" variant="ghost" size="sm">
                    {t.dashboard.browseTemplates}
                  </ButtonLink>
                </div>
              </div>
            )}
          </Card>

          <Card className="flex flex-col p-6 lg:col-span-2">
            <span className="text-xs text-subtle">{t.dashboard.continueLesson}</span>
            <Link to={`/paths/${mainPath.id}`} className="mt-1 text-sm font-medium text-accent hover:underline">
              {mainPath.title}
            </Link>
            {upcoming ? (
              <>
                <h3 className="mt-3 text-lg font-semibold">
                  <bdi>{upcoming.title}</bdi>
                </h3>
                <div className="mt-1.5 flex items-center gap-2 text-sm text-muted">
                  <Badge>{t.paths.lessonTypes[upcoming.type]}</Badge>
                  <span>{t.common.minutesCount(upcoming.minutes)}</span>
                </div>
              </>
            ) : (
              <p className="mt-3 text-sm text-success">{t.paths.pathDone}</p>
            )}
            <div className="mt-auto pt-6">
              <div className="mb-2 flex justify-between text-xs text-muted">
                <span>{t.paths.progress}</span>
                <span className="tabular-nums">{mainProgress.percent}%</span>
              </div>
              <ProgressBar value={mainProgress.percent} />
              {upcoming && (
                <ButtonLink to={lessonLink(mainPath.id, upcoming)} variant="secondary" size="sm" className="mt-4 w-full" onClick={() => learning.setLastLesson(mainPath.id, upcoming.id)}>
                  {t.dashboard.openLesson}
                </ButtonLink>
              )}
            </div>
          </Card>
        </div>
      </section>

      {/* Terminal labs */}
      <LabsCard />

      {/* سلسلة الأيام والشارات */}
      <StreakStrip />

      {/* الإحصائيات */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat icon={<FolderKanban className="size-5 text-accent" />} tone="bg-accent-soft" label={t.dashboard.stats.architectures} value={Object.keys(arch.saved).length} />
        <Stat icon={<CheckCircle2 className="size-5 text-success" />} tone="bg-success/10" label={t.dashboard.stats.lessons} value={totals.done} />
        <Stat icon={<Trophy className="size-5 text-warning" />} tone="bg-warning/10" label={t.dashboard.stats.challenges} value={solvedCount} />
        <Stat icon={<BookOpen className="size-5 text-aws" />} tone="bg-aws-soft" label={t.dashboard.stats.services} value={learned.length} />
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* التقدم */}
        <Card className="flex items-center gap-6 p-6">
          <ProgressRing value={totals.total ? (totals.done / totals.total) * 100 : 0} size={96} stroke={8}>
            <span className="text-xl font-bold tabular-nums">{totals.total ? Math.round((totals.done / totals.total) * 100) : 0}%</span>
          </ProgressRing>
          <div>
            <h3 className="font-semibold">{t.dashboard.progress}</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted">{t.dashboard.progressHint(totals.done, totals.total)}</p>
          </div>
        </Card>

        {/* الإحصائيات الأسبوعية */}
        <Card className="p-6 lg:col-span-2">
          <SectionTitle icon={<Activity className="size-4" />} action={<span className="text-xs text-muted">{t.dashboard.weeklyTotal(weeklyTotal)}</span>}>
            {t.dashboard.weeklyStats}
          </SectionTitle>
          <div className="h-40" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weekly} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="rgb(148 163 184 / 0.1)" />
                <XAxis dataKey="label" reversed tickLine={false} axisLine={false} tick={{ fill: 'var(--color-muted)', fontSize: 12, fontFamily: 'IBM Plex Sans Arabic' }} />
                <YAxis orientation="right" allowDecimals={false} tickLine={false} axisLine={false} width={28} tick={{ fill: 'var(--color-subtle)', fontSize: 11 }} />
                <ReTooltip
                  cursor={{ fill: 'rgb(255 255 255 / 0.04)' }}
                  contentStyle={{ background: 'var(--color-pop)', color: 'var(--color-fg)', border: '1px solid rgb(148 163 184 / 0.2)', borderRadius: 12, direction: 'rtl', fontFamily: 'IBM Plex Sans Arabic' }}
                  labelStyle={{ color: '#F8FAFC' }}
                  formatter={(v) => [v as number, t.dashboard.weeklyStats]}
                />
                <Bar dataKey="count" fill="#FF9900" radius={[6, 6, 0, 0]} maxBarSize={34} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {/* الخدمات المقترحة والمتعلمة */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-6 lg:col-span-2">
          <SectionTitle icon={<Sparkles className="size-4" />} action={<ButtonLink to="/services" variant="ghost" size="sm">{t.common.viewAll}</ButtonLink>}>
            {t.dashboard.suggestedServices}
          </SectionTitle>
          <div className="grid gap-3 sm:grid-cols-2">
            {suggestions.map((id) => {
              const s = serviceById[id]
              return (
                <Link key={id} to={`/services/${id}`} className="flex items-start gap-3 rounded-xl border border-line p-3.5 transition-colors hover:border-line-strong hover:bg-tint/[0.02]">
                  <ServiceIcon serviceId={id} size={38} />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold">
                      <bdi dir="ltr">{s.name}</bdi>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted">{s.description}</p>
                  </div>
                </Link>
              )
            })}
          </div>
        </Card>
        <Card className="p-6">
          <SectionTitle icon={<CheckCircle2 className="size-4" />}>{t.dashboard.learnedServices}</SectionTitle>
          {learned.length === 0 ? (
            <p className="text-sm leading-relaxed text-muted">{t.dashboard.learnedEmpty}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {learned.map((id) => (
                <Link key={id} to={`/services/${id}`} className="flex items-center gap-2 rounded-lg border border-success/20 bg-success/5 py-1 ps-1 pe-2.5 text-xs hover:bg-success/10">
                  <ServiceIcon serviceId={id} size={20} />
                  <bdi dir="ltr">{serviceById[id].shortName}</bdi>
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* المسارات والتحديات */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <SectionTitle icon={<GraduationCap className="size-4" />} action={<ButtonLink to="/paths" variant="ghost" size="sm">{t.common.viewAll}</ButtonLink>}>
            {t.dashboard.suggestedPaths}
          </SectionTitle>
          <div className="space-y-3">
            {paths.slice(0, 3).map((p) => {
              const pr = pathProgress(p, learning.completedLessons)
              return (
                <Link key={p.id} to={`/paths/${p.id}`} className="card block p-5 transition-colors hover:border-line-strong">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-semibold">{p.title}</h3>
                    <DifficultyBadge level={p.difficulty} />
                  </div>
                  <div className="mt-3 flex items-center gap-3">
                    <ProgressBar value={pr.percent} tone="accent" />
                    <span className="text-xs text-muted tabular-nums">{pr.percent}%</span>
                  </div>
                </Link>
              )
            })}
          </div>
        </section>
        <section>
          <SectionTitle icon={<Trophy className="size-4" />} action={<ButtonLink to="/challenges" variant="ghost" size="sm">{t.common.viewAll}</ButtonLink>}>
            {t.dashboard.availableChallenges}
          </SectionTitle>
          <div className="space-y-3">
            {challengeList.map((c) => {
              const r = learning.challengeResults[c.id]
              return (
                <Link key={c.id} to={`/challenges/${c.id}`} className="card flex items-center gap-4 p-5 transition-colors hover:border-line-strong">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-warning/10">
                    <Trophy className="size-5 text-warning" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate font-semibold">{c.title}</h3>
                    <div className="mt-1 flex items-center gap-2 text-xs text-muted">
                      <DifficultyBadge level={c.difficulty} />
                      <span>{t.common.minutesCount(c.minutes)}</span>
                    </div>
                  </div>
                  {r?.passed && <Badge tone="success">{t.challenges.solved}</Badge>}
                </Link>
              )
            })}
          </div>
        </section>
      </div>

      {/* التصاميم الأخيرة */}
      <section>
        <SectionTitle icon={<FolderKanban className="size-4" />} action={recent.length > 0 && <ButtonLink to="/my-architectures" variant="ghost" size="sm">{t.common.viewAll}</ButtonLink>}>
          {t.dashboard.recentArchitectures}
        </SectionTitle>
        {recent.length === 0 ? (
          <EmptyState icon={<FolderKanban className="size-5" />} title={t.dashboard.recentEmpty} action={<ButtonLink to="/builder" variant="secondary" size="sm">{t.dashboard.openBuilder}</ButtonLink>} />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {recent.map((a) => (
              <Link key={a.id} to={`/builder?arch=${a.id}`} className="card overflow-hidden transition-colors hover:border-line-strong">
                <div className="grid-bg relative h-32 border-b border-line bg-bg-2">
                  <ArchitecturePreview graph={a} className="absolute inset-0 size-full p-3" />
                </div>
                <div className="p-4">
                  <h3 className="truncate font-semibold">{a.name}</h3>
                  <div className="mt-1 text-xs text-muted">
                    {t.common.servicesCount(a.nodes.filter((n) => n.type === 'service').length)} • {timeAgo(a.updatedAt)}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
