/**
 * Reproducible load and stress test for Cloud Intelligence scans.
 *
 * Runs the real scan runner, real collectors and the real AWS SDK v3 over HTTP against a local moto emulator,
 * through a fault-injecting proxy (HTTP 503 on a fraction of requests, to exercise SDK retries).
 * D1 is the node:sqlite adapter used by the tests. Nothing contacts real AWS or Cloudflare.
 *
 * Prerequisites:  MOTO_EC2_LOAD_DEFAULT_AMIS=false moto_server -p 5005
 * Usage:          node --expose-gc --experimental-strip-types scripts/cloud-load-test.ts [sizes...] [--fault=0.02] [--throttle=0.01] [--seed=1] [--scans=3]
 *                   [--per-reservation=1] [--max-resources=N] [--out=file.json] [--dump-db=file.sqlite] [--seed-only] [--skip-seed]
 *
 * Faults are injected deterministically from --seed: --fault answers HTTP 503, --throttle answers HTTP 429 with a
 * protocol-appropriate ThrottlingException body. Instances are launched --per-reservation at a time; 1 matches how
 * DescribeInstances pages on AWS (moto pages by reservation, so larger values put more instances in one page).
 *
 * Memory is measured per step: the heap is collected before each step (when --expose-gc is given) and sampled every
 * 5 ms while it runs, so the reported figure is the largest heap growth of a single step, which is what one Workflow
 * step invocation must fit into. Synchronous stretches cannot be sampled mid-way, so a step's true peak can be higher;
 * the hard-cap check (run with --max-old-space-size) is the conservative test.
 *
 * The proxy classifies every HTTP request it forwards (STS or service, operation, status), so its totals can be
 * reconciled exactly against the application's own per-step accounting.
 *
 * Measurements are taken in Node.js, not in workerd: durations and memory are indicative of the work done per step,
 * not of Cloudflare CPU-time accounting.
 */
import { CreateSecurityGroupCommand, CreateSubnetCommand, CreateVolumeCommand, CreateVpcCommand, EC2Client, RunInstancesCommand } from '@aws-sdk/client-ec2'
import { createServer, request as httpRequest, type Server } from 'node:http'
import { writeFileSync } from 'node:fs'
import { applySchema } from '../worker/db.ts'
import { resetCredentialCache } from '../worker/cloud/aws.ts'
import { resetSessions, runScan, type StepRunner } from '../worker/cloud/scan.ts'
import type { CloudEnv } from '../worker/cloud/core.ts'
import { createTestD1 } from '../test/helpers/d1.ts'

