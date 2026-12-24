/**
 * Rule engine contracts. Rules are pure functions over normalized inventory, metric summaries and cost data.
 * A rule never calls AWS and never invents values: every finding carries evidence copied from collected data.
 */
import type { Category, CloudRelationship, CloudResource, Confidence, CostDay, Evidence, JsonValue, MetricSummary, PermissionProfile, RuleStatus, SavingsEstimate, Severity } from '../model.ts'

export type WaPillar = 'operational' | 'security' | 'reliability' | 'performance' | 'cost' | 'sustainability'

export interface RuleContext {
  accountId: string
  profiles: PermissionProfile[]
  regions: string[]
  metricsCollected: boolean
  costsCollected: boolean
  resources: CloudResource[]
  relationships: CloudRelationship[]
  costs: CostDay[]
  byType(type: string): CloudResource[]
  byUid(uid: string): CloudResource | undefined
  /** First resource of a type with this native ID (indexed lazily; same result as byType(type).find(...)). */
  byNativeId(type: string, nativeId: string): CloudResource | undefined
  /** Resources of a type whose config[key] strictly equals value, in byType order (indexed lazily). */
  where(type: string, key: string, value: JsonValue): CloudResource[]
  /** Caches a value derived from the whole context, such as a set built from one resource type. */
  memo<T>(key: string, build: () => T): T
  edgesFrom(uid: string, kind?: string): CloudRelationship[]
  edgesTo(uid: string, kind?: string): CloudRelationship[]
  metric(uid: string, metric: string): MetricSummary | undefined
  /** Types collected in this scan (collector succeeded or partial at least once). */
  collectedTypes: Set<string>
  /** Types collected completely (no failed or truncated stage). Rules that conclude from the absence of something must check this. */
  completeTypes: Set<string>
  now: number
}

export interface RuleOutcome {
  status: RuleStatus
  evidence?: Evidence[]
  impact?: SavingsEstimate | null
  /** Overrides the rule's default confidence for this resource. */
  confidence?: Confidence
}

export interface Rule {
  id: string
  version: number
  category: Category
  severity: Severity
  confidence: Confidence
  pillar: WaPillar
  /** Resource types evaluated; the special type `account` evaluates once per account. */
  resourceTypes: string[]
  /** Data the rule needs. Missing data yields insufficient_data rather than a guess. */
  requires?: ('metrics' | 'costs' | PermissionProfile)[]
  docs: string
  evaluate(resource: CloudResource, ctx: RuleContext): RuleOutcome
}

export interface RuleResult {
  ruleId: string
  ruleVersion: number
  resourceUid: string
  status: RuleStatus
  category: Category
  severity: Severity
  confidence: Confidence
  evidence: Evidence[]
  impact: SavingsEstimate | null
}

/* ------------------------------------------------------------------ helpers for rule authors */

export const pass = (): RuleOutcome => ({ status: 'passed' })
export const na = (): RuleOutcome => ({ status: 'not_applicable' })
export const noData = (evidence: Evidence[] = []): RuleOutcome => ({ status: 'insufficient_data', evidence })
export const fail = (evidence: Evidence[], impact: SavingsEstimate | null = null, confidence?: Confidence): RuleOutcome => ({ status: 'failed', evidence, impact, confidence })
export const review = (evidence: Evidence[], impact: SavingsEstimate | null = null, confidence?: Confidence): RuleOutcome => ({ status: 'needs_review', evidence, impact, confidence })

export const ev = (path: string, value: JsonValue | undefined, expected?: JsonValue): Evidence => (expected === undefined ? { path, value: value ?? null } : { path, value: value ?? null, expected })

export const cfg = (r: CloudResource, key: string): JsonValue | undefined => r.config[key]
export const str = (r: CloudResource, key: string): string | null => (typeof r.config[key] === 'string' ? (r.config[key] as string) : null)
export const num = (r: CloudResource, key: string): number | null => (typeof r.config[key] === 'number' ? (r.config[key] as number) : null)
export const bool = (r: CloudResource, key: string): boolean => r.config[key] === true
export const list = (r: CloudResource, key: string): JsonValue[] => (Array.isArray(r.config[key]) ? (r.config[key] as JsonValue[]) : [])

export const daysSince = (isoDate: JsonValue | undefined, now: number): number | null => {
  if (typeof isoDate !== 'string') return null
  const t = Date.parse(isoDate)
  return Number.isNaN(t) ? null : Math.floor((now - t) / 86_400_000)
}

/** Builds a savings estimate rounded to cents. */
export function savings(p: { current: number; proposed: number; component: string; methodology: string; priceSource: string; assumptions?: string[] }): SavingsEstimate {
  const r = (n: number) => Math.round(n * 100) / 100
  return { currentMonthlyUsd: r(p.current), proposedMonthlyUsd: r(Math.max(0, p.proposed)), costComponent: p.component, methodology: p.methodology, priceSource: p.priceSource, assumptions: p.assumptions ?? [] }
}

export const isProdLike = (r: CloudResource) => Object.entries(r.tags).some(([k, v]) => /^(env|environment|stage)$/i.test(k) && /^(prod|production|live)$/i.test(v))
