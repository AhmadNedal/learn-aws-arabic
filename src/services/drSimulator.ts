/**
 * محاكاة الكوارث: ماذا يحدث لو توقفت منطقة AWS كاملة؟
 * نكتشف أقرب استراتيجية تعافٍ يحققها التصميم، ونقدّر وقت الرجوع (RTO) وكمية البيانات الضائعة (RPO)
 * لكل استراتيجية من الاستراتيجيات الأربع في دليل AWS للتعافي من الكوارث. الأرقام تقديرية تعليمية.
 */
import type { ArchitectureGraph, ArchNode, ServiceNode, ZoneNode } from '@/types'
import { bounds, createEdge, createServiceNode, createZoneNode, nodeSize, serviceNodes, zoneMembership } from '@/utils/graph'

export type DrStrategy = 'none' | 'backup' | 'pilot' | 'warm' | 'multisite'
export const DR_STRATEGIES: Exclude<DrStrategy, 'none'>[] = ['backup', 'pilot', 'warm', 'multisite']

export interface DrRequirement {
  id: string
  text: string
  met: boolean
}

export interface DrEstimate {
  strategy: DrStrategy
  /** بالدقائق: أقل وأكثر تقدير */
  rto: [number, number]
  rpo: [number, number]
  /** نسبة التكلفة الإضافية من تكلفة التصميم الحالية */
  cost: [number, number]
  timeline: { minute: number; text: string }[]
  requirements: DrRequirement[]
  ready: boolean
  notes: string[]
}

export interface DrResult {
  current: DrStrategy
  estimates: Record<Exclude<DrStrategy, 'none'>, DrEstimate>
  currentEstimate: DrEstimate
  hasData: boolean
  empty: boolean
}

const COMPUTE = ['ec2', 'ecs', 'eks', 'fargate', 'lambda', 'beanstalk', 'lightsail']
const REGIONAL_COPY = new Set(['elb', 'apigateway', ...COMPUTE])
const DATA = ['rds', 'aurora', 'dynamodb', 'documentdb', 's3', 'efs', 'elasticache']

const H = 60
const DAY = 24 * H

interface Facts {
  services: ServiceNode[]
  hasCompute: boolean
  regionsWithCompute: number
  crossRegionData: boolean
  dataServices: ServiceNode[]
  rdsOnly: boolean
  backupCrossRegion: boolean
  backupHourly: boolean
  dnsFailover: boolean
  dnsActive: boolean
  healthChecks: boolean
}

function facts(g: ArchitectureGraph): Facts {
  const services = serviceNodes(g)
  const membership = zoneMembership(g.nodes)
  const regions = g.nodes.filter((n): n is ZoneNode => n.type === 'zone' && n.data.kind === 'region')
  const regionOf = (id: string) => regions.find((z) => membership.get(z.id)?.includes(id))?.id ?? 'primary'
  const compute = services.filter((n) => COMPUTE.includes(n.data.serviceId))
  const dataServices = services.filter((n) => DATA.includes(n.data.serviceId))
  const cfg = (n: ServiceNode, k: string) => n.data.config?.[k]
  const replicable = dataServices.filter((n) => ['rds', 'aurora', 'dynamodb', 'documentdb'].includes(n.data.serviceId))
  const replicated = (n: ServiceNode) => (n.data.serviceId === 'aurora' && cfg(n, 'globalDatabase') === true) || (n.data.serviceId === 'dynamodb' && cfg(n, 'globalTables') === true)
  const r53 = services.filter((n) => n.data.serviceId === 'route53')
  const backups = services.filter((n) => n.data.serviceId === 'backup')
  return {
    services,
    hasCompute: compute.length > 0,
    regionsWithCompute: new Set(compute.map((n) => regionOf(n.id))).size,
    crossRegionData: replicable.length > 0 && replicable.every(replicated),
    dataServices,
    rdsOnly: replicable.some((n) => n.data.serviceId === 'rds' || n.data.serviceId === 'documentdb'),
    backupCrossRegion: backups.some((n) => cfg(n, 'crossRegionCopy') === true),
    backupHourly: backups.some((n) => cfg(n, 'frequency') === 'hourly'),
    dnsFailover: r53.some((n) => ['failover', 'latency', 'weighted'].includes(String(cfg(n, 'routing') ?? 'simple'))),
    dnsActive: r53.some((n) => ['latency', 'weighted'].includes(String(cfg(n, 'routing') ?? 'simple'))),
    healthChecks: r53.some((n) => cfg(n, 'healthChecks') === true),
  }
}

