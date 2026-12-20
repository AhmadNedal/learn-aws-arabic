/**
 * محاكاة ضغط الزيارات: كم طلباً يصل لكل خدمة، ومتى تختنق، وكيف يتصرف Auto Scaling.
 * نموذج تعليمي مبسّط: الأرقام تقديرية، لكنها مبنية على الخدمات والاتصالات والإعدادات الموجودة فعلاً في المخطط.
 */
import type { ArchitectureChange, ArchitectureGraph, ServiceNode } from '@/types'
import { nodeDisplayName, serviceNodes } from '@/utils/graph'

export type LoadScenario = 'ramp' | 'spike' | 'steady'
export type LoadStatus = 'idle' | 'ok' | 'busy' | 'hot' | 'overloaded' | 'backlog'

/** خطوات عدد المستخدمين النشطين في الذروة */
export const USER_STEPS = [100, 1_000, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000]
/** كل مستخدم نشط يرسل طلباً كل عشر ثوانٍ تقريباً */
export const RPS_PER_USER = 0.1
export const DURATION_MIN = 30
export const TICK_MIN = 0.5
export const TICKS = DURATION_MIN / TICK_MIN

/** نسبة القراءة من طلبات قاعدة البيانات، ونسبة ما يخدمه التخزين المؤقت منها */
const READ_SHARE = 0.8
const CACHE_HIT = 0.8
/** CloudFront يخدم أغلب الملفات الثابتة من الحافة، وجزءاً من الصفحات */
const CDN_STATIC_MISS = 0.05
const CDN_DYNAMIC_MISS = 0.35
/** Auto Scaling يستهدف هذه النسبة من الاستخدام */
const TARGET_UTIL = 0.6
const SCALE_OUT_AT = 0.7

type Kind = 'source' | 'router' | 'cdn' | 'compute' | 'database' | 'cache' | 'storage' | 'queue' | 'fanout'

interface Model {
  kind: Kind
  /** طاقة الوحدة الواحدة (طلب في الثانية) */
  perUnit: number
  units: number
  /** الحد الأقصى للوحدات إذا كانت الخدمة تتوسع تلقائياً */
  maxUnits: number
  /** المدة حتى تصبح الوحدات الجديدة جاهزة (بالدقائق) */
  lag: number
  /** اسم الوحدة: خادم، مهمة، عقدة… */
  unit: string
  /** زمن المعالجة الأساسي بالمللي ثانية */
  latency: number
  /** معامل يضرب الحمل القادم (مثلاً DAX أمام DynamoDB) */
  inFactor?: number
  /** نسبة ما يُرسل للخدمات التالية (مثلاً تخزين API Gateway المؤقت) */
  outFactor?: number
  /** ملاحظة تظهر في الشرح */
  note?: string
}

const EC2_RPS: Record<string, number> = { 't3.micro': 40, 't3.medium': 120, 'm6i.large': 250, 'c6i.xlarge': 600, 'r6i.2xlarge': 500 }
const RDS_QPS: Record<string, number> = { 'db.t4g.micro': 150, 'db.t4g.medium': 500, 'db.r6g.large': 1500, 'db.r6g.2xlarge': 5000 }
const LIGHTSAIL_RPS: Record<string, number> = { small: 40, medium: 120, large: 300 }

const INF = 1e9
const HOSTS = new Set(['ecs', 'eks', 'beanstalk'])
const HOSTED = new Set(['fargate', 'ec2'])
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/** قدرة قاعدة علائقية مع نسخ القراءة: الكتابات على الأساسية فقط، والقراءات تتوزع */
const withReplicas = (primary: number, replicas: number) => primary / (1 - READ_SHARE + READ_SHARE / (1 + Math.max(0, replicas)))

