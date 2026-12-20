/**
 * نقطة الخادم لتحليل التصاميم بالذكاء الاصطناعي.
 * تعمل كـ Vercel Function، ومحلياً عبر إضافة local-api في vite.config.ts.
 * المفتاح يُقرأ من متغير البيئة ANTHROPIC_API_KEY ولا يصل إلى المتصفح أبداً.
 */
import { z } from 'zod'

/* نسخة من src/services/analysisSchema.ts — حافظ على تطابقهما.
   الملف مستقل عمداً حتى يعمل على Vercel دون مسارات استيراد نسبية. */
const pillar = z.enum(['security', 'reliability', 'performance', 'scalability', 'cost', 'operations'])
const score = z.number().min(0).max(100)

const change = z.discriminatedUnion('type', [
  z.object({ type: z.literal('addNode'), tempId: z.string().min(1), serviceId: z.string().min(1), nearNodeId: z.string().optional(), label: z.string().optional() }),
  z.object({ type: z.literal('addEdge'), source: z.string().min(1), target: z.string().min(1), label: z.string().optional() }),
  z.object({ type: z.literal('removeEdge'), source: z.string().min(1), target: z.string().min(1) }),
  z.object({ type: z.literal('updateConfig'), nodeId: z.string().min(1), key: z.string().min(1), value: z.union([z.string(), z.number(), z.boolean()]) }),
])

const aiAnalysisSchema = z.object({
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


/** يستخرج كائن JSON من نص قد يحتوي على علامات Markdown */
function extractJson(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) throw new Error('no_json')
  return JSON.parse(text.slice(start, end + 1))
}

export const maxDuration = 60

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })

const SYSTEM_PROMPT = `أنت معماري حلول سحابية خبير في AWS، ومعلّم يشرح باللغة العربية الفصحى الواضحة لمتعلمين عرب.
ستصلك بيانات تصميم سحابي بصيغة JSON (الخدمات، الاتصالات، الحاويات الشبكية، الإعدادات، مستوى المتعلم وأهدافه).

القواعد:
- اكتب كل النصوص باللغة العربية، واترك أسماء خدمات AWS والمصطلحات التقنية الرسمية بالإنجليزية (مثل Amazon S3 و Multi-AZ).
- لا تذكر أي مشكلة إلا إذا كانت مدعومة بما في التصميم فعلاً، أو بافتراض صريح تكتبه في assumptions.
- هذا تقييم تعليمي وليس مراجعة رسمية من AWS Well-Architected.
- اجعل الشرح مناسباً لمستوى المتعلم.
- المعرّفات serviceId يجب أن تكون من القائمة availableServices فقط.
- في changes: استخدم معرّفات العقد الموجودة (id) كما هي. للعقد الجديدة استخدم tempId فريداً داخل التوصية (مثل "new-cache") واستخدمه في addEdge.
- أنواع التغييرات: addNode {tempId, serviceId, nearNodeId?, label?} و addEdge {source, target, label?} و removeEdge {source, target} و updateConfig {nodeId, key, value}.
- مفاتيح updateConfig يجب أن تكون من مفاتيح config الموجودة في العقدة.
- الدرجات من 0 إلى 100 لكل ركيزة.

أعد كائن JSON واحداً فقط، دون أي نص قبله أو بعده، بهذه البنية:
{
  "summary": "نظرة عامة على التصميم وكيف يعمل",
  "dataFlow": ["خطوة من تدفق البيانات", "..."],
  "scores": {"security":0,"reliability":0,"performance":0,"scalability":0,"cost":0,"operations":0},
  "scoreNotes": {"security":"سبب الدرجة", "...": "..."},
  "issues": [{"id":"i1","title":"","description":"","severity":"critical|high|medium|low","pillar":"security|reliability|performance|scalability|cost|operations","nodeIds":["..."]}],
  "recommendations": [{"id":"r1","issueId":"i1","title":"","problem":"","why":"","solution":"","services":["serviceId"],"benefit":"","difficulty":"easy|medium|hard","priority":"essential|recommended|optional","changes":[...]}],
  "improvedExplanation": "لماذا التصميم المحسّن أفضل",
  "learningResources": [{"serviceId":"","reason":""}],
  "assumptions": ["افتراض صريح"]
}`

export function GET() {
  return json({ configured: Boolean(process.env.ANTHROPIC_API_KEY) })
}

export function POST(request: Request) {
  return analyze(request, process.env.ANTHROPIC_API_KEY, process.env.AI_MODEL)
}

/** منطق التحليل المشترك بين Vercel و Cloudflare Workers */
export async function analyze(request: Request, key: string | undefined, model?: string) {
  if (!key) return json({ error: 'not_configured' }, 501)
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json({ error: 'invalid_request' }, 400)
  }
  const payload = JSON.stringify(body)
  if (payload.length > 60_000) return json({ error: 'too_large' }, 413)

  const upstream = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: model || 'claude-sonnet-5-5',
      max_tokens: 8000,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: `حلّل هذا التصميم:\n${payload}` }],
    }),
  }).catch(() => null)

  if (!upstream || !upstream.ok) return json({ error: 'upstream_failed', status: upstream?.status ?? 0 }, 502)

  try {
    const data = (await upstream.json()) as { content?: { type: string; text?: string }[] }
    const text = (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('')
    const parsed = aiAnalysisSchema.safeParse(extractJson(text))
    if (!parsed.success) return json({ error: 'invalid_ai_response' }, 502)
    return json(parsed.data)
  } catch {
    return json({ error: 'invalid_ai_response' }, 502)
  }
}