function requirements(f: Facts, s: Exclude<DrStrategy, 'none'>): DrRequirement[] {
  const hasDb = f.dataServices.some((n) => n.data.serviceId !== 's3' && n.data.serviceId !== 'elasticache')
  const list: DrRequirement[] = []
  const noData = f.dataServices.length === 0
  const copyReq: DrRequirement = noData
    ? { id: 'backup-copy', text: 'ما في بيانات بتحتاج نسخاً احتياطياً، فالتصميم بيرجع بإعادة بنائه', met: true }
    : { id: 'backup-copy', text: 'AWS Backup ينسخ النسخ الاحتياطية لمنطقة ثانية', met: f.backupCrossRegion || f.crossRegionData }
  if (s === 'backup') return [copyReq]
  if (hasDb) {
    list.push({
      id: 'data-replication',
      text: f.rdsOnly ? 'تكرار البيانات لحظياً لمنطقة ثانية (Aurora Global Database أو DynamoDB Global Tables بدل RDS)' : 'تكرار البيانات لحظياً لمنطقة ثانية (Aurora Global Database أو DynamoDB Global Tables)',
      met: f.crossRegionData,
    })
  } else list.push(copyReq)
  list.push({
    id: 'dns',
    text: s === 'multisite' ? 'Route 53 يوزع المستخدمين على المنطقتين (Latency أو Weighted)' : 'Route 53 بسياسة Failover تحوّل المستخدمين للمنطقة الثانية',
    met: s === 'multisite' ? f.dnsActive : f.dnsFailover,
  })
  list.push({ id: 'health', text: 'فحوصات السلامة (Health Checks) في Route 53 لاكتشاف العطل تلقائياً', met: f.healthChecks })
  if (s === 'warm' || s === 'multisite') {
    // تصميم بدون خوادم (مثل موقع ثابت على S3) يكفيه نسخ الملفات لمنطقة ثانية
    list.push(
      f.hasCompute
        ? { id: 'second-region', text: s === 'warm' ? 'نسخة مصغّرة شغالة من الخوادم في منطقة ثانية' : 'نسخة كاملة شغالة من الخوادم في منطقة ثانية', met: f.regionsWithCompute >= 2 }
        : { id: 'second-region', text: 'نسخة من الملفات جاهزة في منطقة ثانية', met: f.backupCrossRegion },
    )
  }
  return list
}

const BASE: Record<Exclude<DrStrategy, 'none'>, Omit<DrEstimate, 'requirements' | 'ready' | 'strategy' | 'notes'>> = {
  backup: {
    rto: [8 * H, DAY],
    rpo: [H, DAY],
    cost: [0.05, 0.1],
    timeline: [
      { minute: 0, text: 'المنطقة الأساسية توقفت، والموقع واقف.' },
      { minute: 15, text: 'الفريق بيكتشف العطل ويقرر الانتقال لمنطقة ثانية.' },
      { minute: 2 * H, text: 'إنشاء الشبكة والخوادم من جديد في المنطقة الثانية (أسرع بكثير لو عندك Terraform أو CloudFormation).' },
      { minute: 6 * H, text: 'استعادة قواعد البيانات من آخر نسخة احتياطية منسوخة.' },
      { minute: 10 * H, text: 'تغيير DNS وفحص التطبيق، والموقع بيرجع.' },
    ],
  },
  pilot: {
    rto: [30, 2 * H],
    rpo: [0.1, 5],
    cost: [0.15, 0.3],
    timeline: [
      { minute: 0, text: 'المنطقة الأساسية توقفت.' },
      { minute: 2, text: 'فحوصات Route 53 بتفشل وبيوصل تنبيه.' },
      { minute: 5, text: 'ترقية نسخة البيانات في المنطقة الثانية لتصير الأساسية.' },
      { minute: 15, text: 'تشغيل الخوادم من القوالب الجاهزة (كانت مطفأة لتوفير التكلفة).' },
      { minute: 40, text: 'Route 53 بيحوّل المستخدمين، والموقع بيرجع.' },
    ],
  },
  warm: {
    rto: [5, 20],
    rpo: [0.05, 1],
    cost: [0.4, 0.6],
    timeline: [
      { minute: 0, text: 'المنطقة الأساسية توقفت.' },
      { minute: 1, text: 'فحوصات Route 53 بتفشل خلال دقيقة تقريباً.' },
      { minute: 2, text: 'Route 53 بيحوّل المستخدمين للنسخة المصغّرة الشغالة.' },
      { minute: 3, text: 'ترقية نسخة البيانات، والنسخة المصغّرة بتخدم الطلبات ببطء.' },
      { minute: 10, text: 'Auto Scaling بيكبّر الخوادم للحجم الكامل.' },
    ],
  },
  multisite: {
    rto: [0.5, 3],
    rpo: [0, 0.1],
    cost: [0.9, 1.1],
    timeline: [
      { minute: 0, text: 'المنطقة الأساسية توقفت، والمنطقة الثانية شغالة أصلاً بنصف المستخدمين.' },
      { minute: 1, text: 'Route 53 بيوقف إرسال المستخدمين للمنطقة المعطلة.' },
      { minute: 2, text: 'المنطقة الثانية بتخدم الكل، و Auto Scaling بيوسعها حسب الحمل.' },
    ],
  },
}

