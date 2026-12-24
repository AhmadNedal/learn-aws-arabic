/**
 * Rule engine, savings aggregation and scoring.
 */
import {
  CATEGORIES,
  type Category,
  type CloudRelationship,
  type CloudResource,
  type CostDay,
  type MetricSummary,
  type PermissionProfile,
  RULE_STATUSES,
  type RuleStatus,
  type SavingsEstimate,
  SEVERITY_WEIGHT,
  type Severity,
} from './model.ts'
import { ALL_RULES } from './rules/index.ts'
import type { Rule, RuleContext, RuleResult, WaPillar } from './rules/types.ts'

export const RULE_BY_ID = new Map(ALL_RULES.map((r) => [r.id, r]))
export const CATEGORIES_LIST: readonly Category[] = CATEGORIES

export interface EngineInput {
  accountId: string
  profiles: PermissionProfile[]
  regions: string[]
  resources: CloudResource[]
  relationships: CloudRelationship[]
  metrics: (MetricSummary & { uid: string })[]
  costs: CostDay[]
  metricsCollected: boolean
  costsCollected: boolean
  collectedTypes: string[]
  completeTypes?: string[]
  now?: number
}

export const ACCOUNT_TYPE = 'account'

export function accountResource(accountId: string): CloudResource {
  return {
    uid: `${accountId}:global:${ACCOUNT_TYPE}:${accountId}`,
    accountId,
    region: 'global',
    service: 'account',
    type: ACCOUNT_TYPE,
    nativeId: accountId,
    arn: null,
    name: accountId,
    tags: {},
    config: {},
    sourceApi: 'derived',
  }
}

export function buildContext(input: EngineInput): RuleContext {
  const byType = new Map<string, CloudResource[]>()
  const byUid = new Map<string, CloudResource>()
  for (const r of input.resources) {
    byUid.set(r.uid, r)
    const l = byType.get(r.type) ?? []
    l.push(r)
    byType.set(r.type, l)
  }
  const from = new Map<string, CloudRelationship[]>()
  const to = new Map<string, CloudRelationship[]>()
  for (const e of input.relationships) {
    const f = from.get(e.from)
    if (f) f.push(e)
    else from.set(e.from, [e])
    const t = to.get(e.to)
    if (t) t.push(e)
    else to.set(e.to, [e])
  }
  const metrics = new Map<string, MetricSummary>()
  for (const m of input.metrics) metrics.set(`${m.uid}|${m.metric}`, m)
  // Lazy indexes replace linear scans in cross-resource rules; each keeps the first match in byType order.
  const nativeIndex = new Map<string, Map<string, CloudResource>>()
  const fieldIndex = new Map<string, Map<unknown, CloudResource[]>>()
  const memo = new Map<string, unknown>()
  return {
    accountId: input.accountId,
    profiles: input.profiles,
    regions: input.regions,
    metricsCollected: input.metricsCollected,
    costsCollected: input.costsCollected,
    resources: input.resources,
    relationships: input.relationships,
    costs: input.costs,
    byType: (t) => byType.get(t) ?? [],
    byUid: (u) => byUid.get(u),
    byNativeId(t, id) {
      let m = nativeIndex.get(t)
      if (!m) {
        m = new Map()
        for (const r of byType.get(t) ?? []) if (!m.has(r.nativeId)) m.set(r.nativeId, r)
        nativeIndex.set(t, m)
      }
      return m.get(id)
    },
    where(t, key, value) {
      const k = `${t}\u0000${key}`
      let m = fieldIndex.get(k)
      if (!m) {
        m = new Map()
        for (const r of byType.get(t) ?? []) {
          const v = r.config[key]
          if (v === null || typeof v === 'object') continue
          const l = m.get(v)
          if (l) l.push(r)
          else m.set(v, [r])
        }
        fieldIndex.set(k, m)
      }
      return value === null || typeof value === 'object' ? (byType.get(t) ?? []).filter((r) => r.config[key] === value) : (m.get(value) ?? [])
    },
    memo<T>(key: string, build: () => T): T {
      if (!memo.has(key)) memo.set(key, build())
      return memo.get(key) as T
    },
    edgesFrom: (u, kind) => (from.get(u) ?? []).filter((e) => !kind || e.kind === kind),
    edgesTo: (u, kind) => (to.get(u) ?? []).filter((e) => !kind || e.kind === kind),
    metric: (u, m) => metrics.get(`${u}|${m}`),
    collectedTypes: new Set(input.collectedTypes),
    completeTypes: new Set(input.completeTypes ?? input.collectedTypes),
    now: input.now ?? Date.now(),
  }
}

export function precondition(rule: Rule, ctx: RuleContext): RuleStatus | null {
  for (const req of rule.requires ?? []) {
    if (req === 'metrics' && !ctx.metricsCollected) return 'insufficient_data'
    if (req === 'costs' && !ctx.costsCollected) return 'insufficient_data'
    if (req !== 'metrics' && req !== 'costs' && !ctx.profiles.includes(req)) return 'unsupported'
  }
  return null
}