const MOTO = 'http://127.0.0.1:5005'
const PROXY_PORT = 5006
const ACCOUNT = '123456789012'
const args = process.argv.slice(2)
const sizes = args.filter((a) => /^\d+$/.test(a)).map(Number)
const fault = Number(args.find((a) => a.startsWith('--fault='))?.slice(8) ?? '0.02')
const throttle = Number(args.find((a) => a.startsWith('--throttle='))?.slice(11) ?? '0.01')
const perReservation = Math.max(1, Number(args.find((a) => a.startsWith('--per-reservation='))?.slice(18) ?? '1'))
let seedState = Number(args.find((a) => a.startsWith('--seed='))?.slice(7) ?? '1') >>> 0
/** mulberry32: a small deterministic PRNG, so fault injection is reproducible run to run. */
function random() {
  seedState = (seedState + 0x6d2b79f5) >>> 0
  let t = seedState
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const outFile = args.find((a) => a.startsWith('--out='))?.slice(6)
const seedOnly = args.includes('--seed-only')
const maxResources = args.find((a) => a.startsWith('--max-resources='))?.slice(16)
const scanCount = Number(args.find((a) => a.startsWith('--scans='))?.slice(8) ?? '3')
const gc = (globalThis as { gc?: () => void }).gc
const dumpDb = args.find((a) => a.startsWith('--dump-db='))?.slice(10)
const skipSeed = args.includes('--skip-seed')

/* ------------------------------------------------------------------ fault-injecting proxy */

const proxyStats = { requests: 0, injected: 0, throttled: 0, bytesOut: 0, sts: 0, service: 0, byStatus: {} as Record<string, number>, byOperation: {} as Record<string, number> }

/** Operation name from the request: query-protocol Action, JSON-protocol X-Amz-Target, or REST method and path. */
function operationOf(method: string, url: string, headers: Record<string, unknown>, body: string) {
  const action = /(?:^|&)Action=([A-Za-z]+)/.exec(body)?.[1]
  if (action) return action
  const target = headers['x-amz-target']
  if (typeof target === 'string') return target.split('.').pop() ?? target
  return `${method} ${url.split('?')[0].replace(/\/[0-9a-z-]{8,}/gi, '/{id}')}`
}

function startProxy(): Promise<Server> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      const op = operationOf(req.method ?? 'GET', req.url ?? '/', req.headers, body.toString('utf8'))
      const sts = op === 'AssumeRole' || op === 'GetCallerIdentity'
      proxyStats.requests++
      if (sts) proxyStats.sts++
      else proxyStats.service++
      proxyStats.byOperation[op] = (proxyStats.byOperation[op] ?? 0) + 1
      const status = (code: number) => (proxyStats.byStatus[code] = (proxyStats.byStatus[code] ?? 0) + 1)
      const roll = random()
      if (roll < fault) {
        proxyStats.injected++
        status(503)
        res.writeHead(503, { 'content-type': 'text/plain' })
        res.end('Service Unavailable (injected)')
        return
      }
      if (roll < fault + throttle) {
        proxyStats.throttled++
        status(429)
        const text = body.toString('utf8')
        const url = req.url ?? '/'
        if (req.headers['x-amz-target'] || /^\/(restapis|v2\/|backup)/.test(url)) {
          res.writeHead(429, { 'content-type': 'application/x-amz-json-1.1', 'x-amzn-errortype': 'ThrottlingException' })
          res.end('{"__type":"ThrottlingException","message":"Rate exceeded (injected)"}')
        } else if (/Version=2016-11-15/.test(text)) {
          res.writeHead(429, { 'content-type': 'text/xml' })
          res.end('<?xml version="1.0" encoding="UTF-8"?><Response><Errors><Error><Code>RequestLimitExceeded</Code><Message>Rate exceeded (injected)</Message></Error></Errors><RequestID>injected</RequestID></Response>')
        } else if (text.includes('Action=')) {
          res.writeHead(429, { 'content-type': 'text/xml' })
          res.end('<ErrorResponse><Error><Type>Sender</Type><Code>Throttling</Code><Message>Rate exceeded (injected)</Message></Error><RequestId>injected</RequestId></ErrorResponse>')
        } else {
          res.writeHead(429, { 'content-type': 'application/xml' })
          res.end('<?xml version="1.0" encoding="UTF-8"?><Error><Code>SlowDown</Code><Message>Rate exceeded (injected)</Message><RequestId>injected</RequestId></Error>')
        }
        return
      }
      const up = httpRequest(`${MOTO}${req.url}`, { method: req.method, headers: req.headers }, (r) => {
        status(r.statusCode ?? 502)
        res.writeHead(r.statusCode ?? 502, r.headers)
        r.on('data', (c: Buffer) => (proxyStats.bytesOut += c.length))
        r.pipe(res)
      })
      up.on('error', () => {
        status(502)
        res.writeHead(502)
        res.end()
      })
      up.end(body)
    })
  })
  return new Promise((resolve) => server.listen(PROXY_PORT, '127.0.0.1', () => resolve(server)))
}

const snapshotProxy = () => ({ ...proxyStats, byStatus: { ...proxyStats.byStatus }, byOperation: { ...proxyStats.byOperation } })
const diffCounts = (a: Record<string, number>, b: Record<string, number>) =>
  Object.fromEntries(
    Object.keys(a)
      .map((k) => [k, a[k] - (b[k] ?? 0)])
      .filter(([, v]) => (v as number) > 0),
  )

/* ------------------------------------------------------------------ seeding */

async function resetMoto() {
  await fetch(`${MOTO}/moto-api/reset`, { method: 'POST' })
}