function none(f: Facts): DrEstimate {
  const inRegionBackups = f.dataServices.length > 0
  return {
    strategy: 'none',
    rto: [6 * H, 3 * DAY],
    rpo: inRegionBackups ? [DAY, 3 * DAY] : [0, 0],
    cost: [0, 0],
    timeline: [
      { minute: 0, text: 'المنطقة توقفت، والموقع واقف.' },
      { minute: 30, text: 'ما في نسخة من التصميم أو البيانات خارج المنطقة، فما في شي تنقل عليه.' },
      { minute: 6 * H, text: 'الانتظار لحد ما ترجع المنطقة نفسها. ممكن ساعات أو أيام.' },
    ],
    requirements: [],
    ready: true,
    notes: inRegionBackups ? ['النسخ الاحتياطية التلقائية موجودة بنفس المنطقة، فما بتفيد لو المنطقة كلها وقعت.'] : [],
  }
}

export function simulateDisaster(graph: ArchitectureGraph): DrResult {
  const f = facts(graph)
  const estimates = Object.fromEntries(
    DR_STRATEGIES.map((s) => {
      const req = requirements(f, s)
      const base = BASE[s]
      const notes: string[] = []
      let rpo = base.rpo
      if (!f.dataServices.length) {
        rpo = [0, 0]
        notes.push('التصميم ما فيه بيانات مخزنة، فما في بيانات بتضيع.')
      } else if (s === 'backup' && f.backupHourly) {
        rpo = [30, H]
        notes.push('النسخ كل ساعة يقلل البيانات الضائعة لساعة على الأكثر.')
      }
      return [s, { ...base, rpo, strategy: s, requirements: req, ready: req.every((r) => r.met), notes }]
    }),
  ) as DrResult['estimates']
  // الاستراتيجية الحالية: أعلى استراتيجية تتحقق كل متطلباتها
  const current = ([...DR_STRATEGIES].reverse().find((s) => estimates[s].ready) ?? 'none') as DrStrategy
  return { current, estimates, currentEstimate: current === 'none' ? none(f) : estimates[current], hasData: f.dataServices.length > 0, empty: f.services.length === 0 }
}

/* ------------------------------------------------------ تجهيز التصميم لاستراتيجية */

const set = (n: ServiceNode, key: string, value: string | number | boolean) => {
  n.data = { ...n.data, config: { ...(n.data.config ?? {}), [key]: value } }
}

