/**
 * Pilot verification and platform monitoring.
 *
 * verifyScan: checks one finished scan against the pilot acceptance criteria (complete stages, no platform limits,
 * read-only AWS calls only, evidence on every finding). It runs on the scan owner's data only.
 *
 * platformMetrics: aggregate health of all scans for the operator (success rate, durations, failure reasons, request
 * volume). It returns counts only: no user, connection, scan or AWS account identifiers.
 */
import type { User } from '../auth.ts'
import type { D1Database } from '../db.ts'
import type { CloudEnv } from './core.ts'

/** AWS operations Sahaba may call. Anything else in the request accounting fails the read-only check. */
const READ_ONLY_OPERATION = /^[A-Za-z0-9]+\.(Describe|List|Get|Lookup)[A-Za-z0-9]*$/
const PLATFORM_OPERATIONS = new Set(['STS.AssumeRole'])
/** Stage error codes caused by platform limits rather than by the customer's account. */
const PLATFORM_LIMIT_CODES = ['subrequest_limit', 'request_budget', 'timeout', 'stage_error']
/** A scan longer than this is reported as slow. */
export const SLOW_SCAN_MS = 10 * 60_000

export type CheckState = 'pass' | 'warn' | 'fail'
export interface VerificationCheck {
  id: 'stages_complete' | 'regions_blocked' | 'platform_limits' | 'read_only' | 'throttling' | 'duration' | 'evidence'
  state: CheckState
  /** Numbers that explain the result (counts, milliseconds). */
  values: Record<string, number>
  /** Names that explain a failure: collector ids with their region, or AWS operation names. Capped. */
  items: string[]
}

export interface ScanVerification {
  state: CheckState
  checks: VerificationCheck[]
}

interface ScanLike {
  id: string
  connection_id: string
  status: string
  started_at: number | null
  finished_at: number | null
}

const worst = (states: CheckState[]): CheckState => (states.includes('fail') ? 'fail' : states.includes('warn') ? 'warn' : 'pass')

export async function verifyScan(db: D1Database, scan: ScanLike): Promise<ScanVerification | null> {
  if (scan.status === 'queued' || scan.status === 'running') return null
  // Lab scans make no AWS requests, so the read-only and request checks have nothing to verify.
  const kind = await db.prepare('SELECT kind FROM cloud_connections WHERE id = ?').bind(scan.connection_id).first<{ kind: string }>()
  if (kind?.kind === 'sandbox') return null
  const stages = await db
    .prepare('SELECT region, collector, status, error_code FROM cloud_scan_stages WHERE scan_id = ?')
    .bind(scan.id)
    .all<{ region: string; collector: string; status: string; error_code: string | null }>()
  const rows = stages.results
  const bad = rows.filter((r) => r.status !== 'succeeded' && r.status !== 'skipped')
  const limited = rows.filter((r) => r.error_code && PLATFORM_LIMIT_CODES.includes(r.error_code))
  // A region where every stage was refused is blocked for this account as a whole (typically an organization SCP that
  // denies regions, or a condition on aws:RequestedRegion), not missing one permission.
  const byRegion = new Map<string, { total: number; denied: number }>()
  for (const r of rows) {
    if (r.region === 'global') continue
    const v = byRegion.get(r.region) ?? { total: 0, denied: 0 }
    v.total++
    if (r.status === 'insufficient_permission') v.denied++
    byRegion.set(r.region, v)
  }
  const blocked = [...byRegion].filter(([, v]) => v.total >= 3 && v.denied === v.total).map(([region]) => region)

  const steps = await db
    .prepare('SELECT operation_counts, throttled, retries FROM cloud_step_metrics WHERE scan_id = ?')
    .bind(scan.id)
    .all<{ operation_counts: string; throttled: number; retries: number }>()
  const ops = new Map<string, number>()
  let throttled = 0
  let retries = 0
  for (const s of steps.results) {
    throttled += s.throttled ?? 0
    retries += s.retries ?? 0
    let counts: Record<string, unknown> = {}
    try {
      counts = JSON.parse(s.operation_counts || '{}') as Record<string, unknown>
    } catch {
      counts = {}
    }
    for (const [op, n] of Object.entries(counts)) ops.set(op, (ops.get(op) ?? 0) + (typeof n === 'number' ? n : 0))
  }
  const writes = [...ops.keys()].filter((op) => !READ_ONLY_OPERATION.test(op) && !PLATFORM_OPERATIONS.has(op))
  const total = [...ops.values()].reduce((a, b) => a + b, 0)

  const ev = await db
    .prepare("SELECT COUNT(*) AS open, SUM(CASE WHEN evidence IS NULL OR evidence IN ('', '[]', '{}') THEN 1 ELSE 0 END) AS missing FROM cloud_findings WHERE connection_id = ? AND state = 'open'")
    .bind(scan.connection_id)
    .first<{ open: number; missing: number | null }>()
  const duration = scan.started_at && scan.finished_at ? scan.finished_at - scan.started_at : 0
  const label = (r: { region: string; collector: string }) => `${r.collector}@${r.region}`

  const checks: VerificationCheck[] = [
    { id: 'stages_complete', state: rows.length && !bad.length ? 'pass' : 'fail', values: { total: rows.length, incomplete: bad.length }, items: bad.slice(0, 12).map(label) },
    { id: 'regions_blocked', state: blocked.length ? 'warn' : 'pass', values: { regions: blocked.length }, items: blocked.slice(0, 12) },
    { id: 'platform_limits', state: limited.length ? 'fail' : 'pass', values: { stages: limited.length }, items: limited.slice(0, 12).map(label) },
    // No recorded calls means the accounting is missing, which cannot prove anything.
    { id: 'read_only', state: writes.length ? 'fail' : total ? 'pass' : 'warn', values: { operations: ops.size, requests: total, nonRead: writes.length }, items: writes.slice(0, 12) },
    { id: 'throttling', state: throttled ? 'warn' : 'pass', values: { throttled, retries }, items: [] },
    { id: 'duration', state: duration > SLOW_SCAN_MS ? 'warn' : 'pass', values: { ms: duration }, items: [] },
    { id: 'evidence', state: ev?.missing ? 'fail' : 'pass', values: { open: ev?.open ?? 0, missing: ev?.missing ?? 0 }, items: [] },
  ]
  return { state: worst(checks.map((c) => c.state)), checks }
}

