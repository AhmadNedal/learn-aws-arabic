/**
 * Runtime validation of Cloud Intelligence scans through the public HTTP API, for a local workerd stack (wrangler dev)
 * or a deployed Worker. It measures what the API exposes and labels every figure with where it came from.
 *
 *   wall-clock scan duration    measured here (start request -> final status)
 *   per-step duration, AWS HTTP requests, retries, throttling, failures, D1 queries, D1 rows read and written
 *                               from cloud_step_metrics (recorded by the Worker; rows come from D1's own meta)
 *   failure rate                failed or permission-denied stages / all stages
 *   cancellation latency        cancel request -> status cancelled, and cancel request -> last step metric recorded
 *   CPU time                    NOT observable from inside the Worker. Optional: summarize a saved `wrangler tail --format json`
 *                               capture (--tail-file), or query the GraphQL Analytics API (CF_API_TOKEN, CF_ACCOUNT_ID, --script)
 *   memory                      NOT observable from inside the Worker. Locally, sample workerd RSS with --pid (process total).
 *
 * Usage (local, after starting moto and wrangler dev as in TESTING.md):
 *   node --experimental-strip-types scripts/cloudflare-validation.ts --base=http://127.0.0.1:8787 --register \
 *     --role-arn=arn:aws:iam::123456789012:role/SahabaCloudIntelligenceReadOnly --cancel-after=1500 [--pid=<workerd pid>] [--out=file.json]
 * Usage (deployed test environment; never production): pass a session with SAHABA_SESSION=<cookie value> and --connection=<id>
 * of an active connection to a non-production AWS account. The script only reads, starts and cancels scans.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const args = process.argv.slice(2)
const arg = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const base = (arg('base') ?? 'http://127.0.0.1:8787').replace(/\/$/, '')
const cancelAfter = Number(arg('cancel-after') ?? '0')
const pid = arg('pid')
let cookie = process.env.SAHABA_SESSION ? `sahaba_session=${process.env.SAHABA_SESSION}` : ''

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const set = res.headers.get('set-cookie')
  if (set) cookie = set.split(';')[0]
  const text = await res.text()
  let data: any = null
  try {
    data = JSON.parse(text)
  } catch {
    data = text
  }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${typeof data === 'object' ? JSON.stringify(data) : ''}`)
  return data
}

/** Local only: creates a throwaway user on the local stack. The password is random and never printed. */
async function register() {
  const email = `validation-${Date.now()}@example.com`
  await api('POST', '/api/auth/register', { email, password: `V-${crypto.randomUUID()}`, name: 'Validation' })
}

async function connection(): Promise<string> {
  const existing = arg('connection')
  if (existing) return existing
  const roleArn = arg('role-arn')
  if (!roleArn) throw new Error('pass --connection=<id> or --role-arn=<arn>')
  const c = (await api('POST', '/api/cloud/connections', { label: 'Runtime validation', profiles: ['basic', 'security', 'reliability'] })).connection
  await api('POST', `/api/cloud/connections/${c.id}/validate`, { roleArn })
  return c.id
}

function rssMb(): number | null {
  if (!pid) return null
  try {
    return Math.round(Number(execFileSync('ps', ['-o', 'rss=', '-p', pid]).toString().trim()) / 102.4) / 10
  } catch {
    return null
  }
}

async function waitFinal(scanId: string, onTick?: (s: any) => Promise<boolean>) {
  let peakRss: number | null = null
  for (;;) {
    const d = await api('GET', `/api/cloud/scans/${scanId}`)
    const r = rssMb()
    if (r !== null) peakRss = Math.max(peakRss ?? 0, r)
    if (onTick && (await onTick(d))) return { detail: d, peakRss }
    if (!['queued', 'running'].includes(d.scan.status)) return { detail: d, peakRss }
    await new Promise((res) => setTimeout(res, 500))
  }
}

function summarize(d: any, wallMs: number, peakRss: number | null) {
  const stages = d.stages as { status: string }[]
  const failed = stages.filter((s) => s.status === 'failed' || s.status === 'insufficient_permission').length
  const steps = d.steps as any[]
  const max = (k: string) => Math.max(0, ...steps.map((s) => Number(s[k] ?? 0)))
  return {
    scanId: d.scan.id,
    status: d.scan.status,
    resources: d.scan.resourceCount,
    findings: d.scan.findingCount,
    wallClockMs: { value: wallMs, source: 'measured by this script' },
    steps: steps.length,
    stepExecutions: d.requests.stepExecutions,
    maxStepMs: max('durationMs'),
    sumStepMs: d.requests.totalStepMs,
    awsHttpRequests: d.requests.httpRequests,
    logicalOperations: d.requests.logicalOperations,
    paginatedOperations: d.requests.paginatedOperations,
    retries: d.requests.retries,
    throttled: d.requests.throttled,
    serverErrors: d.requests.serverErrors,
    clientErrors: d.requests.clientErrors,
    networkErrors: d.requests.networkErrors,
    cancelledRequests: d.requests.cancelledRequests,
    d1: { ...d.requests.d1, maxQueriesPerStep: max('d1Queries'), maxRowsReadPerStep: steps.some((s) => s.d1RowsRead !== null) ? max('d1RowsRead') : null, source: 'cloud_step_metrics (D1 meta)' },
    stageFailureRate: stages.length ? Math.round((failed / stages.length) * 1000) / 1000 : 0,
    stageStatus: Object.fromEntries([...new Set(stages.map((s) => s.status))].map((s) => [s, stages.filter((x) => x.status === s).length])),
    workerdPeakRssMb: peakRss === null ? null : { value: peakRss, source: 'ps of the workerd process (whole process, local only)' },
    cpuTime: 'not observable from the API; see --tail-file or GraphQL',
    slowestSteps: [...steps]
      .sort((a, b) => b.durationMs - a.durationMs)
      .slice(0, 5)
      .map((s) => ({ step: s.step, ms: s.durationMs, http: s.httpAttempts, d1: s.d1Queries, rowsRead: s.d1RowsRead })),
  }
}