export interface RuleStat {
  ruleId: string
  counts: Record<RuleStatus, number>
}

export interface EngineOutput {
  results: RuleResult[]
  stats: RuleStat[]
}

/** Evaluates one rule on one resource, exactly as the engine does (precondition first, a throwing rule is insufficient_data). */
export function evaluateOne(rule: Rule, r: CloudResource, ctx: RuleContext, pre: RuleStatus | null = precondition(rule, ctx)): RuleResult {
  let outcome
  if (pre) outcome = { status: pre }
  else {
    try {
      outcome = rule.evaluate(r, ctx)
    } catch {
      outcome = { status: 'insufficient_data' as RuleStatus }
    }
  }
  return {
    ruleId: rule.id,
    ruleVersion: rule.version,
    resourceUid: r.uid,
    status: outcome.status,
    category: rule.category,
    severity: rule.severity,
    confidence: ('confidence' in outcome && outcome.confidence) || rule.confidence,
    evidence: ('evidence' in outcome && outcome.evidence) || [],
    impact: ('impact' in outcome && outcome.impact) || null,
  }
}

/** Whether a rule produces a result for this resource (its type is a target), the condition for a result to exist. */
export function ruleTargets(rule: Rule, r: CloudResource) {
  return rule.resourceTypes.includes(r.type)
}

/**
 * Streaming evaluation: yields every result one at a time, in rule order then target order, and fills `stats`.
 * Callers that only aggregate never hold the full result list (rules x resources) in memory.
 */
export function* iterateRules(ctx: RuleContext, stats: RuleStat[], rules: Rule[] = ALL_RULES): Generator<RuleResult> {
  const account = accountResource(ctx.accountId)
  for (const rule of rules) {
    const counts = Object.fromEntries(RULE_STATUSES.map((s) => [s, 0])) as Record<RuleStatus, number>
    const targets = rule.resourceTypes.flatMap((t) => (t === ACCOUNT_TYPE ? [account] : ctx.byType(t)))
    const pre = precondition(rule, ctx)
    for (const r of targets) {
      const result = evaluateOne(rule, r, ctx, pre)
      counts[result.status]++
      yield result
    }
    // A rule with a missing profile is reported once, even when no resource of its type was collected.
    if (pre === 'unsupported' && !targets.length) counts.unsupported++
    stats.push({ ruleId: rule.id, counts })
  }
}

export function runRules(input: EngineInput, rules: Rule[] = ALL_RULES): EngineOutput {
  const stats: RuleStat[] = []
  const results = [...iterateRules(buildContext(input), stats, rules)]
  return { results, stats }
}

export const isFinding = (r: Pick<RuleResult, 'status'>) => r.status === 'failed' || r.status === 'needs_review'

/* ------------------------------------------------------------------ savings */

export interface SavingsSummary {
  /** High- and medium-confidence savings, the headline figure. */
  monthlyUsd: number
  annualUsd: number
  /** Additional low-confidence savings (upper bounds, opportunities that need validation). Never added to the headline. */
  potentialMonthlyUsd: number
  opportunities: number
  byCategory: Partial<Record<Category, number>>
  byService: Record<string, number>
  /** Estimates dropped because another rule targets the same cost component with a larger saving. */
  overlapping: number
  cappedBySpend: boolean
}

/**
 * Sums savings without double counting: per cost component only the largest saving counts.
 * Low-confidence estimates are reported separately as potential savings.
 * When actual monthly spend per service is known, the service total is capped at that spend.
 */
type SavingsInput = { impact: SavingsEstimate | null; category: Category; resourceUid: string; confidence?: 'high' | 'medium' | 'low' }

/** Incremental form of aggregateSavings: memory grows with distinct cost components, not with findings. */
export class SavingsAccumulator {
  private best = new Map<string, { saving: number; category: Category; service: string; low: boolean }>()
  private overlapping = 0
  add(f: SavingsInput) {
    if (!f.impact) return
    const saving = Math.max(0, f.impact.currentMonthlyUsd - f.impact.proposedMonthlyUsd)
    if (saving <= 0) return
    const service = f.resourceUid.split(':')[2]?.split('.')[0] ?? 'other'
    const low = f.confidence === 'low'
    const prev = this.best.get(f.impact.costComponent)
    if (prev) this.overlapping++
    // A confident estimate always wins over a low-confidence one for the same component.
    if (!prev || (prev.low && !low) || (prev.low === low && saving > prev.saving)) this.best.set(f.impact.costComponent, { saving, category: f.category, service, low })
  }
  result(monthlySpendByService?: Record<string, number>): SavingsSummary {
    return summarizeSavings(this.best, this.overlapping, monthlySpendByService)
  }
}

export function aggregateSavings(findings: SavingsInput[], monthlySpendByService?: Record<string, number>): SavingsSummary {
  const acc = new SavingsAccumulator()
  for (const f of findings) acc.add(f)
  return acc.result(monthlySpendByService)
}