/** The operator is configured by e-mail in SAHABA_ADMIN_EMAILS (comma separated). Nobody is an operator by default. */
export function isOperator(env: CloudEnv, user: User): boolean {
  const list = (env.SAHABA_ADMIN_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
  return list.length > 0 && list.includes(user.email.trim().toLowerCase())
}

function percentile(sorted: number[], p: number) {
  if (!sorted.length) return 0
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))]
}

/** Lab scans read a simulated account; they are kept out of the pilot metrics. */
const REAL_SCANS = "connection_id NOT IN (SELECT id FROM cloud_connections WHERE kind = 'sandbox')"

export async function platformMetrics(db: D1Database, days: number, now = Date.now()) {
  const since = now - days * 864e5
  const [byStatus, durations, averages, scanErrors, stageStatus, stageProblems, requests, connections, daily, costCalls, users] = await db.batch([
    db.prepare(`SELECT status, COUNT(*) AS n FROM cloud_scans WHERE created_at >= ? AND ${REAL_SCANS} GROUP BY status`).bind(since),
    db
      .prepare(`SELECT finished_at - started_at AS ms FROM cloud_scans WHERE created_at >= ? AND ${REAL_SCANS} AND status IN ('succeeded', 'partial') AND started_at IS NOT NULL AND finished_at IS NOT NULL ORDER BY ms LIMIT 5000`)
      .bind(since),
    db
      .prepare(`SELECT AVG(resource_count) AS resources, AVG(finding_count) AS findings, AVG(collectors_total) AS stages FROM cloud_scans WHERE created_at >= ? AND ${REAL_SCANS} AND status IN ('succeeded', 'partial')`)
      .bind(since),
    db.prepare(`SELECT COALESCE(error, 'unknown') AS code, COUNT(*) AS n FROM cloud_scans WHERE created_at >= ? AND ${REAL_SCANS} AND status = 'failed' GROUP BY code ORDER BY n DESC LIMIT 10`).bind(since),
    db.prepare(`SELECT st.status AS status, COUNT(*) AS n FROM cloud_scan_stages st JOIN cloud_scans s ON s.id = st.scan_id WHERE s.created_at >= ? AND s.${REAL_SCANS} GROUP BY st.status`).bind(since),
    db
      .prepare(
        `SELECT st.collector AS collector, st.status AS status, COALESCE(st.error_code, '') AS code, COALESCE(st.error_operation, '') AS operation, COUNT(*) AS n
         FROM cloud_scan_stages st JOIN cloud_scans s ON s.id = st.scan_id
         WHERE s.created_at >= ? AND s.${REAL_SCANS} AND st.status NOT IN ('succeeded', 'skipped')
         GROUP BY st.collector, st.status, code, operation ORDER BY n DESC LIMIT 15`,
      )
      .bind(since),
    db
      .prepare(
        `SELECT SUM(m.total_http_attempts) AS http, SUM(m.total_sts_attempts) AS sts, SUM(m.retries) AS retries, SUM(m.throttled) AS throttled, SUM(m.server_errors) AS server_errors,
           SUM(m.client_errors) AS client_errors, SUM(m.network_errors) AS network_errors, SUM(m.rows_read) AS rows_read, SUM(m.rows_written) AS rows_written, SUM(m.d1_queries) AS d1_queries,
           MAX(m.duration_ms) AS max_step_ms, MAX(m.total_http_attempts) AS max_step_http, COUNT(*) AS steps
         FROM cloud_step_metrics m JOIN cloud_scans s ON s.id = m.scan_id WHERE s.created_at >= ? AND s.${REAL_SCANS}`,
      )
      .bind(since),
    db.prepare("SELECT status, COUNT(*) AS n FROM cloud_connections WHERE kind != 'sandbox' GROUP BY status"),
    db
      .prepare(
        `SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day, SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END) AS succeeded, SUM(CASE WHEN status = 'partial' THEN 1 ELSE 0 END) AS partial, SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed, COUNT(*) AS total FROM cloud_scans WHERE created_at >= ? AND ${REAL_SCANS} GROUP BY day ORDER BY day`,
      )
      .bind(since),
    // Cost Explorer is the only paid AWS API Sahaba calls (billed to the customer's account per request).
    db
      .prepare(
        `SELECT SUM(COALESCE(json_extract(m.operation_counts, '$."CostExplorer.GetCostAndUsage"'), 0) + COALESCE(json_extract(m.operation_counts, '$."CostExplorer.GetCostForecast"'), 0)) AS n
         FROM cloud_step_metrics m JOIN cloud_scans s ON s.id = m.scan_id WHERE s.created_at >= ? AND s.${REAL_SCANS}`,
      )
      .bind(since),
    db.prepare("SELECT COUNT(DISTINCT user_id) AS n FROM cloud_connections WHERE kind != 'sandbox'"),
  ])
  const counts = Object.fromEntries((byStatus.results as { status: string; n: number }[]).map((r) => [r.status, r.n]))
  const finished = (counts.succeeded ?? 0) + (counts.partial ?? 0) + (counts.failed ?? 0)
  const ms = (durations.results as { ms: number }[]).map((r) => r.ms)
  const avg = (averages.results[0] ?? {}) as { resources: number | null; findings: number | null; stages: number | null }
  const req = (requests.results[0] ?? {}) as Record<string, number | null>
  const num = (v: number | null | undefined) => Number(v ?? 0)
  const conns = connections.results as { status: string; n: number }[]
  return {
    days,
    generatedAt: now,
    scans: {
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      byStatus: counts,
      // Share of finished scans whose every stage succeeded.
      successRate: finished ? (counts.succeeded ?? 0) / finished : null,
      durationMs: { p50: percentile(ms, 0.5), p95: percentile(ms, 0.95), max: ms.length ? ms[ms.length - 1] : 0, samples: ms.length },
      average: { resources: Math.round(num(avg.resources)), findings: Math.round(num(avg.findings)), stages: Math.round(num(avg.stages)) },
      failures: scanErrors.results as { code: string; n: number }[],
      daily: daily.results as { day: string; succeeded: number; partial: number; failed: number; total: number }[],
    },
    stages: {
      byStatus: Object.fromEntries((stageStatus.results as { status: string; n: number }[]).map((r) => [r.status, r.n])),
      problems: stageProblems.results as { collector: string; status: string; code: string; operation: string; n: number }[],
    },
    requests: {
      http: num(req.http),
      sts: num(req.sts),
      retries: num(req.retries),
      throttled: num(req.throttled),
      serverErrors: num(req.server_errors),
      clientErrors: num(req.client_errors),
      networkErrors: num(req.network_errors),
      steps: num(req.steps),
      maxStepMs: num(req.max_step_ms),
      maxStepHttp: num(req.max_step_http),
      costExplorerCalls: num((costCalls.results[0] as { n: number | null } | undefined)?.n),
    },
    d1: { queries: num(req.d1_queries), rowsRead: num(req.rows_read), rowsWritten: num(req.rows_written) },
    connections: {
      byStatus: Object.fromEntries(conns.map((r) => [r.status, r.n])),
      users: num((users.results[0] as { n: number } | undefined)?.n),
    },
  }
}

export type PlatformMetrics = Awaited<ReturnType<typeof platformMetrics>>
