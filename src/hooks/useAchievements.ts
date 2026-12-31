import { useEffect, useMemo } from 'react'
import { useLearningStore } from '@/store/learningStore'
import { useArchitectureStore } from '@/store/architectureStore'
import { useReminderStore } from '@/store/reminderStore'
import { toast } from '@/store/uiStore'
import { activeDaySet, badges, computeStreak, type BadgeContext } from '@/data/badges'
import { dateKey } from '@/utils/format'
import { t } from '@/localization'

/** سياق الشارات من حالة التعلم والتصاميم */
export function useBadgeContext(): BadgeContext & { todayActive: boolean } {
  const l = useLearningStore()
  const savedDesigns = useArchitectureStore((s) => Object.keys(s.saved).length)
  return useMemo(() => {
    const streak = computeStreak(activeDaySet(l.activeDays, l.activity))
    return {
      learnedServices: l.learnedServices,
      completedLessons: l.completedLessons,
      challengeResults: l.challengeResults,
      examAttempts: l.examAttempts,
      examMistakes: l.examMistakes,
      savedDesigns,
      streak,
      dailyAnswered: Object.keys(l.daily ?? {}).length,
      labMissions: l.labMissions ?? {},
      todayActive: streak.today,
    }
  }, [l.labMissions, l.daily, l.activeDays, l.activity, l.learnedServices, l.completedLessons, l.challengeResults, l.examAttempts, l.examMistakes, savedDesigns])
}

export const badgeDone = (b: (typeof badges)[number], c: BadgeContext) => {
  const [v, target] = b.progress(c)
  return v >= target
}

/** يفتح الشارات الجديدة ويعرض تهنئة، ويذكّر بالتعلم اليومي إن كان مفعّلاً */
export function useAchievementsWatcher() {
  const ctx = useBadgeContext()
  const owned = useLearningStore((s) => s.badges)
  const unlock = useLearningStore((s) => s.unlockBadges)

  useEffect(() => {
    const h = window.setTimeout(() => {
      const fresh = badges.filter((b) => !owned?.[b.id] && badgeDone(b, ctx))
      if (!fresh.length) return
      const first = !owned || Object.keys(owned).length === 0
      unlock(fresh.map((b) => b.id))
      // أول مرة بعد إضافة الشارات: لا نغرق المستخدم بالتهاني على إنجازات قديمة
      if (first && fresh.length > 2) toast(t.achievements.unlockedMany(fresh.length), 'success')
      else for (const b of fresh) toast(t.achievements.unlocked(b.title), 'success')
    }, 600)
    return () => window.clearTimeout(h)
  }, [ctx, owned, unlock])

  const reminder = useReminderStore()
  useEffect(() => {
    if (!reminder.enabled) return
    const check = () => {
      const now = new Date()
      const today = dateKey(now)
      const due = now.getHours() * 60 + now.getMinutes() >= reminder.hour * 60 + reminder.minute
      if (!due || reminder.lastShown === today || ctx.todayActive) return
      useReminderStore.getState().set({ lastShown: today })
      toast(ctx.streak.current > 0 ? t.achievements.reminderStreak(ctx.streak.current) : t.achievements.reminderStart, 'info')
    }
    check()
    const h = window.setInterval(check, 5 * 60_000)
    return () => window.clearInterval(h)
  }, [reminder.enabled, reminder.hour, reminder.minute, reminder.lastShown, ctx.todayActive, ctx.streak])
}
