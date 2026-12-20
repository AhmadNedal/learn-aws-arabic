/**
 * المساعد الذكي داخل صفحة التصميم.
 * يستخدم الخادم الآمن (/api/assistant) إن كان المفتاح مُعداً، وإلا يجيب بوضع تجريبي
 * مبني على قواعد ومحتوى المنصة، مع توضيح ذلك للمستخدم دائماً.
 */
import type { ArchitectureGraph, Level, ServiceNode } from '@/types'
import { awsServices, serviceById } from '@/data/awsServices'
import { getDoc } from '@/data/docs'
import { getRelation } from '@/data/relations'
import { analyzeWithRules } from './architectureValidator'
import { buildRequest } from './aiAnalyzer'
import { estimateCost, formatUsd } from './costEstimator'
import { singlePointsOfFailure } from './failureSimulator'
import { buildSimulation } from './requestSimulator'
import { nodeDisplayName, serviceNodes } from '@/utils/graph'

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  /** مصدر الرد: ذكاء اصطناعي أم وضع تجريبي */
  mode?: 'ai' | 'demo'
  error?: boolean
}

let statusCache: Promise<boolean> | null = null

/** هل المساعد الذكي مُعدّ على الخادم؟ */
export function assistantAvailable(): Promise<boolean> {
  statusCache ??= fetch('/api/assistant', { headers: { accept: 'application/json' } })
    .then(async (r) => (r.ok ? Boolean((await r.json()).configured) : false))
    .catch(() => false)
    .then((ok) => {
      if (!ok) statusCache = null // نعيد المحاولة لاحقاً (مثلاً بعد عودة الإنترنت)
      return ok
    })
  return statusCache
}

export function buildPayload(graph: ArchitectureGraph, name: string, level: Level, selectedNodeId: string | null, messages: ChatMessage[]) {
  const req = buildRequest(graph, level, [])
  const services = serviceNodes(graph)
  const cost = estimateCost(graph, 'small')
  const spof = singlePointsOfFailure(graph)
  const analysis = services.length > 1 ? analyzeWithRules(graph, level) : null
  return {
    messages: messages.filter((m) => !m.error).slice(-12).map((m) => ({ role: m.role, content: m.content.slice(0, 4000) })),
    design: { name, nodes: req.nodes, edges: req.edges, zones: req.zones, notes: req.notes.slice(0, 50) },
    facts: {
      monthlyCostUsd: cost.total,
      topCosts: cost.lines.filter((l) => l.monthly > 0).slice(0, 5).map((l) => ({ name: l.name, monthly: l.monthly })),
      singlePointsOfFailure: spof.map((id) => nodeDisplayName(services.find((n) => n.id === id)!)),
      issues: analysis?.issues.slice(0, 10).map((i) => `${i.title}: ${i.description}`) ?? [],
    },
    selectedNodeId,
    level,
  }
}

export class AssistantUnavailable extends Error {}
export class AssistantRateLimited extends Error {}

/** يرسل السؤال للخادم ويستقبل الرد تدريجياً */
export async function askAi(payload: ReturnType<typeof buildPayload>, onDelta: (text: string) => void, signal?: AbortSignal): Promise<string> {
  const res = await fetch('/api/assistant', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal })
  if (res.status === 501) throw new AssistantUnavailable()
  if (res.status === 429) throw new AssistantRateLimited()
  if (!res.ok || !res.body) throw new Error(`assistant_${res.status}`)
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
    onDelta(text.replace('[[error]]', ''))
  }
  if (text.includes('[[error]]') && text.replace('[[error]]', '').trim().length === 0) throw new Error('assistant_stream_error')
  return text.replace('[[error]]', '').trim()
}

/* ------------------------------------------------------------ الوضع التجريبي */

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')

/** أسماء عربية شائعة لبعض الخدمات */
const ALIASES: Record<string, string[]> = {
  natgateway: ['nat', 'ناتس', 'بوابة nat'],
  elb: ['load balancer', 'alb', 'nlb', 'موازن', 'لود بالنسر'],
  rds: ['قاعده البيانات', 'قاعده بيانات', 'داتابيس', 'database'],
  ec2: ['السيرفر', 'سيرفر', 'الخوادم', 'خادم'],
  s3: ['باكت', 'bucket', 'تخزين الملفات'],
  cloudfront: ['cdn'],
  route53: ['dns', 'الدومين', 'النطاق'],
  waf: ['جدار الحمايه', 'firewall للويب'],
  networkfirewall: ['جدار ناري', 'الجدار الناري', 'firewall'],
  vpc: ['الشبكه الخاصه'],
  lambda: ['لامدا', 'دالة'],
  sqs: ['طابور', 'queue'],
  cognito: ['تسجيل الدخول', 'المصادقه'],
  elasticache: ['redis', 'كاش', 'cache'],
}

