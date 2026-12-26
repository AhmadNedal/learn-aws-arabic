/**
 * Browser client for /api/cloud. Only identifiers and analysis results travel here; AWS credentials never do.
 */
import type { CloudGraph, GraphDiff } from '@/cloud/architecture'
import type { CostAnomaly, CostSummary, DailyTotal } from '@/cloud/analytics'
import type { DrAssessment, WaAssessment } from '@/cloud/assessment'
import type { CategoryScore, SavingsSummary } from '@/cloud/engine'
import type { Category, CloudResource, CollectionStatus, Evidence, PermissionProfile, SavingsEstimate, Severity } from '@/cloud/model'
import type { MissionStep, SandboxActionInput, SimState } from '@/cloud/sandbox'
import { ApiError } from './accountService'

export interface SandboxView {
  connectionId: string
  state: SimState
  cost: { totalUsd: number; instancesUsd: number; volumesUsd: number; perHourUsd: number; perMonthUsd: number; simulatedHours: number }
  /** Server clock when the view was built, so the cost meter can tick in the browser without drifting. */
  now: number
  missions: {
    webServer: { done: boolean; steps: MissionStep[]; instanceId: string | null }
    cleanup: { done: boolean; steps: MissionStep[]; failing: number | null; lastScanAt: number | null }
  }
}

export interface CloudConnectionView {
  id: string
  kind: 'aws' | 'sandbox'
  label: string
  awsAccountId: string | null
  roleArn: string | null
  status: 'pending' | 'active' | 'error'
  profiles: PermissionProfile[]
  regions: string[]
  availableRegions: string[]
  templateVersion: number
  templateOutdated: boolean
  costEnabled: boolean
  metricsEnabled: boolean
  lastValidatedAt: number | null
  lastError: string | null
  createdAt: number
  updatedAt: number
  roleName: string
  externalId?: string
}

export interface ScanView {
  id: string
  connectionId: string
  status: 'queued' | 'running' | 'succeeded' | 'partial' | 'failed' | 'cancelled'
  phase: string
  cancelRequested: boolean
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

export interface StageView {
  region: string
  collector: string
  status: CollectionStatus
  itemCount: number
  errorCode: string | null
  /** The AWS API call that failed, for example CloudTrail.DescribeTrails. */
  errorOperation?: string | null
  startedAt: number
  finishedAt: number
}

export interface ScoreSummary {
  scores: Record<Category, CategoryScore>
  securityScore: number | null
  method: string
  savings: SavingsSummary
  findings: { total: number; bySeverity: Record<string, number>; byCategory: Record<string, number> }
  resources: number
  rulesEvaluated: number
}

export interface FindingView {
  id: string
  rule_id: string
  rule_version: number
  resource_uid: string
  category: Category
  severity: Severity
  confidence: 'high' | 'medium' | 'low'
  result: 'failed' | 'needs_review'
  state: 'open' | 'resolved'
  evidence: Evidence[]
  impact: SavingsEstimate | null
  first_detected_at: number
  last_detected_at: number
  resolved_at: number | null
  resource_name: string | null
  resource_type: string | null
  resource_region: string | null
  resource_native_id: string | null
}

export interface ResourceRow {
  uid: string
  type: string
  service: string
  region: string
  native_id: string
  name: string | null
  last_seen_at: number
  open_findings: number
}

export interface ChangeView {
  id: number
  scan_id: string
  uid: string
  type: string
  change_kind: 'added' | 'removed' | 'modified'
  categories: string[]
  paths: string[]
  before: unknown
  after: unknown
  at: number
}

export interface AdvisorAnswerView {
  answer: string
  references: { findingId: string }[]
  actions: { title: string; findingId?: string; priority: 'now' | 'soon' | 'later' }[]
  confidence: 'high' | 'medium' | 'low'
  outOfScope: boolean
  droppedReferences: number
}

export interface Snapshot<T> {
  data: T
  scanId: string
  createdAt: number
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, { ...init, credentials: 'same-origin', headers: { accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers } })
  const text = await res.text()
  let body: Record<string, unknown> = {}
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    throw new ApiError(res.status, 'not_json', {})
  }
  if (!res.ok) throw new ApiError(res.status, String(body.error ?? 'error'), body)
  return body as T
}

