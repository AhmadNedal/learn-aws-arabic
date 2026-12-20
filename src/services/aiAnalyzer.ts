import type { AnalysisRequest, AnalysisResult, ArchitectureGraph, GoalId, Level, ZoneNodeData } from '@/types'
import { awsServices, serviceById } from '@/data/awsServices'
import { serviceNodes, zoneMembership } from '@/utils/graph'
import { aiAnalysisSchema } from './analysisSchema'
import { analyzeWithRules } from './architectureValidator'

export type AnalysisNotice = 'not-configured' | 'failed' | 'invalid' | null

export interface AnalysisOutcome {
  result: AnalysisResult
  notice: AnalysisNotice
}

export function buildRequest(graph: ArchitectureGraph, level: Level, goals: GoalId[]): AnalysisRequest {
  const membership = zoneMembership(graph.nodes)
  return {
    nodes: serviceNodes(graph).map((n) => ({
      id: n.id,
      serviceId: n.data.serviceId,
      name: serviceById[n.data.serviceId]?.name ?? n.data.serviceId,
      label: n.data.label,
      config: n.data.config,
    })),
    edges: graph.edges.map((e) => ({ source: e.source, target: e.target, label: e.data?.label || undefined })),
    zones: graph.nodes
      .filter((n) => n.type === 'zone')
      .map((z) => ({ id: z.id, kind: (z.data as ZoneNodeData).kind, label: (z.data as ZoneNodeData).label, contains: membership.get(z.id) ?? [] })),
    notes: graph.nodes.filter((n) => n.type === 'note').map((n) => String((n.data as { text: string }).text)),
    level,
    goals,
    availableServices: awsServices.map((s) => s.id),
  }
}

/** يحذف أي إشارات غير صالحة في رد الذكاء الاصطناعي قبل عرضه */
function sanitize(result: AnalysisResult, graph: ArchitectureGraph): AnalysisResult {
  const nodeIds = new Set(graph.nodes.map((n) => n.id))
  const recommendations = result.recommendations.map((r) => {
    const temps = new Set(r.changes.filter((c) => c.type === 'addNode').map((c) => (c.type === 'addNode' ? c.tempId : '')))
    const valid = (id: string) => nodeIds.has(id) || temps.has(id)
    const changes = r.changes.filter((c) => {
      if (c.type === 'addNode') return Boolean(serviceById[c.serviceId]) && (!c.nearNodeId || valid(c.nearNodeId))
      if (c.type === 'addEdge' || c.type === 'removeEdge') return valid(c.source) && valid(c.target)
      return nodeIds.has(c.nodeId)
    })
    return { ...r, services: r.services.filter((s) => serviceById[s]), changes }
  })
  return {
    ...result,
    issues: result.issues.map((i) => ({ ...i, nodeIds: i.nodeIds.filter((id) => nodeIds.has(id)) })),
    recommendations,
    learningResources: result.learningResources.filter((l) => serviceById[l.serviceId]),
  }
}

export async function analyzeArchitecture(graph: ArchitectureGraph, level: Level, goals: GoalId[], mode: 'auto' | 'demo'): Promise<AnalysisOutcome> {
  const demo = () => analyzeWithRules(graph, level, goals)
  if (mode === 'demo') return { result: demo(), notice: null }
  if (!(await checkAiStatus())) return { result: demo(), notice: 'not-configured' }

  let response: Response
  try {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 90_000)
    response = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(buildRequest(graph, level, goals)),
      signal: controller.signal,
    })
    window.clearTimeout(timer)
  } catch {
    return { result: demo(), notice: 'failed' }
  }

  const type = response.headers.get('content-type') ?? ''
  if (response.status === 404 || response.status === 501 || !type.includes('application/json')) {
    return { result: demo(), notice: 'not-configured' }
  }
  if (!response.ok) return { result: demo(), notice: 'failed' }

  try {
    const json = await response.json()
    const parsed = aiAnalysisSchema.safeParse(json)
    if (!parsed.success) return { result: demo(), notice: 'invalid' }
    const result: AnalysisResult = { ...parsed.data, mode: 'ai', createdAt: Date.now() }
    return { result: sanitize(result, graph), notice: null }
  } catch {
    return { result: demo(), notice: 'invalid' }
  }
}

export async function checkAiStatus(): Promise<boolean> {
  try {
    const res = await fetch('/api/analyze', { method: 'GET' })
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return false
    const data = (await res.json()) as { configured?: boolean }
    return Boolean(data.configured)
  } catch {
    return false
  }
}
