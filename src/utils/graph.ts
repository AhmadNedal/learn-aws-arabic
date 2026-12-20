import dagre from '@dagrejs/dagre'
import { MarkerType } from '@xyflow/react'
import type {
  ArchEdge,
  ArchNode,
  ArchitectureChange,
  ArchitectureGraph,
  ArchitectureTemplate,
  ConfigValue,
  NoteNode,
  ServiceNode,
  ZoneKind,
  ZoneNode,
} from '@/types'
import { defaultConfig, serviceById } from '@/data/awsServices'
import { t } from '@/localization'
import { uid } from './id'

export const NODE_W = 216
export const NODE_H = 84

export const edgeMarker = { type: MarkerType.ArrowClosed, width: 16, height: 16, color: '#7C8CFF' }

export function createServiceNode(serviceId: string, position: { x: number; y: number }, extra?: { label?: string; config?: Record<string, ConfigValue>; id?: string }): ServiceNode {
  return {
    id: extra?.id ?? uid(serviceId),
    type: 'service',
    position,
    data: { serviceId, label: extra?.label, config: { ...defaultConfig(serviceId), ...(extra?.config ?? {}) } },
  }
}

export function createNoteNode(position: { x: number; y: number }, text: string = t.builder.noteDefault): NoteNode {
  return { id: uid('note'), type: 'note', position, data: { text }, width: 200 }
}

export function createZoneNode(kind: ZoneKind, position: { x: number; y: number }, size = { w: 460, h: 260 }, label?: string): ZoneNode {
  return {
    id: uid('zone'),
    type: 'zone',
    position,
    width: size.w,
    height: size.h,
    zIndex: -1,
    dragHandle: '.zone-handle',
    data: { kind, label: label ?? t.builder.zones[kind] },
  }
}

export function createEdge(source: string, target: string, label?: string, id?: string): ArchEdge {
  return {
    id: id ?? uid('e'),
    source,
    target,
    type: 'labeled',
    markerEnd: edgeMarker,
    data: { label: label ?? '' },
  }
}

export function templateToGraph(tpl: ArchitectureTemplate): ArchitectureGraph {
  const idMap = new Map<string, string>()
  const zones: ZoneNode[] = (tpl.zones ?? []).map((z) => ({
    ...createZoneNode(z.kind, { x: z.x, y: z.y }, { w: z.w, h: z.h }, z.label),
  }))
  const services: ServiceNode[] = tpl.nodes.map((n) => {
    const node = createServiceNode(n.serviceId, { x: n.x, y: n.y }, { label: n.label, config: n.config })
    idMap.set(n.id, node.id)
    return node
  })
  const notes: NoteNode[] = (tpl.notes ?? []).map((n) => createNoteNode({ x: n.x, y: n.y }, n.text))
  const edges = tpl.edges
    .filter((e) => idMap.has(e.source) && idMap.has(e.target))
    .map((e) => createEdge(idMap.get(e.source)!, idMap.get(e.target)!, e.label))
  return { nodes: [...zones, ...services, ...notes], edges }
}

export function cloneGraph(g: ArchitectureGraph): ArchitectureGraph {
  return structuredClone({ nodes: g.nodes, edges: g.edges })
}

/** يزيل خصائص الواجهة المؤقتة قبل الحفظ */
export function cleanGraph(g: ArchitectureGraph): ArchitectureGraph {
  return {
    nodes: g.nodes.map((n) => {
      const { selected: _s, dragging: _d, measured: _m, resizing: _r, ...rest } = n as ArchNode & { resizing?: boolean }
      return rest as ArchNode
    }),
    edges: g.edges.map((e) => {
      const { selected: _s, ...rest } = e
      return rest as ArchEdge
    }),
  }
}

export function nodeSize(n: ArchNode): { w: number; h: number } {
  return {
    w: n.measured?.width ?? n.width ?? (n.type === 'note' ? 200 : NODE_W),
    h: n.measured?.height ?? n.height ?? (n.type === 'note' ? 80 : NODE_H),
  }
}