const base = (id: string) => `/api/cloud/connections/${encodeURIComponent(id)}`
const qs = (params: Record<string, string | string[] | undefined>) => {
  const u = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) for (const x of Array.isArray(v) ? v : v ? [v] : []) u.append(k, x)
  const s = u.toString()
  return s ? `?${s}` : ''
}

export type CheckState = 'pass' | 'warn' | 'fail'
export interface VerificationCheck {
  id: 'stages_complete' | 'regions_blocked' | 'platform_limits' | 'read_only' | 'throttling' | 'duration' | 'evidence'
  state: CheckState
  values: Record<string, number>
  items: string[]
}
export interface ScanVerification {
  state: CheckState
  checks: VerificationCheck[]
}

export interface PlatformMetrics {
  days: number
  generatedAt: number
  scans: {
    total: number
    byStatus: Record<string, number>
    successRate: number | null
    durationMs: { p50: number; p95: number; max: number; samples: number }
    average: { resources: number; findings: number; stages: number }
    failures: { code: string; n: number }[]
    daily: { day: string; succeeded: number; partial: number; failed: number; total: number }[]
  }
  stages: { byStatus: Record<string, number>; problems: { collector: string; status: string; code: string; operation: string; n: number }[] }
  requests: { http: number; sts: number; retries: number; throttled: number; serverErrors: number; clientErrors: number; networkErrors: number; steps: number; maxStepMs: number; maxStepHttp: number; costExplorerCalls: number }
  d1: { queries: number; rowsRead: number; rowsWritten: number }
  connections: { byStatus: Record<string, number>; users: number }
}

export type FeedbackCategory = 'bug' | 'wrong_finding' | 'idea' | 'other'
export interface FeedbackItem {
  id: string
  category: FeedbackCategory
  rating: number | null
  message: string
  page: string | null
  email: string | null
  createdAt: number
}
export interface PermissionsView {
  profiles: { profile: PermissionProfile; services: { service: string; actions: string[] }[] }[]
  denied: string[]
  deniedUnlessWorkload: string[]
  roleName: string
}