function model(n: ServiceNode): Model | null {
  const id = n.data.serviceId
  const c = n.data.config ?? {}
  const fixed = (kind: Kind, cap: number, latency: number, unit = '', note?: string): Model => ({ kind, perUnit: cap, units: 1, maxUnits: 1, lag: 0, unit, latency, note })
  switch (id) {
    case 'users':
    case 'internet':
      return fixed('source', INF, 0)
    case 'route53':
      return fixed('router', INF, 0, '', 'إجابات DNS تُخزَّن مؤقتاً عند المستخدم، فلا يصبح Route 53 عنق زجاجة')
    case 'waf':
    case 'shield':
    case 'networkfirewall':
      return fixed('router', 100_000, 1)
    case 'cloudfront':
      return fixed('cdn', 250_000, 10, '', 'يخدم الطلبات المخزنة من أقرب موقع حافة، ويرسل الباقي للمصدر')
    case 'elb':
      return fixed('router', 100_000, 5, '', 'يتوسع تلقائياً، ويوزع الطلبات بالتساوي على الأهداف')
    case 'apigateway': {
      const note = 'الحد الافتراضي 10,000 طلب في الثانية لكل حساب ومنطقة، ويمكن طلب رفعه'
      return c.caching === true ? { ...fixed('router', 10_000, 15, '', `${note}. التخزين المؤقت يرد على نصف الطلبات تقريباً دون الوصول للخلفية`), outFactor: 0.5 } : fixed('router', 10_000, 15, '', note)
    }
    case 'ec2': {
      const count = Math.max(1, num(c.count, 1))
      const per = EC2_RPS[String(c.instanceType ?? 't3.medium')] ?? 120
      const auto = c.autoScaling === true
      return { kind: 'compute', perUnit: per, units: count, maxUnits: auto ? Math.max(count, num(c.maxCount, 10)) : count, lag: 3, unit: 'خادم', latency: 40 }
    }
    case 'ecs': {
      const tasks = Math.max(1, num(c.tasks, 2))
      const auto = c.autoScaling === true
      return { kind: 'compute', perUnit: 150, units: tasks, maxUnits: auto ? Math.max(tasks, num(c.maxTasks, 20)) : tasks, lag: 1.5, unit: 'مهمة', latency: 40 }
    }
    case 'eks': {
      const nodes = Math.max(1, num(c.nodes, 3))
      const auto = c.autoScaling !== false
      return { kind: 'compute', perUnit: 400, units: nodes, maxUnits: auto ? Math.max(nodes, num(c.maxNodes, 15)) : nodes, lag: c.nodeType === 'karpenter' ? 1 : 2, unit: 'عقدة', latency: 40 }
    }
    case 'fargate':
      return fixed('compute', Math.max(0.25, num(c.vcpu, 1)) * 120, 40, 'مهمة')
    case 'beanstalk':
      return c.envType === 'single'
        ? fixed('compute', 120, 40, 'خادم')
        : { kind: 'compute', perUnit: 120, units: 1, maxUnits: 4, lag: 3, unit: 'خادم', latency: 40, note: 'بيئة Beanstalk مع موازن حمل تتوسع افتراضياً من خادم واحد حتى 4 خوادم' }
    case 'lightsail':
      return fixed('compute', LIGHTSAIL_RPS[String(c.plan ?? 'small')] ?? 40, 50, 'خادم', 'Lightsail لا يتوسع تلقائياً')
    case 'lambda': {
      const conc = Math.max(10, num(c.concurrency, 1000))
      return fixed('compute', conc * 5, 60, '', `حد التزامن ${conc.toLocaleString('en-US')} تنفيذ في الوقت نفسه، أي نحو ${(conc * 5).toLocaleString('en-US')} طلب في الثانية إذا استغرق كل طلب 200ms`)
    }
    case 'stepfunctions':
      return fixed('fanout', 2_000, 30)
    case 'rds': {
      const per = RDS_QPS[String(c.instanceClass ?? 'db.t4g.medium')] ?? 500
      const replicas = num(c.readReplicas, 0)
      return fixed(
        'database',
        withReplicas(per, replicas),
        10,
        '',
        replicas > 0 ? `القراءات تتوزع على الأساسية و${replicas} نسخ قراءة، والكتابات على الأساسية فقط` : 'قاعدة واحدة تخدم كل القراءات والكتابات، ولا تتوسع تلقائياً',
      )
    }
    case 'aurora': {
      if (c.mode === 'serverless') return { kind: 'database', perUnit: 300, units: 4, maxUnits: 64, lag: 0.5, unit: 'ACU', latency: 8, note: 'Aurora Serverless v2 يرفع السعة خلال ثوانٍ (نفترض من 4 حتى 64 ACU)' }
      const replicas = num(c.replicas, 1)
      return fixed('database', withReplicas(3_000, replicas), 8, '', `الكاتبة ومعها ${replicas} نسخ قراءة`)
    }
    case 'dynamodb': {
      const dax = c.dax === true
      const inFactor = dax ? 1 - READ_SHARE * CACHE_HIT : 1
      return c.capacity === 'provisioned'
        ? { ...fixed('database', 1_000, 6, '', 'سعة محددة مسبقاً: ما يزيد عنها يُرفض (Throttling)'), inFactor }
        : { ...fixed('database', 40_000, 6, '', 'On-Demand يتكيف مع الحمل تلقائياً'), inFactor }
    }
    case 'documentdb':
      return fixed('database', 1_000 * Math.max(1, num(c.instances, 1)), 10)
    case 'neptune':
      return fixed('database', 1_000, 10)
    case 'redshift':
      return fixed('database', 50, 300, '', 'Redshift مصمم للتحليلات وليس لطلبات المستخدمين المباشرة')
    case 'elasticache':
      return fixed('cache', c.serverless === true ? 500_000 : 100_000, 1)
    case 's3':
      return fixed('storage', 5_500, 30, '', 'نحو 5,500 طلب قراءة في الثانية لكل بادئة (Prefix)')
    case 'efs':
      return fixed('storage', 10_000, 5)
    case 'sqs':
      return c.type === 'fifo' ? { ...fixed('queue', 3_000, 10, '', 'FIFO حتى 3,000 رسالة في الثانية مع التجميع (Batching)') } : fixed('queue', INF, 10, '', 'Standard بدون حد عملي لعدد الرسائل')
    case 'sns':
      return fixed('fanout', 30_000, 10)
    case 'eventbridge':
      return fixed('fanout', 10_000, 15, '', 'نحو 10,000 حدث في الثانية في المناطق الكبيرة (حد قابل للرفع)')
    case 'kinesis':
      return c.mode === 'provisioned' ? fixed('queue', 2_000, 20, '', 'نفترض شريحتين (Shards)، كل شريحة 1,000 سجل في الثانية') : fixed('queue', 100_000, 20)
    default:
      return null
  }
}

