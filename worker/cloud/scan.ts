/**
 * Scan orchestration. A scan is a list of durable steps:
 *   plan -> collect (one step per region x collector) -> reconcile -> metrics -> costs -> analyze -> finalize
 * Each step is small enough for one Worker invocation and returns only a short summary, so it runs unchanged inside a
 * Cloudflare Workflow (production, with one instance per collect stage: fanOutStages) or inline (local development).
 */
import type { CollectionStatus, PermissionProfile } from '../../src/cloud/model.ts'
import type { D1Database } from '../db.ts'
import { runAnalysis } from './analysis.ts'
import { assumeCustomerRole, collectorContext, requestBudgetFor, type CustomerSession, type RequestBudget } from './aws.ts'
import { countingDb, type DbCounters } from './instrument.ts'
import { collectorById, collectorsFor, DEFAULT_REGIONS, HOME_REGION } from './collectors/registry.ts'
import { audit, awsErrorName, classifyAwsError, CloudError, type CloudEnv, failedOperation, log, newId, type WorkflowBinding } from './core.ts'
import { getConnection, getConnectionById } from './connections.ts'
import { loadSandbox, sandboxContext } from './sandbox.ts'
import { SANDBOX_COLLECTORS, SANDBOX_REGION } from '../../src/cloud/sandbox.ts'
import { persistStage, reconcileRemovals, loadResources } from './inventory.ts'
import { collectCosts, collectMetrics, METRIC_TYPES } from './telemetry.ts'

export type StageResult = { region: string; collector: string; status: CollectionStatus }

export interface StepRunner {
  do<T>(name: string, fn: () => Promise<T>): Promise<T>
  /**
   * Optional: runs every collect stage somewhere else and returns their statuses (null when the scan was cancelled).
   * The Workflow adapter uses this to give each stage its own Workflow instance (fanOutStages).
   */
  fanOut?(plan: Plan): Promise<StageResult[] | null>
}

/** Durable step primitives of a Cloudflare Workflow, as used by fanOutStages. */
export interface DurableStep {
  do<T>(name: string, fn: () => Promise<T>): Promise<T>
  sleep(name: string, durationMs: number): Promise<void>
}

export const inlineRunner: StepRunner = { do: (_name, fn) => fn() }

const COLLECTOR_TIMEOUT_MS = 120_000
/**
 * Default inventory cap per connection. With bounded persistence and streaming analysis a 20,000-resource scan completes in
 * Node.js under a 96 MB old-space cap (LOAD_TEST_RESULTS.md), but memory on Cloudflare has not been measured, and an isolate's
 * 128 MB is shared by every request it serves. The cap stays at 5,000 until the pilot measures the real runtime.
 */
export const DEFAULT_MAX_RESOURCES = 5_000
const KEEP_SCANS = 50
const CHANGE_RETENTION_MS = 180 * 86_400_000
const STALE_SCAN_MS = 2 * 3_600_000

interface ScanRow {
  id: string
  connection_id: string
  status: string
  phase: string
  cancel_requested: number
  regions: string
  collectors_total: number
  collectors_done: number
  collectors_failed: number
  resource_count: number
  finding_count: number
  error: string | null
  requested_by: string
  created_at: number
  started_at: number | null
  finished_at: number | null
}

export function publicScan(r: ScanRow) {
  return {
    id: r.id,
    connectionId: r.connection_id,
    status: r.status,
    phase: r.phase,
    cancelRequested: r.cancel_requested === 1,
    regions: JSON.parse(r.regions) as string[],
    collectorsTotal: r.collectors_total,
    collectorsDone: r.collectors_done,
    collectorsFailed: r.collectors_failed,
    resourceCount: r.resource_count,
    findingCount: r.finding_count,
    error: r.error,
    createdAt: r.created_at,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
  }
}

/* ------------------------------------------------------------------ start, cancel, read */

export interface ExecutionContextLike {
  waitUntil(p: Promise<unknown>): void
}

/** Platform-wide ceiling on queued and running scans (CLOUD_MAX_ACTIVE_SCANS, default 25). */
export function maxActiveScans(env: CloudEnv) {
  const n = Number(env.CLOUD_MAX_ACTIVE_SCANS)
  return Number.isInteger(n) && n > 0 ? n : 25
}