function mentionedServices(q: string): string[] {
  const text = ` ${norm(q)} `
  const hits: { id: string; at: number }[] = []
  for (const s of awsServices) {
    if (s.category === 'general') continue
    const tokens = new Set<string>([s.id, s.shortName.toLowerCase(), s.name.toLowerCase(), s.name.toLowerCase().replace(/^(amazon|aws) /, ''), ...(ALIASES[s.id] ?? []).map(norm)])
    for (const tok of tokens) {
      if (tok.length < 2) continue
      const latin = /^[a-z0-9 .-]+$/.test(tok)
      const at = latin ? text.search(new RegExp(`(^|[^a-z0-9])${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`)) : text.indexOf(tok)
      if (at >= 0) {
        hits.push({ id: s.id, at })
        break
      }
    }
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.id)
}

const has = (q: string, re: RegExp) => re.test(norm(q))

function explainService(sid: string, graph: ArchitectureGraph): string {
  const s = serviceById[sid]
  const doc = getDoc(sid)
  const nodes = serviceNodes(graph).filter((n) => n.data.serviceId === sid)
  const byId = new Map(serviceNodes(graph).map((n) => [n.id, n]))
  if (!nodes.length) {
    const when = doc?.whenToUse.slice(0, 2).map((w) => `- ${w}`).join('\n')
    return `**${s.name}** غير موجودة في تصميمك حالياً.\n\n${s.description}${when ? `\n\nمتى تحتاجها؟\n${when}` : ''}`
  }
  const n = nodes[0]
  const name = nodeDisplayName(n)
  const lines: string[] = []
  for (const e of graph.edges) {
    const other = e.source === n.id ? byId.get(e.target) : e.target === n.id ? byId.get(e.source) : undefined
    if (!other) continue
    const [a, b] = e.source === n.id ? [n, other] : [other, n]
    const rel = getRelation(a.data.serviceId, b.data.serviceId, nodeDisplayName(a), nodeDisplayName(b))
    lines.push(`- ${rel.text}${rel.warning ? ` (تنبيه: ${rel.warning})` : ''}`)
    if (lines.length >= 4) break
  }
  const why = doc?.why ?? s.description
  return [
    `**${name}** موجودة في تصميمك، ووظيفتها: ${s.role}.`,
    lines.length ? `علاقتها بباقي التصميم:\n${lines.join('\n')}` : 'لكنها غير متصلة بأي خدمة بعد، فاربطها بالخدمات التي تتعامل معها ليتضح دورها.',
    `لماذا وُجدت هذه الخدمة؟ ${why}`,
  ].join('\n\n')
}