export interface NodeLoad {
  load: number
  served: number
  dropped: number
  capacity: number
  util: number
  units: number
  maxUnits: number
  unit: string
  pending: number
  backlog: number
  status: LoadStatus
}

export interface ScaleEvent {
  minute: number
  nodeId: string
  added: number
  ready: number
}

export interface Tick {
  minute: number
  offered: number
  succeeded: number
  success: number
  latency: number
  backlog: number
  nodes: Map<string, NodeLoad>
  edges: Map<string, number>
}

export interface LoadFix {
  nodeId: string
  title: string
  text: string
  changes: ArchitectureChange[]
}

export interface LoadResult {
  users: number
  peakRps: number
  ticks: Tick[]
  events: ScaleEvent[]
  /** الخدمات الموجودة على مسار الطلبات */
  onPath: string[]
  /** أعلى استخدام وصلته كل خدمة، ومتى */
  peak: Map<string, { util: number; minute: number; status: LoadStatus }>
  bottleneck: string | null
  firstFailure: number | null
  worstSuccess: number
  finalSuccess: number
  reasons: Map<string, string>
  fixes: LoadFix[]
  empty: boolean
}

/** شكل الزيارات عبر الوقت (0..1 من الذروة) */
export function trafficAt(scenario: LoadScenario, minute: number): number {
  if (scenario === 'steady') return 1
  if (scenario === 'spike') return minute < 5 ? 0.1 : 1
  // ارتفاع تدريجي ناعم خلال 20 دقيقة ثم ثبات
  const x = Math.min(1, minute / 20)
  return 0.1 + 0.9 * (x * x * (3 - 2 * x))
}

const statusOf = (kind: Kind, util: number, load: number, backlog: number): LoadStatus => {
  if (load < 0.01 && backlog < 1) return 'idle'
  if (kind === 'queue' && backlog >= 1) return 'backlog'
  if (util > 1.0001) return 'overloaded'
  if (util >= 0.9) return 'hot'
  if (util >= 0.7) return 'busy'
  return 'ok'
}

const RANK: LoadStatus[] = ['idle', 'ok', 'busy', 'hot', 'backlog', 'overloaded']

const slow = (util: number) => (util < 0.7 ? 1 : util < 0.9 ? 1.6 : util <= 1 ? 3 : 6)

interface Prepared {
  byId: Map<string, ServiceNode>
  models: Map<string, Model>
  children: Map<string, { edgeId: string; to: string }[]>
  order: string[]
  sources: string[]
}

/** الخدمات التي يمر بها الطلب فعلاً، مرتبة من المصدر إلى النهاية (مع تجاهل الحلقات) */
function prepare(graph: ArchitectureGraph): Prepared {
  const services = serviceNodes(graph)
  const byId = new Map(services.map((n) => [n.id, n]))
  const models = new Map<string, Model>()
  for (const n of services) {
    const m = model(n)
    if (m) models.set(n.id, m)
  }
  const children = new Map<string, { edgeId: string; to: string }[]>()
  const hasParent = new Set<string>()
  for (const e of graph.edges) {
    if (!models.has(e.source) || !models.has(e.target) || e.source === e.target) continue
    // الأسهم الداخلة إلى المستخدمين ليست مساراً للطلبات
    if (models.get(e.target)!.kind === 'source') continue
    // ECS على Fargate (أو على EC2) علاقة تشغيل وليست خطوة إضافية في مسار الطلب
    if (HOSTS.has(byId.get(e.source)!.data.serviceId) && HOSTED.has(byId.get(e.target)!.data.serviceId)) continue
    children.set(e.source, [...(children.get(e.source) ?? []), { edgeId: e.id, to: e.target }])
    hasParent.add(e.target)
  }
  const withOut = [...models.keys()].filter((id) => (children.get(id)?.length ?? 0) > 0)
  let sources = withOut.filter((id) => models.get(id)!.kind === 'source')
  if (!sources.length) sources = withOut.filter((id) => !hasParent.has(id))
  if (!sources.length && withOut.length) sources = [withOut[0]]

  // ترتيب طوبولوجي بالبحث بالعمق، والأسهم الراجعة (الحلقات) تُهمل
  const state = new Map<string, 1 | 2>()
  const post: string[] = []
  const back = new Set<string>()
  const visit = (id: string) => {
    state.set(id, 1)
    for (const ch of children.get(id) ?? []) {
      const s = state.get(ch.to)
      if (s === 1) back.add(ch.edgeId)
      else if (!s) visit(ch.to)
    }
    state.set(id, 2)
    post.push(id)
  }
  for (const s of sources) if (!state.has(s)) visit(s)
  for (const [id, list] of children)
    children.set(
      id,
      list.filter((c) => !back.has(c.edgeId) && state.has(c.to)),
    )
  return { byId, models, children, order: post.reverse(), sources }
}

