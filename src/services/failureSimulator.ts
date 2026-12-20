/**
 * محاكاة الأعطال: ماذا يحدث للتصميم إذا تعطلت خدمة، أو منطقة توافر، أو المنطقة كاملة؟
 * النتيجة مبنية على الاتصالات والإعدادات الموجودة فعلاً في المخطط.
 */
import type { ArchitectureChange, ArchitectureGraph, ServiceNode, ZoneKind, ZoneNode } from '@/types'
import { serviceById } from '@/data/awsServices'
import { nodeDisplayName, serviceNodes, zoneMembership } from '@/utils/graph'

export type NodeStatus = 'down' | 'degraded' | 'unreachable' | 'affected' | 'ok'
export type ImpactLevel = 'none' | 'survived' | 'partial' | 'total'

export interface FailureInput {
  /** خدمات عطّلها المستخدم مباشرة */
  nodes: Set<string>
  /** حاويات معطلة (منطقة توافر، شبكة فرعية، منطقة) */
  zones: Set<string>
  /** تعطل منطقة توافر دون تحديد موقع الخدمات: أسوأ حالة لكل خدمة في منطقة واحدة */
  genericAz: boolean
  /** تعطل المنطقة (Region) بالكامل */
  region: boolean
}

export interface FailureFix {
  nodeId: string
  title: string
  text: string
  changes: ArchitectureChange[]
}

export interface FailureResult {
  status: Map<string, NodeStatus>
  reasons: Map<string, string>
  level: ImpactLevel
  headline: string
  counts: Record<NodeStatus, number>
  fixes: FailureFix[]
}

/** خدمات مُدارة تعمل على عدة مناطق توافر تلقائياً */
const REGIONAL = new Set([
  's3', 'dynamodb', 'lambda', 'sqs', 'sns', 'eventbridge', 'stepfunctions', 'apigateway', 'kinesis', 'cognito', 'kms', 'secretsmanager',
  'cloudwatch', 'cloudtrail', 'config', 'xray', 'guardduty', 'securityhub', 'ecr', 'glacier', 'efs', 'athena', 'glue', 'codebuild', 'codepipeline',
  'codedeploy', 'cloudformation', 'cdk', 'acm', 'transitgateway', 'firewallmanager', 'nacl', 'quicksight', 'waf',
])
/** خدمات عالمية لا ترتبط بمنطقة واحدة */
const GLOBAL = new Set(['route53', 'cloudfront', 'iam', 'shield', 'users', 'internet'])

const AZ_KINDS = new Set<ZoneKind>(['az', 'public-subnet', 'private-subnet', 'datacenter'])
export const FAILABLE_ZONES = new Set<ZoneKind>([...AZ_KINDS, 'region'])

const isActor = (n: ServiceNode) => serviceById[n.data.serviceId]?.traits.includes('actor') ?? false

/** هل الخدمة مضبوطة لتتحمل تعطل منطقة توافر واحدة؟ */
function redundancy(n: ServiceNode): string | null {
  const c = n.data.config ?? {}
  const id = n.data.serviceId
  switch (id) {
    case 'ec2':
      return c.multiAz === true && (c.autoScaling === true || Number(c.count) > 1) ? 'خوادم متعددة موزعة على أكثر من منطقة توافر' : null
    case 'ecs':
    case 'eks':
      return c.multiAz === true ? 'الحاويات موزعة على أكثر من منطقة توافر' : null
    case 'rds':
      return c.multiAz === true ? 'Multi-AZ: نسخة احتياطية متزامنة تولّت العمل تلقائياً' : null
    case 'aurora':
      return c.multiAz === true || Number(c.replicas) > 0 ? 'نسخة قراءة في منطقة أخرى تمت ترقيتها لتصبح الكاتبة' : null
    case 'elasticache':
      return c.multiAz === true || c.serverless === true ? 'نسخة احتياطية تولّت العمل تلقائياً' : null
    case 'elb':
      return c.multiAz !== false ? 'الموازن يعمل في أكثر من منطقة توافر' : null
    case 'natgateway':
      return c.perAz === true ? 'يوجد NAT Gateway في كل منطقة توافر' : null
    case 'documentdb':
      return Number(c.instances) > 1 ? 'نسخ متعددة موزعة على المناطق' : null
    case 'beanstalk':
      return c.envType !== 'single' ? 'البيئة تعمل بعدة خوادم خلف موازن حمل' : null
    case 'directconnect':
      return c.redundant === true ? 'يوجد اتصال احتياطي' : null
    case 'vpc':
      return Number(c.azs ?? 2) > 1 ? 'الشبكة ممتدة على أكثر من منطقة توافر' : null
    case 'redshift':
      return c.mode !== 'provisioned' ? 'Redshift Serverless يدير التوافر تلقائياً' : null
    case 'networkfirewall':
      return 'نقطة تفتيش في كل منطقة توافر'
    case 'fargate':
      return null
    default:
      return REGIONAL.has(id) || GLOBAL.has(id) ? 'خدمة مُدارة موزعة على عدة مناطق توافر' : null
  }
}