export async function startScan(env: CloudEnv, exec: ExecutionContextLike | null, userId: string, connectionId: string) {
  const db = env.DB
  const c = await getConnection(db, userId, connectionId)
  if (c.status !== 'active' || (!c.roleArn && c.kind !== 'sandbox')) throw new CloudError('connection_not_active', 409)
  if (!env.SCAN_WORKFLOW && env.CLOUD_INLINE_SCANS !== 'true') throw new CloudError('scans_unavailable', 503)
  const now = Date.now()
  await db
    .prepare("UPDATE cloud_scans SET status = 'failed', phase = 'done', error = 'timeout', finished_at = ? WHERE connection_id = ? AND status IN ('queued', 'running') AND created_at < ?")
    .bind(now, connectionId, now - STALE_SCAN_MS)
    .run()
  const active = await db.prepare("SELECT id FROM cloud_scans WHERE connection_id = ? AND status IN ('queued', 'running')").bind(connectionId).first<{ id: string }>()
  if (active) throw new CloudError('scan_in_progress', 409)
  // One active scan per AWS account across all connections, and a platform-wide ceiling on concurrent scans, so fan-out
  // cannot be multiplied by registering the same account many times.
  const recent = now - STALE_SCAN_MS
  // Lab accounts all share the simulated account id and make no AWS calls, so they are exempt from the account check.
  const sameAccount =
    c.kind === 'sandbox'
      ? null
      : await db
          .prepare("SELECT s.id FROM cloud_scans s JOIN cloud_connections c ON c.id = s.connection_id WHERE c.aws_account_id = ? AND s.status IN ('queued', 'running') AND s.created_at >= ? LIMIT 1")
          .bind(c.awsAccountId, recent)
          .first<{ id: string }>()
  if (sameAccount) throw new CloudError('scan_in_progress', 409)
  const running = await db.prepare("SELECT COUNT(*) AS n FROM cloud_scans WHERE status IN ('queued', 'running') AND created_at >= ?").bind(recent).first<{ n: number }>()
  if ((running?.n ?? 0) >= maxActiveScans(env)) throw new CloudError('platform_busy', 503)
  const id = newId()
  const regions = c.regions.length ? c.regions : DEFAULT_REGIONS
  try {
    await db
      .prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES (?, ?, 'queued', 'queued', ?, ?, ?)")
      .bind(id, connectionId, JSON.stringify(regions), userId, now)
      .run()
  } catch (err) {
    // The partial unique index cloud_scans_one_active rejects a second active scan that raced past the check above.
    if (/UNIQUE|constraint/i.test(String((err as Error)?.message))) throw new CloudError('scan_in_progress', 409)
    throw err
  }
  await audit(db, userId, 'scan_started', 'success', connectionId, id)
  if (env.SCAN_WORKFLOW) {
    try {
      // The scan id is the Workflow instance id, so the same scan can never be started twice.
      await env.SCAN_WORKFLOW.create({ id, params: { scanId: id } })
    } catch (err) {
      log.error('workflow_create_failed', { scanId: id, error: awsErrorName(err) })
      await finish(db, id, 'failed', 'scans_unavailable')
      throw new CloudError('scans_unavailable', 503)
    }
  } else if (exec) {
    exec.waitUntil(runScan(env, id, inlineRunner).catch((err) => log.error('inline_scan_failed', { scanId: id, error: awsErrorName(err) })))
  } else {
    await runScan(env, id, inlineRunner)
  }
  return id
}

export async function getScanForUser(db: D1Database, userId: string, scanId: string) {
  const row = await db.prepare('SELECT s.* FROM cloud_scans s JOIN cloud_connections c ON c.id = s.connection_id WHERE s.id = ? AND c.user_id = ?').bind(scanId, userId).first<ScanRow>()
  if (!row) throw new CloudError('not_found', 404)
  return row
}

/**
 * Cancellation, as far as Cloudflare Workflows allow:
 *   1. cancel_requested is set; every step checks it before doing work, and a running collector polls it every
 *      CANCEL_POLL_MS, then refuses new AWS requests and aborts in-flight ones. A cancelled collector persists nothing.
 *   2. With a Workflow binding the instance is terminated, so no further step is scheduled.
 *   3. The scan is marked cancelled at once. finish() never overwrites a final status, so a step that was already
 *      running cannot turn it back into succeeded.
 * Data written by steps that completed before the cancellation stays (each step's writes are one atomic batch).
 */
export async function cancelScan(env: CloudEnv, userId: string, scanId: string) {
  const db = env.DB
  const row = await getScanForUser(db, userId, scanId)
  if (row.status !== 'queued' && row.status !== 'running') throw new CloudError('conflict', 409)
  await db.prepare('UPDATE cloud_scans SET cancel_requested = 1 WHERE id = ?').bind(scanId).run()
  if (env.SCAN_WORKFLOW) {
    try {
      await (await env.SCAN_WORKFLOW.get(scanId)).terminate()
    } catch (err) {
      // The instance may already be complete or not yet visible; the flag still stops it at the next step.
      log.warn('workflow_terminate_failed', { scanId, error: awsErrorName(err) })
    }
  }
  await finish(db, scanId, 'cancelled', null)
  await audit(db, userId, 'scan_cancelled', 'success', row.connection_id, scanId)
}

export async function scanStages(db: D1Database, scanId: string) {
  const rows = await db
    .prepare('SELECT region, collector, status, item_count, error_code, error_operation, started_at, finished_at FROM cloud_scan_stages WHERE scan_id = ? ORDER BY started_at')
    .bind(scanId)
    .all<{ region: string; collector: string; status: CollectionStatus; item_count: number; error_code: string | null; error_operation: string | null; started_at: number; finished_at: number }>()
  return rows.results.map((r) => ({ region: r.region, collector: r.collector, status: r.status, itemCount: r.item_count, errorCode: r.error_code, errorOperation: r.error_operation, startedAt: r.started_at, finishedAt: r.finished_at }))
}