export function demoAnswer(question: string, graph: ArchitectureGraph, selectedNodeId: string | null, level: Level): string {
  const services = serviceNodes(graph).filter((n) => !serviceById[n.data.serviceId]?.traits.includes('actor'))
  if (services.length === 0) return 'تصميمك فارغ حالياً. أضف بعض الخدمات واربطها ببعضها، ثم اسألني عنها.'
  const mentioned = mentionedServices(question)

  if (has(question, /تكلف|سعر|اسعار|بيكلف|يكلف|فلوس|فاتوره|cost|price|ميزاني|وفر|توفير/)) {
    const c = estimateCost(graph, 'small')
    const top = c.lines.filter((l) => l.monthly > 0).slice(0, 3).map((l) => `- ${l.name}: ${formatUsd(l.monthly)} تقريباً`)
    return [`التكلفة التقريبية لتصميمك باستخدام صغير حوالي **${formatUsd(c.total)} شهرياً**.`, top.length ? `أكبر البنود:\n${top.join('\n')}` : '', c.tips.length ? `للتوفير:\n${c.tips.slice(0, 2).map((x) => `- ${x}`).join('\n')}` : '', 'التفاصيل الكاملة في زر التكلفة بشريط الأدوات.'].filter(Boolean).join('\n\n')
  }

  if (has(question, /ضعف|تعطل|يتعطل|فشل|مخاطر|خطر|موثوق|اعتماديه|توافر|يوقع|يوقف|spof/)) {
    const spof = singlePointsOfFailure(graph)
    const byId = new Map(services.map((n) => [n.id, n]))
    const r = analyzeWithRules(graph, level)
    const rel = r.issues.filter((i) => i.pillar === 'reliability').slice(0, 3)
    return [
      spof.length ? `نقاط الفشل الوحيدة في تصميمك (تعطل أي واحدة منها يوقف الموقع):\n${spof.map((id) => `- ${nodeDisplayName(byId.get(id) as ServiceNode)}`).join('\n')}` : 'لا توجد نقطة فشل وحيدة في تصميمك، وهذا ممتاز.',
      rel.length ? `ملاحظات على الاعتمادية:\n${rel.map((i) => `- ${i.title}`).join('\n')}` : '',
      'جرّب زر «لو تعطّل…؟» لترى الأثر على المخطط وتطبّق الإصلاحات بضغطة.',
    ].filter(Boolean).join('\n\n')
  }

  if (has(question, /امان|حمايه|اختراق|security|secure|تشفير/)) {
    const r = analyzeWithRules(graph, level)
    const sec = r.issues.filter((i) => i.pillar === 'security').slice(0, 4)
    return sec.length ? `أهم ملاحظات الأمان في تصميمك:\n${sec.map((i) => `- **${i.title}**: ${i.description}`).join('\n')}` : 'لم أجد مشاكل أمان واضحة في تصميمك من القواعد المتاحة. تأكد من تفعيل التشفير ومبدأ أقل الصلاحيات، ومن أن قواعد البيانات في شبكات خاصة.'
  }

  if (has(question, /حسن|تحسين|احسن|طور|اقترح|اقتراح|improve|نصيح/) && !mentioned.length) {
    const r = analyzeWithRules(graph, level)
    const recs = r.recommendations.slice(0, 3)
    return recs.length ? `أهم ما أقترحه لتحسين تصميمك:\n${recs.map((x) => `- **${x.title}**: ${x.solution}`).join('\n')}\n\nللتفاصيل وتطبيق التحسينات على المخطط استخدم «حلّل التصميم».` : 'تصميمك يغطي الأساسيات بشكل جيد حسب القواعد المتاحة.'
  }

  if (has(question, /مسار|تدفق|بيمشي|يمشي|رحله|الطلب|flow|كيف يشتغل|كيف بيشتغل/) && !mentioned.length) {
    const sim = buildSimulation(graph, selectedNodeId)
    if (!sim.steps.length) return 'لا توجد اتصالات بين الخدمات بعد. اربطها بالأسهم ليتضح مسار الطلب.'
    return `هكذا يمر الطلب في تصميمك:\n${sim.steps.slice(0, 6).map((s) => `- ${s.text}`).join('\n')}${sim.steps.length > 6 ? '\n- …' : ''}\n\nشغّل «شغّل الطلب» لتشاهد الرحلة خطوة بخطوة.`
  }

  const target = mentioned[0] ?? (selectedNodeId ? serviceNodes(graph).find((n) => n.id === selectedNodeId)?.data.serviceId : undefined)
  if (target) return explainService(target, graph)

  const r = analyzeWithRules(graph, level)
  return `${r.summary}\n\nيمكنك أن تسألني عن أي خدمة في تصميمك (مثلاً: ليش بحتاج ${nodeDisplayName(services[0])} هون؟)، أو عن التكلفة، أو نقاط الضعف، أو مسار الطلب.`
}

/** أسئلة مقترحة حسب محتوى التصميم */
export function suggestions(graph: ArchitectureGraph, selectedNodeId: string | null): string[] {
  const services = serviceNodes(graph).filter((n) => !serviceById[n.data.serviceId]?.traits.includes('actor'))
  const out: string[] = []
  const sel = selectedNodeId ? services.find((n) => n.id === selectedNodeId) : undefined
  const pick = sel ?? services.find((n) => ['natgateway', 'elb', 'cloudfront', 'sqs', 'elasticache', 'waf'].includes(n.data.serviceId)) ?? services[0]
  if (pick) out.push(`ليش بحتاج ${serviceById[pick.data.serviceId].shortName} هون؟`)
  out.push('شو نقاط الضعف بتصميمي؟', 'كيف أخفّض التكلفة؟', 'اشرحلي مسار الطلب')
  return out
}