/** يعدّل التصميم ليحقق متطلبات الاستراتيجية: إعدادات البيانات و DNS، ومنطقة ثانية عند الحاجة */
export function prepareStrategy(graph: ArchitectureGraph, s: Exclude<DrStrategy, 'none'>): ArchitectureGraph {
  const g: ArchitectureGraph = structuredClone({ nodes: graph.nodes, edges: graph.edges })
  const services = () => serviceNodes(g)
  const of = (...ids: string[]) => services().filter((n) => ids.includes(n.data.serviceId))
  const b = bounds(g.nodes.filter((n) => n.type !== 'note'))
  const dataNodes = of(...DATA)

  // النسخ الاحتياطي لمنطقة ثانية مفيد لكل الاستراتيجيات
  if (dataNodes.length) {
    let backup = of('backup')[0]
    if (!backup) {
      backup = createServiceNode('backup', { x: b.x - 280, y: b.y + b.h + 60 })
      g.nodes.push(backup)
      for (const d of dataNodes.filter((n) => n.data.serviceId !== 'elasticache')) g.edges.push(createEdge(backup.id, d.id, 'نسخ احتياطي'))
    }
    set(backup, 'crossRegionCopy', true)
  }
  if (s === 'backup') return g

  // RDS ما بيدعم التكرار اللحظي لمنطقة ثانية بنفس السهولة، فنحوّله لـ Aurora مع Global Database
  for (const n of of('rds')) {
    const c = n.data.config ?? {}
    const engine = c.engine === 'mysql' || c.engine === 'mariadb' ? 'mysql' : 'postgres'
    n.data = {
      ...n.data,
      serviceId: 'aurora',
      config: {
        engine,
        mode: 'provisioned',
        replicas: Math.max(1, Number(c.readReplicas ?? 0)),
        multiAz: true,
        backupRetention: Number(c.backupRetention ?? 7) || 7,
        publiclyAccessible: false,
        encryption: c.encryption !== false,
        globalDatabase: true,
      },
    }
  }
  for (const n of of('aurora')) set(n, 'globalDatabase', true)
  for (const n of of('dynamodb')) set(n, 'globalTables', true)

  // Route 53 بسياسة مناسبة مع فحوصات السلامة
  let r53 = of('route53')[0]
  if (!r53) {
    const entries = of('cloudfront', 'elb', 'apigateway')
    const users = of('users', 'internet')
    r53 = createServiceNode('route53', { x: b.x + b.w + 40, y: b.y })
    g.nodes.push(r53)
    // نضع Route 53 بين المستخدمين ونقطة الدخول
    const entry = entries.find((e) => g.edges.some((x) => users.some((u) => u.id === x.source) && x.target === e.id)) ?? entries[0]
    if (entry) {
      for (const u of users) {
        const direct = g.edges.find((x) => x.source === u.id && x.target === entry.id)
        if (direct) g.edges = g.edges.filter((x) => x !== direct)
        g.edges.push(createEdge(u.id, r53.id, 'DNS'))
      }
      g.edges.push(createEdge(r53.id, entry.id, 'Alias'))
    }
  }
  set(r53, 'routing', s === 'multisite' ? 'latency' : 'failover')
  set(r53, 'healthChecks', true)
  if (s === 'pilot') return g

  // منطقة ثانية: نسخة من الخوادم ونقاط الدخول الإقليمية
  const compute = services().filter((n) => REGIONAL_COPY.has(n.data.serviceId))
  if (!compute.length) return g
  const membership = zoneMembership(g.nodes)
  const regions = g.nodes.filter((n): n is ZoneNode => n.type === 'zone' && n.data.kind === 'region')
  const inSecond = (n: ArchNode) => regions.some((z) => z.data.label.includes('احتياطية') && membership.get(z.id)?.includes(n.id))
  if (compute.some(inSecond)) return g

  const minX = Math.min(...compute.map((n) => n.position.x))
  const minY = Math.min(...compute.map((n) => n.position.y))
  const maxX = Math.max(...compute.map((n) => n.position.x + nodeSize(n).w))
  const maxY = Math.max(...compute.map((n) => n.position.y + nodeSize(n).h))
  const dy = b.y + b.h + 160 - minY
  const map = new Map<string, string>()
  for (const n of compute) {
    const copy = createServiceNode(n.data.serviceId, { x: n.position.x, y: n.position.y + dy }, { label: `${n.data.label ?? ''}${n.data.label ? ' ' : ''}(المنطقة الثانية)`.trim(), config: { ...(n.data.config ?? {}) } })
    if (s === 'warm') {
      if (n.data.serviceId === 'ec2') Object.assign(copy.data.config!, { count: 1, autoScaling: true })
      if (n.data.serviceId === 'ecs') Object.assign(copy.data.config!, { tasks: 1, autoScaling: true })
      if (n.data.serviceId === 'eks') Object.assign(copy.data.config!, { nodes: 1, autoScaling: true })
    }
    g.nodes.push(copy)
    map.set(n.id, copy.id)
  }
  const pad = 50
  const zone = createZoneNode(
    'region',
    { x: minX - pad, y: minY + dy - pad - 20 },
    { w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 + 20 },
    s === 'warm' ? 'المنطقة الاحتياطية (نسخة مصغّرة)' : 'المنطقة الاحتياطية (نسخة كاملة)',
  )
  g.nodes.unshift(zone)
  for (const e of [...g.edges]) {
    const a = map.get(e.source)
    const c = map.get(e.target)
    if (a && c) g.edges.push(createEdge(a, c, e.data?.label))
    else if (!a && c) g.edges.push(createEdge(e.source, c, e.data?.label))
    else if (a && !c) g.edges.push(createEdge(a, e.target, e.data?.label))
  }
  return g
}

/** مدة مقروءة بالعربية */
export function formatMinutes(m: number): string {
  if (m <= 0) return 'صفر تقريباً'
  if (m < 1) {
    const sec = Math.max(1, Math.round(m * 60))
    return sec === 1 ? 'ثانية' : sec === 2 ? 'ثانيتان' : sec <= 10 ? `${sec} ثوانٍ` : `${sec} ثانية`
  }
  if (m < 60) return m === 1 ? 'دقيقة' : m === 2 ? 'دقيقتان' : m <= 10 ? `${Math.round(m)} دقائق` : `${Math.round(m)} دقيقة`
  const h = m / 60
  if (h < 24) return h === 1 ? 'ساعة' : h === 2 ? 'ساعتان' : h <= 10 ? `${Math.round(h)} ساعات` : `${Math.round(h)} ساعة`
  const d = h / 24
  return d === 1 ? 'يوم' : d === 2 ? 'يومان' : `${Math.round(d)} أيام`
}

export const formatRange = ([a, b]: [number, number]) => (a === b ? formatMinutes(a) : `${formatMinutes(a)} إلى ${formatMinutes(b)}`)
