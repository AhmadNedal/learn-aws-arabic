/**
 * تقدير تقريبي للتكلفة الشهرية لتصميم على AWS.
 *
 * الأسعار هنا أرقام مرجعية تقريبية لمنطقة us-east-1 (N. Virginia) بنموذج On-Demand،
 * مبنية على أسعار AWS العامة المعروفة حتى منتصف 2026. الهدف تعليمي: فهم أين تذهب التكلفة
 * وما الذي يرفعها، وليس فاتورة دقيقة. الطبقة المجانية والخصومات والضرائب غير محسوبة.
 */
import type { ArchitectureGraph, ConfigValue, ServiceNode } from '@/types'
import { serviceById } from '@/data/awsServices'
import { nodeDisplayName, serviceNodes } from '@/utils/graph'

export type UsageProfile = 'small' | 'medium' | 'large'

export interface ProfileAssumptions {
  /** ملايين الطلبات شهرياً */
  requestsM: number
  /** حجم البيانات المخزنة بالجيجابايت */
  storageGb: number
  /** البيانات المنقولة إلى الإنترنت بالجيجابايت شهرياً */
  transferGb: number
  /** المستخدمون النشطون شهرياً */
  mau: number
  /** حجم السجلات بالجيجابايت شهرياً */
  logsGb: number
}

export const PROFILES: Record<UsageProfile, ProfileAssumptions> = {
  small: { requestsM: 1, storageGb: 50, transferGb: 50, mau: 1_000, logsGb: 5 },
  medium: { requestsM: 10, storageGb: 500, transferGb: 500, mau: 20_000, logsGb: 50 },
  large: { requestsM: 100, storageGb: 5_000, transferGb: 5_000, mau: 200_000, logsGb: 500 },
}

export type CostKind = 'paid' | 'free' | 'external'

export interface CostLine {
  nodeId: string
  serviceId: string
  name: string
  monthly: number
  kind: CostKind
  /** كيف حُسب الرقم، بالعربي */
  details: string[]
}

export interface CostEstimate {
  profile: UsageProfile
  total: number
  lines: CostLine[]
  tips: string[]
}

const H = 730 // ساعات الشهر
const r2 = (n: number) => Math.round(n * 100) / 100

export function formatUsd(n: number): string {
  if (n === 0) return '$0'
  if (n < 1) return '<$1'
  return `$${Math.round(n).toLocaleString('en-US')}`
}

/* ------------------------------------------------------------- جداول الأسعار */

const EC2_HOURLY: Record<string, number> = {
  't3.micro': 0.0104,
  't3.medium': 0.0416,
  'm6i.large': 0.096,
  'c6i.xlarge': 0.17,
  'r6i.2xlarge': 0.504,
}

const RDS_HOURLY: Record<string, number> = {
  'db.t4g.micro': 0.016,
  'db.t4g.medium': 0.065,
  'db.r6g.large': 0.225,
  'db.r6g.2xlarge': 0.899,
}

const PRICING_FACTOR: Record<string, { f: number; label: string }> = {
  'on-demand': { f: 1, label: 'On-Demand' },
  savings: { f: 0.7, label: 'Savings Plans (خصم تقريبي 30%)' },
  spot: { f: 0.3, label: 'Spot (خصم تقريبي 70%)' },
}

const FARGATE_VCPU_H = 0.04048
const FARGATE_GB_H = 0.004445

/* ------------------------------------------------------------- الحاسبات */

interface Calc {
  cfg: Record<string, ConfigValue>
  p: ProfileAssumptions
  azs: number
}

type Result = { monthly: number; details: string[]; kind?: CostKind }