export async function listScans(db: D1Database, userId: string, connectionId: string, limit = 20) {
  await getConnection(db, userId, connectionId)
  const rows = await db.prepare('SELECT * FROM cloud_scans WHERE connection_id = ? ORDER BY created_at DESC LIMIT ?').bind(connectionId, limit).all<ScanRow>()
  return rows.results.map(publicScan)
}

/* ------------------------------------------------------------------ execution */

const sessions = new Map<string, CustomerSession>()

async function session(env: CloudEnv, connectionId: string, roleArn: string, externalId: string, scanId: string, budget: RequestBudget) {
  // Keyed by connection, role and ExternalId so a re-validated connection never reuses credentials of its previous role.
  const key = `${connectionId}|${roleArn}|${externalId}`
  const s = sessions.get(key)
  const exp = s?.credentials.expiration ? new Date(s.credentials.expiration).getTime() : 0
  if (s && exp - Date.now() > 240_000) return s
  // A cache miss costs up to three STS requests (broker AssumeRole, customer AssumeRole, GetCallerIdentity), counted in the
  // step's accounting. Workflow steps may run in fresh isolates, where the cache is empty.
  const fresh = await assumeCustomerRole(env, roleArn, externalId, `sahaba-scan-${scanId.slice(0, 8)}`, budget)
  sessions.set(key, fresh)
  return fresh
}

/** Test hook. */
export function resetSessions() {
  sessions.clear()
}

export interface Plan {
  connectionId: string
  accountId: string
  roleArn: string
  externalId: string
  regions: string[]
  profiles: PermissionProfile[]
  stages: { region: string; collector: string }[]
  metrics: boolean
  costs: boolean
  recordChanges: boolean
  /** A lab account: collectors read the simulated state, no AWS session exists. */
  sandbox?: boolean
}

async function cancelled(db: D1Database, scanId: string) {
  const r = await db.prepare('SELECT cancel_requested, status FROM cloud_scans WHERE id = ?').bind(scanId).first<{ cancel_requested: number; status: string }>()
  return !r || r.cancel_requested === 1 || r.status === 'cancelled'
}

async function setPhase(db: D1Database, scanId: string, phase: string) {
  await db.prepare("UPDATE cloud_scans SET phase = ? WHERE id = ? AND status = 'running'").bind(phase, scanId).run()
}

/** Terminal transition. Guarded so a retried or late step can never overwrite a final status (for example cancelled -> succeeded). */
async function finish(db: D1Database, scanId: string, status: string, error: string | null) {
  await db.prepare("UPDATE cloud_scans SET status = ?, phase = 'done', error = ?, finished_at = ? WHERE id = ? AND status IN ('queued', 'running')").bind(status, error, Date.now(), scanId).run()
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { name: 'CollectorTimeout' })), ms)
    p.then(
      (v) => {
        clearTimeout(t)
        resolve(v)
      },
      (e) => {
        clearTimeout(t)
        reject(e)
      },
    )
  })
}

const safeCode = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '').slice(0, 60) || 'UnknownError'

/** How often a running collector checks whether its scan was cancelled. */
export const CANCEL_POLL_MS = 5_000

export interface StepMeasure {
  env: CloudEnv
  budget: RequestBudget
}

/**
 * Runs one step with a counting D1 wrapper and a request budget, then records duration, AWS request accounting,
 * D1 queries, D1 rows read and written (where the platform reports them) and payload sizes in cloud_step_metrics.
 * Keyed by scan and step: the plain columns describe the last execution, while `executions` and the total_* columns
 * accumulate over every execution, so retried and replayed steps are fully accounted for.
 * The metrics write itself is one D1 statement per execution and makes no AWS request.
 */
async function measured<T>(env: CloudEnv, scanId: string, name: string, fn: (m: StepMeasure) => Promise<T>): Promise<T> {
  const counters: DbCounters = { queries: 0, maxParamBytes: 0, rowsRead: null, rowsWritten: null, maxRowsReturned: 0 }
  const budget = requestBudgetFor(env)
  const started = Date.now()
  let result: T | undefined
  let threw = false
  try {
    result = await fn({ env: { ...env, DB: countingDb(env.DB, counters) }, budget })
    return result
  } catch (err) {
    threw = true
    throw err
  } finally {
    // Recorded for failed executions too, so requests made by an execution that the Workflow later retries are counted.
    await recordStep(env, scanId, name, budget, counters, started, threw ? -1 : JSON.stringify(result ?? null).length)
  }
}