function fixFor(n: ServiceNode, name: string, regionWide: boolean): FailureFix | null {
  const id = n.data.serviceId
  const c = n.data.config ?? {}
  const set = (key: string, value: string | number | boolean): ArchitectureChange => ({ type: 'updateConfig', nodeId: n.id, key, value })
  if (regionWide) {
    if (id === 'aurora') return { nodeId: n.id, title: `فعّل Aurora Global Database لـ ${name}`, text: 'تُنسخ البيانات إلى منطقة ثانية خلال ثانية تقريباً، ويمكن ترقيتها لتصبح الأساسية عند تعطل المنطقة.', changes: [set('globalDatabase', true)] }
    if (id === 'dynamodb') return { nodeId: n.id, title: `فعّل Global Tables لـ ${name}`, text: 'نسخة كاملة من الجدول في منطقة أخرى، تقبل القراءة والكتابة.', changes: [set('globalTables', true)] }
    if (id === 'route53') return { nodeId: n.id, title: 'استخدم توجيه Failover في Route 53', text: 'مع فحوصات السلامة، يحوّل Route 53 المستخدمين تلقائياً إلى نسخة التطبيق في المنطقة الاحتياطية.', changes: [set('routing', 'failover'), set('healthChecks', true)] }
    if (id === 's3') return { nodeId: n.id, title: `انسخ ${name} إلى منطقة أخرى`, text: 'فعّل Cross-Region Replication (يتطلب تفعيل الإصدارات) لتبقى نسخة من الملفات خارج المنطقة.', changes: [set('versioning', true)] }
    if (id === 'rds') return { nodeId: n.id, title: `أنشئ نسخة من ${name} في منطقة أخرى`, text: 'نسخة قراءة عبر المناطق (Cross-Region Read Replica) أو نسخ احتياطية تُنسخ تلقائياً لمنطقة ثانية، ويمكن ترقيتها لتصبح الأساسية عند الكارثة.', changes: [] }
    if (id === 'ec2' || id === 'ecs' || id === 'eks') return { nodeId: n.id, title: `جهّز ${name} في منطقة ثانية`, text: 'حسب ميزانيتك: نسخ احتياطية فقط (Backup & Restore)، أو حد أدنى جاهز للتشغيل (Pilot Light)، أو نسخة مصغرة تعمل دائماً (Warm Standby)، أو تشغيل كامل في المنطقتين (Active-Active).', changes: [] }
    return null
  }
  switch (id) {
    case 'ec2':
      return { nodeId: n.id, title: `وزّع ${name} على أكثر من منطقة توافر`, text: 'فعّل Auto Scaling مع التوزيع على منطقتي توافر على الأقل، وضع Load Balancer أمام الخوادم ليرسل الطلبات للسليمة منها فقط.', changes: [set('autoScaling', true), set('multiAz', true), ...(Number(c.count ?? 1) < 2 ? [set('count', 2)] : [])] }
    case 'rds':
      return { nodeId: n.id, title: `فعّل Multi-AZ لـ ${name}`, text: 'تحتفظ AWS بنسخة متزامنة في منطقة توافر أخرى وتتحول إليها تلقائياً خلال دقيقة أو دقيقتين.', changes: [set('multiAz', true)] }
    case 'aurora':
      return { nodeId: n.id, title: `أضف نسخة قراءة لـ ${name} في منطقة أخرى`, text: 'عند تعطل الكاتبة تتم ترقية نسخة القراءة تلقائياً خلال ثوانٍ.', changes: [set('multiAz', true), ...(Number(c.replicas ?? 0) < 1 ? [set('replicas', 1)] : [])] }
    case 'elasticache':
      return { nodeId: n.id, title: `فعّل Multi-AZ لـ ${name}`, text: 'نسخة احتياطية في منطقة توافر ثانية مع تبديل تلقائي، فلا تضيع الجلسات والبيانات المؤقتة.', changes: [set('multiAz', true)] }
    case 'ecs':
    case 'eks':
      return { nodeId: n.id, title: `وزّع ${name} على أكثر من منطقة توافر`, text: 'شغّل الحاويات في شبكات فرعية بمنطقتين على الأقل، وفعّل التوسع التلقائي.', changes: [set('multiAz', true), set('autoScaling', true)] }
    case 'elb':
      return { nodeId: n.id, title: `شغّل ${name} على أكثر من منطقة توافر`, text: 'اربط الموازن بشبكات فرعية في منطقتين على الأقل.', changes: [set('multiAz', true)] }
    case 'natgateway':
      return { nodeId: n.id, title: 'ضع NAT Gateway في كل منطقة توافر', text: 'حتى لا تفقد الخوادم الخاصة في المنطقة السليمة الوصول للإنترنت إذا تعطلت منطقة البوابة الوحيدة.', changes: [set('perAz', true)] }
    case 'documentdb':
      return { nodeId: n.id, title: `زد نسخ ${name}`, text: 'ثلاث نسخ موزعة على ثلاث مناطق توافر تسمح بالتبديل التلقائي.', changes: [set('instances', 3)] }
    case 'beanstalk':
      return { nodeId: n.id, title: 'استخدم بيئة مع موازن حمل', text: 'بيئة الخادم الواحد تتوقف بالكامل إذا تعطل الخادم.', changes: [set('envType', 'lb')] }
    case 'directconnect':
      return { nodeId: n.id, title: 'أضف اتصالاً احتياطياً', text: 'اتصال ثانٍ في موقع مختلف، أو VPN احتياطي عبر الإنترنت.', changes: [set('redundant', true)] }
    case 'fargate':
    case 'lightsail':
    case 'redshift':
    case 'neptune':
      return { nodeId: n.id, title: `أضف نسخة ثانية من ${name}`, text: 'نسخة في منطقة توافر أخرى تمنع توقف الخدمة إذا تعطلت هذه.', changes: [] }
    default:
      if (REGIONAL.has(id)) return { nodeId: n.id, title: `${name} خدمة مُدارة`, text: 'AWS توزعها تلقائياً على عدة مناطق توافر، وتعطلها الكامل نادر جداً. للحماية منه تحتاج نسخة من التطبيق في منطقة (Region) ثانية.', changes: [] }
      return null
  }
}

