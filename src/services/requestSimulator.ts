/**
 * محاكاة مسار الطلب: يرتّب الاتصالات بالترتيب الذي يمر به الطلب داخل التصميم،
 * بدءاً من المستخدمين (أو أي نقطة بداية)، مع شرح ما يحدث في كل خطوة.
 */
import type { ArchitectureGraph, ServiceNode } from '@/types'
import { serviceById } from '@/data/awsServices'
import { getRelation } from '@/data/relations'
import { nodeDisplayName, serviceNodes } from '@/utils/graph'

export interface SimStep {
  edgeId: string
  from: string
  to: string
  fromName: string
  toName: string
  /** وصف الاتصال كما كتبه المستخدم أو كما نستنتجه */
  label: string
  /** ماذا يحدث في هذه الخطوة */
  text: string
  /** دور الخدمة التي وصل إليها الطلب */
  role: string
  warning?: string
  /** الخطوة تبدأ من خدمة سابقة وليس من آخر خدمة وصلنا إليها */
  branch: boolean
}

export interface Simulation {
  startIds: string[]
  steps: SimStep[]
  /** خدمات لا يصلها الطلب من نقطة البداية */
  unreached: string[]
}

const MAX_STEPS = 60

export function startCandidates(graph: ArchitectureGraph): string[] {
  const services = serviceNodes(graph)
  const ids = new Set(services.map((n) => n.id))
  const out = (id: string) => graph.edges.some((e) => e.source === id && ids.has(e.target))
  const inc = (id: string) => graph.edges.some((e) => e.target === id && ids.has(e.source))
  const actors = services.filter((n) => serviceById[n.data.serviceId]?.traits.includes('actor') && out(n.id))
  if (actors.length) return actors.map((n) => n.id)
  const roots = services.filter((n) => !inc(n.id) && out(n.id))
  if (roots.length) return roots.map((n) => n.id)
  const any = services.find((n) => out(n.id))
  return any ? [any.id] : []
}

export function buildSimulation(graph: ArchitectureGraph, startId?: string | null): Simulation {
  const services = serviceNodes(graph)
  const byId = new Map<string, ServiceNode>(services.map((n) => [n.id, n]))
  const startIds = startId && byId.has(startId) ? [startId] : startCandidates(graph)

  // الأبناء مرتبون من الأعلى إلى الأسفل، ليتبع الشرح شكل المخطط
  const children = (id: string) =>
    graph.edges
      .filter((e) => e.source === id && byId.has(e.target))
      .sort((a, b) => (byId.get(a.target)!.position.y - byId.get(b.target)!.position.y) || (byId.get(b.target)!.position.x - byId.get(a.target)!.position.x))

  const steps: SimStep[] = []
  const visitedNodes = new Set<string>()
  const usedEdges = new Set<string>()
  let last: string | null = null

  // نتبع كل مسار حتى نهايته ثم نعود للفروع (بحث بالعمق) لأنه أقرب لرحلة الطلب الحقيقية
  const walk = (id: string) => {
    visitedNodes.add(id)
    for (const e of children(id)) {
      if (steps.length >= MAX_STEPS) return
      if (usedEdges.has(e.id)) continue
      usedEdges.add(e.id)
      const a = byId.get(e.source)!
      const b = byId.get(e.target)!
      const an = nodeDisplayName(a)
      const bn = nodeDisplayName(b)
      const rel = getRelation(a.data.serviceId, b.data.serviceId, an, bn)
      steps.push({
        edgeId: e.id,
        from: a.id,
        to: b.id,
        fromName: an,
        toName: bn,
        label: e.data?.label || (rel.known ? rel.label : ''),
        text: rel.text,
        role: serviceById[b.data.serviceId]?.role ?? '',
        warning: rel.warning,
        branch: last !== null && last !== a.id,
      })
      last = b.id
      if (!visitedNodes.has(b.id)) walk(b.id)
    }
  }
  for (const s of startIds) walk(s)

  const reached = new Set(steps.flatMap((s) => [s.from, s.to]))
  startIds.forEach((s) => reached.add(s))
  const unreached = services.filter((n) => !reached.has(n.id) && !serviceById[n.data.serviceId]?.traits.includes('actor')).map((n) => n.id)
  return { startIds, steps, unreached }
}
