/**
 * مقارنة نسختين من التصميم: ما الذي أُضيف وحُذف وتغيّر، وأثر ذلك على التكلفة والتقييم والتحمل.
 * النسخ من نفس التصميم تحتفظ بمعرّفات العقد، فنقارن عقدة بعقدة.
 */
import type { ArchitectureGraph, ServiceNode } from '@/types'
import { serviceById } from '@/data/awsServices'
import { estimateCost } from './costEstimator'
import { reviewWellArchitected } from './wellArchitected'
import { steadyLoad } from './loadSimulator'
import { singlePointsOfFailure } from './failureSimulator'
import { nodeDisplayName, serviceNodes } from '@/utils/graph'

export interface Metric {
  key: 'services' | 'cost' | 'wa' | 'load' | 'spof'
  a: number
  b: number
  /** أي النسختين أفضل في هذا المقياس */
  better: 'a' | 'b' | null
}

export interface VersionDiff {
  metrics: Metric[]
  added: { id: string; name: string }[]
  removed: { id: string; name: string }[]
  changed: { id: string; name: string; field: string; from: string; to: string }[]
  edgesAdded: string[]
  edgesRemoved: string[]
}

const fmtValue = (serviceId: string, key: string, v: unknown) => {
  const field = serviceById[serviceId]?.configs.find((c) => c.key === key)
  if (v === undefined) return '—'
  if (typeof v === 'boolean') return v ? 'مفعّل' : 'متوقف'
  if (field?.type === 'select') return field.options.find((o) => o.value === v)?.label ?? String(v)
  return `${v}${field?.type === 'number' && field.unit ? ` ${field.unit}` : ''}`
}

function metrics(g: ArchitectureGraph, users: number) {
  const load = steadyLoad(g, users)
  return {
    services: serviceNodes(g).filter((n) => serviceById[n.data.serviceId]?.category !== 'general').length,
    cost: estimateCost(g).total,
    wa: reviewWellArchitected(g, users).overall,
    load: load.result.empty ? 0 : Math.round(load.success * 1000) / 10,
    spof: singlePointsOfFailure(g).length,
  }
}

export function compareVersions(a: ArchitectureGraph, b: ArchitectureGraph, users = 10_000): VersionDiff {
  const ma = metrics(a, users)
  const mb = metrics(b, users)
  const higherBetter = { services: null, cost: false, wa: true, load: true, spof: false } as const
  const ms: Metric[] = (Object.keys(ma) as Metric['key'][]).map((key) => {
    const hb = higherBetter[key]
    const x = ma[key]
    const y = mb[key]
    const better = hb === null || Math.abs(x - y) < 1e-6 ? null : hb ? (y > x ? 'b' : 'a') : y < x ? 'b' : 'a'
    return { key, a: x, b: y, better }
  })

  const sa = new Map(serviceNodes(a).map((n) => [n.id, n]))
  const sb = new Map(serviceNodes(b).map((n) => [n.id, n]))
  const name = (n: ServiceNode) => nodeDisplayName(n)
  const added = [...sb.values()].filter((n) => !sa.has(n.id)).map((n) => ({ id: n.id, name: name(n) }))
  const removed = [...sa.values()].filter((n) => !sb.has(n.id)).map((n) => ({ id: n.id, name: name(n) }))
  const changed: VersionDiff['changed'] = []
  for (const [id, nb] of sb) {
    const na = sa.get(id)
    if (!na) continue
    if (na.data.serviceId !== nb.data.serviceId) {
      changed.push({ id, name: name(nb), field: 'الخدمة', from: serviceById[na.data.serviceId]?.shortName ?? na.data.serviceId, to: serviceById[nb.data.serviceId]?.shortName ?? nb.data.serviceId })
      continue
    }
    const ca = na.data.config ?? {}
    const cb = nb.data.config ?? {}
    for (const key of new Set([...Object.keys(ca), ...Object.keys(cb)])) {
      if (ca[key] === cb[key]) continue
      const field = serviceById[nb.data.serviceId]?.configs.find((c) => c.key === key)
      changed.push({ id, name: name(nb), field: field?.label ?? key, from: fmtValue(nb.data.serviceId, key, ca[key]), to: fmtValue(nb.data.serviceId, key, cb[key]) })
    }
  }
  const edgeKey = (g: ArchitectureGraph, m: Map<string, ServiceNode>) =>
    new Map(g.edges.filter((e) => m.has(e.source) && m.has(e.target)).map((e) => [`${e.source}>${e.target}`, `${name(m.get(e.source)!)} ← ${name(m.get(e.target)!)}`.replace(' ← ', ' → ')]))
  const ea = edgeKey(a, sa)
  const eb = edgeKey(b, sb)
  return {
    metrics: ms,
    added,
    removed,
    changed,
    edgesAdded: [...eb.entries()].filter(([k]) => !ea.has(k)).map(([, v]) => v),
    edgesRemoved: [...ea.entries()].filter(([k]) => !eb.has(k)).map(([, v]) => v),
  }
}