async function seed(n: number) {
  const ec2 = new EC2Client({ region: 'us-east-1', endpoint: MOTO, credentials: { accessKeyId: 'testing', secretAccessKey: 'testing' } })
  const vpc = (await ec2.send(new CreateVpcCommand({ CidrBlock: '10.0.0.0/16' }))).Vpc!.VpcId!
  const plan = { instances: Math.round(n * 0.25), volumes: Math.round(n * 0.2), groups: Math.round(n * 0.2), subnets: Math.round(n * 0.1) }
  const subnetIds: string[] = []
  for (let i = 0; i < plan.subnets; i++) {
    const s = await ec2.send(new CreateSubnetCommand({ VpcId: vpc, CidrBlock: `10.0.${Math.floor(i / 8)}.${(i % 8) * 32}/27`, AvailabilityZone: i % 2 ? 'us-east-1a' : 'us-east-1b' }))
    subnetIds.push(s.Subnet!.SubnetId!)
  }
  const groups: string[] = []
  for (let i = 0; i < plan.groups; i++) groups.push((await ec2.send(new CreateSecurityGroupCommand({ GroupName: `g${i}`, Description: 'load', VpcId: vpc }))).GroupId!)
  // A /27 subnet has 27 usable addresses, so instances go 20 per subnet; each RunInstances call is one reservation.
  for (let i = 0; i < plan.instances; i += perReservation) {
    const count = Math.min(perReservation, plan.instances - i)
    const b = Math.floor(i / 20)
    await ec2.send(
      new RunInstancesCommand({
        ImageId: 'ami-12c6146b',
        MinCount: count,
        MaxCount: count,
        InstanceType: 't3.micro',
        SubnetId: subnetIds[b % Math.max(1, subnetIds.length)],
        SecurityGroupIds: groups.length ? [groups[b % groups.length]] : undefined,
      }),
    )
  }
  for (let i = 0; i < plan.volumes; i++) await ec2.send(new CreateVolumeCommand({ AvailabilityZone: 'us-east-1a', Size: 10, VolumeType: 'gp2' }))
  return plan
}

/* ------------------------------------------------------------------ scan run */

const failingOnce = (): StepRunner => {
  const seen = new Set<string>()
  return {
    async do(name, fn) {
      for (;;) {
        const r = await fn()
        if (seen.has(name)) return r
        seen.add(name)
      }
    },
  }
}

const inlineRunner = (): StepRunner => ({ do: (_n, fn) => fn() })

/** Wraps a runner so each step's heap growth is measured from a collected baseline. */
function measuringRunner(inner: StepRunner, out: { step: string; peakHeapDeltaMb: number }[]): StepRunner {
  return {
    async do(name, fn) {
      gc?.()
      const base = process.memoryUsage().heapUsed
      let peak = base
      const sample = () => (peak = Math.max(peak, process.memoryUsage().heapUsed))
      const timer = setInterval(sample, 5)
      try {
        return await inner.do(name, async () => {
          const r = await fn()
          sample()
          return r
        })
      } finally {
        clearInterval(timer)
        sample()
        out.push({ step: name, peakHeapDeltaMb: Math.round(((peak - base) / 1048576) * 10) / 10 })
      }
    },
  }
}

