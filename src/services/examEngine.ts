/** منطق الامتحانات التجريبية: اختيار الأسئلة، والجلسة الجارية، والتصحيح */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { examById, questionById, type ExamId, type ExamQuestion } from '@/data/exams'
import { persistStorage } from './storageService'
import { isMistake, useLearningStore, type ExamAttempt, type ExamMode } from '@/store/learningStore'
import { uid } from '@/utils/id'

export interface ExamSession {
  id: string
  examId: ExamId
  mode: ExamMode
  questionIds: string[]
  order: Record<string, number[]>
  answers: Record<string, number[]>
  /** أسئلة تم التحقق منها في وضع التدريب */
  checked: Record<string, boolean>
  flagged: string[]
  index: number
  startedAt: number
  /** نهاية الوقت (مللي ثانية)، أو null بدون مؤقت */
  deadline: number | null
  /** إظهار الإجابة الصحيحة بعد كل سؤال (وضع التعلم) */
  feedback: boolean
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

export function isCorrect(q: ExamQuestion, selected: number[] | undefined): boolean {
  if (!selected || selected.length !== q.answers.length) return false
  return q.answers.every((a) => selected.includes(a))
}

/** تقدير تقريبي: AWS لا تنشر طريقة تحويل الإجابات إلى الدرجة الموزونة */
export const scaledScore = (correct: number, total: number) => (total ? Math.round(100 + (900 * correct) / total) : 100)

export interface StartOptions {
  mode: ExamMode
  domains?: string[]
  count?: number
  timed?: boolean
  feedback?: boolean
}

export function pickQuestions(examId: ExamId, opts: StartOptions): string[] {
  const exam = examById[examId]
  if (opts.mode === 'mistakes') {
    const mistakes = useLearningStore.getState().examMistakes
    return shuffle(exam.bank.filter((q) => isMistake(mistakes, q.id)).map((q) => q.id))
  }
  if (opts.mode === 'full') {
    // كل مجال بنسبته الرسمية، ثم خلط الأسئلة
    return shuffle(exam.bank.map((q) => q.id)).slice(0, exam.questionCount)
  }
  const pool = exam.bank.filter((q) => !opts.domains?.length || opts.domains.includes(q.domain))
  // نقدّم الأسئلة التي لم يحلها المستخدم من قبل
  const seen = new Set(useLearningStore.getState().examAttempts.flatMap((a) => a.questionIds))
  const fresh = shuffle(pool.filter((q) => !seen.has(q.id)))
  const old = shuffle(pool.filter((q) => seen.has(q.id)))
  return [...fresh, ...old].slice(0, opts.count ?? 10).map((q) => q.id)
}

interface SessionStore {
  session: ExamSession | null
  start: (examId: ExamId, opts: StartOptions) => ExamSession | null
  select: (qid: string, option: number) => void
  check: (qid: string) => void
  toggleFlag: (qid: string) => void
  go: (index: number) => void
  finish: (timedOut?: boolean) => ExamAttempt | null
  discard: () => void
}

export const useExamSession = create<SessionStore>()(
  persist(
    (set, get) => ({
      session: null,

      start: (examId, opts) => {
        const exam = examById[examId]
        const ids = pickQuestions(examId, opts)
        if (!ids.length) return null
        // نخلط ترتيب الخيارات في كل محاولة حتى لا يُحفظ موضع الإجابة
        const order = Object.fromEntries(ids.map((id) => [id, shuffle(questionById[id].options.map((_, i) => i))]))
        const minutes = opts.mode === 'full' ? exam.minutes : Math.ceil((exam.minutes / exam.questionCount) * ids.length)
        const session: ExamSession = {
          id: uid('exam'),
          examId,
          mode: opts.mode,
          questionIds: ids,
          order,
          answers: {},
          checked: {},
          flagged: [],
          index: 0,
          startedAt: Date.now(),
          deadline: opts.mode === 'full' || opts.timed ? Date.now() + minutes * 60_000 : null,
          feedback: opts.mode !== 'full' && (opts.feedback ?? true),
        }
        set({ session })
        return session
      },

      select: (qid, option) => {
        const s = get().session
        if (!s || s.checked[qid]) return
        const q = questionById[qid]
        const prev = s.answers[qid] ?? []
        let next: number[]
        if (q.answers.length > 1) {
          // سؤال متعدد الإجابات: تبديل الاختيار مع حد أقصى لعدد الإجابات المطلوبة
          next = prev.includes(option) ? prev.filter((x) => x !== option) : prev.length >= q.answers.length ? [...prev.slice(1), option] : [...prev, option]
        } else next = [option]
        set({ session: { ...s, answers: { ...s.answers, [qid]: next } } })
      },

      check: (qid) => {
        const s = get().session
        if (!s) return
        set({ session: { ...s, checked: { ...s.checked, [qid]: true } } })
      },

      toggleFlag: (qid) => {
        const s = get().session
        if (!s) return
        set({ session: { ...s, flagged: s.flagged.includes(qid) ? s.flagged.filter((x) => x !== qid) : [...s.flagged, qid] } })
      },

      go: (index) => {
        const s = get().session
        if (!s) return
        set({ session: { ...s, index: Math.max(0, Math.min(s.questionIds.length - 1, index)) } })
      },

      finish: (timedOut = false) => {
        const s = get().session
        if (!s) return null
        const exam = examById[s.examId]
        const results = s.questionIds.map((id) => ({ id, correct: isCorrect(questionById[id], s.answers[id]), answered: Boolean(s.answers[id]?.length) }))
        const correct = results.filter((r) => r.correct).length
        const scaled = scaledScore(correct, results.length)
        const attempt: ExamAttempt = {
          id: s.id,
          examId: s.examId,
          mode: s.mode,
          startedAt: s.startedAt,
          finishedAt: Date.now(),
          questionIds: s.questionIds,
          order: s.order,
          answers: s.answers,
          flagged: s.flagged,
          correct,
          total: results.length,
          scaled,
          passed: scaled >= exam.passingScore,
          timedOut,
        }
        useLearningStore.getState().saveExamAttempt(attempt, results)
        set({ session: null })
        return attempt
      },

      discard: () => set({ session: null }),
    }),
    { name: 'sahaba:exam-session', storage: persistStorage, version: 1 },
  ),
)

/** نتائج المحاولة حسب المجال */
export function domainBreakdown(attempt: Pick<ExamAttempt, 'questionIds' | 'answers' | 'examId'>) {
  const exam = examById[attempt.examId as ExamId]
  return exam.domains.map((d) => {
    const qs = attempt.questionIds.map((id) => questionById[id]).filter((q) => q && q.domain === d.id)
    const correct = qs.filter((q) => isCorrect(q, attempt.answers[q.id])).length
    return { domain: d, correct, total: qs.length }
  })
}