async function recordStep(env: CloudEnv, scanId: string, name: string, budget: RequestBudget, counters: DbCounters, started: number, resultBytes: number) {
  const r = budget.stats
  const metrics = {
    step: name,
    durationMs: Date.now() - started,
    awsRequests: budget.used,
    operations: r.operations,
    paginated: r.paginatedOperations,
    stsOperations: r.stsOperations,
    httpAttempts: r.httpAttempts,
    retries: r.retries,
    throttled: r.throttled,
    serverErrors: r.serverErrors,
    clientErrors: r.clientErrors,
    networkErrors: r.networkErrors,
    cancelledRequests: r.cancelled,
    d1Queries: counters.queries,
    rowsRead: counters.rowsRead,
    rowsWritten: counters.rowsWritten,
    maxParamBytes: counters.maxParamBytes,
    resultBytes,
  }
  log.info('scan_step', { scanId, ...metrics, failed: resultBytes < 0 })
  try {
    await env.DB.prepare(
      `INSERT INTO cloud_step_metrics (scan_id, step, duration_ms, aws_requests, d1_queries, max_param_bytes, result_bytes, recorded_at, executions, operations, paginated_operations, sts_operations,
         http_attempts, retries, throttled, server_errors, client_errors, network_errors, cancelled_requests, total_http_attempts, total_sts_attempts, rows_read, rows_written, operation_counts)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?12, ?19, ?20, ?21, ?22)
       ON CONFLICT (scan_id, step) DO UPDATE SET duration_ms = excluded.duration_ms, aws_requests = excluded.aws_requests, d1_queries = excluded.d1_queries, max_param_bytes = excluded.max_param_bytes,
         result_bytes = excluded.result_bytes, recorded_at = excluded.recorded_at, executions = executions + 1, operations = excluded.operations, paginated_operations = excluded.paginated_operations,
         sts_operations = excluded.sts_operations, http_attempts = excluded.http_attempts, retries = excluded.retries, throttled = excluded.throttled, server_errors = excluded.server_errors,
         client_errors = excluded.client_errors, network_errors = excluded.network_errors, cancelled_requests = excluded.cancelled_requests,
         total_http_attempts = total_http_attempts + excluded.total_http_attempts, total_sts_attempts = total_sts_attempts + excluded.total_sts_attempts,
         rows_read = excluded.rows_read, rows_written = excluded.rows_written, operation_counts = excluded.operation_counts`,
    )
      .bind(
        scanId,
        name,
        metrics.durationMs,
        metrics.awsRequests,
        metrics.d1Queries,
        metrics.maxParamBytes,
        resultBytes,
        Date.now(),
        r.operations,
        r.paginatedOperations,
        r.stsOperations,
        r.httpAttempts,
        r.retries,
        r.throttled,
        r.serverErrors,
        r.clientErrors,
        r.networkErrors,
        r.cancelled,
        r.stsAttempts,
        counters.rowsRead,
        counters.rowsWritten,
        JSON.stringify(r.byOperation),
      )
      .run()
  } catch {
    // The scan row can be deleted while a step runs (disconnect); metrics are best effort.
  }
}

/** Per-step metrics of one scan, in execution order. Counts only: no payloads, operation names at most. */
export async function scanSteps(db: D1Database, scanId: string) {
  const rows = await db
    .prepare(
      `SELECT step, duration_ms, executions, operations, paginated_operations, sts_operations, http_attempts, total_http_attempts, retries, throttled, server_errors, client_errors, network_errors,
         cancelled_requests, d1_queries, rows_read, rows_written, max_param_bytes, result_bytes, recorded_at FROM cloud_step_metrics WHERE scan_id = ? ORDER BY recorded_at, step`,
    )
    .bind(scanId)
    .all<Record<string, number | string | null>>()
  return rows.results.map((r) => ({
    step: String(r.step),
    durationMs: Number(r.duration_ms),
    executions: Number(r.executions),
    operations: Number(r.operations),
    paginatedOperations: Number(r.paginated_operations),
    stsOperations: Number(r.sts_operations),
    httpAttempts: Number(r.http_attempts),
    httpAttemptsAllExecutions: Number(r.total_http_attempts),
    retries: Number(r.retries),
    throttled: Number(r.throttled),
    serverErrors: Number(r.server_errors),
    clientErrors: Number(r.client_errors),
    networkErrors: Number(r.network_errors),
    cancelledRequests: Number(r.cancelled_requests),
    d1Queries: Number(r.d1_queries),
    d1RowsRead: r.rows_read === null ? null : Number(r.rows_read),
    d1RowsWritten: r.rows_written === null ? null : Number(r.rows_written),
    maxParamBytes: Number(r.max_param_bytes),
    resultBytes: Number(r.result_bytes),
    recordedAt: Number(r.recorded_at),
  }))
}

/** Per-scan request accounting, summed over every step and every execution of each step. */
export async function scanAccounting(db: D1Database, scanId: string) {
  const r = await db
    .prepare(
      `SELECT COUNT(*) AS steps, SUM(executions) AS executions, SUM(operations) AS operations, SUM(paginated_operations) AS paginated, SUM(sts_operations) AS sts_operations,
         SUM(http_attempts) AS http_last, SUM(total_http_attempts) AS http_total, SUM(total_sts_attempts) AS sts_total, SUM(retries) AS retries, SUM(throttled) AS throttled,
         SUM(server_errors) AS server_errors, SUM(client_errors) AS client_errors, SUM(network_errors) AS network_errors, SUM(cancelled_requests) AS cancelled,
         SUM(d1_queries) AS d1_queries, SUM(rows_read) AS rows_read, SUM(rows_written) AS rows_written, MAX(duration_ms) AS max_step_ms, SUM(duration_ms) AS total_step_ms
       FROM cloud_step_metrics WHERE scan_id = ?`,
    )
    .bind(scanId)
    .first<Record<string, number | null>>()
  const n = (k: string) => Number(r?.[k] ?? 0)
  return {
    steps: n('steps'),
    stepExecutions: n('executions'),
    logicalOperations: n('operations'),
    paginatedOperations: n('paginated'),
    stsOperations: n('sts_operations'),
    httpRequests: { total: n('http_total'), sts: n('sts_total'), service: n('http_total') - n('sts_total'), lastExecutions: n('http_last') },
    retries: n('retries'),
    throttled: n('throttled'),
    serverErrors: n('server_errors'),
    clientErrors: n('client_errors'),
    networkErrors: n('network_errors'),
    cancelledRequests: n('cancelled'),
    d1: { queries: n('d1_queries'), rowsRead: r?.rows_read ?? null, rowsWritten: r?.rows_written ?? null },
    maxStepMs: n('max_step_ms'),
    totalStepMs: n('total_step_ms'),
  }
}

