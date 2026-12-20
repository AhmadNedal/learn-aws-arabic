/**
 * تقييم تحديات «صلّح التصميم»: كل مشكلة مخفية لها شرط يتحقق عندما تُصلَّح،
 * وللتحدي شروط أساسية تمنع الحل بحذف الأجزاء المهمة من التصميم.
 */
import type { ArchitectureGraph, ConfigValue, Difficulty, GoalId, ServiceNode, TemplateNodeSpec, TemplateZoneSpec } from '@/types'
import { serviceById } from '@/data/awsServices'
import { serviceNodes, templateToGraph, zoneMembership } from '@/utils/graph'
import { steadyLoad } from './loadSimulator'

export type FixPillar = 'security' | 'reliability' | 'performance' | 'cost' | 'operations'

export interface FixContext {
  graph: ArchitectureGraph
  services: ServiceNode[]
  /** الخدمات من هذه الأنواع */
  of: (...ids: string[]) => ServiceNode[]
  has: (...ids: string[]) => boolean
  cfg: (n: ServiceNode, key: string) => ConfigValue | undefined
  /** هل يوجد سهم مباشر من أي خدمة في from إلى أي خدمة في to؟ */
  edge: (from: string | string[], to: string | string[]) => boolean
  /** سهم بأي اتجاه بين النوعين */
  linked: (a: string | string[], b: string | string[]) => boolean
  /** هل توجد خدمة من هذا النوع مرتبطة بأي سهم؟ */
  touches: (...ids: string[]) => boolean
  /** هل يصل مسار (باتجاه الأسهم) من from إلى to؟ */
  reaches: (from: string | string[], to: string | string[]) => boolean
  /** هل يتصل المستخدمون أو الإنترنت مباشرة بهذه الخدمات؟ */
  publicDirect: (...ids: string[]) => boolean
  /** الحاويات الشبكية التي تقع فيها الخدمة */
  zonesOf: (n: ServiceNode) => string[]
  /** نسبة الطلبات الناجحة بحمل ثابت لهذا العدد من المستخدمين */
  load: (users: number) => number
}

export interface FixProblem {
  id: string
  pillar: FixPillar
  /** يظهر بعد حل المشكلة أو كشفها */
  title: string
  hint: string
  explanation: string
  /** الخدمات التي تُعلَّم على المخطط عند كشف المشكلة */
  services: string[]
  fixed: (c: FixContext) => boolean
}

export interface FixChallenge {
  id: string
  title: string
  scenario: string
  difficulty: Difficulty
  minutes: number
  tags: GoalId[]
  design: {
    nodes: TemplateNodeSpec[]
    zones?: TemplateZoneSpec[]
    edges: { source: string; target: string; label?: string }[]
    notes?: { id: string; text: string; x: number; y: number }[]
  }
  problems: FixProblem[]
  /** ما يجب أن يبقى في التصميم حتى يُقبل الحل */
  keep: { label: string; test: (c: FixContext) => boolean }[]
}

export const COMPUTE = ['ec2', 'ecs', 'eks', 'fargate', 'lambda', 'beanstalk', 'lightsail']
export const DATABASES = ['rds', 'aurora', 'dynamodb', 'documentdb']
const ACTORS = ['users', 'internet']

const arr = (x: string | string[]) => (Array.isArray(x) ? x : [x])

export function fixContext(graph: ArchitectureGraph): FixContext {
  const services = serviceNodes(graph)
  const byId = new Map(services.map((n) => [n.id, n]))
  const sid = (id: string) => byId.get(id)?.data.serviceId ?? ''
  const zones = graph.nodes.filter((n) => n.type === 'zone')
  const membership = zoneMembership(graph.nodes)
  const loadCache = new Map<number, number>()
  const out = new Map<string, string[]>()
  for (const e of graph.edges) if (byId.has(e.source) && byId.has(e.target)) out.set(e.source, [...(out.get(e.source) ?? []), e.target])

  const c: FixContext = {
    graph,
    services,
    of: (...ids) => services.filter((n) => ids.includes(n.data.serviceId)),
    has: (...ids) => services.some((n) => ids.includes(n.data.serviceId)),
    cfg: (n, key) => n.data.config?.[key],
    edge: (from, to) => graph.edges.some((e) => arr(from).includes(sid(e.source)) && arr(to).includes(sid(e.target))),
    linked: (a, b) => c.edge(a, b) || c.edge(b, a),
    touches: (...ids) => graph.edges.some((e) => ids.includes(sid(e.source)) || ids.includes(sid(e.target))),
    reaches: (from, to) => {
      const targets = arr(to)
      const seen = new Set<string>()
      const stack = services.filter((n) => arr(from).includes(n.data.serviceId)).map((n) => n.id)
      while (stack.length) {
        const id = stack.pop()!
        for (const next of out.get(id) ?? []) {
          if (seen.has(next)) continue
          if (targets.includes(sid(next))) return true
          seen.add(next)
          stack.push(next)
        }
      }
      return false
    },
    publicDirect: (...ids) => c.edge(ACTORS, ids),
    zonesOf: (n) => zones.filter((z) => membership.get(z.id)?.includes(n.id)).map((z) => (z.type === 'zone' ? z.data.kind : '')),
    load: (users) => {
      if (!loadCache.has(users)) loadCache.set(users, steadyLoad(graph, users).success)
      return loadCache.get(users)!
    },
  }
  return c
}

export interface FixEvaluation {
  results: { id: string; solved: boolean }[]
  solved: number
  total: number
  broken: string[]
  score: number
  passed: boolean
}

/** الحل مقبول إذا أصلح 80% من المشاكل على الأقل دون حذف الأجزاء الأساسية */
export function evaluateFix(ch: FixChallenge, graph: ArchitectureGraph, hintsUsed = 0): FixEvaluation {
  const c = fixContext(graph)
  const safe = (f: (c: FixContext) => boolean) => {
    try {
      return f(c)
    } catch {
      return false
    }
  }
  const results = ch.problems.map((p) => ({ id: p.id, solved: safe(p.fixed) }))
  const solved = results.filter((r) => r.solved).length
  const broken = ch.keep.filter((k) => !safe(k.test)).map((k) => k.label)
  const raw = Math.round((100 * solved) / ch.problems.length)
  const score = Math.max(0, broken.length ? Math.min(raw, 40) - hintsUsed * 5 : raw - hintsUsed * 5)
  return { results, solved, total: ch.problems.length, broken, score, passed: !broken.length && solved / ch.problems.length >= 0.8 }
}

/** هل كل الخدمات المستخدمة في التحدي معروفة؟ (للفحص أثناء التطوير) */
export function unknownServices(ch: FixChallenge): string[] {
  return [...ch.design.nodes.map((n) => n.serviceId), ...ch.problems.flatMap((p) => p.services)].filter((s) => !serviceById[s])
}

/** التصميم المعطوب الذي يبدأ منه التحدي */
export function fixChallengeGraph(ch: FixChallenge): ArchitectureGraph {
  return templateToGraph({ ...ch.design, id: ch.id, name: ch.title, description: ch.scenario, difficulty: ch.difficulty, goals: [], tags: ch.tags })
}

/** المجالات التي تغطيها مشاكل التحدي، بدون تكرار */
export const fixPillars = (ch: FixChallenge): FixPillar[] => [...new Set(ch.problems.map((p) => p.pillar))]
