/**
 * مخطط التحقق من تقييم المقابِل الذكي.
 * يُستخدم في الخادم (api/interview.ts) وفي الواجهة قبل عرض أي نتيجة.
 * لا يستورد أي شيء من مسارات @/ حتى يعمل في بيئة الخادم.
 */
import { z } from 'zod'

export const interviewVerdicts = ['strong-hire', 'hire', 'lean-hire', 'no-hire'] as const

export const interviewFeedbackSchema = z.object({
  summary: z.string().min(1).max(2000),
  verdict: z.enum(interviewVerdicts),
  score: z.number().min(0).max(100),
  strengths: z.array(z.string().max(600)).max(8).default([]),
  concerns: z.array(z.string().max(600)).max(8).default([]),
  followUps: z.array(z.string().max(400)).max(6).default([]),
  nextSteps: z.array(z.string().max(400)).max(6).default([]),
})

export type InterviewFeedback = z.infer<typeof interviewFeedbackSchema>

/** يستخرج كائن JSON من نص قد يحتوي على علامات Markdown */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) throw new Error('no_json')
  return JSON.parse(text.slice(start, end + 1))
}
