/**
 * تقييم تمارين مقابلات System Design.
 * التقييم الآلي مبني على فحوص التصميم ومحاكاة الضغط، والمقابِل الذكي يُستدعى من الخادم فقط إن كان مفعّلاً.
 */
import type { ArchitectureGraph, Level } from '@/types'
import type { InterviewQuestion, RubricArea } from '@/data/interviews'
import { fixContext } from './fixEvaluator'
import { steadyLoad } from './loadSimulator'
import { buildRequest } from './aiAnalyzer'
import { interviewFeedbackSchema, extractJson, type InterviewFeedback } from './interviewSchema'
import { nodeDisplayName, serviceNodes } from '@/utils/graph'

export interface RubricResult {
  id: string
  area: RubricArea
  weight: number
  title: string
  why: string
  passed: boolean
}

export interface InterviewEvaluation {
  items: RubricResult[]
  score: number
  load: { users: number; success: number; bottleneck: string | null }
  empty: boolean
}

export function evaluateInterview(q: InterviewQuestion, graph: ArchitectureGraph): InterviewEvaluation {
  const c = fixContext(graph)
  const items = q.rubric.map((r) => {
    let passed = false
    try {
      passed = r.passed(c)
    } catch {
      passed = false
    }
    return { id: r.id, area: r.area, weight: r.weight, title: r.title, why: r.why, passed }
  })
  const total = items.reduce((s, x) => s + x.weight, 0)
  const got = items.filter((x) => x.passed).reduce((s, x) => s + x.weight, 0)
  const load = steadyLoad(graph, q.peakUsers)
  const bn = load.bottleneck ? serviceNodes(graph).find((n) => n.id === load.bottleneck) : undefined
  return {
    items,
    score: c.services.length ? Math.round((100 * got) / total) : 0,
    load: { users: q.peakUsers, success: load.result.empty ? 0 : load.success, bottleneck: bn ? nodeDisplayName(bn) : null },
    empty: c.services.filter((n) => n.data.serviceId !== 'users').length === 0,
  }
}

/* ------------------------------------------------------------ المقابِل الذكي */

let statusCache: Promise<boolean> | null = null
export function interviewerAvailable(): Promise<boolean> {
  statusCache ??= fetch('/api/interview', { headers: { accept: 'application/json' } })
    .then(async (r) => (r.ok ? Boolean((await r.json()).configured) : false))
    .catch(() => false)
    .then((ok) => {
      if (!ok) statusCache = null
      return ok
    })
  return statusCache
}

export type InterviewerError = 'unavailable' | 'rate_limited' | 'failed' | 'invalid'

export async function askInterviewer(
  q: InterviewQuestion,
  graph: ArchitectureGraph,
  ev: InterviewEvaluation,
  notes: string,
  level: Level,
): Promise<{ ok: true; feedback: InterviewFeedback } | { ok: false; error: InterviewerError }> {
  const design = buildRequest(graph, level, [])
  const body = {
    question: { title: q.title, prompt: q.prompt, functional: q.functional, nonFunctional: q.nonFunctional, peakUsers: q.peakUsers },
    design: { nodes: design.nodes, edges: design.edges, zones: design.zones, notes: design.notes },
    checks: ev.items.map((x) => ({ title: x.title, passed: x.passed })),
    loadTest: ev.load,
    candidateNotes: notes.slice(0, 4000),
    level,
  }
  let res: Response
  try {
    res = await fetch('/api/interview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  } catch {
    return { ok: false, error: 'failed' }
  }
  if (res.status === 501) return { ok: false, error: 'unavailable' }
  if (res.status === 429) return { ok: false, error: 'rate_limited' }
  if (!res.ok) return { ok: false, error: res.status === 502 ? 'invalid' : 'failed' }
  try {
    const text = await res.text()
    // نتحقق من الرد مرة ثانية في الواجهة قبل عرضه
    const parsed = interviewFeedbackSchema.safeParse(extractJson(text))
    return parsed.success ? { ok: true, feedback: parsed.data } : { ok: false, error: 'invalid' }
  } catch {
    return { ok: false, error: 'invalid' }
  }
}
