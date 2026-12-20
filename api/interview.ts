/**
 * المقابِل الذكي لتمارين System Design.
 * يقيّم التصميم كمقابِل تقني، والمفتاح يُقرأ من ANTHROPIC_API_KEY على الخادم فقط.
 */
import { z } from 'zod'

/* نسخة من src/services/interviewSchema.ts — حافظ على تطابقهما. */
const interviewFeedbackSchema = z.object({
  summary: z.string().min(1).max(2000),
  verdict: z.enum(['strong-hire', 'hire', 'lean-hire', 'no-hire']),
  score: z.number().min(0).max(100),
  strengths: z.array(z.string().max(600)).max(8).default([]),
  concerns: z.array(z.string().max(600)).max(8).default([]),
  followUps: z.array(z.string().max(400)).max(6).default([]),
  nextSteps: z.array(z.string().max(400)).max(6).default([]),
})

function extractJson(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) throw new Error('no_json')
  return JSON.parse(text.slice(start, end + 1))
}

export const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })

const SYSTEM_PROMPT = `أنت مقابِل تقني خبير في مقابلات System Design، وتقيّم مرشحاً عربياً صمّم نظاماً على AWS.
ستصلك بصيغة JSON: سؤال المقابلة ومتطلباته وحجم الاستخدام، والتصميم (الخدمات والاتصالات والإعدادات)، ونتائج فحوص آلية على التصميم، ونتيجة محاكاة الضغط، وشرح المرشح لقراراته إن كتبه.

القواعد:
- اكتب بالعربية الفصحى الواضحة، واترك أسماء خدمات AWS والمصطلحات التقنية بالإنجليزية.
- قيّم كما يقيّم مقابِل حقيقي: هل غطى المتطلبات الوظيفية وغير الوظيفية؟ هل يتحمل الحجم المطلوب؟ هل فكّر في الأعطال والبيانات والأمان والتكلفة؟ هل شرح المقايضات (Trade-offs)؟
- لا تنسب للتصميم شيئاً غير موجود فيه، واعتمد على نتائج الفحوص والمحاكاة المرفقة.
- في followUps اكتب أسئلة متابعة محددة يسألها المقابِل عن هذا التصميم بالذات.
- verdict واحد من: strong-hire, hire, lean-hire, no-hire. والدرجة من 0 إلى 100.
- هذا تمرين تعليمي وليس قرار توظيف.

أعد كائن JSON واحداً فقط، دون أي نص قبله أو بعده:
{"summary":"","verdict":"hire","score":0,"strengths":[""],"concerns":[""],"followUps":[""],"nextSteps":[""]}`

export function GET() {
  return json({ configured: Boolean(process.env.ANTHROPIC_API_KEY) })
}

export function POST(request: Request) {
  return interview(request, process.env.ANTHROPIC_API_KEY, process.env.AI_MODEL)
}

export async function interview(request: Request, key: string | undefined, model?: string) {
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
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: model || 'claude-sonnet-5-5', max_tokens: 3000, system: SYSTEM_PROMPT, messages: [{ role: 'user', content: `قيّم هذه المقابلة:\n${payload}` }] }),
  }).catch(() => null)
  if (!upstream || !upstream.ok) return json({ error: 'upstream_failed', status: upstream?.status ?? 0 }, 502)
  try {
    const data = (await upstream.json()) as { content?: { type: string; text?: string }[] }
    const text = (data.content ?? [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join('')
    const parsed = interviewFeedbackSchema.safeParse(extractJson(text))
    if (!parsed.success) return json({ error: 'invalid_ai_response' }, 502)
    return json(parsed.data)
  } catch {
    return json({ error: 'invalid_ai_response' }, 502)
  }
}