function summarizeSavings(best: Map<string, { saving: number; category: Category; service: string; low: boolean }>, overlapping: number, monthlySpendByService?: Record<string, number>): SavingsSummary {
  const byCategory: Partial<Record<Category, number>> = {}
  const byService: Record<string, number> = {}
  let potential = 0
  for (const v of best.values()) {
    if (v.low) {
      potential += v.saving
      continue
    }
    byCategory[v.category] = (byCategory[v.category] ?? 0) + v.saving
    byService[v.service] = (byService[v.service] ?? 0) + v.saving
  }
  let capped = false
  if (monthlySpendByService) {
    for (const [svc, amount] of Object.entries(byService)) {
      const spend = monthlySpendByService[svc]
      if (spend !== undefined && amount > spend) {
        byService[svc] = spend
        capped = true
      }
    }
  }
  const r = (n: number) => Math.round(n * 100) / 100
  const monthly = Object.values(byService).reduce((a, b) => a + b, 0)
  for (const k of Object.keys(byService)) byService[k] = r(byService[k])
  for (const k of Object.keys(byCategory) as Category[]) byCategory[k] = r(byCategory[k]!)
  return { monthlyUsd: r(monthly), annualUsd: r(monthly * 12), potentialMonthlyUsd: r(potential), opportunities: best.size, byCategory, byService, overlapping, cappedBySpend: capped }
}

/* ------------------------------------------------------------------ scores */

export interface CategoryScore {
  score: number | null
  evaluated: number
  passed: number
  failed: number
  needsReview: number
  insufficientData: number
  unsupported: number
  bySeverity: Record<Severity, number>
}

export const SCORE_METHOD =
  'Each check (rule) contributes its severity weight once: score = 100 x (1 - sum(weight x failure ratio) / sum(weight)), where the failure ratio of a check is (failed + half of needs-review resources) / evaluated resources. Weights: critical 10, high 6, medium 3, low 1, informational 0. A check with many resources therefore cannot outweigh the others. Checks without data or permission are excluded and reported separately.'

type ScoreInput = Pick<RuleResult, 'ruleId' | 'status' | 'severity'>

/** Incremental form of scoreResults: memory grows with the number of rules, not with results. */
export class ScoreAccumulator {
  private s: CategoryScore = { score: null, evaluated: 0, passed: 0, failed: 0, needsReview: 0, insufficientData: 0, unsupported: 0, bySeverity: { critical: 0, high: 0, medium: 0, low: 0, informational: 0 } }
  private perRule = new Map<string, { weight: number; evaluated: number; lost: number }>()
  add(r: ScoreInput) {
    const s = this.s
    if (r.status === 'insufficient_data') s.insufficientData++
    else if (r.status === 'unsupported') s.unsupported++
    else if (r.status === 'not_applicable') return
    else {
      s.evaluated++
      const e = this.perRule.get(r.ruleId) ?? { weight: SEVERITY_WEIGHT[r.severity], evaluated: 0, lost: 0 }
      e.evaluated++
      if (r.status === 'passed') s.passed++
      if (r.status === 'failed') {
        s.failed++
        e.lost += 1
        s.bySeverity[r.severity]++
      }
      if (r.status === 'needs_review') {
        s.needsReview++
        e.lost += 0.5
        s.bySeverity[r.severity]++
      }
      this.perRule.set(r.ruleId, e)
    }
  }
  result(): CategoryScore {
    let total = 0
    let lost = 0
    for (const e of this.perRule.values()) {
      total += e.weight
      lost += e.weight * (e.lost / e.evaluated)
    }
    return { ...this.s, bySeverity: { ...this.s.bySeverity }, score: total > 0 ? Math.round(100 * (1 - lost / total)) : null }
  }
}

export function scoreResults(results: ScoreInput[], filter: (r: ScoreInput) => boolean = () => true): CategoryScore {
  const acc = new ScoreAccumulator()
  for (const r of results) if (filter(r)) acc.add(r)
  return acc.result()
}

export function categoryScores(results: (ScoreInput & Pick<RuleResult, 'category'>)[]): Record<Category, CategoryScore> {
  return Object.fromEntries(CATEGORIES.map((c) => [c, scoreResults(results.filter((r) => r.category === c))])) as Record<Category, CategoryScore>
}

export function grade(score: number | null): 'A' | 'B' | 'C' | 'D' | 'F' | null {
  if (score === null) return null
  return score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'F'
}

export const PILLARS: WaPillar[] = ['operational', 'security', 'reliability', 'performance', 'cost', 'sustainability']

const PILLAR_OF = new Map(ALL_RULES.map((r) => [r.id, r.pillar]))

export function pillarOf(ruleId: string): WaPillar {
  return PILLAR_OF.get(ruleId) ?? 'operational'
}

/** Rules that produced at least one real verdict (passed, failed or needs review). */
export function rulesEvaluated(results: Pick<RuleResult, 'ruleId' | 'status'>[]): number {
  return new Set(results.filter((r) => r.status === 'passed' || r.status === 'failed' || r.status === 'needs_review').map((r) => r.ruleId)).size
}