const num = (v: ConfigValue | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const str = (v: ConfigValue | undefined, d: string) => (typeof v === 'string' ? v : d)
const on = (v: ConfigValue | undefined) => v === true

const free = (why: string): Result => ({ monthly: 0, details: [why], kind: 'free' })

const calculators: Record<string, (c: Calc) => Result> = {
  /* الحوسبة */
  ec2: ({ cfg }) => {
    const type = str(cfg.instanceType, 't3.medium')
    const count = Math.max(1, num(cfg.count, 1))
    const pr = PRICING_FACTOR[str(cfg.pricing, 'on-demand')] ?? PRICING_FACTOR['on-demand']
    const hourly = EC2_HOURLY[type] ?? 0.0416
    const compute = count * hourly * H * pr.f
    const disk = count * 30 * 0.08
    return {
      monthly: compute + disk,
      details: [`${count} × ${type} بسعر $${hourly}/ساعة × ${H} ساعة`, `نموذج التسعير: ${pr.label}`, `قرص gp3 بحجم 30GB لكل خادم: $${r2(disk)}`],
    }
  },
  lambda: ({ cfg, p }) => {
    const memGb = num(cfg.memory, 512) / 1024
    const req = p.requestsM * 1e6
    const gbSec = req * 0.2 * memGb
    const cost = p.requestsM * 0.2 + gbSec * 0.0000166667
    return { monthly: cost, details: [`${p.requestsM} مليون استدعاء × $0.20 لكل مليون`, `مدة تنفيذ متوسطة 200ms بذاكرة ${num(cfg.memory, 512)}MB`, 'الطبقة المجانية تغطي أول مليون طلب شهرياً (غير مخصومة هنا)'] }
  },
  ecs: ({ cfg }) => {
    const tasks = Math.max(1, num(cfg.tasks, 2))
    if (str(cfg.launchType, 'fargate') === 'ec2') return { monthly: 0, details: ['ECS نفسها مجانية؛ تُحسب تكلفة خوادم EC2 التي تشغّل المهام ضمن عقدة EC2'], kind: 'free' }
    const hourly = 0.5 * FARGATE_VCPU_H + 1 * FARGATE_GB_H
    return { monthly: tasks * hourly * H, details: [`${tasks} مهام على Fargate، لكل مهمة 0.5 vCPU و 1GB ذاكرة`, `≈ $${r2(hourly * H)} لكل مهمة شهرياً`] }
  },
  eks: ({ cfg }) => {
    const nodes = Math.max(1, num(cfg.nodes, 3))
    const control = 0.1 * H
    const type = str(cfg.nodeType, 'managed')
    const perNode = type === 'fargate' ? (0.5 * FARGATE_VCPU_H + FARGATE_GB_H) * H : EC2_HOURLY['m6i.large'] * H
    return {
      monthly: control + nodes * perNode,
      details: [`رسوم التحكم (Control Plane): $0.10/ساعة = $${r2(control)}`, type === 'fargate' ? `${nodes} Pods على Fargate` : `${nodes} عقد من نوع m6i.large`],
    }
  },
  fargate: ({ cfg }) => {
    const vcpu = num(cfg.vcpu, 1)
    const mem = num(cfg.memory, 2)
    const f = on(cfg.spot) ? 0.3 : 1
    const cost = (vcpu * FARGATE_VCPU_H + mem * FARGATE_GB_H) * H * f
    return { monthly: cost, details: [`مهمة واحدة تعمل طوال الشهر: ${vcpu} vCPU و ${mem}GB`, on(cfg.spot) ? 'Fargate Spot (خصم تقريبي 70%)' : 'سعر Fargate العادي'] }
  },
  beanstalk: ({ cfg }) => {
    const lb = str(cfg.envType, 'lb') === 'lb'
    const servers = lb ? 2 : 1
    const cost = servers * EC2_HOURLY['t3.medium'] * H + (lb ? 0.0225 * H + 5 : 0)
    return { monthly: cost, details: ['Beanstalk نفسه مجاني، والتكلفة للموارد التي ينشئها', lb ? '2 × t3.medium مع Application Load Balancer' : 'خادم t3.medium واحد'] }
  },
  lightsail: ({ cfg }) => {
    const plan = str(cfg.plan, 'small')
    const price = plan === 'large' ? 24 : plan === 'medium' ? 12 : 5
    return { monthly: price, details: [`باقة ثابتة شهرياً: $${price} (تشمل الخادم والقرص وحصة نقل بيانات)`] }
  },

  /* التخزين */
  s3: ({ cfg, p }) => {
    const cls = str(cfg.storageClass, 'standard')
    const rate = cls === 'ia' ? 0.0125 : cls === 'one-zone' ? 0.01 : 0.023
    const storage = p.storageGb * rate * (on(cfg.versioning) ? 1.2 : 1)
    const requests = p.requestsM * 0.4 + p.requestsM * 0.1 * 5
    return {
      monthly: storage + requests,
      details: [`${p.storageGb}GB × $${rate}/GB`, on(cfg.versioning) ? 'الإصدارات تضيف ~20% مساحة للنسخ القديمة' : 'بدون إصدارات', `طلبات القراءة والكتابة ≈ $${r2(requests)}`],
    }
  },
  ebs: ({ cfg }) => {
    const type = str(cfg.volumeType, 'gp3')
    const size = num(cfg.size, 100)
    const rate = type === 'io2' ? 0.125 : type === 'st1' ? 0.045 : type === 'sc1' ? 0.015 : 0.08
    const snaps = on(cfg.snapshots) ? size * 0.3 * 0.05 : 0
    return { monthly: size * rate + snaps, details: [`${size}GB من نوع ${type} × $${rate}/GB`, on(cfg.snapshots) ? `لقطات احتياطية ≈ $${r2(snaps)}` : 'بدون لقطات مجدولة'] }
  },
  efs: ({ p }) => {
    const gb = Math.max(10, p.storageGb / 5)
    return { monthly: gb * 0.3, details: [`${gb}GB في الفئة Standard × $0.30/GB`] }
  },
  fsx: ({ p }) => {
    const gb = Math.max(32, Math.min(p.storageGb, 2000))
    return { monthly: gb * 0.13 + 50, details: [`${gb}GB SSD × $0.13/GB`, 'سعة نقل (Throughput) أساسية ≈ $50'] }
  },
  glacier: ({ cfg, p }) => {
    const tier = str(cfg.tier, 'flexible')
    const rate = tier === 'deep' ? 0.00099 : tier === 'instant' ? 0.004 : 0.0036
    const gb = p.storageGb * 4
    return { monthly: gb * rate, details: [`${gb}GB أرشيف × $${rate}/GB`, 'الاسترجاع يُحاسب منفصلاً حسب السرعة'] }
  },

  /* الشبكات */
  vpc: ({ cfg, p }) => {
    if (!on(cfg.flowLogs)) return free('إنشاء VPC والشبكات الفرعية مجاني')
    const gb = p.logsGb
    return { monthly: gb * 0.5, details: ['VPC مجانية', `Flow Logs ≈ ${gb}GB سجلات × $0.50/GB`] }
  },
  route53: ({ cfg, p }) => {
    const hc = on(cfg.healthChecks) ? 2 * 0.5 : 0
    return { monthly: 0.5 + p.requestsM * 0.4 + hc, details: ['منطقة مستضافة (Hosted Zone): $0.50', `${p.requestsM} مليون استعلام DNS × $0.40`, on(cfg.healthChecks) ? 'فحصا سلامة × $0.50' : 'بدون فحوصات سلامة'] }
  },
  cloudfront: ({ p }) => {
    const transfer = p.transferGb * 0.085
    const req = p.requestsM * 1
    return { monthly: transfer + req, details: [`${p.transferGb}GB نقل بيانات × $0.085/GB`, `${p.requestsM} مليون طلب HTTPS × ~$1 لكل مليون`] }
  },
  apigateway: ({ cfg, p }) => {
    const type = str(cfg.type, 'http')
    const rate = type === 'rest' ? 3.5 : 1
    const cache = on(cfg.caching) ? 0.02 * H : 0
    return { monthly: p.requestsM * rate + cache, details: [`${p.requestsM} مليون طلب × $${rate} لكل مليون (${type.toUpperCase()} API)`, on(cfg.caching) ? `ذاكرة مؤقتة 0.5GB ≈ $${r2(cache)}` : 'بدون ذاكرة مؤقتة'] }
  },
  elb: ({ cfg, p }) => {
    const type = str(cfg.type, 'alb')
    const hourly = type === 'gwlb' ? 0.0125 : 0.0225
    const lcu = Math.max(1, Math.round(p.requestsM / 10)) * (type === 'nlb' ? 0.006 : 0.008) * H
    return { monthly: hourly * H + lcu, details: [`رسوم ثابتة: $${hourly}/ساعة = $${r2(hourly * H)}`, `وحدات السعة (LCU) حسب الحمل ≈ $${r2(lcu)}`] }
  },
  natgateway: ({ cfg, p, azs }) => {
    const count = on(cfg.perAz) ? azs : 1
    const fixed = count * 0.045 * H
    const data = p.transferGb * 0.045
    return { monthly: fixed + data, details: [`${count} × NAT Gateway بسعر $0.045/ساعة = $${r2(fixed)}`, `${p.transferGb}GB بيانات تمر عبره × $0.045/GB`] }
  },
  transitgateway: ({ cfg, p }) => {
    const att = num(cfg.attachments, 3)
    return { monthly: att * 0.05 * H + p.transferGb * 0.02, details: [`${att} شبكات مرتبطة × $0.05/ساعة`, `${p.transferGb}GB بيانات × $0.02/GB`] }
  },
  directconnect: ({ cfg }) => {
    const speed = str(cfg.speed, '1')
    const hourly = speed === '100' ? 22.5 : speed === '10' ? 2.25 : 0.3
    const n = on(cfg.redundant) ? 2 : 1
    return { monthly: n * hourly * H, details: [`${n} × منفذ ${speed} Gbps بسعر $${hourly}/ساعة`, 'رسوم مزود الاتصال والدائرة المحلية غير محسوبة'] }
  },

  /* قواعد البيانات */
  rds: ({ cfg, p }) => {
    const cls = str(cfg.instanceClass, 'db.t4g.medium')
    const engine = str(cfg.engine, 'postgres')
    const license = engine === 'sqlserver' || engine === 'oracle' ? 2 : 1
    const hourly = (RDS_HOURLY[cls] ?? 0.065) * license
    const az = on(cfg.multiAz) ? 2 : 1
    const replicas = num(cfg.readReplicas, 0)
    const instances = hourly * H * az + replicas * hourly * H
    const gb = Math.max(20, p.storageGb / 2)
    const storage = gb * 0.115 * az * (1 + replicas / az)
    return {
      monthly: instances + storage,
      details: [
        `${cls} بسعر $${r2(hourly)}/ساعة${license > 1 ? ' (يشمل رخصة المحرك التجاري تقريبياً)' : ''}`,
        on(cfg.multiAz) ? 'Multi-AZ يضاعف تكلفة الخادم والتخزين' : 'منطقة توافر واحدة',
        replicas ? `${replicas} نسخ قراءة بنفس الفئة` : 'بدون نسخ قراءة',
        `تخزين ${gb}GB × $0.115/GB`,
      ],
    }
  },
  aurora: ({ cfg, p }) => {
    const gb = Math.max(20, p.storageGb / 2)
    const storage = gb * 0.1 + p.requestsM * 2 * 0.2
    if (str(cfg.mode, 'provisioned') === 'serverless') {
      const acu = p.requestsM >= 100 ? 8 : p.requestsM >= 10 ? 2 : 0.5
      return { monthly: acu * 0.12 * H + storage, details: [`Aurora Serverless v2 بمتوسط ${acu} ACU × $0.12/ساعة`, `تخزين ${gb}GB وعمليات الإدخال والإخراج ≈ $${r2(storage)}`] }
    }
    const instances = 1 + num(cfg.replicas, 1)
    const global = on(cfg.globalDatabase) ? 0.26 * H : 0
    return {
      monthly: instances * 0.26 * H + storage + global,
      details: [`${instances} نسخ db.r6g.large (كاتبة + قراءة) × $0.26/ساعة`, `تخزين ${gb}GB وعمليات الإدخال والإخراج ≈ $${r2(storage)}`, on(cfg.globalDatabase) ? 'Global Database: نسخة إضافية في منطقة أخرى' : 'منطقة واحدة'],
    }
  },
  dynamodb: ({ cfg, p }) => {
    const gb = Math.max(1, p.storageGb / 5)
    const storage = gb * 0.25
    let rw: number
    let line: string
    if (str(cfg.capacity, 'on-demand') === 'provisioned') {
      const wcu = Math.max(5, Math.ceil((p.requestsM * 0.2 * 1e6) / (30 * 24 * 3600)) * 2)
      const rcu = wcu * 4
      rw = wcu * 0.00065 * H + rcu * 0.00013 * H
      line = `سعة محجوزة ≈ ${wcu} WCU و ${rcu} RCU`
    } else {
      rw = p.requestsM * 0.2 * 0.625 + p.requestsM * 0.8 * 0.125
      line = `On-Demand: ${r2(p.requestsM * 0.2)} مليون كتابة و ${r2(p.requestsM * 0.8)} مليون قراءة`
    }
    const pitr = on(cfg.pitr) ? gb * 0.2 : 0
    const global = on(cfg.globalTables) ? rw + storage : 0
    const dax = on(cfg.dax) ? 0.04 * H * 3 : 0
    return {
      monthly: storage + rw + pitr + global + dax,
      details: [line, `تخزين ${gb}GB × $0.25/GB`, ...(on(cfg.pitr) ? ['Point-in-Time Recovery'] : []), ...(on(cfg.globalTables) ? ['Global Tables: نسخة في منطقة أخرى'] : []), ...(on(cfg.dax) ? ['DAX: 3 عقد صغيرة'] : [])],
    }
  },
  elasticache: ({ cfg, p }) => {
    if (on(cfg.serverless)) {
      const gb = p.requestsM >= 100 ? 10 : p.requestsM >= 10 ? 2 : 0.5
      return { monthly: gb * 0.084 * H, details: [`ElastiCache Serverless بمتوسط ${gb}GB مخزنة × $0.084/GB-ساعة`] }
    }
    const [type, hourly] = p.requestsM >= 100 ? ['cache.r7g.large', 0.219] : p.requestsM >= 10 ? ['cache.t4g.medium', 0.065] : ['cache.t4g.micro', 0.016]
    const n = on(cfg.multiAz) ? 2 : 1
    return { monthly: n * Number(hourly) * H, details: [`${n} × ${type} بسعر $${hourly}/ساعة`, on(cfg.multiAz) ? 'نسخة احتياطية في منطقة توافر ثانية' : 'عقدة واحدة'] }
  },
  redshift: ({ cfg, p }) => {
    if (str(cfg.mode, 'serverless') === 'serverless') {
      const hours = p.requestsM >= 100 ? 300 : p.requestsM >= 10 ? 120 : 40
      return { monthly: 8 * 0.375 * hours, details: [`8 RPU × $0.375/ساعة × ${hours} ساعة تشغيل فعلية شهرياً`] }
    }
    return { monthly: 2 * 1.086 * H, details: ['عقدتان ra3.xlplus × $1.086/ساعة'] }
  },
  documentdb: ({ cfg, p }) => {
    const n = Math.max(1, num(cfg.instances, 3))
    return { monthly: n * 0.277 * H + Math.max(10, p.storageGb / 2) * 0.1, details: [`${n} × db.r6g.large بسعر $0.277/ساعة`, 'تخزين بسعر $0.10/GB'] }
  },
  neptune: ({ p }) => ({ monthly: 0.348 * H + Math.max(10, p.storageGb / 5) * 0.1, details: ['نسخة db.r6g.large بسعر $0.348/ساعة', 'تخزين بسعر $0.10/GB'] }),

  /* الأمان */
  iam: () => free('IAM مجانية بالكامل'),
  cognito: ({ cfg, p }) => {
    const billable = Math.max(0, p.mau - 10_000)
    const cost = billable * 0.015 + (on(cfg.mfa) ? p.mau * 0.05 * 0.01 : 0)
    return { monthly: cost, kind: cost === 0 ? 'free' : 'paid', details: [`${p.mau.toLocaleString('en-US')} مستخدم نشط شهرياً`, 'أول 10,000 مستخدم نشط مجاناً، ثم ~$0.015 لكل مستخدم', ...(on(cfg.mfa) ? ['رسائل SMS للتحقق تقديرية'] : [])] }
  },
  kms: ({ p }) => ({ monthly: 2 + p.requestsM * 0.3 * 3, details: ['مفتاحان مُداران من العميل × $1', `طلبات التشفير ≈ ${r2(p.requestsM * 0.3)} مليون × $3 لكل مليون`] }),
  secretsmanager: ({ p }) => ({ monthly: 3 * 0.4 + p.requestsM * 0.05 * 0.5, details: ['3 أسرار × $0.40 شهرياً', 'استدعاءات API × $0.05 لكل 10,000'] }),
  waf: ({ cfg, p }) => {
    const rules = 5 + (on(cfg.managedRules) ? 1 : 0)
    return { monthly: 5 + rules + p.requestsM * 0.6, details: ['Web ACL واحدة: $5', `${rules} قواعد × $1`, `${p.requestsM} مليون طلب مفحوص × $0.60`] }
  },
  shield: ({ cfg }) => (str(cfg.tier, 'standard') === 'advanced' ? { monthly: 3000, details: ['Shield Advanced: اشتراك ثابت $3,000 شهرياً لكل المؤسسة', 'بالإضافة لرسوم نقل البيانات المحمية'] } : free('Shield Standard مفعّل مجاناً لكل الحسابات')),
  guardduty: ({ p }) => ({ monthly: p.requestsM >= 100 ? 150 : p.requestsM >= 10 ? 30 : 5, details: ['يعتمد على حجم سجلات CloudTrail و VPC Flow Logs و DNS التي يحللها', 'تقدير حسب حجم الاستخدام'] }),
  securityhub: ({ p }) => ({ monthly: p.requestsM >= 100 ? 80 : p.requestsM >= 10 ? 20 : 5, details: ['يُحاسب لكل فحص أمني ولكل نتيجة يستقبلها', 'تقدير حسب عدد الموارد'] }),
  acm: () => free('الشهادات العامة من ACM مجانية'),
  networkfirewall: ({ p, azs }) => {
    const endpoints = Math.max(1, azs)
    return { monthly: endpoints * 0.395 * H + p.transferGb * 0.065, details: [`${endpoints} نقاط تفتيش (Endpoint لكل منطقة توافر) × $0.395/ساعة`, `${p.transferGb}GB بيانات مفحوصة × $0.065/GB`] }
  },
  firewallmanager: () => ({ monthly: 100, details: ['سياسة واحدة في منطقة واحدة: $100 شهرياً', 'يتطلب AWS Organizations'] }),
  nacl: () => free('Network ACL مجانية'),

  /* المراقبة */
  cloudwatch: ({ cfg, p }) => {
    const alarms = on(cfg.alarms) ? 10 * 0.1 : 0
    const dash = on(cfg.dashboards) ? 3 : 0
    const logs = p.logsGb * 0.5 + p.logsGb * Math.min(num(cfg.logRetention, 30), 365) / 30 * 0.03
    return { monthly: alarms + dash + logs, details: [`استقبال ${p.logsGb}GB سجلات × $0.50/GB والاحتفاظ بها`, on(cfg.alarms) ? '10 تنبيهات × $0.10' : 'بدون تنبيهات', on(cfg.dashboards) ? 'لوحة متابعة: $3' : 'بدون لوحات'] }
  },
  backup: ({ cfg, p }) => {
    // تخزين النسخ نحو 0.05$ لكل GB، والنسخ لمنطقة ثانية يضاعف التخزين ويضيف نقل بيانات
    const gb = Math.max(20, p.storageGb)
    const copy = on(cfg.crossRegionCopy)
    return { monthly: gb * 0.05 * (copy ? 2 : 1) + (copy ? gb * 0.02 : 0), details: ['تخزين النسخ الاحتياطية تقديري حسب حجم البيانات', ...(copy ? ['يشمل نسخة في منطقة ثانية ونقل البيانات إليها'] : [])] }
  },
  cloudtrail: ({ p }) => ({ monthly: 1 + p.logsGb * 0.02, details: ['النسخة الأولى من أحداث الإدارة مجانية', 'تخزين السجلات في S3 تقديري'] }),
  config: ({ p }) => ({ monthly: p.requestsM >= 100 ? 60 : p.requestsM >= 10 ? 15 : 3, details: ['$0.003 لكل تغيير مسجّل على الموارد', 'تقدير حسب حجم البنية'] }),
  xray: ({ cfg, p }) => {
    const traces = (p.requestsM * num(cfg.sampling, 5)) / 100
    return { monthly: Math.max(0, traces - 0.1) * 5, details: [`${r2(traces)} مليون تتبع (نسبة العينات ${num(cfg.sampling, 5)}%) × $5 لكل مليون`, 'أول 100,000 تتبع شهرياً مجاناً'] }
  },

  /* التكامل */
  sqs: ({ cfg, p }) => {
    const rate = str(cfg.type, 'standard') === 'fifo' ? 0.5 : 0.4
    const reqs = p.requestsM * 3
    return { monthly: reqs * rate, details: [`≈ ${reqs} مليون طلب (إرسال واستقبال وحذف) × $${rate} لكل مليون`] }
  },
  sns: ({ p }) => ({ monthly: p.requestsM * 0.5, details: [`${p.requestsM} مليون رسالة منشورة × $0.50 لكل مليون`, 'التوصيل إلى SQS و Lambda مجاني'] }),
  eventbridge: ({ p }) => ({ monthly: p.requestsM * 1, details: [`${p.requestsM} مليون حدث مخصص × $1 لكل مليون`] }),
  stepfunctions: ({ cfg, p }) =>
    str(cfg.type, 'standard') === 'express'
      ? { monthly: p.requestsM * 1 + p.requestsM * 0.5, details: [`${p.requestsM} مليون تنفيذ Express × $1 لكل مليون`, 'مدة التنفيذ تقديرية'] }
      : { monthly: p.requestsM * 0.1 * 5 * 25, details: [`${r2(p.requestsM * 0.1)} مليون تنفيذ × 5 خطوات`, '$0.025 لكل 1,000 انتقال بين الخطوات'] },
  kinesis: ({ cfg, p }) =>
    str(cfg.mode, 'on-demand') === 'provisioned'
      ? { monthly: 2 * 0.015 * H + p.requestsM * 0.014, details: ['شريحتان (Shards) × $0.015/ساعة', 'وحدات الإدخال PUT'] }
      : { monthly: 0.04 * H + (p.transferGb / 5) * 0.08, details: ['On-Demand: $0.04/ساعة للمسار', `بيانات داخلة ≈ ${p.transferGb / 5}GB × $0.08/GB`] },

  /* أدوات المطورين */
  codebuild: ({ cfg, p }) => {
    const size = str(cfg.compute, 'small')
    const rate = size === 'large' ? 0.02 : size === 'medium' ? 0.01 : 0.005
    const minutes = p.requestsM >= 100 ? 6000 : p.requestsM >= 10 ? 1500 : 300
    return { monthly: minutes * rate, details: [`${minutes} دقيقة بناء × $${rate}/دقيقة (${size})`] }
  },
  codepipeline: () => ({ monthly: 2, details: ['خط نشر واحد: ~$1-2 شهرياً'] }),
  codedeploy: () => free('مجاني للنشر على EC2 و Lambda و ECS'),
  ecr: ({ p }) => {
    const gb = p.requestsM >= 100 ? 100 : p.requestsM >= 10 ? 20 : 5
    return { monthly: gb * 0.1, details: [`${gb}GB صور حاويات × $0.10/GB`] }
  },
  cloudformation: () => free('مجانية لموارد AWS، وتدفع ثمن الموارد التي تنشئها فقط'),
  cdk: () => free('أداة مجانية، وتدفع ثمن الموارد التي تنشئها فقط'),

  /* التحليلات */
  glue: ({ cfg, p }) => {
    const hours = p.requestsM >= 100 ? 200 : p.requestsM >= 10 ? 60 : 10
    const dpu = str(cfg.jobType, 'spark') === 'python' ? 0.0625 : 2
    return { monthly: hours * dpu * 0.44 + (on(cfg.crawler) ? 5 : 0), details: [`${hours} ساعة تشغيل × ${dpu} DPU × $0.44`, ...(on(cfg.crawler) ? ['Crawler تقديري'] : [])] }
  },
  athena: ({ p }) => {
    const tb = p.storageGb / 1000
    return { monthly: tb * 5, details: [`≈ ${r2(tb)}TB بيانات مفحوصة × $5 لكل TB`, 'استخدام Parquet والتقسيم يقلل الكمية المفحوصة كثيراً'] }
  },
  quicksight: ({ cfg, p }) => {
    const authors = p.requestsM >= 100 ? 10 : p.requestsM >= 10 ? 3 : 1
    const price = str(cfg.edition, 'enterprise') === 'standard' ? 12 : 24
    return { monthly: authors * price + authors * 5 * 3, details: [`${authors} مؤلف لوحات × $${price}`, `${authors * 5} قارئ × ~$3`] }
  },
}

/* ---------------------------------------------------------------- التشغيل */

const DTO_SOURCES = new Set(['elb', 'apigateway', 'ec2', 'lightsail', 'beanstalk', 's3'])

export function estimateCost(graph: ArchitectureGraph, profile: UsageProfile = 'small'): CostEstimate {
  const p = PROFILES[profile]
  const services = serviceNodes(graph)
  const vpc = services.find((n) => n.data.serviceId === 'vpc')
  const azs = Math.max(1, num(vpc?.data.config?.azs, 2))

  const lines: CostLine[] = services.map((n: ServiceNode) => {
    const s = serviceById[n.data.serviceId]
    const name = nodeDisplayName(n)
    if (!s || s.category === 'general') return { nodeId: n.id, serviceId: n.data.serviceId, name, monthly: 0, kind: 'free', details: ['ليست خدمة مدفوعة'] }
    if (s.thirdParty) return { nodeId: n.id, serviceId: s.id, name, monthly: 0, kind: 'external', details: ['أداة خارج AWS: تكلفتها حسب ترخيصها أو الخوادم التي تشغّلها، ولا تدخل في التقدير'] }
    const calc = calculators[s.id]
    if (!calc) return { nodeId: n.id, serviceId: s.id, name, monthly: 0, kind: 'free', details: ['لا يوجد تقدير لهذه الخدمة بعد'] }
    const res = calc({ cfg: n.data.config ?? {}, p, azs })
    return { nodeId: n.id, serviceId: s.id, name, monthly: r2(res.monthly), kind: res.kind ?? (res.monthly === 0 ? 'free' : 'paid'), details: res.details }
  })

  // نقل البيانات إلى الإنترنت: يُحسب إذا خرجت البيانات مباشرة دون CloudFront
  const ids = new Set(services.map((n) => n.data.serviceId))
  if (!ids.has('cloudfront') && [...ids].some((id) => DTO_SOURCES.has(id))) {
    const gb = Math.max(0, p.transferGb - 100)
    lines.push({
      nodeId: '__transfer',
      serviceId: 'internet',
      name: 'نقل البيانات إلى الإنترنت',
      monthly: r2(gb * 0.09),
      kind: gb > 0 ? 'paid' : 'free',
      details: [`${p.transferGb}GB خارجة إلى المستخدمين، أول 100GB مجاناً`, 'ثم $0.09/GB تقريباً'],
    })
  }

  lines.sort((a, b) => b.monthly - a.monthly)
  const total = r2(lines.reduce((sum, l) => sum + l.monthly, 0))
  return { profile, total, lines, tips: costTips(lines, services, ids) }
}

function costTips(lines: CostLine[], services: ServiceNode[], ids: Set<string>): string[] {
  const tips: string[] = []
  const cost = (id: string) => lines.filter((l) => l.serviceId === id).reduce((s, l) => s + l.monthly, 0)
  if (ids.has('natgateway')) tips.push('NAT Gateway من البنود المكلفة غالباً. أضف VPC Gateway Endpoints لـ S3 و DynamoDB (مجانية) حتى لا تمر حركتها عبره.')
  const ec2OnDemand = services.some((n) => n.data.serviceId === 'ec2' && (n.data.config?.pricing ?? 'on-demand') === 'on-demand')
  if (ec2OnDemand && cost('ec2') > 30) tips.push('خوادم EC2 تعمل باستمرار؟ Savings Plans أو الحجز لسنة توفّر جزءاً كبيراً مقارنة بـ On-Demand.')
  if (ids.has('ec2') || ids.has('rds')) tips.push('معالجات Graviton (مثل t4g و m7g و r7g) أرخص عادةً بنحو 20% بنفس الأداء أو أفضل.')
  if (!ids.has('cloudfront') && lines.some((l) => l.nodeId === '__transfer' && l.monthly > 0)) tips.push('CloudFront يقلل تكلفة نقل البيانات إلى الإنترنت ويسرّع التحميل للمستخدمين.')
  if (services.some((n) => n.data.serviceId === 'shield' && n.data.config?.tier === 'advanced')) tips.push('Shield Advanced اشتراك ثابت مرتفع، ومناسب للمؤسسات التي تحتاج حماية متقدمة ودعماً مخصصاً فقط.')
  if (ids.has('networkfirewall')) tips.push('Network Firewall يُحاسب لكل نقطة تفتيش بالساعة. في البيئات الصغيرة قد تكفي Security Groups و Network ACL مع تصفية DNS.')
  if (ids.has('eks')) tips.push('EKS عليه رسوم تحكم ثابتة حتى مع حمل صغير. للتطبيقات البسيطة قد يكون ECS مع Fargate أرخص وأسهل.')
  if (ids.has('lambda')) tips.push('الطبقة المجانية لـ Lambda تغطي مليون طلب شهرياً، فالاستخدام الصغير قد يكون شبه مجاني.')
  if (services.some((n) => (n.data.serviceId === 'rds' || n.data.serviceId === 'aurora') && n.data.config?.multiAz === true)) tips.push('Multi-AZ يضاعف تكلفة قاعدة البيانات تقريباً. فعّله للإنتاج، ويمكن تعطيله في بيئات التطوير والاختبار.')
  return tips.slice(0, 5)
}