export function simulateFailure(graph: ArchitectureGraph, input: FailureInput): FailureResult {
  const services = serviceNodes(graph)
  const byId = new Map(services.map((n) => [n.id, n]))
  const status = new Map<string, NodeStatus>()
  const reasons = new Map<string, string>()
  const membership = zoneMembership(graph.nodes)
  const zones = graph.nodes.filter((n): n is ZoneNode => n.type === 'zone')

  const azFailed = new Set<string>()
  const regionFailed = new Set<string>()
  for (const z of zones) {
    if (!input.zones.has(z.id)) continue
    const target = z.data.kind === 'region' ? regionFailed : AZ_KINDS.has(z.data.kind) ? azFailed : null
    for (const id of membership.get(z.id) ?? []) target?.add(id)
  }

  /* 1) الحالة المباشرة لكل خدمة */
  const removed = new Set<string>() // خدمات لا تمر عبرها الطلبات
  for (const n of services) {
    if (isActor(n)) continue
    const sid = n.data.serviceId
    const red = redundancy(n)
    if (input.region || regionFailed.has(n.id)) {
      if (GLOBAL.has(sid)) {
        reasons.set(n.id, 'خدمة عالمية لا ترتبط بمنطقة واحدة، فلم تتأثر')
      } else {
        status.set(n.id, 'down')
        reasons.set(n.id, 'توقفت مع تعطل المنطقة كاملة')
        removed.add(n.id)
      }
      continue
    }
    if (input.nodes.has(n.id)) {
      if (red && !REGIONAL.has(sid) && !GLOBAL.has(sid)) {
        status.set(n.id, 'degraded')
        reasons.set(n.id, `تعطلت نسخة منها لكن ${red}`)
      } else {
        status.set(n.id, 'down')
        reasons.set(n.id, REGIONAL.has(sid) || GLOBAL.has(sid) ? 'تعطلت الخدمة بالكامل (حالة نادرة لأنها موزعة تلقائياً)' : 'تعطلت ولا توجد لها نسخة احتياطية')
        removed.add(n.id)
      }
      continue
    }
    if (input.genericAz || azFailed.has(n.id)) {
      if (REGIONAL.has(sid) || GLOBAL.has(sid)) {
        reasons.set(n.id, 'خدمة مُدارة موزعة على عدة مناطق توافر، فلم تتأثر')
      } else if (red) {
        status.set(n.id, 'degraded')
        reasons.set(n.id, `صمدت: ${red}`)
      } else {
        status.set(n.id, 'down')
        reasons.set(n.id, input.genericAz && !azFailed.has(n.id) ? 'تعمل في منطقة توافر واحدة فقط، فتوقفت معها' : 'كانت داخل المنطقة المعطلة وليس لها نسخة في منطقة أخرى')
        removed.add(n.id)
      }
    }
  }

  /* 2) نسخ متعددة من نفس الخدمة: إذا تعطلت واحدة وبقيت أخرى بنفس المصدر، يستمر العمل */
  for (const id of [...removed]) {
    const n = byId.get(id)!
    const ups = new Set(graph.edges.filter((e) => e.target === id).map((e) => e.source))
    const twin = services.find(
      (m) => m.id !== id && m.data.serviceId === n.data.serviceId && !removed.has(m.id) && graph.edges.some((e) => e.target === m.id && ups.has(e.source)),
    )
    if (twin && ups.size > 0) {
      status.set(id, 'degraded')
      reasons.set(id, `تعطلت، لكن ${nodeDisplayName(twin)} تكمل استقبال الطلبات`)
    }
  }

  /* 3) انتشار الأثر عبر الاتصالات */
  const entries = services.filter((n) => isActor(n)).map((n) => n.id)
  const roots = entries.length ? entries : services.filter((n) => !graph.edges.some((e) => e.target === n.id && byId.has(e.source))).map((n) => n.id)
  const reach = (blocked: Set<string>) => {
    const seen = new Set<string>()
    const q = roots.filter((r) => !blocked.has(r))
    while (q.length) {
      const id = q.shift()!
      if (seen.has(id)) continue
      seen.add(id)
      for (const e of graph.edges) if (e.source === id && byId.has(e.target) && !blocked.has(e.target) && !seen.has(e.target)) q.push(e.target)
    }
    return seen
  }
  const before = reach(new Set())
  const after = reach(removed)
  for (const id of before) {
    if (after.has(id) || removed.has(id)) continue
    // حتى لو صمدت الخدمة نفسها، لا فائدة منها إذا لم تعد الطلبات تصل إليها
    const wasDegraded = status.get(id) === 'degraded'
    status.set(id, 'unreachable')
    reasons.set(id, wasDegraded ? 'صمدت، لكن الطلبات لا تصل إليها لأن الخدمة التي قبلها متوقفة' : 'تعمل، لكن الطلبات لا تصل إليها لأن الخدمة التي قبلها متوقفة')
  }
  const broken = (id: string) => removed.has(id) || status.get(id) === 'unreachable'
  for (const id of after) {
    if (status.has(id) && status.get(id) !== 'ok') continue
    const outs = graph.edges.filter((e) => e.source === id && byId.has(e.target)).map((e) => byId.get(e.target)!)
    const dead = outs.filter((t) => broken(t.id) && !outs.some((o) => o.id !== t.id && o.data.serviceId === t.data.serviceId && !broken(o.id)))
    if (dead.length) {
      status.set(id, 'affected')
      reasons.set(id, `تعمل جزئياً: تعتمد على ${dead.map(nodeDisplayName).join(' و')} المتوقفة، فالطلبات التي تحتاجها تفشل`)
    }
  }
  for (const n of services) if (!status.has(n.id)) status.set(n.id, 'ok')

  /* 4) الأثر على المستخدمين */
  const core = services.filter((n) => before.has(n.id) && !isActor(n) && serviceById[n.data.serviceId]?.traits.some((t) => t === 'compute' || t === 'database' || t === 'storage'))
  const coreOk = core.filter((n) => after.has(n.id) && (status.get(n.id) === 'ok' || status.get(n.id) === 'degraded'))
  const counts: Record<NodeStatus, number> = { down: 0, degraded: 0, unreachable: 0, affected: 0, ok: 0 }
  for (const n of services) if (!isActor(n)) counts[status.get(n.id)!]++

  let level: ImpactLevel
  let headline: string
  const anyHit = counts.down + counts.unreachable + counts.affected > 0
  const entryDown = roots.length > 0 && roots.every((r) => removed.has(r))
  const requested = input.nodes.size > 0 || input.zones.size > 0 || input.genericAz || input.region
  if (!requested) {
    level = 'none'
    headline = 'لا يوجد عطل محدد بعد'
  } else if (!anyHit && counts.degraded === 0) {
    level = 'survived'
    headline = 'لم تتأثر أي خدمة: الخدمات المعنية مُدارة وموزعة على عدة مناطق توافر تلقائياً.'
  } else if (!anyHit) {
    level = 'survived'
    headline = 'التصميم صمد! كل الخدمات المتأثرة عندها بديل، والمستخدمون لن يلاحظوا العطل تقريباً.'
  } else if (entryDown || (core.length > 0 && coreOk.length === 0)) {
    level = 'total'
    headline = 'الموقع متوقف بالكامل للمستخدمين.'
  } else {
    level = 'partial'
    headline = 'الموقع يعمل جزئياً: بعض الطلبات أو الميزات ستفشل.'
  }

  /* 5) الإصلاحات المقترحة */
  const regionWide = input.region || regionFailed.size > 0
  const fixes: FailureFix[] = []
  const seenFix = new Set<string>()
  for (const n of services) {
    if (status.get(n.id) !== 'down') continue
    const f = fixFor(n, nodeDisplayName(n), false)
    if (f && !regionWide) {
      fixes.push(f)
      seenFix.add(n.id)
    }
  }
  if (regionWide) {
    for (const n of services) {
      const f = fixFor(n, nodeDisplayName(n), true)
      if (f && !seenFix.has(n.id)) fixes.push(f)
    }
  }
  return { status, reasons, level, headline, counts, fixes }
}

/** نقاط الفشل الوحيدة: خدمات يكفي تعطلها وحدها لإيقاف الموقع بالكامل */
export function singlePointsOfFailure(graph: ArchitectureGraph): string[] {
  // الخدمات المُدارة الموزعة تلقائياً لا تُحسب، لأن تعطلها الكامل نادر جداً
  const services = serviceNodes(graph).filter((n) => !isActor(n) && !REGIONAL.has(n.data.serviceId) && !GLOBAL.has(n.data.serviceId))
  const out: string[] = []
  for (const n of services) {
    const r = simulateFailure(graph, { nodes: new Set([n.id]), zones: new Set(), genericAz: false, region: false })
    if (r.level === 'total') out.push(n.id)
  }
  return out
}