/** Session errors caused by the customer's role or account, which need the customer to act before the next scan. */
const CUSTOMER_CONNECTION_ERRORS = new Set<string>(['assume_role_denied', 'account_mismatch', 'external_id_not_enforced'])

export async function runScan(env: CloudEnv, scanId: string, step: StepRunner) {
  const db = env.DB

  const plan = await step.do('plan', () =>
    measured(env, scanId, 'plan', async ({ env: e, budget }): Promise<Plan | null> => {
      const d = e.DB
      const scan = await d.prepare('SELECT * FROM cloud_scans WHERE id = ?').bind(scanId).first<ScanRow>()
      // 'running' is accepted so that a retried plan step continues the same scan instead of stranding it.
      if (!scan || (scan.status !== 'queued' && scan.status !== 'running') || scan.cancel_requested) return null
      const c = await getConnectionById(d, scan.connection_id)
      const sandbox = c?.kind === 'sandbox'
      if (!c || c.status !== 'active' || (!c.roleArn && !sandbox) || !c.awsAccountId) {
        await finish(d, scanId, 'failed', 'connection_not_active')
        return null
      }
      await d.prepare("UPDATE cloud_scans SET status = 'running', phase = 'planning', started_at = COALESCE(started_at, ?) WHERE id = ? AND status IN ('queued', 'running')").bind(Date.now(), scanId).run()
      if (sandbox) {
        const stages = SANDBOX_COLLECTORS.map((collector) => ({ region: collectorById(collector)?.scope === 'global' ? 'global' : SANDBOX_REGION, collector }))
        const previous = await d.prepare("SELECT COUNT(*) AS n FROM cloud_scans WHERE connection_id = ? AND id != ? AND status IN ('succeeded', 'partial')").bind(c.id, scanId).first<{ n: number }>()
        await d.prepare("UPDATE cloud_scans SET collectors_total = ?, phase = 'collecting' WHERE id = ? AND status = 'running'").bind(stages.length, scanId).run()
        return { connectionId: c.id, accountId: c.awsAccountId, roleArn: '', externalId: '', regions: [SANDBOX_REGION], profiles: c.profiles, stages, metrics: false, costs: false, recordChanges: (previous?.n ?? 0) > 0, sandbox: true }
      }
      try {
        await session(e, c.id, c.roleArn!, c.externalId, scanId, budget)
      } catch (err) {
        const code = err instanceof CloudError ? err.code : 'aws_error'
        await finish(d, scanId, 'failed', code)
        // Only failures the customer must fix mark the connection. Platform misconfiguration and transient AWS errors fail this scan alone.
        if (CUSTOMER_CONNECTION_ERRORS.has(code)) await d.prepare("UPDATE cloud_connections SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?").bind(code, Date.now(), c.id).run()
        return null
      }
      const regions = JSON.parse(scan.regions) as string[]
      const collectors = collectorsFor(c.profiles)
      const stages = [
        ...regions.flatMap((region) => collectors.filter((k) => k.scope === 'regional').map((k) => ({ region, collector: k.id }))),
        ...collectors.filter((k) => k.scope === 'global').map((k) => ({ region: 'global', collector: k.id })),
      ]
      const previous = await d.prepare("SELECT COUNT(*) AS n FROM cloud_scans WHERE connection_id = ? AND id != ? AND status IN ('succeeded', 'partial')").bind(c.id, scanId).first<{ n: number }>()
      await d.prepare("UPDATE cloud_scans SET collectors_total = ?, phase = 'collecting' WHERE id = ? AND status = 'running'").bind(stages.length, scanId).run()
      return {
        connectionId: c.id,
        accountId: c.awsAccountId,
        roleArn: c.roleArn!,
        externalId: c.externalId,
        regions,
        profiles: c.profiles,
        stages,
        metrics: c.metricsEnabled && c.profiles.includes('performance'),
        costs: c.costEnabled && c.profiles.includes('cost'),
        recordChanges: (previous?.n ?? 0) > 0,
      }
    }),
  )
  if (!plan) return

  let results: StageResult[] = []
  if (step.fanOut && !plan.sandbox) {
    const r = await step.fanOut(plan)
    if (!r) {
      await finish(db, scanId, 'cancelled', null)
      return
    }
    results = r
  } else {
    for (const s of plan.stages) {
      const r = await runStage(env, scanId, plan, s.region, s.collector, step)
      if (!r || r.cancelled) {
        await finish(db, scanId, 'cancelled', null)
        return
      }
      results.push({ ...s, status: r.status })
    }
  }

  await step.do('reconcile', () =>
    measured(env, scanId, 'reconcile', async ({ env: e }) => {
      if (await cancelled(e.DB, scanId)) return { removed: 0, cancelled: true }
      await setPhase(e.DB, scanId, 'relationships')
      const ok = results.filter((r) => r.status === 'succeeded')
      const removed = await reconcileRemovals(e.DB, {
        connectionId: plan.connectionId,
        scanId,
        stages: ok.map((r) => ({ region: r.region, types: collectorById(r.collector)?.resourceTypes ?? [] })),
        scannedRegions: plan.regions,
        recordChanges: plan.recordChanges,
      })
      return { removed, cancelled: false }
    }),
  )

  let metricsCollected = false
  if (plan.metrics) {
    for (const region of plan.regions) {
      const name = `metrics:${region}`
      const m = await step.do(name, () =>
        measured(env, scanId, name, async ({ env: e, budget }) => {
          if (await cancelled(e.DB, scanId)) return null
          await setPhase(e.DB, scanId, 'metrics')
          try {
            const s = await session(e, plan.connectionId, plan.roleArn, plan.externalId, scanId, budget)
            // Only this region's resources of types that have metric definitions are read.
            const resources = await loadResources(e.DB, plan.connectionId, plan.accountId, { region, types: METRIC_TYPES })
            return await collectMetrics(e.DB, plan.connectionId, collectorContext(e, s, region, budget), resources)
          } catch (err) {
            log.warn('metrics_failed', { region, error: awsErrorName(err) })
            return { stored: 0, errors: 1 }
          }
        }),
      )
      if (!m) {
        await finish(db, scanId, 'cancelled', null)
        return
      }
      if (m.stored > 0) metricsCollected = true
    }
  }

  let costsCollected = false
  if (plan.costs) {
    const c = await step.do('costs', () =>
      measured(env, scanId, 'costs', async ({ env: e, budget }) => {
        await setPhase(e.DB, scanId, 'costs')
        try {
          const s = await session(e, plan.connectionId, plan.roleArn, plan.externalId, scanId, budget)
          return await collectCosts(e.DB, plan.connectionId, collectorContext(e, s, HOME_REGION, budget))
        } catch (err) {
          log.warn('costs_failed', { error: awsErrorName(err) })
          return { status: 'failed' as const, requests: 0 }
        }
      }),
    )
    costsCollected = c.status !== 'failed'
  }

  const analysis = await step.do('analyze', () =>
    measured(env, scanId, 'analyze', async ({ env: e }) => {
      if (await cancelled(e.DB, scanId)) return null
      await setPhase(e.DB, scanId, 'analyzing')
      const typesOf = (ok: (s: CollectionStatus) => boolean) => [...new Set(results.filter((r) => ok(r.status)).flatMap((r) => collectorById(r.collector)?.resourceTypes ?? []))]
      const collectedTypes = typesOf((s) => s === 'succeeded' || s === 'partial')
      // A type is complete only when no stage collecting it failed or was cut short; rules that reason about absence need this.
      const incomplete = new Set(typesOf((s) => s !== 'succeeded' && s !== 'skipped'))
      const completeTypes = typesOf((s) => s === 'succeeded').filter((t) => !incomplete.has(t))
      const out = await runAnalysis(e.DB, {
        connectionId: plan.connectionId,
        accountId: plan.accountId,
        scanId,
        profiles: plan.profiles,
        regions: plan.regions,
        collectedTypes,
        completeTypes,
        metricsCollected,
        costsCollected,
      })
      return { findings: out.findings, opened: out.opened, resolved: out.resolved }
    }),
  )
  if (!analysis) {
    await finish(db, scanId, 'cancelled', null)
    return
  }

  await step.do('finalize', () =>
    measured(env, scanId, 'finalize', async ({ env: e }) => {
      const d = e.DB
      const count = await d.prepare('SELECT COUNT(*) AS n FROM cloud_resources WHERE connection_id = ?').bind(plan.connectionId).first<{ n: number }>()
      const failed = results.filter((r) => r.status === 'failed' || r.status === 'insufficient_permission').length
      const partial = results.some((r) => r.status !== 'succeeded' && r.status !== 'skipped')
      const useful = results.filter((r) => r.status === 'succeeded' || r.status === 'partial').length
      const status = results.length > 0 && useful === 0 ? 'failed' : partial ? 'partial' : 'succeeded'
      await d
        .prepare("UPDATE cloud_scans SET resource_count = ?, finding_count = ? WHERE id = ? AND status = 'running'")
        .bind(count?.n ?? 0, analysis.findings, scanId)
        .run()
      await finish(d, scanId, status, status === 'failed' ? (failed ? 'all_collectors_failed' : 'no_data_collected') : null)
      // One summary line per scan: counts only, no payloads or credentials. Earlier steps are complete at this point.
      const acc = await scanAccounting(d, scanId)
      log.info('scan_requests', { scanId, status, ...acc.httpRequests, operations: acc.logicalOperations, retries: acc.retries, throttled: acc.throttled, executions: acc.stepExecutions })
      // Retention: keep the latest scans (stages, rule stats and step metrics cascade) and six months of change events.
      await d.batch([
        d
          .prepare('DELETE FROM cloud_scans WHERE connection_id = ? AND id NOT IN (SELECT id FROM cloud_scans WHERE connection_id = ? ORDER BY created_at DESC LIMIT ?)')
          .bind(plan.connectionId, plan.connectionId, KEEP_SCANS),
        d.prepare('DELETE FROM cloud_changes WHERE connection_id = ? AND at < ?').bind(plan.connectionId, Date.now() - CHANGE_RETENTION_MS),
      ])
      return { status }
    }),
  )
}

