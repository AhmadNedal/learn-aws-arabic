import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { persistStorage, STORAGE_KEYS } from '@/services/storageService'
import { dateKey } from '@/utils/format'

export type ActivityType = 'lesson' | 'service' | 'architecture' | 'challenge' | 'analysis' | 'exam' | 'interview' | 'daily' | 'lab'

export type ExamMode = 'full' | 'practice' | 'mistakes'

/** نتيجة محاولة امتحان محفوظة للمراجعة */
export interface ExamAttempt {
  id: string
  examId: string
  mode: ExamMode
  startedAt: number
  finishedAt: number
  questionIds: string[]
  /** ترتيب الخيارات كما ظهر في هذه المحاولة */
  order: Record<string, number[]>
  answers: Record<string, number[]>
  flagged: string[]
  correct: number
  total: number
  /** تقدير تقريبي على مقياس 100 إلى 1000 */
  scaled: number
  passed: boolean
  timedOut: boolean
}

/** إجابة تحدّي يوم واحد (أول إجابة هي اللي بتنحسب) */
export interface DailyAnswer {
  questionId: string
  picks: number[]
  correct: boolean
  at: number
}

export interface ChallengeResult {
  best: number
  last: number
  passed: boolean
  attempts: number
  at: number
}

interface LearningState {
  completedLessons: Record<string, number>
  learnedServices: Record<string, number>
  viewedServices: Record<string, number>
  challengeResults: Record<string, ChallengeResult>
  activity: { date: string; type: ActivityType; at: number }[]
  lastLesson: { pathId: string; lessonId: string; at: number } | null
  examAttempts: ExamAttempt[]
  /**
   * أسئلة أخطأ فيها المستخدم مع وقت آخر تغيير: قيمة موجبة تعني خطأً قائماً،
   * وقيمة سالبة تعني أنه صحّحه (نُبقيها حتى لا يعيده الدمج بين الأجهزة)
   */
  examMistakes: Record<string, number>
  /** عدد الأنشطة في كل يوم (لحساب سلسلة الأيام)، ولا يُقص مثل سجل النشاط */
  activeDays: Record<string, number>
  /** الشارات المفتوحة ووقت فتحها */
  badges: Record<string, number>
  /** إجابات تحدّي اليوم حسب التاريخ */
  daily: Record<string, DailyAnswer>
  /** Lab missions completed at least once, keyed "lab:mission", with the time of the first completion */
  labMissions: Record<string, number>

  completeLabMissions: (lab: string, missionIds: string[]) => void
  /** Marks lessons done without touching the last opened lesson (used when a lab lesson's missions are all done) */
  completeLessons: (lessonIds: string[]) => void

  answerDaily: (key: string, answer: Omit<DailyAnswer, 'at'>) => void

  unlockBadges: (ids: string[]) => void
  saveExamAttempt: (attempt: ExamAttempt, results: { id: string; correct: boolean; answered: boolean }[]) => void

  toggleLesson: (pathId: string, lessonId: string, serviceId?: string) => void
  markServiceLearned: (serviceId: string) => void
  recordServiceView: (serviceId: string) => void
  recordActivity: (type: ActivityType) => void
  saveChallengeResult: (challengeId: string, score: number, passed: boolean) => void
  setLastLesson: (pathId: string, lessonId: string) => void
}

/** هل السؤال ضمن الأخطاء القائمة؟ */
export const isMistake = (m: Record<string, number>, id: string) => (m[id] ?? 0) > 0

