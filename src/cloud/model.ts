/**
 * Cloud Intelligence domain model.
 * Pure types and Zod schemas shared by the Worker and the SPA. No I/O, no runtime-specific imports.
 */
import { z } from 'zod'

export const SCHEMA_VERSION = 1

/* ------------------------------------------------------------------ identifiers */

export const AwsAccountId = z.string().regex(/^\d{12}$/)
export const AwsRegion = z.string().regex(/^[a-z]{2}(-gov)?-[a-z]+-\d$/)
export const RoleArn = z
  .string()
  .trim()
  .regex(/^arn:aws:iam::(\d{12}):role\/[\w+=,.@/-]{1,512}$/)

export function accountIdFromRoleArn(arn: string): string | null {
  const m = /^arn:aws:iam::(\d{12}):role\//.exec(arn)
  return m ? m[1] : null
}

/* ------------------------------------------------------------------ connections */

export const PERMISSION_PROFILES = ['basic', 'security', 'cost', 'performance', 'reliability', 'workload'] as const
export type PermissionProfile = (typeof PERMISSION_PROFILES)[number]
export const PermissionProfileSchema = z.enum(PERMISSION_PROFILES)

export const CONNECTION_STATUSES = ['pending', 'active', 'error'] as const
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number]

export interface CloudConnection {
  id: string
  /** 'sandbox' is the simulated lab account; its resources never come from AWS. */
  kind: 'aws' | 'sandbox'
  label: string
  awsAccountId: string | null
  roleArn: string | null
  externalId: string
  status: ConnectionStatus
  profiles: PermissionProfile[]
  regions: string[]
  templateVersion: number
  costEnabled: boolean
  metricsEnabled: boolean
  lastValidatedAt: number | null
  lastError: string | null
  createdAt: number
  updatedAt: number
}

export const CreateConnectionInput = z.object({
  label: z.string().trim().min(1).max(80),
  profiles: z.array(PermissionProfileSchema).min(1).max(PERMISSION_PROFILES.length).default(['basic']),
})

export const ValidateConnectionInput = z.object({ roleArn: RoleArn })

export const FEEDBACK_CATEGORIES = ['bug', 'wrong_finding', 'idea', 'other'] as const
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number]
export const FeedbackInput = z.object({
  category: z.enum(FEEDBACK_CATEGORIES),
  rating: z.number().int().min(1).max(5).nullable().optional(),
  message: z.string().trim().min(3).max(2000),
  // The page the feedback was sent from, so a report about a finding or a scan can be found again.
  page: z
    .string()
    .max(200)
    .regex(/^\/cloud(\/[A-Za-z0-9._~%-]*)*$/)
    .optional(),
  connectionId: z.string().uuid().optional(),
  contactOk: z.boolean().default(false),
})

export const UpdateConnectionInput = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    regions: z.array(AwsRegion).max(40).optional(),
    costEnabled: z.boolean().optional(),
    metricsEnabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0)

/* ------------------------------------------------------------------ resources */

export type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue }
export type JsonObject = { [k: string]: JsonValue }

export interface CloudResource {
  uid: string
  accountId: string
  region: string
  service: string
  type: string
  nativeId: string
  arn: string | null
  name: string | null
  tags: Record<string, string>
  config: JsonObject
  sourceApi: string
}

export const RELATIONSHIP_KINDS = ['contains', 'attached_to', 'member_of', 'routes_to', 'targets', 'triggers', 'publishes_to', 'reads_from', 'protected_by', 'uses_key', 'logs_to', 'replicates_to', 'monitors'] as const
export type RelationshipKind = (typeof RELATIONSHIP_KINDS)[number]
export type RelationshipConfidence = 'confirmed' | 'inferred'

export interface CloudRelationship {
  from: string
  to: string
  kind: RelationshipKind
  confidence: RelationshipConfidence
  evidence: string
}

