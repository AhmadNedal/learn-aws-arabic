import { useMemo } from 'react'
import { BellRing, CalendarPlus, Flame, Lock } from 'lucide-react'
import { useLearningStore } from '@/store/learningStore'
import { reminderIcs, useReminderStore } from '@/store/reminderStore'
import { toast } from '@/store/uiStore'
import { badges, type BadgeTier } from '@/data/badges'
import { useBadgeContext } from '@/hooks/useAchievements'
import { Card, PageHeader } from '@/components/common/ui'
import { Button } from '@/components/common/Button'
import { dateKey, timeAgo } from '@/utils/format'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const TIER: Record<BadgeTier, { ring: string; bg: string; text: string }> = {
  bronze: { ring: 'ring-[#c58b5a]/50', bg: 'bg-[#c58b5a]/15', text: 'text-[#e0a878]' },
  silver: { ring: 'ring-slate-300/50', bg: 'bg-slate-300/15', text: 'text-slate-300' },
  gold: { ring: 'ring-aws/60', bg: 'bg-aws/15', text: 'text-aws' },
}

function Heatmap() {
  const activeDays = useLearningStore((s) => s.activeDays)
  const activity = useLearningStore((s) => s.activity)
  const weeks = useMemo(() => {
    const counts = new Map<string, number>()
    for (const [d, n] of Object.entries(activeDays ?? {})) counts.set(d, n)
    for (const a of activity) if (!activeDays?.[a.date]) counts.set(a.date, (counts.get(a.date) ?? 0) + 1)
    const today = new Date()
    // 12 أسبوعاً تنتهي بالأسبوع الحالي، والأسبوع يبدأ بالسبت
    const end = new Date(today)
    end.setDate(today.getDate() + ((5 - today.getDay() + 7) % 7))
    const out: { key: string; n: number; future: boolean }[][] = []
    for (let w = 11; w >= 0; w--) {
      const col: { key: string; n: number; future: boolean }[] = []
      for (let d = 6; d >= 0; d--) {
        const day = new Date(end)
        day.setDate(end.getDate() - w * 7 - d)
        const key = dateKey(day)
        col.push({ key, n: counts.get(key) ?? 0, future: day > today })
      }
      out.push(col)
    }
    return out
  }, [activeDays, activity])
  const level = (n: number) => (n === 0 ? 'bg-tint/[0.06]' : n < 2 ? 'bg-success/30' : n < 4 ? 'bg-success/55' : n < 8 ? 'bg-success/80' : 'bg-success')
  return (
    <div>
      <div className="flex gap-1 overflow-x-auto pb-1" data-heatmap>
        {weeks.map((col, i) => (
          <div key={i} className="flex flex-col gap-1">
            {col.map((c) => (
              <span key={c.key} title={t.achievements.activities(c.n, c.key)} className={cn('size-3.5 rounded-[4px]', c.future ? 'bg-transparent' : level(c.n))} />
            ))}
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-1 text-[0.68rem] text-subtle">
        {t.achievements.less}
        {[0, 1, 3, 6, 9].map((n) => (
          <span key={n} className={cn('size-3 rounded-[3px]', level(n))} />
        ))}
        {t.achievements.more}
      </div>
    </div>
  )
}

export default function Achievements() {
  const ctx = useBadgeContext()
  const owned = useLearningStore((s) => s.badges) ?? {}
  const reminder = useReminderStore()
  const done = badges.filter((b) => owned[b.id]).length

  const downloadIcs = () => {
    const blob = new Blob([reminderIcs(reminder.hour, reminder.minute, window.location.origin)], { type: 'text/calendar;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'sahaba-daily-reminder.ics'
    a.click()
    URL.revokeObjectURL(a.href)
    toast(t.achievements.calendarDownloaded)
  }

  return (
    <div>
      <PageHeader title={t.achievements.title} subtitle={t.achievements.subtitle} />
      <div className="mb-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Card className="flex items-center gap-5 p-6" data-streak={ctx.streak.current}>
          <span className={cn('flex size-20 shrink-0 items-center justify-center rounded-2xl', ctx.streak.current ? 'bg-aws/15' : 'bg-tint/[0.05]')}>
            <Flame className={cn('size-10', ctx.streak.current ? 'text-aws' : 'text-subtle')} />
          </span>
          <div>
            <div className="text-sm text-muted">{t.achievements.streak}</div>
            <div className="text-3xl font-bold">{t.achievements.days(ctx.streak.current)}</div>
            <div className="mt-1 text-[0.8rem] text-muted">{t.achievements.best(t.achievements.days(ctx.streak.best))}</div>
            <div className={cn('mt-2 text-[0.8rem]', ctx.todayActive ? 'text-success-fg' : 'text-warning-fg')}>
              {ctx.todayActive ? t.achievements.todayDone : ctx.streak.current ? t.achievements.todayNot : t.achievements.startToday}
            </div>
          </div>
        </Card>
        <Card className="p-6">
          <h2 className="mb-3 text-sm font-semibold text-muted">{t.achievements.heatmap}</h2>
          <Heatmap />
        </Card>
      </div>

      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-xl font-semibold">{t.achievements.badgesTitle}</h2>
        <span className="text-sm text-muted">{t.achievements.unlockedCount(done, badges.length)}</span>
      </div>
      <div className="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {badges.map((b) => {
          const at = owned[b.id]
          const [v, target] = b.progress(ctx)
          const pct = Math.min(100, (v / target) * 100)
          const tier = TIER[b.tier]
          const Icon = b.icon
          return (
            <div key={b.id} className={cn('flex items-start gap-3 rounded-2xl border p-4', at ? 'border-line-strong bg-card' : 'border-line bg-card/50')} data-badge={b.id} data-unlocked={Boolean(at)}>
              <span className={cn('flex size-12 shrink-0 items-center justify-center rounded-full ring-2', at ? `${tier.bg} ${tier.ring}` : 'bg-tint/[0.04] ring-tint/10')}>
                {at ? <Icon className={cn('size-6', tier.text)} /> : <Lock className="size-5 text-subtle" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className={cn('font-semibold', !at && 'text-muted')}>{b.title}</span>
                  <span className={cn('text-[0.64rem]', tier.text)}>{t.achievements.tiers[b.tier]}</span>
                </div>
                <p className="mt-0.5 text-[0.78rem] leading-relaxed text-muted">{b.description}</p>
                {at ? (
                  <div className="mt-1.5 text-[0.7rem] text-success-fg">{t.achievements.unlockedAt(timeAgo(at))}</div>
                ) : (
                  <div className="mt-2 flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-tint/[0.08]">
                      <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="font-mono text-[0.66rem] text-subtle tabular-nums" dir="ltr">
                      {target === 100 ? `${Math.round(v)}%` : `${Math.min(v, target)}/${target}`}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>

      <Card className="p-6" data-reminder>
        <h2 className="mb-1 flex items-center gap-2 font-semibold">
          <BellRing className="size-4.5 text-accent" />
          {t.achievements.reminderTitle}
        </h2>
        <p className="mb-4 max-w-2xl text-sm leading-relaxed text-muted">{t.achievements.reminderHint}</p>
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={reminder.enabled} onChange={(e) => reminder.set({ enabled: e.target.checked, lastShown: '' })} className="size-4 accent-[var(--color-aws)]" data-reminder-toggle />
            {t.achievements.enable}
          </label>
          <label className="flex items-center gap-2 text-sm">
            {t.achievements.time}
            <input
              type="time"
              value={`${String(reminder.hour).padStart(2, '0')}:${String(reminder.minute).padStart(2, '0')}`}
              onChange={(e) => {
                const [h, m] = e.target.value.split(':').map(Number)
                if (Number.isFinite(h) && Number.isFinite(m)) reminder.set({ hour: h, minute: m, lastShown: '' })
              }}
              className="h-9 rounded-lg border border-line bg-bg px-2"
              dir="ltr"
            />
          </label>
          <Button variant="secondary" size="sm" onClick={downloadIcs} icon={<CalendarPlus className="size-4" />} data-reminder-ics>
            {t.achievements.calendar}
          </Button>
          <span className="text-[0.72rem] text-subtle">{t.achievements.calendarHint}</span>
        </div>
      </Card>
    </div>
  )
}