export const cloudApi = {
  status: () =>
    call<{ platformConfigured: boolean; scansAvailable: boolean; aiConfigured: boolean; roleName: string; templateVersion: number; profiles: PermissionProfile[]; supportedRegions: string[]; operator?: boolean }>('/api/cloud/status'),
  list: () => call<{ connections: CloudConnectionView[] }>('/api/cloud/connections'),
  create: (label: string, profiles: PermissionProfile[]) => call<{ connection: CloudConnectionView }>('/api/cloud/connections', { method: 'POST', body: JSON.stringify({ label, profiles }) }),
  get: (id: string) => call<{ connection: CloudConnectionView }>(base(id)),
  update: (id: string, patch: Partial<Pick<CloudConnectionView, 'label' | 'regions' | 'costEnabled' | 'metricsEnabled'>>) =>
    call<{ connection: CloudConnectionView }>(base(id), { method: 'PATCH', body: JSON.stringify(patch) }),
  remove: (id: string) => call<{ ok: boolean }>(base(id), { method: 'DELETE' }),
  templateUrl: (id: string) => `${base(id)}/template`,
  template: (id: string) => call<Record<string, unknown>>(`${base(id)}/template`),
  validate: (id: string, roleArn: string) => call<{ connection: CloudConnectionView }>(`${base(id)}/validate`, { method: 'POST', body: JSON.stringify({ roleArn }) }),
  startScan: (id: string) => call<{ scanId: string }>(`${base(id)}/scans`, { method: 'POST', body: '{}' }),
  scans: (id: string) => call<{ scans: ScanView[] }>(`${base(id)}/scans`),
  scan: (scanId: string) => call<{ scan: ScanView; stages: StageView[]; verification?: ScanVerification | null }>(`/api/cloud/scans/${encodeURIComponent(scanId)}`),
  adminMetrics: (days: number) => call<{ metrics: PlatformMetrics }>(`/api/cloud/admin/metrics?days=${days}`),
  adminFeedback: () => call<{ items: FeedbackItem[]; counts: Record<string, number>; averageRating: number | null }>('/api/cloud/admin/feedback'),
  sendFeedback: (input: { category: FeedbackCategory; rating?: number | null; message: string; page?: string; connectionId?: string; contactOk: boolean }) =>
    call<{ id: string }>('/api/cloud/feedback', { method: 'POST', body: JSON.stringify(input) }),
  permissions: () => call<PermissionsView>('/api/cloud/permissions'),
  sandbox: () => call<SandboxView>('/api/cloud/sandbox'),
  sandboxAction: (action: SandboxActionInput) => call<SandboxView>('/api/cloud/sandbox/actions', { method: 'POST', body: JSON.stringify(action) }),
  cancelScan: (scanId: string) => call<{ ok: boolean }>(`/api/cloud/scans/${encodeURIComponent(scanId)}/cancel`, { method: 'POST', body: '{}' }),
  overview: (id: string) =>
    call<{
      connection: CloudConnectionView
      lastScan: ScanView | null
      summary: ScoreSummary | null
      history: { at: number; securityScore: number | null; savings: number; findings: number }[]
      resourceCounts: Record<string, number>
      costMeta: { status: string; errorCode: string | null; lastCollectedAt: number; requestsUsed: number } | null
    }>(`${base(id)}/overview`),
  resources: (id: string, p: { type?: string; region?: string; q?: string; offset?: number; limit?: number }) =>
    call<{ resources: ResourceRow[]; total: number; facets: { type: string; region: string; n: number }[] }>(
      `${base(id)}/resources${qs({ type: p.type, region: p.region, q: p.q, offset: p.offset ? String(p.offset) : undefined, limit: p.limit ? String(p.limit) : undefined })}`,
    ),
  resource: (id: string, uid: string) =>
    call<{
      resource: CloudResource & { firstSeenAt: number; lastSeenAt: number }
      relationships: { from_uid: string; to_uid: string; kind: string; confidence: string; evidence: string }[]
      findings: (FindingView & { id: string })[]
      changes: ChangeView[]
      metrics: { metric: string; stat: string; average: number | null; maximum: number | null; p95: number | null; points: number }[]
    }>(`${base(id)}/resources/${encodeURIComponent(uid)}`),
  findings: (id: string, p: { category?: string; severity?: string; state?: string; rule?: string } = {}) => call<{ findings: FindingView[] }>(`${base(id)}/findings${qs(p)}`),
  costs: (id: string) =>
    call<{
      enabled: boolean
      meta: { status: string; errorCode: string | null; lastCollectedAt: number; requestsUsed: number; forecast: { amount: number } | null } | null
      summary: CostSummary | null
      daily: DailyTotal[]
      anomalies: CostAnomaly[]
      forecast: { monthEnd: number; method: string } | null
    }>(`${base(id)}/costs`),
  architecture: (id: string, p: { region?: string[]; service?: string[]; vpc?: string; q?: string }) =>
    call<{ graph: CloudGraph; vpcs: { id: string; name: string | null; region: string }[] }>(`${base(id)}/architecture${qs(p)}`),
  snapshots: (id: string) => call<{ snapshots: { id: string; scan_id: string; created_at: number }[] }>(`${base(id)}/architecture/snapshots`),
  compare: (id: string, baseId: string, target: string) => call<{ diff: GraphDiff }>(`${base(id)}/architecture/compare${qs({ base: baseId, target })}`),
  wa: (id: string) => call<{ wa: Snapshot<WaAssessment> | null }>(`${base(id)}/wa`),
  dr: (id: string) => call<{ dr: Snapshot<DrAssessment> | null }>(`${base(id)}/dr`),
  changes: (id: string, p: { scan?: string; kind?: string } = {}) => call<{ changes: ChangeView[] }>(`${base(id)}/changes${qs(p)}`),
  report: (id: string) => call<Record<string, unknown>>(`${base(id)}/report`),
  advisor: (id: string, question: string) => call<{ answer: AdvisorAnswerView }>(`${base(id)}/advisor`, { method: 'POST', body: JSON.stringify({ question }) }),
}
