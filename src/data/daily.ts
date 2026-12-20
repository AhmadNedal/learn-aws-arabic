/**
 * تحدّي اليوم: سؤال واحد كل يوم من بنك أسئلة الامتحانات، نفس السؤال لكل الناس بنفس التاريخ،
 * ويمر على كل الأسئلة بالدور قبل ما يتكرر أي سؤال. ومعه تصميم معطوب مقترح للي بدهم أكثر.
 */
import { exams, type Exam, type ExamQuestion } from './exams'
import { fixChallenges } from './fixChallenges'
import type { FixChallenge } from '@/services/fixEvaluator'

/** أول يوم للتحدّي (رقم 1) */
const START = Date.UTC(2026, 11, 20)
const DAY = 86_400_000

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffle<T>(items: T[], seed: number): T[] {
  const out = [...items]
  const rnd = mulberry32(seed)
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

interface Entry {
  exam: Exam
  question: ExamQuestion
}

let pool: Entry[] | null = null
/** ترتيب ثابت لكل الأسئلة: يتغير فقط لما يتغير بنك الأسئلة نفسه */
function questionPool(): Entry[] {
  if (!pool) {
    const all = exams.flatMap((exam) => exam.bank.map((question) => ({ exam, question })))
    all.sort((a, b) => a.question.id.localeCompare(b.question.id))
    pool = shuffle(all, 0x5a4a8a)
  }
  return pool
}

/** رقم اليوم من تاريخ بصيغة YYYY-MM-DD (يبدأ من 1) */
export function dailyNumber(key: string): number {
  const [y, m, d] = key.split('-').map(Number)
  return Math.round((Date.UTC(y, m - 1, d) - START) / DAY) + 1
}

export interface DailyChallenge {
  key: string
  number: number
  exam: Exam
  question: ExamQuestion
  /** ترتيب عرض الخيارات لهذا اليوم */
  order: number[]
  fix: FixChallenge
}

export function dailyFor(key: string): DailyChallenge {
  const n = dailyNumber(key)
  const list = questionPool()
  const idx = (((n - 1) % list.length) + list.length) % list.length
  const { exam, question } = list[idx]
  const order = shuffle(
    question.options.map((_, i) => i),
    n * 7919 + 17,
  )
  const fix = fixChallenges[(((n - 1) % fixChallenges.length) + fixChallenges.length) % fixChallenges.length]
  return { key, number: n, exam, question, order, fix }
}

/** هل الاختيارات تطابق الإجابة الصحيحة تماماً */
export function isCorrect(question: ExamQuestion, picks: number[]): boolean {
  return picks.length === question.answers.length && picks.every((p) => question.answers.includes(p))
}