async function scanOnce(env: CloudEnv, connectionId: string, base: StepRunner) {
  const stepMemory: { step: string; peakHeapDeltaMb: number }[] = []
  const runner = measuringRunner(base, stepMemory)
  const id = crypto.randomUUID()
  await env.DB.prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES (?, ?, 'queued', 'queued', '[\"us-east-1\"]', 'load', ?)")
    .bind(id, connectionId, Date.now())
    .run()
  resetSessions()
  const before = snapshotProxy()
  let peakHeap = process.memoryUsage().heapUsed
  let peakRss = process.memoryUsage().rss
  const sampler = setInterval(() => {
    const m = process.memoryUsage()
    peakHeap = Math.max(peakHeap, m.heapUsed)
    peakRss = Math.max(peakRss, m.rss)
  }, 25)
  const heapStart = process.memoryUsage().heapUsed
  const t0 = performance.now()
  let error: string | null = null
  try {
    await runScan(env, id, runner)
  } catch (err) {
    error = (err as Error).name
  }
  const wallMs = Math.round(performance.now() - t0)
  clearInterval(sampler)
  const scan = await env.DB.prepare('SELECT status, error, resource_count, finding_count, collectors_done, collectors_total FROM cloud_scans WHERE id = ?').bind(id).first<Record<string, unknown>>()
  const steps = (await env.DB.prepare('SELECT * FROM cloud_step_metrics WHERE scan_id = ? ORDER BY duration_ms DESC').bind(id).all<Record<string, number | string>>()).results
  const after = snapshotProxy()
  const stages = (await env.DB.prepare('SELECT status, COUNT(*) AS n FROM cloud_scan_stages WHERE scan_id = ? GROUP BY status').bind(id).all<{ status: string; n: number }>()).results
  const snap = await env.DB.prepare('SELECT MAX(LENGTH(data)) AS max_bytes, SUM(LENGTH(data)) AS total_bytes FROM cloud_snapshots WHERE scan_id = ?').bind(id).first<{ max_bytes: number; total_bytes: number }>()
  const dup = await env.DB.prepare(
    'SELECT (SELECT COUNT(*) FROM (SELECT 1 FROM cloud_changes GROUP BY connection_id, scan_id, uid, change_kind HAVING COUNT(*) > 1)) + (SELECT COUNT(*) FROM (SELECT 1 FROM cloud_snapshots GROUP BY connection_id, scan_id, kind HAVING COUNT(*) > 1)) AS n',
  ).first<{ n: number }>()
  const sum = (k: string) => steps.reduce((a, s) => a + Number(s[k] ?? 0), 0)
  const sumOrNull = (k: string) => (steps.some((s) => s[k] !== null && s[k] !== undefined) ? sum(k) : null)
  const has = (k: string) => steps.length > 0 && k in steps[0]
  const accounting = has('total_http_attempts')
    ? {
        logicalOperations: sum('operations'),
        paginatedOperations: sum('paginated_operations'),
        stsOperations: sum('sts_operations'),
        httpAttemptsLastExecution: sum('http_attempts'),
        httpAttemptsAllExecutions: sum('total_http_attempts'),
        stsHttpAllExecutions: sum('total_sts_attempts'),
        retries: sum('retries'),
        throttled: sum('throttled'),
        serverErrors: sum('server_errors'),
        clientErrors: sum('client_errors'),
        networkErrors: sum('network_errors'),
        cancelledRequests: sum('cancelled_requests'),
        stepExecutions: sum('executions'),
        d1RowsRead: sumOrNull('rows_read'),
        d1RowsWritten: sumOrNull('rows_written'),
      }
    : null
  const proxySeen = after.requests - before.requests
  return {
    scanId: id,
    status: scan?.status,
    error: scan?.error ?? error,
    resources: scan?.resource_count,
    findings: scan?.finding_count,
    progress: `${scan?.collectors_done}/${scan?.collectors_total}`,
    stageStatus: Object.fromEntries(stages.map((s) => [s.status, s.n])),
    wallMs,
    awsRequestsCounted: sum('aws_requests'),
    httpRequestsSeenByProxy: proxySeen,
    proxyStsRequests: after.sts - before.sts,
    proxyServiceRequests: after.service - before.service,
    proxyByStatus: diffCounts(after.byStatus, before.byStatus),
    proxyByOperation: diffCounts(after.byOperation, before.byOperation),
    accounting,
    accountingReconciles: accounting ? accounting.httpAttemptsAllExecutions === proxySeen : null,
    injectedFaults: after.injected - before.injected,
    injectedThrottles: after.throttled - before.throttled,
    responseBytes: after.bytesOut - before.bytesOut,
    d1Queries: sum('d1_queries'),
    maxStepMs: Math.max(...steps.map((s) => Number(s.duration_ms))),
    maxStepAwsRequests: Math.max(...steps.map((s) => Number(s.aws_requests))),
    maxStepD1Queries: Math.max(...steps.map((s) => Number(s.d1_queries))),
    maxBoundParamBytes: Math.max(...steps.map((s) => Number(s.max_param_bytes))),
    maxStepResultBytes: Math.max(...steps.map((s) => Number(s.result_bytes))),
    maxSnapshotBytes: snap?.max_bytes ?? 0,
    peakHeapDeltaMb: Math.round(((peakHeap - heapStart) / 1048576) * 10) / 10,
    maxStepHeapDeltaMb: Math.max(...stepMemory.map((s) => s.peakHeapDeltaMb)),
    heaviestSteps: [...stepMemory].sort((a, b) => b.peakHeapDeltaMb - a.peakHeapDeltaMb).slice(0, 5),
    peakRssMb: Math.round((peakRss / 1048576) * 10) / 10,
    duplicates: dup?.n ?? 0,
    slowestSteps: steps.slice(0, 5).map((s) => ({ step: s.step, duration_ms: s.duration_ms, aws_requests: s.aws_requests, d1_queries: s.d1_queries })),
  }
}