/** One collect stage as one durable step. */
export function runStage(env: CloudEnv, scanId: string, plan: Plan, region: string, collector: string, step: Pick<StepRunner, 'do'>) {
  const name = `collect:${region}:${collector}`
  return step.do(name, () =>
    measured(env, scanId, name, async (m) => {
      if (await cancelled(m.env.DB, scanId)) return null
      return collectStage(m, plan, scanId, region, collector)
    }),
  )
}

/**
 * Body of a stage Workflow instance. If the step fails even after its retries, the stage is recorded as failed, so the
 * parent never waits for a stage that will not report.
 */
export async function runStageInstance(env: CloudEnv, scanId: string, plan: Plan, region: string, collector: string, step: Pick<StepRunner, 'do'>) {
  try {
    await runStage(env, scanId, plan, region, collector, step)
  } catch (err) {
    log.error('stage_instance_failed', { scanId, region, collector, error: awsErrorName(err), detail: errorDetail(err) })
    await recordStage(env.DB, scanId, region, collector, 'failed', 0, 'stage_error', Date.now())
  }
}

/** Longest time the parent waits for stage instances before recording the missing ones as failed. */
export const FANOUT_MAX_WAIT_MS = 30 * 60_000

/**
 * Fan-out: each collect stage runs in its own Workflow instance (id `<scanId>-<index>`), and the parent waits for the stage
 * rows. Cloudflare counts subrequests per Workflow instance (50 on Workers Free, 10,000 by default on Paid), so one instance
 * per stage keeps every instance far below the limit, and stages run in parallel. Creating instances is idempotent on retry.
 */