export const useLearningStore = create<LearningState>()(
  persist(
    (set, get) => ({
      completedLessons: {},
      learnedServices: {},
      viewedServices: {},
      challengeResults: {},
      activity: [],
      lastLesson: null,
      examAttempts: [],
      examMistakes: {},
      activeDays: {},
      badges: {},
      daily: {},
      labMissions: {},

      completeLabMissions: (lab, missionIds) => {
        const owned = get().labMissions ?? {}
        const fresh = missionIds.filter((id) => !owned[`${lab}:${id}`])
        if (!fresh.length) return
        const now = Date.now()
        set({ labMissions: { ...owned, ...Object.fromEntries(fresh.map((id) => [`${lab}:${id}`, now])) } })
        get().recordActivity('lab')
      },

      completeLessons: (lessonIds) => {
        const done = get().completedLessons
        const fresh = lessonIds.filter((id) => !done[id])
        if (!fresh.length) return
        const now = Date.now()
        set({ completedLessons: { ...done, ...Object.fromEntries(fresh.map((id) => [id, now])) } })
      },

      answerDaily: (key, answer) => {
        const daily = get().daily ?? {}
        if (daily[key]) return
        set({ daily: { ...daily, [key]: { ...answer, at: Date.now() } } })
        get().recordActivity('daily')
      },

      saveExamAttempt: (attempt, results) => {
        const mistakes = { ...get().examMistakes }
        for (const r of results) {
          // الأسئلة المتروكة بدون إجابة لا تُحسب أخطاء
          if (r.correct) {
            if (mistakes[r.id] > 0) mistakes[r.id] = -attempt.finishedAt
          } else if (r.answered) mistakes[r.id] = attempt.finishedAt
        }
        set({ examAttempts: [...get().examAttempts.filter((a) => a.id !== attempt.id), attempt].slice(-30), examMistakes: mistakes })
        get().recordActivity('exam')
      },

      toggleLesson: (pathId, lessonId, serviceId) => {
        const done = { ...get().completedLessons }
        if (done[lessonId]) {
          delete done[lessonId]
          set({ completedLessons: done })
          return
        }
        done[lessonId] = Date.now()
        const learned = serviceId ? { ...get().learnedServices, [serviceId]: get().learnedServices[serviceId] ?? Date.now() } : get().learnedServices
        set({ completedLessons: done, learnedServices: learned, lastLesson: { pathId, lessonId, at: Date.now() } })
        get().recordActivity('lesson')
      },

      markServiceLearned: (serviceId) => {
        if (get().learnedServices[serviceId]) return
        set({ learnedServices: { ...get().learnedServices, [serviceId]: Date.now() } })
        // كل درس يخص هذه الخدمة يُعتبر مكتملاً أيضاً
        set({ completedLessons: { ...get().completedLessons, [`svc-${serviceId}`]: get().completedLessons[`svc-${serviceId}`] ?? Date.now() } })
        get().recordActivity('service')
      },

      recordServiceView: (serviceId) => {
        set({ viewedServices: { ...get().viewedServices, [serviceId]: Date.now() } })
      },

      recordActivity: (type) => {
        const entry = { date: dateKey(), type, at: Date.now() }
        const days = get().activeDays ?? {}
        set({ activity: [...get().activity, entry].slice(-600), activeDays: { ...days, [entry.date]: (days[entry.date] ?? 0) + 1 } })
      },

      unlockBadges: (ids) => {
        if (!ids.length) return
        const now = Date.now()
        set({ badges: { ...get().badges, ...Object.fromEntries(ids.map((id) => [id, get().badges[id] ?? now])) } })
      },

      saveChallengeResult: (challengeId, score, passed) => {
        const prev = get().challengeResults[challengeId]
        const next: ChallengeResult = {
          best: Math.max(prev?.best ?? 0, score),
          last: score,
          passed: (prev?.passed ?? false) || passed,
          attempts: (prev?.attempts ?? 0) + 1,
          at: Date.now(),
        }
        set({ challengeResults: { ...get().challengeResults, [challengeId]: next } })
        get().recordActivity('challenge')
      },

      setLastLesson: (pathId, lessonId) => set({ lastLesson: { pathId, lessonId, at: Date.now() } }),
    }),
    { name: STORAGE_KEYS.learning, storage: persistStorage, version: 1 },
  ),
)