async function runSize(n: number) {
  const seedStart = performance.now()
  // --skip-seed reuses an emulator seeded earlier with --seed-only, so several runs (for example heap caps) share one seed.
  let plan: Awaited<ReturnType<typeof seed>> | 'reused' = 'reused'
  if (!skipSeed) {
    await resetMoto()
    plan = await seed(n)
  }
  const seedMs = Math.round(performance.now() - seedStart)
  const db = createTestD1()
  await applySchema(db)
  await db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('load', 'load@example.com', '', 'x', 0)").run()
  await db
    .prepare(
      "INSERT INTO cloud_connections (id, user_id, label, aws_account_id, role_arn, external_id, status, profiles, regions, template_version, created_at, updated_at) VALUES ('c1', 'load', 'load', ?, ?, 'sahaba-load', 'active', '[\"basic\",\"security\",\"reliability\"]', '[\"us-east-1\"]', 1, 0, 0)",
    )
    .bind(ACCOUNT, `arn:aws:iam::${ACCOUNT}:role/SahabaCloudIntelligenceReadOnly`)
    .run()
  const env: CloudEnv = {
    DB: db,
    SAHABA_AWS_ACCESS_KEY_ID: 'AKIAFAKELOADTEST',
    SAHABA_AWS_SECRET_ACCESS_KEY: 'fake-load-test-secret',
    SAHABA_BROKER_ROLE_ARN: `arn:aws:iam::${ACCOUNT}:role/SahabaScanBroker`,
    CLOUD_AWS_ENDPOINT: `http://127.0.0.1:${PROXY_PORT}`,
    CLOUD_ALLOW_ENDPOINT_OVERRIDE: 'true',
    CLOUD_EMULATOR_SKIP_EXTERNAL_ID_PROBE: 'true',
    CLOUD_MAX_RESOURCES: maxResources,
  }
  resetCredentialCache()
  const first = await scanOnce(env, 'c1', inlineRunner())
  // Saves the database after the first scan, for offline profiling of the analysis step.
  if (dumpDb) db.raw.exec(`VACUUM INTO '${dumpDb.replace(/'/g, '')}'`)
  if (scanCount < 2) return { size: n, seeded: plan, seedMs, firstScan: first }
  const second = await scanOnce(env, 'c1', inlineRunner())
  if (scanCount < 3) return { size: n, seeded: plan, seedMs, firstScan: first, steadyStateScan: second }
  const recovery = await scanOnce(env, 'c1', failingOnce())
  return { size: n, seeded: plan, seedMs, firstScan: first, steadyStateScan: second, retriedStepsScan: recovery }
}

if (seedOnly) {
  // Seeds moto for an external run (for example wrangler dev) and exits.
  await resetMoto()
  process.stderr.write(`seeded ${JSON.stringify(await seed(sizes[0] ?? 1000))}\n`)
  process.exit(0)
}
const quiet = console.log
console.log = () => undefined
console.warn = () => undefined
const proxy = await startProxy()
const results = []
for (const n of sizes.length ? sizes : [100, 1000, 5000]) {
  process.stderr.write(`load test: ${n} resources...\n`)
  results.push(await runSize(n))
}
proxy.close()
console.log = quiet
const report = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  faultRate: fault,
  throttleRate: throttle,
  perReservation,
  gcExposed: Boolean(gc),
  maxOldSpaceMb: process.execArgv.find((a) => a.startsWith('--max-old-space-size'))?.split('=')[1] ?? null,
  results,
}
if (outFile) writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify(report, null, 2))
