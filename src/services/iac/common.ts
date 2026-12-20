/** أدوات مشتركة لمولّدَي Terraform و CloudFormation */
import type { ArchitectureGraph, ConfigValue, ServiceNode } from '@/types'
import { serviceById } from '@/data/awsServices'
import { nodeDisplayName, serviceNodes } from '@/utils/graph'

export interface IacNode {
  id: string
  sid: string
  /** اسم صالح للاستخدام كمعرّف (ec2, ec2_2, ...) */
  ref: string
  /** اسم CloudFormation المنطقي (Ec2, Ec22, ...) */
  logical: string
  name: string
  cfg: Record<string, ConfigValue>
}

export interface IacModel {
  project: string
  nodes: IacNode[]
  byId: Map<string, IacNode>
  of: (sid: string) => IacNode[]
  has: (sid: string) => boolean
  /** الخدمات التي يتصل بها العنصر (الاتجاه: منه إليها) */
  targets: (n: IacNode, sids?: string[]) => IacNode[]
  sources: (n: IacNode, sids?: string[]) => IacNode[]
  azs: number
  cidr: string
}

/** خدمات تحتاج شبكة VPC */
export const VPC_BOUND = new Set(['ec2', 'elb', 'rds', 'aurora', 'elasticache', 'ecs', 'eks', 'natgateway', 'efs', 'documentdb', 'neptune', 'networkfirewall', 'nacl', 'transitgateway', 'beanstalk'])

export function slugProject(name: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
  return ascii.length >= 3 ? ascii : 'sahaba-app'
}

export function buildModel(graph: ArchitectureGraph, name: string): IacModel {
  const services = serviceNodes(graph).filter((n: ServiceNode) => serviceById[n.data.serviceId] && serviceById[n.data.serviceId].category !== 'general')
  const counts = new Map<string, number>()
  for (const n of services) counts.set(n.data.serviceId, (counts.get(n.data.serviceId) ?? 0) + 1)
  const seen = new Map<string, number>()
  const nodes: IacNode[] = services.map((n) => {
    const sid = n.data.serviceId
    const k = (seen.get(sid) ?? 0) + 1
    seen.set(sid, k)
    const base = sid.replace(/-/g, '_')
    const ref = (counts.get(sid) ?? 1) > 1 ? `${base}_${k}` : base
    const pascal = sid
      .split('-')
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
      .join('')
    const logical = (counts.get(sid) ?? 1) > 1 ? `${pascal}${k}` : pascal
    return { id: n.id, sid, ref, logical, name: nodeDisplayName(n), cfg: { ...(n.data.config ?? {}) } }
  })
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const edges = graph.edges.filter((e) => byId.has(e.source) && byId.has(e.target))
  const vpc = nodes.find((n) => n.sid === 'vpc')
  const azsRaw = Number(vpc?.cfg.azs ?? 2)
  return {
    project: slugProject(name),
    nodes,
    byId,
    of: (sid) => nodes.filter((n) => n.sid === sid),
    has: (sid) => nodes.some((n) => n.sid === sid),
    targets: (n, sids) => edges.filter((e) => e.source === n.id).map((e) => byId.get(e.target)!).filter((t) => !sids || sids.includes(t.sid)),
    sources: (n, sids) => edges.filter((e) => e.target === n.id).map((e) => byId.get(e.source)!).filter((t) => !sids || sids.includes(t.sid)),
    azs: Math.min(3, Math.max(2, Number.isFinite(azsRaw) ? azsRaw : 2)),
    cidr: typeof vpc?.cfg.cidr === 'string' ? vpc.cfg.cidr : '10.0.0.0/16',
  }
}

export const str = (v: ConfigValue | undefined, d: string) => (typeof v === 'string' ? v : d)
export const num = (v: ConfigValue | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
export const on = (v: ConfigValue | undefined) => v === true

export const LAMBDA_RUNTIME: Record<string, { runtime: string; handler: string }> = {
  nodejs: { runtime: 'nodejs24.x', handler: 'index.handler' },
  python: { runtime: 'python3.14', handler: 'app.handler' },
  java: { runtime: 'java25', handler: 'example.Handler::handleRequest' },
  go: { runtime: 'provided.al2023', handler: 'bootstrap' },
  dotnet: { runtime: 'dotnet10', handler: 'App::App.Function::Handler' },
}

export const RDS_ENGINE: Record<string, { engine: string; port: number; license?: string }> = {
  postgres: { engine: 'postgres', port: 5432 },
  mysql: { engine: 'mysql', port: 3306 },
  mariadb: { engine: 'mariadb', port: 3306 },
  sqlserver: { engine: 'sqlserver-se', port: 1433, license: 'license-included' },
  oracle: { engine: 'oracle-se2', port: 1521, license: 'license-included' },
}

/** المحركات التجارية (SQL Server و Oracle) لا تدعم معالجات Graviton، فنختار فئة مكافئة */
export function rdsClass(engine: string, cls: string): string {
  if (engine === 'oracle') return cls.replace('db.r6g.', 'db.r6i.').replace('db.t4g.micro', 'db.t3.small').replace('db.t4g.', 'db.t3.')
  if (engine === 'sqlserver') return cls.startsWith('db.t4g.') ? 'db.m5.large' : cls.replace('db.r6g.', 'db.r6i.')
  return cls
}

/** مهلة إخفاء الرسائل يجب ألا تقل عن مهلة الدالة التي تعالجها، ويُنصح بستة أضعافها */
export function queueVisibility(m: IacModel, q: IacNode): number {
  const base = num(q.cfg.visibility, 30)
  const consumers = m.targets(q, ['lambda'])
  if (!consumers.length) return base
  const need = Math.min(43200, Math.max(...consumers.map((f) => num(f.cfg.timeout, 30))) * 6)
  return Math.max(base, need)
}

const RETENTION = [1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653]
export const logRetention = (days: number) => RETENTION.find((d) => d >= days) ?? 3653

/** معرّف سياسة التخزين المؤقت المُدارة CachingOptimized في CloudFront */
export const CF_CACHING_OPTIMIZED = '658327ea-f89d-4fab-a63d-7e88639e58f6'

/** خدمات لا يُنشأ لها مورد مباشر، مع السبب */
export const NOTE_ONLY: Record<string, string> = {
  iam: 'الأدوار والصلاحيات تُنشأ مع كل خدمة تحتاجها في هذا الملف',
  fargate: 'Fargate طريقة تشغيل تُضبط داخل ECS أو EKS وليست مورداً مستقلاً',
  directconnect: 'Direct Connect اتصال فعلي يُطلب من AWS ومزود الاتصال، ولا يُنشأ بالكامل من الكود',
  firewallmanager: 'Firewall Manager يتطلب AWS Organizations وحساب إدارة مركزي',
  quicksight: 'QuickSight يتطلب الاشتراك من لوحة التحكم أولاً',
  codepipeline: 'CodePipeline يحتاج اتصالاً بمستودع الكود (CodeStar Connection) تنشئه وتوافق عليه من لوحة التحكم',
  config: 'AWS Config يحتاج مسجّلاً وقناة توصيل وصلاحيات؛ فعّله من لوحة التحكم أو أضفه لاحقاً',
  cloudformation: 'هذا الملف نفسه هو البنية ككود، فلا حاجة لمورد إضافي',
  cdk: 'CDK طريقة أخرى لكتابة نفس البنية بلغة برمجة',
  shield: 'Shield Standard مفعّل مجاناً؛ Shield Advanced اشتراك يُفعّل من لوحة التحكم',
  users: '',
  internet: '',
}