export async function fanOutStages(env: CloudEnv, scanId: string, plan: Plan, step: DurableStep, binding: WorkflowBinding, pollMs = 3_000, maxWaitMs = FANOUT_MAX_WAIT_MS): Promise<StageResult[] | null> {
  const db = env.DB
  const lite: Plan = { ...plan, stages: [] }
  await step.do('spawn', async () => {
    for (const [i, s] of plan.stages.entries()) {
      const id = `${scanId}-${i}`
      try {
        await binding.create({ id, params: { scanId, mode: 'stage', region: s.region, collector: s.collector, plan: lite } })
      } catch (err) {
        // A retried spawn step finds instances it created before; anything else is a real failure.
        try {
          await binding.get(id)
        } catch {
          throw err
        }
      }
    }
    return { spawned: plan.stages.length }
  })
  const polls = Math.ceil(maxWaitMs / pollMs)
  for (let n = 0; n < polls; n++) {
    const st = await step.do(`wait:${n}`, async () => {
      const row = await db.prepare('SELECT COUNT(*) AS n FROM cloud_scan_stages WHERE scan_id = ?').bind(scanId).first<{ n: number }>()
      return { done: row?.n ?? 0, cancelled: await cancelled(db, scanId) }
    })
    if (st.cancelled) return null
    if (st.done >= plan.stages.length) break
    await step.sleep(`sleep:${n}`, pollMs)
  }
  return step.do('collect-results', async () => {
    const rows = await db.prepare('SELECT region, collector, status FROM cloud_scan_stages WHERE scan_id = ?').bind(scanId).all<StageResult>()
    const seen = new Set(rows.results.map((r) => `${r.region}|${r.collector}`))
    const missing = plan.stages.filter((s) => !seen.has(`${s.region}|${s.collector}`))
    // Stages that never reported are recorded as failed, so the scan ends with an honest partial status.
    for (const s of missing) await recordStage(db, scanId, s.region, s.collector, 'failed', 0, 'timeout', Date.now())
    return [...rows.results, ...missing.map((s) => ({ ...s, status: 'failed' as CollectionStatus }))]
  })
}