interface Live {
  units: number
  pending: { ready: number; units: number }[]
  backlog: number
  calm: number
}

/** حساب دقيقة واحدة: توزيع الحمل على الخدمات بالترتيب */
function step(p: Prepared, live: Map<string, Live>, offered: number) {
  const incoming = new Map<string, number>()
  const nodes = new Map<string, NodeLoad>()
  const edges = new Map<string, number>()
  const async = new Set<string>()
  const per = offered / Math.max(1, p.sources.length)
  for (const s of p.sources) incoming.set(s, per)
  let droppedSync = 0
  const cap = (id: string) => {
    const m = p.models.get(id)!
    return m.perUnit * (live.get(id)?.units ?? m.units)
  }

  for (const id of p.order) {
    const m = p.models.get(id)!
    const raw = incoming.get(id) ?? 0
    const lv = live.get(id)!
    const load = raw * (m.inFactor ?? 1)
    const capacity = cap(id)
    const served = Math.min(load, capacity)
    const dropped = load - served
    const kids = p.children.get(id) ?? []

    // الطابور يمتص الزيادة بدل رفضها، والمستهلكون يسحبون بقدر طاقتهم
    let out = served * (m.outFactor ?? 1)
    if (m.kind === 'queue') {
      const consumers = kids.reduce((s, k) => s + (p.models.get(k.to)!.kind === 'queue' ? INF : cap(k.to)), 0)
      const available = served + lv.backlog / (TICK_MIN * 60)
      out = kids.length ? Math.min(available, consumers * 0.95) : 0
      lv.backlog = kids.length ? Math.max(0, lv.backlog + (served - out) * TICK_MIN * 60) : 0
    }
    // الفشل بعد طابور أو ناقل أحداث لا يصل للمستخدم مباشرة، ويُعاد المحاولة لاحقاً
    if (!async.has(id)) droppedSync += dropped

    const util = m.kind === 'queue' ? (capacity >= INF ? 0 : load / capacity) : capacity > 0 ? load / capacity : 0
    nodes.set(id, {
      load,
      served,
      dropped,
      capacity: capacity >= INF ? Infinity : capacity,
      util,
      units: lv.units,
      maxUnits: m.maxUnits,
      unit: m.unit,
      pending: lv.pending.reduce((s, x) => s + x.units, 0),
      backlog: lv.backlog,
      status: statusOf(m.kind, util, load, lv.backlog),
    })

    if (!kids.length) continue
    const kindOf = (to: string) => p.models.get(to)!.kind
    const isData = (to: string) => ['database'].includes(kindOf(to))
    const hasCache = kids.some((k) => kindOf(k.to) === 'cache')
    const send = (k: { edgeId: string; to: string }, v: number) => {
      edges.set(k.edgeId, (edges.get(k.edgeId) ?? 0) + v)
      incoming.set(k.to, (incoming.get(k.to) ?? 0) + v)
      if (async.has(id) || m.kind === 'queue' || m.kind === 'fanout') async.add(k.to)
    }
    switch (m.kind) {
      case 'source':
      case 'router':
        for (const k of kids) send(k, out / kids.length)
        break
      case 'cdn':
        for (const k of kids) send(k, out * (kindOf(k.to) === 'storage' ? CDN_STATIC_MISS : CDN_DYNAMIC_MISS))
        break
      case 'queue':
        for (const k of kids) send(k, out / kids.length)
        break
      case 'fanout':
        for (const k of kids) send(k, out)
        break
      case 'compute':
        for (const k of kids) {
          const kk = kindOf(k.to)
          if (kk === 'cache') send(k, out * READ_SHARE)
          else if (isData(k.to) && hasCache) send(k, out * (1 - READ_SHARE * CACHE_HIT))
          else if (kk === 'source') continue
          else send(k, out)
        }
        break
      default:
        // قاعدة بيانات أو تخزين يرسل أحداثاً (مثل Streams أو إشعارات S3): نسبة الكتابات فقط
        for (const k of kids) send(k, out * (1 - READ_SHARE))
    }
  }

  return { nodes, edges, droppedSync, async }
}

function latencyOf(p: Prepared, nodes: Map<string, NodeLoad>, async: Set<string>): number {
  const memo = new Map<string, number>()
  const lat = (id: string): number => {
    if (memo.has(id)) return memo.get(id)!
    memo.set(id, 0)
    const m = p.models.get(id)!
    const n = nodes.get(id)
    const own = n && n.load > 0 ? m.latency * slow(n.util) : 0
    const sync = m.kind === 'queue' || m.kind === 'fanout' ? 0 : Math.max(0, ...(p.children.get(id) ?? []).filter((k) => !async.has(k.to) && (nodes.get(k.to)?.load ?? 0) > 0).map((k) => lat(k.to)))
    const v = own + sync
    memo.set(id, v)
    return v
  }
  return Math.max(0, ...p.sources.map(lat))
}

