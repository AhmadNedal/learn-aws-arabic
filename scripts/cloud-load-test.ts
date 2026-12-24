/**
 * Reproducible load and stress test for Cloud Intelligence scans.
 *
 * Runs the real scan runner, real collectors and the real AWS SDK v3 over HTTP against a local moto emulator,
 * through a fault-injecting proxy (HTTP 503 on a fraction of requests, to exercise SDK retries).
 * D1 is the node:sqlite adapter used by the tests. Nothing contacts real AWS or Cloudflare.
 *
 * Prerequisites:  MOTO_EC2_LOAD_DEFAULT_AMIS=false moto_server -p 5005
 * Usage:          node --experimental-strip-types scripts/cloud-load-test.ts [sizes...] [--fault=0.02] [--out=file.json]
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
const outFile = args.find((a) => a.startsWith('--out='))?.slice(6)
const seedOnly = args.includes('--seed-only')
const maxResources = args.find((a) => a.startsWith('--max-resources='))?.slice(16)

/* ------------------------------------------------------------------ fault-injecting proxy */

const proxyStats = { requests: 0, injected: 0, bytesOut: 0 }

function startProxy(): Promise<Server> {
  const server = createServer((req, res) => {
    proxyStats.requests++
    if (Math.random() < fault) {
      proxyStats.injected++
      req.resume()
      res.writeHead(503, { 'content-type': 'text/plain' })
      res.end('Service Unavailable (injected)')
      return
    }
    const up = httpRequest(`${MOTO}${req.url}`, { method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers)
      r.on('data', (c: Buffer) => (proxyStats.bytesOut += c.length))
      r.pipe(res)
    })
    up.on('error', () => {
      res.writeHead(502)
      res.end()
    })
    req.pipe(up)
  })
  return new Promise((resolve) => server.listen(PROXY_PORT, '127.0.0.1', () => resolve(server)))
}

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
  // A /27 subnet has 27 usable addresses, so instances are launched 20 at a time into successive subnets.
  for (let i = 0, b = 0; i < plan.instances; i += 20, b++) {
    const count = Math.min(20, plan.instances - i)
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

async function scanOnce(env: CloudEnv, connectionId: string, runner: StepRunner) {
  const id = crypto.randomUUID()
  await env.DB.prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES (?, ?, 'queued', 'queued', '[\"us-east-1\"]', 'load', ?)")
    .bind(id, connectionId, Date.now())
    .run()
  resetSessions()
  const before = { ...proxyStats }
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
  const steps = (
    await env.DB.prepare('SELECT step, duration_ms, aws_requests, d1_queries, max_param_bytes, result_bytes FROM cloud_step_metrics WHERE scan_id = ? ORDER BY duration_ms DESC')
      .bind(id)
      .all<Record<string, number | string>>()
  ).results
  const stages = (await env.DB.prepare('SELECT status, COUNT(*) AS n FROM cloud_scan_stages WHERE scan_id = ? GROUP BY status').bind(id).all<{ status: string; n: number }>()).results
  const snap = await env.DB.prepare('SELECT MAX(LENGTH(data)) AS max_bytes, SUM(LENGTH(data)) AS total_bytes FROM cloud_snapshots WHERE scan_id = ?').bind(id).first<{ max_bytes: number; total_bytes: number }>()
  const dup = await env.DB.prepare(
    'SELECT (SELECT COUNT(*) FROM (SELECT 1 FROM cloud_changes GROUP BY connection_id, scan_id, uid, change_kind HAVING COUNT(*) > 1)) + (SELECT COUNT(*) FROM (SELECT 1 FROM cloud_snapshots GROUP BY connection_id, scan_id, kind HAVING COUNT(*) > 1)) AS n',
  ).first<{ n: number }>()
  const sum = (k: string) => steps.reduce((a, s) => a + Number(s[k]), 0)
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
    httpRequestsSeenByProxy: proxyStats.requests - before.requests,
    injectedFaults: proxyStats.injected - before.injected,
    responseBytes: proxyStats.bytesOut - before.bytesOut,
    d1Queries: sum('d1_queries'),
    maxStepMs: Math.max(...steps.map((s) => Number(s.duration_ms))),
    maxStepAwsRequests: Math.max(...steps.map((s) => Number(s.aws_requests))),
    maxStepD1Queries: Math.max(...steps.map((s) => Number(s.d1_queries))),
    maxBoundParamBytes: Math.max(...steps.map((s) => Number(s.max_param_bytes))),
    maxStepResultBytes: Math.max(...steps.map((s) => Number(s.result_bytes))),
    maxSnapshotBytes: snap?.max_bytes ?? 0,
    peakHeapDeltaMb: Math.round(((peakHeap - heapStart) / 1048576) * 10) / 10,
    peakRssMb: Math.round((peakRss / 1048576) * 10) / 10,
    duplicates: dup?.n ?? 0,
    slowestSteps: steps.slice(0, 5),
  }
}

async function runSize(n: number) {
  await resetMoto()
  const seedStart = performance.now()
  const plan = await seed(n)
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
    CLOUD_MAX_RESOURCES: maxResources,
  }
  resetCredentialCache()
  const inline: StepRunner = { do: (_n, fn) => fn() }
  const first = await scanOnce(env, 'c1', inline)
  const second = await scanOnce(env, 'c1', inline)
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
const report = { generatedAt: new Date().toISOString(), node: process.version, faultRate: fault, results }
if (outFile) writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify(report, null, 2))