/** Writes a stage row and recomputes progress from the stage table (never incremented, so retries cannot double count). */
async function recordStage(db: D1Database, scanId: string, region: string, collector: string, status: CollectionStatus, count: number, errorCode: string | null, started: number, errorOperation: string | null = null) {
  await db.batch([
    db
      .prepare('INSERT OR REPLACE INTO cloud_scan_stages (scan_id, region, collector, status, item_count, error_code, error_operation, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(scanId, region, collector, status, count, errorCode, errorOperation, started, Date.now()),
    db
      .prepare(
        "UPDATE cloud_scans SET collectors_done = (SELECT COUNT(*) FROM cloud_scan_stages WHERE scan_id = ?1), collectors_failed = (SELECT COUNT(*) FROM cloud_scan_stages WHERE scan_id = ?1 AND status IN ('failed', 'insufficient_permission')) WHERE id = ?1",
      )
      .bind(scanId),
  ])
}

/**
 * A short, safe description of a failure for logs: platform errors (for example Cloudflare's subrequest limit) keep their
 * message; AWS errors keep only their HTTP status, since their messages can name principals and resources.
 */
export function errorDetail(err: unknown): string | null {
  const e = err as { message?: string; $metadata?: { httpStatusCode?: number } }
  if (!e || typeof e !== 'object') return null
  if (e.$metadata) return e.$metadata.httpStatusCode ? `http ${e.$metadata.httpStatusCode}` : null
  return typeof e.message === 'string' ? e.message.replace(/A[KS]IA[0-9A-Z]{12,}/g, '[key]').slice(0, 200) : null
}

const isSubrequestLimit = (err: unknown) => /subrequest/i.test(String((err as { message?: string })?.message ?? ''))

async function collectStage({ env, budget }: StepMeasure, plan: Plan, scanId: string, region: string, collectorId: string): Promise<{ status: CollectionStatus; count: number; cancelled: boolean }> {
  const db = env.DB
  const collector = collectorById(collectorId)!
  const started = Date.now()
  let status: CollectionStatus = 'succeeded'
  let count = 0
  let errorCode: string | null = null
  let errorOperation: string | null = null
  // Poll for cancellation while AWS calls run: the request budget then refuses new requests and aborts in-flight ones.
  const poll = setInterval(
    () => {
      cancelled(db, scanId).then(
        (yes) => {
          if (yes) budget.cancel()
        },
        () => undefined,
      )
    },
    Number(env.CLOUD_CANCEL_POLL_MS) > 0 ? Number(env.CLOUD_CANCEL_POLL_MS) : CANCEL_POLL_MS,
  )
  try {
    const callRegion = region !== 'global' ? region : collector.globalRegion === 'scan' && plan.regions[0] ? plan.regions[0] : HOME_REGION
    let ctx
    if (plan.sandbox) {
      const state = await loadSandbox(db, plan.connectionId)
      if (!state) throw new CloudError('not_found', 404)
      ctx = sandboxContext(state, callRegion)
    } else {
      const s = await session(env, plan.connectionId, plan.roleArn, plan.externalId, scanId, budget)
      ctx = collectorContext(env, s, callRegion, budget)
    }
    const out = await withTimeout(collector.run(ctx), COLLECTOR_TIMEOUT_MS)
    if (budget.cancelled) throw Object.assign(new Error('cancelled'), { name: 'ScanCancelled' })
    // Every resource must carry this account's ID.
    let resources = out.resources.filter((r) => r.accountId === plan.accountId)
    // Inventory cap per connection: stored resources not refreshed by this stage plus this stage's output.
    const max = Number(env.CLOUD_MAX_RESOURCES) > 0 ? Math.floor(Number(env.CLOUD_MAX_RESOURCES)) : DEFAULT_MAX_RESOURCES
    const others = await db
      .prepare('SELECT COUNT(*) AS n FROM cloud_resources WHERE connection_id = ? AND NOT (region = ? AND type IN (SELECT value FROM json_each(?)))')
      .bind(plan.connectionId, region, JSON.stringify(collector.resourceTypes))
      .first<{ n: number }>()
    const room = Math.max(0, max - (others?.n ?? 0))
    if (resources.length > room) {
      resources = resources.slice(0, room)
      out.partial = true
      out.warnings.unshift('inventory_limit')
    }
    await persistStage(db, {
      connectionId: plan.connectionId,
      scanId,
      collector: collectorId,
      stageRegion: region,
      resources,
      relationships: out.relationships,
      replaceRelationships: !out.partial,
      recordChanges: plan.recordChanges,
    })
    count = resources.length
    if (out.partial) {
      status = 'partial'
      errorCode = out.warnings[0] ? safeCode(out.warnings[0].split(':').pop() ?? '') : 'truncated'
      if (out.warnings.some((w) => w.includes('RequestBudgetExceeded'))) errorCode = 'request_budget'
      if (out.warnings.some((w) => w.includes('SubrequestLimit'))) errorCode = 'subrequest_limit'
      errorOperation = out.failedOperation ?? null
    }
  } catch (err) {
    const name = awsErrorName(err)
    if (budget.cancelled || name === 'ScanCancelled') {
      // Nothing from a cancelled collector is persisted, so inventory never holds half of a stage.
      status = 'skipped'
      errorCode = 'cancelled'
    } else {
      const kind = classifyAwsError(err)
      status = kind === 'access_denied' ? 'insufficient_permission' : kind === 'region_disabled' ? 'skipped' : 'failed'
      errorCode = err instanceof CloudError ? err.code : name === 'RequestBudgetExceeded' ? 'request_budget' : isSubrequestLimit(err) ? 'subrequest_limit' : safeCode(name)
      errorOperation = failedOperation(err)
    }
    log.warn('collector_failed', { scanId, region, collector: collectorId, error: errorCode, operation: errorOperation, detail: errorDetail(err) })
  } finally {
    clearInterval(poll)
  }
  await recordStage(db, scanId, region, collectorId, status, count, errorCode, started, errorOperation)
  return { status, count, cancelled: errorCode === 'cancelled' }
}