export function simulateLoad(graph: ArchitectureGraph, users: number, scenario: LoadScenario, ticks = TICKS): LoadResult {
  const p = prepare(graph)
  const peakRps = users * RPS_PER_USER
  const live = new Map<string, Live>()
  for (const [id, m] of p.models) live.set(id, { units: m.units, pending: [], backlog: 0, calm: 0 })
  const out: Tick[] = []
  const events: ScaleEvent[] = []
  const peak = new Map<string, { util: number; minute: number; status: LoadStatus }>()
  const empty = p.sources.length === 0

  for (let i = 0; i <= ticks && !empty; i++) {
    const minute = i * TICK_MIN
    // الوحدات الجديدة تصبح جاهزة
    for (const lv of live.values()) {
      const ready = lv.pending.filter((x) => x.ready <= minute + 1e-9)
      if (ready.length) {
        lv.units += ready.reduce((s, x) => s + x.units, 0)
        lv.pending = lv.pending.filter((x) => x.ready > minute + 1e-9)
      }
    }
    const offered = peakRps * trafficAt(scenario, minute)
    const { nodes, edges, droppedSync, async } = step(p, live, offered)

    const succeeded = Math.max(0, offered - droppedSync)
    const backlog = [...nodes.values()].reduce((s, n) => s + n.backlog, 0)
    out.push({ minute, offered, succeeded, success: offered > 0 ? succeeded / offered : 1, latency: latencyOf(p, nodes, async), backlog, nodes, edges })

    for (const [id, n] of nodes) {
      const pk = peak.get(id) ?? { util: -1, minute, status: 'idle' as LoadStatus }
      peak.set(id, {
        util: Math.max(pk.util, n.util),
        minute: n.util > pk.util ? minute : pk.minute,
        status: RANK.indexOf(n.status) > RANK.indexOf(pk.status) ? n.status : pk.status,
      })
    }

    // قرارات Auto Scaling للدقيقة التالية
    for (const [id, m] of p.models) {
      if (m.maxUnits <= m.units && m.maxUnits <= (live.get(id)?.units ?? 0)) continue
      const lv = live.get(id)!
      const n = nodes.get(id)
      if (!n) continue
      const pending = lv.pending.reduce((s, x) => s + x.units, 0)
      if (n.util > SCALE_OUT_AT && lv.units + pending < m.maxUnits) {
        const want = Math.ceil(n.load / (m.perUnit * TARGET_UTIL))
        const add = Math.min(m.maxUnits - lv.units - pending, want - lv.units - pending)
        if (add > 0) {
          if (m.lag <= 0) lv.units += add
          else lv.pending.push({ ready: minute + m.lag, units: add })
          events.push({ minute, nodeId: id, added: add, ready: minute + m.lag })
        }
        lv.calm = 0
      } else if (n.util < 0.3 && lv.units > m.units && !pending) {
        lv.calm += 1
        if (lv.calm >= 6) {
          lv.units -= 1
          lv.calm = 0
        }
      } else lv.calm = 0
    }
  }

  const onPath = p.order.filter((id) => !['source'].includes(p.models.get(id)!.kind) && out.some((t) => (t.nodes.get(id)?.load ?? 0) > 0))
  const firstFailure = out.find((t) => t.success < 0.995)?.minute ?? null
  const worstSuccess = out.length ? Math.min(...out.map((t) => t.success)) : 1
  const finalSuccess = out.length ? out[out.length - 1].success : 1

  // عنق الزجاجة: الخدمة التي رفضت أكثر الطلبات، أو الأعلى استخداماً
  let bottleneck: string | null = null
  let worst = 0
  for (const id of onPath) {
    const drops = out.reduce((s, t) => s + (t.nodes.get(id)?.dropped ?? 0), 0)
    const pk = peak.get(id)
    const score = drops > 0 ? 10 + drops : pk && pk.util >= 0.9 && pk.util < INF ? pk.util : 0
    if (score > worst) {
      worst = score
      bottleneck = id
    }
  }

  const reasons = new Map<string, string>()
  for (const id of onPath) reasons.set(id, explain(p, id, out, peak.get(id)!, events))
  const fixes = buildFixes(p, out, peak, scenario, bottleneck)
  return { users, peakRps, ticks: out, events, onPath, peak, bottleneck, firstFailure, worstSuccess, finalSuccess, reasons, fixes, empty }
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US')
const RPS = 'طلب/ث'

/** العدد مع اسم الوحدة بصيغة عربية صحيحة */
const UNIT_FORMS: Record<string, [string, string, string, string, string]> = {
  خادم: ['خادماً واحداً', 'خادمين', 'خوادم', 'خادماً', 'خادم'],
  مهمة: ['مهمة واحدة', 'مهمتين', 'مهام', 'مهمة', 'مهمة'],
  عقدة: ['عقدة واحدة', 'عقدتين', 'عقد', 'عقدة', 'عقدة'],
}
export function countUnits(n: number, unit: string): string {
  const f = UNIT_FORMS[unit]
  if (!f) return `${n} ${unit}`
  if (n === 1) return f[0]
  if (n === 2) return f[1]
  const mod = n % 100
  return mod >= 3 && mod <= 10 ? `${n} ${f[2]}` : mod >= 11 && mod <= 99 ? `${n} ${f[3]}` : `${n} ${f[4]}`
}

function explain(p: Prepared, id: string, ticks: Tick[], pk: { util: number; minute: number; status: LoadStatus }, events: ScaleEvent[]): string {
  const m = p.models.get(id)!
  const at = ticks.find((t) => t.minute === pk.minute) ?? ticks[ticks.length - 1]
  const n = at.nodes.get(id)
  if (!n) return ''
  const parts: string[] = []
  if (m.kind === 'queue') {
    const maxBacklog = Math.max(...ticks.map((t) => t.nodes.get(id)?.backlog ?? 0))
    parts.push(maxBacklog >= 1 ? `الطابور امتص الزيادة: تراكمت فيه حتى ${fmt(maxBacklog)} رسالة بدل أن تضيع، والمستهلكون يعالجونها بقدر طاقتهم.` : `يمر عبره ${fmt(n.load)} رسالة/ث ويعالجها المستهلكون أولاً بأول.`)
  } else if (n.capacity === Infinity) {
    parts.push(`يمر عبره نحو ${fmt(n.load)} ${RPS}.`)
  } else {
    parts.push(`أعلى حمل: ${fmt(n.load)} ${RPS} من طاقة ${fmt(n.capacity)} ${RPS} (${Math.round(pk.util * 100)}%).`)
    if (n.dropped > 0.5) parts.push(`رفض نحو ${fmt(n.dropped)} ${RPS} لأنه تجاوز طاقته.`)
  }
  const ev = events.filter((e) => e.nodeId === id)
  if (ev.length) {
    const added = ev.reduce((s, e) => s + e.added, 0)
    parts.push(`Auto Scaling أضاف ${countUnits(added, m.unit)} خلال المحاكاة، وكل إضافة تحتاج ${m.lag < 1 ? `نحو ${Math.round(m.lag * 60)} ثانية` : m.lag === 1 ? 'دقيقة تقريباً' : `نحو ${m.lag} دقائق`} لتصبح جاهزة.`)
  }
  if (m.maxUnits > m.units && ticks.some((t) => (t.nodes.get(id)?.units ?? 0) >= m.maxUnits && (t.nodes.get(id)?.util ?? 0) > 0.9)) parts.push(`وصل للحد الأقصى (${countUnits(m.maxUnits, m.unit)}).`)
  if (m.note) parts.push(m.note)
  return parts.join(' ')
}

function buildFixes(p: Prepared, ticks: Tick[], peak: Map<string, { util: number; minute: number; status: LoadStatus }>, scenario: LoadScenario, bottleneck: string | null): LoadFix[] {
  const fixes: LoadFix[] = []
  const push = (f: LoadFix | null) => f && fixes.push(f)
  const last = ticks[ticks.length - 1]
  if (!last) return fixes
  const maxLoad = (id: string) => Math.max(0, ...ticks.map((t) => t.nodes.get(id)?.load ?? 0))
  const parentsOf = (id: string) => [...p.children.entries()].filter(([, ks]) => ks.some((k) => k.to === id)).map(([pid]) => pid)
  const set = (nodeId: string, key: string, value: string | number | boolean): ArchitectureChange => ({ type: 'updateConfig', nodeId, key, value })
  // تجاوز الطاقة لحظة الذروة ثم تعافى بعد التوسع: المشكلة في سرعة التوسع لا في حدوده
  // ونقترح التسخين المسبق فقط للذروة المفاجئة، حين يكون العدد الحالي أقل من نصف الحاجة
  const late = (id: string) => scenario === 'spike' && (last.nodes.get(id)?.util ?? 0) < 0.9
  const warmFix = (id: string, name: string, units: number, m: Model, key: string): LoadFix | null => {
    const warm = Math.min(m.maxUnits, Math.ceil(units / 2))
    if (warm <= m.units) return null
    return {
      nodeId: id,
      title: `جهّز ${name} قبل الذروة`,
      text: `الذروة المفاجئة أسرع من Auto Scaling، فكل إضافة تحتاج وقتاً لتصبح جاهزة. ارفع الحد الأدنى قبل المواسم المتوقعة (Scheduled Scaling) أو فعّل Predictive Scaling، مثلاً ${countUnits(warm, m.unit)} بدل ${countUnits(m.units, m.unit)}.`,
      changes: [set(id, key, warm)],
    }
  }

  for (const [id, pk] of peak) {
    if (pk.util < 0.9 && pk.status !== 'overloaded') continue
    const n = p.byId.get(id)!
    const m = p.models.get(id)!
    const c = n.data.config ?? {}
    const name = nodeDisplayName(n)
    const load = maxLoad(id)
    const need = (per: number) => Math.ceil(load / (per * 0.8))
    switch (n.data.serviceId) {
      case 'ec2': {
        const units = Math.min(100, Math.max(2, need(m.perUnit)))
        if (c.autoScaling !== true)
          fixes.push({
            nodeId: id,
            title: `فعّل Auto Scaling لـ ${name}`,
            text: `بدل عدد ثابت من الخوادم، يضيف Auto Scaling خوادم عند ارتفاع الحمل ويزيلها بعده. الذروة تحتاج نحو ${countUnits(units, 'خادم')} من هذا النوع.`,
            changes: [set(id, 'autoScaling', true), set(id, 'multiAz', true), set(id, 'count', Math.max(2, num(c.count, 1))), set(id, 'maxCount', Math.max(units, 10))],
          })
        else if (units > m.maxUnits)
          fixes.push({
            nodeId: id,
            title: `ارفع الحد الأقصى لـ ${name}`,
            text: `Auto Scaling وصل للحد الأقصى (${countUnits(m.maxUnits, 'خادم')}). الذروة تحتاج نحو ${countUnits(units, 'خادم')}، أو اختر نوع خادم أكبر.`,
            changes: [set(id, 'maxCount', units)],
          })
        else if (late(id)) push(warmFix(id, name, units, m, 'count'))
        break
      }
      case 'ecs': {
        const units = Math.min(200, Math.max(2, need(m.perUnit)))
        if (c.autoScaling !== true)
          fixes.push({
            nodeId: id,
            title: `فعّل Service Auto Scaling لـ ${name}`,
            text: `يزيد عدد المهام تلقائياً مع الحمل. الذروة تحتاج نحو ${countUnits(units, 'مهمة')}.`,
            changes: [set(id, 'autoScaling', true), set(id, 'maxTasks', Math.max(units, 20))],
          })
        else if (units > m.maxUnits)
          fixes.push({
            nodeId: id,
            title: `ارفع الحد الأقصى للمهام في ${name}`,
            text: `وصل التوسع للحد الأقصى (${countUnits(m.maxUnits, 'مهمة')}). الذروة تحتاج نحو ${countUnits(units, 'مهمة')}.`,
            changes: [set(id, 'maxTasks', units)],
          })
        else if (late(id)) push(warmFix(id, name, units, m, 'tasks'))
        break
      }
      case 'eks': {
        const units = Math.min(300, Math.max(3, need(m.perUnit)))
        if (units > m.maxUnits || c.autoScaling === false)
          fixes.push({
            nodeId: id,
            title: `ارفع حد العقد في ${name}`,
            text: `الذروة تحتاج نحو ${countUnits(units, 'عقدة')}. فعّل التوسع التلقائي (Cluster Autoscaler أو Karpenter) بحد أعلى كافٍ.`,
            changes: [set(id, 'autoScaling', true), set(id, 'maxNodes', Math.max(units, m.maxUnits))],
          })
        else if (late(id)) push(warmFix(id, name, units, m, 'nodes'))
        break
      }
      case 'beanstalk':
        if (c.envType === 'single') fixes.push({ nodeId: id, title: 'استخدم بيئة مع موازن حمل', text: 'بيئة الخادم الواحد لا تتوسع. البيئة مع موازن حمل تضيف خوادم تلقائياً.', changes: [set(id, 'envType', 'lb')] })
        else fixes.push({ nodeId: id, title: `وسّع حدود ${name}`, text: 'ارفع الحد الأقصى لمجموعة Auto Scaling في إعدادات البيئة، أو اختر نوع خادم أكبر.', changes: [] })
        break
      case 'lightsail':
      case 'fargate':
        fixes.push({
          nodeId: id,
          title: `انقل ${name} إلى حوسبة تتوسع`,
          text: n.data.serviceId === 'lightsail' ? 'Lightsail مناسب للمشاريع الصغيرة. للأحمال المتغيرة استخدم EC2 مع Auto Scaling أو ECS على Fargate.' : 'شغّل المهمة كخدمة ECS مع Service Auto Scaling بدل مهمة واحدة.',
          changes: [],
        })
        break
      case 'lambda': {
        const conc = Math.min(100_000, Math.ceil(load / 5 / 0.8 / 100) * 100)
        fixes.push({
          nodeId: id,
          title: `ارفع حد التزامن لـ ${name}`,
          text: `الذروة تحتاج نحو ${conc.toLocaleString('en-US')} تنفيذ متزامن. اطلب رفع الحد من Service Quotas، وضع SQS قبل Lambda للأعمال غير العاجلة حتى لا تضيع الطلبات.`,
          changes: [set(id, 'concurrency', conc)],
        })
        break
      }
      case 'rds': {
        const parents = parentsOf(id).filter((x) => p.models.get(x)?.kind === 'compute')
        const cached = parents.some((x) => (p.children.get(x) ?? []).some((k) => p.models.get(k.to)?.kind === 'cache'))
        if (!cached && parents.length) {
          const changes: ArchitectureChange[] = [
            { type: 'addNode', tempId: 'cache', serviceId: 'elasticache', nearNodeId: id, label: 'تخزين مؤقت' },
            ...parents.map((x) => ({ type: 'addEdge' as const, source: x, target: 'cache', label: 'قراءات متكررة' })),
          ]
          fixes.push({ nodeId: id, title: 'أضف ElastiCache أمام قاعدة البيانات', text: 'أغلب الطلبات قراءات متكررة. التخزين المؤقت يرد على معظمها خلال أقل من مللي ثانية، فينخفض الحمل على القاعدة كثيراً.', changes })
        }
        const replicas = num(c.readReplicas, 0)
        if (replicas < 5)
          fixes.push({
            nodeId: id,
            title: `أضف نسخ قراءة لـ ${name}`,
            text: 'نسخ القراءة (Read Replicas) تخدم الاستعلامات، والأساسية تتفرغ للكتابة. التطبيق يحتاج أن يرسل القراءات إليها.',
            changes: [set(id, 'readReplicas', Math.min(5, replicas + 2))],
          })
        const classes = Object.keys(RDS_QPS)
        const i = classes.indexOf(String(c.instanceClass ?? 'db.t4g.medium'))
        if (i >= 0 && i < classes.length - 1)
          fixes.push({ nodeId: id, title: `كبّر خادم ${name}`, text: `الانتقال إلى ${classes[i + 1]} يرفع طاقة القاعدة، لكنه أغلى، والقاعدة الواحدة تبقى لها حدود.`, changes: [set(id, 'instanceClass', classes[i + 1])] })
        break
      }
      case 'aurora':
        if (c.mode !== 'serverless')
          fixes.push({
            nodeId: id,
            title: `أضف نسخ قراءة لـ ${name} أو استخدم Serverless v2`,
            text: 'Aurora تدعم حتى 15 نسخة قراءة، و Serverless v2 يرفع السعة تلقائياً خلال ثوانٍ.',
            changes: [set(id, 'replicas', Math.min(15, num(c.replicas, 1) + 2))],
          })
        break
      case 'dynamodb':
        if (c.capacity === 'provisioned')
          fixes.push({ nodeId: id, title: `حوّل ${name} إلى On-Demand`, text: 'السعة المحددة مسبقاً ترفض ما يزيد عنها. On-Demand يتكيف مع الحمل دون تخطيط مسبق.', changes: [set(id, 'capacity', 'on-demand')] })
        break
      case 'apigateway':
        fixes.push({
          nodeId: id,
          title: 'خفّف الحمل عن API Gateway',
          text: 'فعّل التخزين المؤقت للاستجابات المتكررة، واطلب رفع حد الطلبات من Service Quotas إذا كانت الذروة أعلى من 10,000 طلب في الثانية.',
          changes: c.caching === true ? [] : [set(id, 'caching', true)],
        })
        break
      case 's3': {
        const all = parentsOf(id)
        const parents = all.filter((x) => p.models.get(x)?.kind !== 'cdn')
        fixes.push({
          nodeId: id,
          title: `وزّع ملفات ${name} على عدة بادئات`,
          text: 'حدود S3 لكل بادئة (Prefix): نحو 3,500 كتابة و5,500 قراءة في الثانية. توزيع المفاتيح على بادئات متعددة يضاعف الطاقة تلقائياً.',
          changes: [],
        })
        // CloudFront يفيد القراءات التي تمر عبر التطبيق، لا الرفع المباشر من المستخدمين
        if (parents.length && !all.some((x) => ['cdn', 'source'].includes(p.models.get(x)?.kind ?? ''))) {
          const changes: ArchitectureChange[] = [
            { type: 'addNode', tempId: 'cdn', serviceId: 'cloudfront', nearNodeId: id },
            ...parents.flatMap((x) => [
              { type: 'removeEdge' as const, source: x, target: id },
              { type: 'addEdge' as const, source: x, target: 'cdn' },
            ]),
            { type: 'addEdge', source: 'cdn', target: id, label: 'OAC' },
          ]
          fixes.push({ nodeId: id, title: `ضع CloudFront أمام ${name}`, text: 'CloudFront يخدم الملفات من مواقع الحافة، فيصل إلى S3 جزء صغير فقط من الطلبات.', changes })
        }
        break
      }
      case 'sqs':
        if (c.type === 'fifo') fixes.push({ nodeId: id, title: `راجع نوع ${name}`, text: 'طوابير FIFO لها حد أقل للرسائل. استخدم Standard إذا لم يكن الترتيب الصارم ضرورياً.', changes: [set(id, 'type', 'standard')] })
        break
    }
  }
  // لا نكرر نفس الاقتراح، ونبدأ بعنق الزجاجة ثم الأكثر ضغطاً، والاقتراحات النصية في الآخر
  const seen = new Set<string>()
  const rank = (f: LoadFix) => (f.nodeId === bottleneck ? 0 : 1) + (f.changes.length ? 0 : 2) - Math.min(0.99, (peak.get(f.nodeId)?.util ?? 0) / 100)
  return fixes.filter((f) => (seen.has(f.title) ? false : (seen.add(f.title), true))).sort((a, b) => rank(a) - rank(b))
}

/** طاقة خادم EC2 التقديرية حسب نوعه */
export const ec2Capacity = (type: unknown) => EC2_RPS[String(type ?? 't3.medium')] ?? 120

/** فحص سريع بحمل ثابت: هل يتحمل التصميم هذا العدد من المستخدمين؟ */
export function steadyLoad(graph: ArchitectureGraph, users: number) {
  const r = simulateLoad(graph, users, 'steady', 24)
  // تصميم بلا مسار للطلبات لا يخدم أحداً، فلا نعدّه ناجحاً
  return { success: r.empty || r.onPath.length === 0 ? 0 : r.finalSuccess, bottleneck: r.bottleneck, result: r }
}