/** Summarizes CPU and wall time from a saved `wrangler tail --format json` capture (one JSON object per line or an array). */
function tailSummary(file: string) {
  const text = readFileSync(file, 'utf8').trim()
  const events: any[] = text.startsWith('[')
    ? JSON.parse(text)
    : text
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
  const cpu = events
    .map((e) => Number(e.cpuTime))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b)
  const wall = events
    .map((e) => Number(e.wallTime))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b)
  const q = (a: number[], p: number) => (a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : null)
  const outcomes: Record<string, number> = {}
  for (const e of events) outcomes[e.outcome ?? 'unknown'] = (outcomes[e.outcome ?? 'unknown'] ?? 0) + 1
  return {
    source: `wrangler tail capture ${file}`,
    events: events.length,
    cpuMs: { p50: q(cpu, 0.5), p99: q(cpu, 0.99), max: cpu.at(-1) ?? null },
    wallMs: { p50: q(wall, 0.5), p99: q(wall, 0.99), max: wall.at(-1) ?? null },
    outcomes,
  }
}

/** Optional GraphQL Analytics query (read-only token). Field names follow Cloudflare's Workers metrics tutorial. */
async function graphql(from: number, to: number) {
  const token = process.env.CF_API_TOKEN
  const account = process.env.CF_ACCOUNT_ID
  const script = arg('script')
  if (!token || !account || !script) return null
  const query = `query($a: string, $s: string, $from: Time, $to: Time) { viewer { accounts(filter: { accountTag: $a }) { workersInvocationsAdaptive(limit: 100, filter: { scriptName: $s, datetime_geq: $from, datetime_leq: $to }) { sum { requests errors subrequests } quantiles { cpuTimeP50 cpuTimeP99 } dimensions { datetime status } } } } }`
  const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables: { a: account, s: script, from: new Date(from - 60_000).toISOString(), to: new Date(to + 60_000).toISOString() } }),
  })
  return { source: 'Cloudflare GraphQL Analytics API (sampled)', response: await res.json() }
}

if (args.includes('--register')) await register()
const connectionId = await connection()

const t0 = Date.now()
const { scanId } = await api('POST', `/api/cloud/connections/${connectionId}/scans`)
const full = await waitFinal(scanId)
const result: Record<string, unknown> = { base, generatedAt: new Date().toISOString(), scan: summarize(full.detail, Date.now() - t0, full.peakRss) }

if (cancelAfter > 0) {
  const start = Date.now()
  const second = (await api('POST', `/api/cloud/connections/${connectionId}/scans`)).scanId
  let cancelAt = 0
  let cancelledSeenAt = 0
  const done = await waitFinal(second, async (d) => {
    if (!cancelAt && Date.now() - start >= cancelAfter && ['queued', 'running'].includes(d.scan.status)) {
      cancelAt = Date.now()
      await api('POST', `/api/cloud/scans/${second}/cancel`)
    }
    if (cancelAt && d.scan.status === 'cancelled' && !cancelledSeenAt) cancelledSeenAt = Date.now()
    return false
  })
  // Steps still in flight may record metrics after the status changed; wait for that to settle.
  await new Promise((r) => setTimeout(r, 6000))
  const settled = await api('GET', `/api/cloud/scans/${second}`)
  const lastStep = Math.max(0, ...(settled.steps as { recordedAt: number }[]).map((s) => s.recordedAt))
  result.cancellation = {
    scanId: second,
    status: settled.scan.status,
    requestedAfterMs: cancelAt ? cancelAt - start : null,
    statusCancelledAfterMs: cancelAt && cancelledSeenAt ? cancelledSeenAt - cancelAt : null,
    lastStepRecordedAfterCancelMs: cancelAt && lastStep ? Math.max(0, lastStep - cancelAt) : null,
    collectorsDone: `${settled.scan.collectorsDone}/${settled.scan.collectorsTotal}`,
    stageStatus: Object.fromEntries([...new Set((settled.stages as { status: string }[]).map((s) => s.status))].map((s) => [s, settled.stages.filter((x: { status: string }) => x.status === s).length])),
    snapshotsWritten: (settled.steps as { step: string }[]).some((s) => s.step === 'analyze'),
    finalBeforeSettle: done.detail.scan.status,
  }
}

const tail = arg('tail-file')
if (tail) result.cpu = tailSummary(tail)
const gq = await graphql(t0, Date.now())
if (gq) result.cpuAnalytics = gq

const out = arg('out')
if (out) writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`)
console.log(JSON.stringify(result, null, 2))
