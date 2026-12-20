/**
 * مخطط التحقق من رد الذكاء الاصطناعي.
 * يُستخدم في الخادم (api/analyze.ts) وفي الواجهة قبل عرض أي نتيجة.
 * لا يستورد أي شيء من مسارات @/ حتى يعمل في بيئة الخادم.
 */
import { z } from 'zod'

const pillar = z.enum(['security', 'reliability', 'performance', 'scalability', 'cost', 'operations'])
const score = z.number().min(0).max(100)

const change = z.discriminatedUnion('type', [
  z.object({ type: z.literal('addNode'), tempId: z.string().min(1), serviceId: z.string().min(1), nearNodeId: z.string().optional(), label: z.string().optional() }),
  z.object({ type: z.literal('addEdge'), source: z.string().min(1), target: z.string().min(1), label: z.string().optional() }),
  z.object({ type: z.literal('removeEdge'), source: z.string().min(1), target: z.string().min(1) }),
  z.object({ type: z.literal('updateConfig'), nodeId: z.string().min(1), key: z.string().min(1), value: z.union([z.string(), z.number(), z.boolean()]) }),
])

export const aiAnalysisSchema = z.object({
  summary: z.string().min(1),
  dataFlow: z.array(z.string()).default([]),
  scores: z.object({
    security: score,
    reliability: score,
    performance: score,
    scalability: score,
    cost: score,
    operations: score,
  }),
  scoreNotes: z.partialRecord(pillar, z.string()).default({}),
  issues: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        description: z.string(),
        severity: z.enum(['critical', 'high', 'medium', 'low']),
        pillar,
        nodeIds: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  recommendations: z
    .array(
      z.object({
        id: z.string(),
        issueId: z.string().optional(),
        title: z.string(),
        problem: z.string(),
        why: z.string(),
        solution: z.string(),
        services: z.array(z.string()).default([]),
        benefit: z.string(),
        difficulty: z.enum(['easy', 'medium', 'hard']),
        priority: z.enum(['essential', 'recommended', 'optional']),
        changes: z.array(change).default([]),
      }),
    )
    .default([]),
  improvedExplanation: z.string().default(''),
  learningResources: z.array(z.object({ serviceId: z.string(), reason: z.string() })).default([]),
  assumptions: z.array(z.string()).default([]),
})

export type AiAnalysis = z.infer<typeof aiAnalysisSchema>

/** يستخرج كائن JSON من نص قد يحتوي على علامات Markdown */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) throw new Error('no_json')
  return JSON.parse(text.slice(start, end + 1))
}