export const COLLECTION_STATUSES = ['succeeded', 'partial', 'failed', 'skipped', 'insufficient_permission'] as const
export type CollectionStatus = (typeof COLLECTION_STATUSES)[number]

export interface StageResult {
  region: string
  collector: string
  status: CollectionStatus
  itemCount: number
  errorCode: string | null
}

export const SCAN_STATUSES = ['queued', 'running', 'succeeded', 'partial', 'failed', 'cancelled'] as const
export type ScanStatus = (typeof SCAN_STATUSES)[number]
export const SCAN_PHASES = ['queued', 'planning', 'collecting', 'relationships', 'metrics', 'costs', 'analyzing', 'comparing', 'finalizing', 'done'] as const
export type ScanPhase = (typeof SCAN_PHASES)[number]

export interface CloudScan {
  id: string
  connectionId: string
  status: ScanStatus
  phase: ScanPhase
  regions: string[]
  collectorsTotal: number
  collectorsDone: number
  collectorsFailed: number
  resourceCount: number
  findingCount: number
  error: string | null
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
}

/* ------------------------------------------------------------------ findings */

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'informational'] as const
export type Severity = (typeof SEVERITIES)[number]
export const SEVERITY_WEIGHT: Record<Severity, number> = { critical: 10, high: 6, medium: 3, low: 1, informational: 0 }

export const CATEGORIES = ['security', 'cost', 'reliability', 'performance', 'operations', 'sustainability'] as const
export type Category = (typeof CATEGORIES)[number]

export const RULE_STATUSES = ['passed', 'failed', 'needs_review', 'not_applicable', 'insufficient_data', 'unsupported'] as const
export type RuleStatus = (typeof RULE_STATUSES)[number]

export type Confidence = 'high' | 'medium' | 'low'

export interface Evidence {
  /** Dotted path inside the resource config (or a metric / cost reference). */
  path: string
  /** Observed value, copied verbatim from collected data. */
  value: JsonValue
  /** Expected value or threshold, when the rule has one. */
  expected?: JsonValue
}

export interface SavingsEstimate {
  currentMonthlyUsd: number
  proposedMonthlyUsd: number
  /** Identifies the cost being targeted, to prevent double counting (for example `uid#instance-hours`). */
  costComponent: string
  methodology: string
  priceSource: string
  assumptions: string[]
}

export interface Finding {
  id: string
  connectionId: string
  ruleId: string
  ruleVersion: number
  resourceUid: string
  category: Category
  severity: Severity
  confidence: Confidence
  result: 'failed' | 'needs_review'
  state: 'open' | 'resolved'
  evidence: Evidence[]
  impact: SavingsEstimate | null
  firstDetectedAt: number
  lastDetectedAt: number
  resolvedAt: number | null
  lastScanId: string
}

/* ------------------------------------------------------------------ costs and metrics */

export interface CostDay {
  day: string
  service: string
  region: string
  unblended: number
  amortized: number
  currency: string
}

export interface MetricSummary {
  uid: string
  metric: string
  stat: string
  periodSeconds: number
  start: number
  end: number
  points: number
  average: number | null
  maximum: number | null
  p95: number | null
  /** Least-squares slope per day, in metric units. */
  trendPerDay: number | null
}

/* ------------------------------------------------------------------ helpers */

export function resourceUid(accountId: string, region: string, type: string, nativeId: string): string {
  return `${accountId}:${region}:${type}:${nativeId}`
}

/** Canonical JSON (sorted keys) used for hashing and drift comparison. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null)
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Read a dotted path such as `ingress.0.cidr` from a JSON object. */
export function getPath(obj: unknown, path: string): JsonValue | undefined {
  let cur: unknown = obj
  for (const part of path.split('.')) {
    if (cur === null || cur === undefined) return undefined
    cur = Array.isArray(cur) ? cur[Number(part)] : (cur as Record<string, unknown>)[part]
  }
  return cur as JsonValue | undefined
}
