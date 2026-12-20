import type { Exam, ExamId, ExamQuestion } from './types'
import { clfExam } from './clf'
import { saaExam } from './saa'

export * from './types'

export const exams: Exam[] = [clfExam, saaExam]
export const examById: Record<ExamId, Exam> = { clf: clfExam, saa: saaExam }
export const questionById: Record<string, ExamQuestion> = Object.fromEntries(exams.flatMap((e) => e.bank.map((q) => [q.id, q])))