export function bounds(nodes: ArchNode[]) {
  if (nodes.length === 0) return { x: 0, y: 0, w: 0, h: 0 }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const n of nodes) {
    const { w, h } = nodeSize(n)
    minX = Math.min(minX, n.position.x)
    minY = Math.min(minY, n.position.y)
    maxX = Math.max(maxX, n.position.x + w)
    maxY = Math.max(maxY, n.position.y + h)
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

function center(n: ArchNode) {
  const { w, h } = nodeSize(n)
  return { x: n.position.x + w / 2, y: n.position.y + h / 2 }
}

function inside(p: { x: number; y: number }, z: ArchNode) {
  const { w, h } = nodeSize(z)
  return p.x >= z.position.x && p.x <= z.position.x + w && p.y >= z.position.y && p.y <= z.position.y + h
}

/** الخدمات الموجودة داخل كل حاوية شبكية */
export function zoneMembership(nodes: ArchNode[]): Map<string, string[]> {
  const zones = nodes.filter((n) => n.type === 'zone')
  const others = nodes.filter((n) => n.type !== 'zone')
  const map = new Map<string, string[]>()
  for (const z of zones) {
    map.set(
      z.id,
      others.filter((n) => inside(center(n), z)).map((n) => n.id),
    )
  }
  return map
}

/**
 * ترتيب تلقائي بالاتجاه من اليمين إلى اليسار (RTL) باستخدام dagre.
 * بعد الترتيب تُعاد أحجام الحاويات لتحيط بالخدمات التي كانت داخلها.
 */
export function autoLayout(g: ArchitectureGraph): ArchitectureGraph {
  const membership = zoneMembership(g.nodes)
  const layoutNodes = g.nodes.filter((n) => n.type !== 'zone')
  const graph = new dagre.graphlib.Graph()
  graph.setGraph({ rankdir: 'RL', nodesep: 60, ranksep: 90, marginx: 20, marginy: 20 })
  graph.setDefaultEdgeLabel(() => ({}))
  for (const n of layoutNodes) {
    const { w, h } = nodeSize(n)
    graph.setNode(n.id, { width: w, height: h })
  }
  for (const e of g.edges) {
    if (graph.hasNode(e.source) && graph.hasNode(e.target)) graph.setEdge(e.source, e.target)
  }
  dagre.layout(graph)

  const positioned = new Map<string, { x: number; y: number }>()
  for (const n of layoutNodes) {
    const p = graph.node(n.id)
    const { w, h } = nodeSize(n)
    positioned.set(n.id, { x: Math.round(p.x - w / 2), y: Math.round(p.y - h / 2) })
  }

  let nodes: ArchNode[] = g.nodes.map((n) => (positioned.has(n.id) ? { ...n, position: positioned.get(n.id)! } : n))

  // أعد ضبط الحاويات من الأصغر إلى الأكبر حتى تحيط الحاوية الكبرى بالصغرى
  const zones = nodes
    .filter((n) => n.type === 'zone')
    .sort((a, b) => nodeSize(a).w * nodeSize(a).h - nodeSize(b).w * nodeSize(b).h)
  const zoneChildren = new Map<string, string[]>()
  for (const z of zones) {
    const members = [...(membership.get(z.id) ?? [])]
    // الحاويات الأصغر الواقعة داخل هذه الحاوية
    for (const other of zones) {
      if (other.id !== z.id && inside(center(other), z) && nodeSize(other).w * nodeSize(other).h < nodeSize(z).w * nodeSize(z).h) members.push(other.id)
    }
    zoneChildren.set(z.id, members)
  }
  for (const z of zones) {
    const memberIds = zoneChildren.get(z.id) ?? []
    const members = nodes.filter((n) => memberIds.includes(n.id))
    if (members.length === 0) continue
    const b = bounds(members)
    const pad = 36
    nodes = nodes.map((n) => (n.id === z.id ? { ...n, position: { x: b.x - pad, y: b.y - pad - 14 }, width: b.w + pad * 2, height: b.h + pad * 2 + 14 } : n))
  }
  return { nodes, edges: g.edges }
}

function overlaps(x: number, y: number, nodes: ArchNode[]) {
  return nodes.some((n) => {
    if (n.type === 'zone') return false
    const { w, h } = nodeSize(n)
    return x < n.position.x + w + 24 && x + NODE_W + 24 > n.position.x && y < n.position.y + h + 24 && y + NODE_H + 24 > n.position.y
  })
}

/** يجد مكاناً فارغاً قرب عقدة معينة أو أسفل التصميم */
export function findFreeSpot(nodes: ArchNode[], anchor?: ArchNode): { x: number; y: number } {
  if (anchor) {
    const offsets = [
      [0, 150],
      [0, -150],
      [-270, 0],
      [270, 0],
      [-270, 150],
      [270, 150],
      [-270, -150],
      [270, -150],
      [0, 300],
      [0, -300],
    ]
    for (const [dx, dy] of offsets) {
      const x = anchor.position.x + dx
      const y = anchor.position.y + dy
      if (!overlaps(x, y, nodes)) return { x, y }
    }
  }
  const b = bounds(nodes.filter((n) => n.type !== 'zone'))
  let x = b.x + b.w - NODE_W
  const y = b.y + b.h + 80
  for (let i = 0; i < 20; i++) {
    if (!overlaps(x, y, nodes)) return { x, y }
    x -= NODE_W + 40
  }
  return { x: b.x, y: y + 140 }
}

/**
 * يطبّق تغييرات مقترحة على نسخة من التصميم.
 * tempId في التغييرات يشير إلى عقدة جديدة داخل نفس التوصية.
 */
export function applyChanges(g: ArchitectureGraph, changes: ArchitectureChange[], scope = 'rec'): { graph: ArchitectureGraph; added: string[] } {
  let nodes = [...g.nodes]
  let edges = [...g.edges]
  const temp = new Map<string, string>()
  const added: string[] = []
  const resolve = (id: string) => temp.get(id) ?? temp.get(`${scope}:${id}`) ?? id

  // إذا كانت العقدة الجديدة ستُدرج بين عقدتين، ضعها في المنتصف
  const betweenOf = (tempId: string) => {
    const incoming = changes.find((c) => c.type === 'addEdge' && c.target === tempId && !changes.some((x) => x.type === 'addNode' && x.tempId === c.source))
    const outgoing = changes.find((c) => c.type === 'addEdge' && c.source === tempId && !changes.some((x) => x.type === 'addNode' && x.tempId === c.target))
    if (incoming && outgoing && incoming.type === 'addEdge' && outgoing.type === 'addEdge') {
      const a = nodes.find((n) => n.id === incoming.source)
      const b = nodes.find((n) => n.id === outgoing.target)
      if (a && b) return { a, b }
    }
    return null
  }

  for (const c of changes) {
    if (c.type === 'addNode') {
      if (!serviceById[c.serviceId]) continue
      // لا تكرر خدمة مساندة موجودة أصلاً (مثل CloudWatch)
      const existing = nodes.find((n) => n.type === 'service' && n.data.serviceId === c.serviceId && isSingleton(c.serviceId))
      if (existing) {
        temp.set(c.tempId, existing.id)
        continue
      }
      const between = betweenOf(c.tempId)
      let position: { x: number; y: number }
      if (between) {
        const mid = { x: (between.a.position.x + between.b.position.x) / 2, y: (between.a.position.y + between.b.position.y) / 2 }
        position = overlaps(mid.x, mid.y, nodes) ? findFreeSpot(nodes, between.b) : mid
      } else {
        const anchor = c.nearNodeId ? nodes.find((n) => n.id === resolve(c.nearNodeId!)) : undefined
        position = findFreeSpot(nodes, anchor)
      }
      const node = createServiceNode(c.serviceId, position, { label: c.label })
      temp.set(c.tempId, node.id)
      nodes = [...nodes, node]
      added.push(node.id)
    } else if (c.type === 'addEdge') {
      const s = resolve(c.source)
      const tg = resolve(c.target)
      if (!nodes.some((n) => n.id === s) || !nodes.some((n) => n.id === tg) || s === tg) continue
      if (edges.some((e) => e.source === s && e.target === tg)) continue
      const e = createEdge(s, tg, c.label)
      e.data = { ...e.data, highlight: true }
      edges = [...edges, e]
    } else if (c.type === 'removeEdge') {
      const s = resolve(c.source)
      const tg = resolve(c.target)
      edges = edges.filter((e) => !(e.source === s && e.target === tg))
    } else if (c.type === 'updateConfig') {
      const id = resolve(c.nodeId)
      nodes = nodes.map((n) => (n.id === id && n.type === 'service' ? { ...n, data: { ...n.data, config: { ...n.data.config, [c.key]: c.value } } } : n))
    }
  }
  return { graph: { nodes, edges }, added }
}

/** خدمات لا معنى لتكرارها داخل التصميم الواحد */
const SINGLETONS = new Set(['cloudwatch', 'cloudtrail', 'guardduty', 'securityhub', 'config', 'waf', 'shield', 'iam', 'kms', 'secretsmanager', 'cognito', 'xray', 'acm', 'route53'])
export function isSingleton(serviceId: string) {
  return SINGLETONS.has(serviceId)
}

export function serviceNodes(g: ArchitectureGraph): ServiceNode[] {
  return g.nodes.filter((n): n is ServiceNode => n.type === 'service')
}

export function nodeDisplayName(n: ServiceNode): string {
  const s = serviceById[n.data.serviceId]
  return n.data.label ? `${n.data.label} (${s?.shortName ?? n.data.serviceId})` : (s?.name ?? n.data.serviceId)
}
