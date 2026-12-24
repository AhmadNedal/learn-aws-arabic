/**
 * Pre-pilot suite: the scenarios of docs/cloud-intelligence/PILOT_CHECKLIST.md that can be reproduced without an AWS
 * account, with mocked AWS SDK clients (aws-sdk-client-mock) and the node:sqlite D1 adapter.
 * This is mocked validation. It is not live AWS validation; the checklist lists the live steps for each scenario.
 * Retry, throttling and retry-exhaustion behavior of the real SDK is covered over HTTP in accounting.test.ts.
 */
import { AssumeRoleCommand } from '@aws-sdk/client-sts'
import { DescribeRegionsCommand, DescribeSecurityGroupsCommand, DescribeVpcsCommand } from '@aws-sdk/client-ec2'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetCredentialCache } from '../../worker/cloud/aws.ts'
import type { CloudEnv } from '../../worker/cloud/core.ts'
import { MAX_PAGES } from '../../worker/cloud/collectors/common.ts'
import { fanOutStages, resetSessions, runScan, runStageInstance, scanAccounting, startScan, type DurableStep, type StepRunner } from '../../worker/cloud/scan.ts'
import type { WorkflowBinding } from '../../worker/cloud/core.ts'
import type { D1Database } from '../../worker/db.ts'
import { mockAllClients } from '../helpers/aws-mocks.ts'
import { call, mockSts, testEnv, USER_A, USER_B } from '../helpers/env.ts'
import { ACCOUNT } from '../helpers/fixtures.ts'

const ROLE = `arn:aws:iam::${ACCOUNT}:role/SahabaCloudIntelligenceReadOnly`
let mocks: ReturnType<typeof mockAllClients>

beforeEach(() => {
  resetCredentialCache()
  resetSessions()
  for (const k of ['log', 'warn', 'error'] as const) vi.spyOn(console, k).mockImplementation(() => undefined)
  mocks = mockAllClients()
  mockSts({ accountId: ACCOUNT })
})
afterEach(() => vi.restoreAllMocks())

async function connect(env: CloudEnv, user = USER_A, profiles = ['basic'], regions = ['us-east-1']) {
  mocks.EC2Client.on(DescribeRegionsCommand).resolves({ Regions: regions.map((RegionName) => ({ RegionName })) })
  const c = (await call(env, user, 'POST', '/api/cloud/connections', { label: 'Pilot', profiles })).data.connection
  const v = await call(env, user, 'POST', `/api/cloud/connections/${c.id}/validate`, { roleArn: ROLE })
  expect(v.status).toBe(200)
  if (regions.length > 1) expect((await call(env, user, 'PATCH', `/api/cloud/connections/${c.id}`, { regions })).status).toBe(200)
  return c as { id: string; externalId: string }
}

async function scan(env: CloudEnv, connectionId: string, user = USER_A) {
  const r = await call(env, user, 'POST', `/api/cloud/connections/${connectionId}/scans`)
  expect(r.status).toBe(202)
  return (await call(env, user, 'GET', `/api/cloud/scans/${r.data.scanId}`)).data
}

const stage = (s: { stages: { region: string; collector: string; status: string; errorCode: string | null }[] }, collector: string, region = 'us-east-1') =>
  s.stages.find((x) => x.collector === collector && x.region === region)!

const regionOf = async (getClient: unknown) => (await (getClient as () => { config: { region: () => Promise<string> } })().config.region()) as string

describe('pilot: connection', () => {
  it('valid ExternalId: the scan assumes the customer role with the connection ExternalId and a 15-minute session', async () => {
    const env = await testEnv()
    const c = await connect(env)
    const sts = mockSts({ accountId: ACCOUNT })
    resetSessions()
    await scan(env, c.id)
    const customer = sts
      .commandCalls(AssumeRoleCommand)
      .map((x) => x.args[0].input)
      .find((i) => i.RoleArn === ROLE)!
    expect(customer.ExternalId).toBe(c.externalId)
    expect(customer.ExternalId).toMatch(/^sahaba-[0-9a-f-]{36}$/)
    expect(customer.DurationSeconds).toBe(900)
  })

  it('invalid ExternalId: validation fails with assume_role_denied, and a later trust change fails the scan, not the platform', async () => {
    const env = await testEnv()
    mockSts({ accountId: ACCOUNT, externalId: () => 'sahaba-some-other-value' })
    const c = (await call(env, USER_A, 'POST', '/api/cloud/connections', { label: 'X', profiles: ['basic'] })).data.connection
    const v = await call(env, USER_A, 'POST', `/api/cloud/connections/${c.id}/validate`, { roleArn: ROLE })
    expect(v.status).toBe(400)
    expect(v.data.error).toBe('assume_role_denied')
    mockSts({ accountId: ACCOUNT })
    const ok = await connect(env)
    mockSts({ accountId: ACCOUNT, externalId: () => 'sahaba-rotated' })
    resetSessions()
    const s = await scan(env, ok.id)
    expect(s.scan).toMatchObject({ status: 'failed', error: 'assume_role_denied' })
  })
})

describe('pilot: collection failures', () => {
  it('missing permissions: AccessDenied marks the stage insufficient_permission and never looks like an empty account', async () => {
    const env = await testEnv()
    const c = await connect(env)
    mocks.EC2Client.on(DescribeVpcsCommand).resolves({ Vpcs: [{ VpcId: 'vpc-1' }] })
    mocks.EC2Client.on(DescribeSecurityGroupsCommand).resolves({ SecurityGroups: [{ GroupId: 'sg-1', GroupName: 'g', VpcId: 'vpc-1', IpPermissions: [], IpPermissionsEgress: [] }] })
    await scan(env, c.id)
    mocks.EC2Client.on(DescribeSecurityGroupsCommand).rejects(Object.assign(new Error('not authorized'), { name: 'UnauthorizedOperation' }))
    const s = await scan(env, c.id)
    expect(stage(s, 'ec2-network')).toMatchObject({ status: 'insufficient_permission' })
    expect(s.scan.status).toBe('partial')
    // The security group collected earlier is kept and no removal is recorded.
    expect((await call(env, USER_A, 'GET', `/api/cloud/connections/${c.id}/resources?type=ec2.security_group`)).data.total).toBe(1)
    expect((await call(env, USER_A, 'GET', `/api/cloud/connections/${c.id}/changes?kind=removed`)).data.changes).toEqual([])
  })

  it('partial regional failure: one region fails, the other is stored, and the failed region keeps its inventory', async () => {
    const env = await testEnv()
    const c = await connect(env, USER_A, ['basic'], ['us-east-1', 'eu-west-1'])
    let failEu = false
    mocks.EC2Client.on(DescribeVpcsCommand).callsFake(async (_input: unknown, getClient: unknown) => {
      const region = await regionOf(getClient)
      if (failEu && region === 'eu-west-1') throw Object.assign(new Error('internal'), { name: 'InternalError' })
      return { Vpcs: [{ VpcId: `vpc-${region}` }] }
    })
    await scan(env, c.id)
    failEu = true
    const s = await scan(env, c.id)
    expect(stage(s, 'ec2-network', 'eu-west-1').status).toBe('failed')
    expect(stage(s, 'ec2-network', 'us-east-1').status).toBe('succeeded')
    expect(s.scan.status).toBe('partial')
    const vpcs = await call(env, USER_A, 'GET', `/api/cloud/connections/${c.id}/resources?type=ec2.vpc`)
    expect(vpcs.data.total).toBe(2)
  })

  it('AWS throttling after SDK retries: the stage fails with the error name and other stages continue', async () => {
    const env = await testEnv()
    const c = await connect(env)
    mocks.EC2Client.on(DescribeVpcsCommand).rejects(Object.assign(new Error('Rate exceeded'), { name: 'RequestLimitExceeded', $metadata: { httpStatusCode: 503 } }))
    const s = await scan(env, c.id)
    expect(stage(s, 'ec2-network')).toMatchObject({ status: 'failed', errorCode: 'RequestLimitExceeded' })
    expect(stage(s, 'ec2-compute').status).toBe('succeeded')
    expect(s.scan.status).toBe('partial')
  })

  it('pagination: follows every page, and marks the stage partial at the page cap instead of looping', async () => {
    const env = await testEnv()
    const c = await connect(env)
    mocks.EC2Client.on(DescribeVpcsCommand).callsFake((input: { NextToken?: string }) => {
      const page = Number(input.NextToken ?? 0)
      return { Vpcs: [{ VpcId: `vpc-${page}` }], NextToken: page < 2 ? String(page + 1) : undefined }
    })
    const s = await scan(env, c.id)
    expect(stage(s, 'ec2-network').status).toBe('succeeded')
    expect((await call(env, USER_A, 'GET', `/api/cloud/connections/${c.id}/resources?type=ec2.vpc`)).data.total).toBe(3)
    let calls = 0
    mocks.EC2Client.on(DescribeVpcsCommand).callsFake(() => ({ Vpcs: [{ VpcId: `vpc-${++calls}` }], NextToken: 'more' }))
    const capped = await scan(env, c.id)
    expect(calls).toBe(MAX_PAGES)
    expect(stage(capped, 'ec2-network').status).toBe('partial')
  })
})

describe('pilot: cancellation and repeated execution', () => {
  it('cancellation during persistence: the stage is written completely, then the scan stops at the next step', async () => {
    const env = await testEnv()
    const c = await connect(env)
    mocks.EC2Client.on(DescribeVpcsCommand).resolves({ Vpcs: Array.from({ length: 1200 }, (_, i) => ({ VpcId: `vpc-${i}` })) })
    const raw = env.DB
    let scanId = ''
    let triggered = false
    // Requests cancellation from inside the first inventory write, the moment persistence is under way.
    const db: D1Database = {
      prepare: (q) => raw.prepare(q),
      async batch(stmts) {
        const out = await raw.batch(stmts)
        if (!triggered && scanId) {
          triggered = true
          await raw.prepare('UPDATE cloud_scans SET cancel_requested = 1 WHERE id = ?').bind(scanId).run()
        }
        return out
      },
    }
    const e = { ...env, DB: db }
    scanId = crypto.randomUUID()
    await raw
      .prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES (?, ?, 'queued', 'queued', '[\"us-east-1\"]', 'user-a', ?)")
      .bind(scanId, c.id, Date.now())
      .run()
    await runScan(e, scanId, { do: (_n, fn) => fn() })
    const row = await raw.prepare('SELECT status FROM cloud_scans WHERE id = ?').bind(scanId).first<{ status: string }>()
    expect(row!.status).toBe('cancelled')
    const stages = await raw.prepare('SELECT collector, status FROM cloud_scan_stages WHERE scan_id = ?').bind(scanId).all<{ collector: string; status: string }>()
    expect(stages.results).toEqual([{ collector: 'ec2-network', status: 'succeeded' }])
    const vpcs = await raw.prepare("SELECT COUNT(*) AS n FROM cloud_resources WHERE type = 'ec2.vpc'").first<{ n: number }>()
    expect(vpcs!.n).toBe(1200)
    const snaps = await raw.prepare('SELECT COUNT(*) AS n FROM cloud_snapshots WHERE scan_id = ?').bind(scanId).first<{ n: number }>()
    expect(snaps!.n).toBe(0)
  })

  it('repeated workflow execution: every execution is accounted for and the result is unchanged', async () => {
    const env = await testEnv()
    const c = await connect(env)
    const twice: StepRunner = {
      async do(_n, fn) {
        await fn()
        return fn()
      },
    }
    const scanId = crypto.randomUUID()
    await env.DB.prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES (?, ?, 'queued', 'queued', '[\"us-east-1\"]', 'user-a', ?)")
      .bind(scanId, c.id, Date.now())
      .run()
    await runScan(env, scanId, twice)
    const acc = await scanAccounting(env.DB, scanId)
    expect(acc.stepExecutions).toBe(acc.steps * 2)
    const s = await call(env, USER_A, 'GET', `/api/cloud/scans/${scanId}`)
    expect(s.data.scan.collectorsDone).toBe(s.data.scan.collectorsTotal)
    expect(s.data.requests.stepExecutions).toBe(acc.stepExecutions)
  })

  it('concurrent scan attempts: exactly one of two simultaneous starts creates a scan', async () => {
    const env = await testEnv()
    const c = await connect(env)
    const results = await Promise.allSettled([startScan(env, { waitUntil: () => undefined }, USER_A.id, c.id), startScan(env, { waitUntil: () => undefined }, USER_A.id, c.id)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected').map((r) => (r as PromiseRejectedResult).reason.code)).toEqual(['scan_in_progress'])
    const active = await env.DB.prepare("SELECT COUNT(*) AS n FROM cloud_scans WHERE connection_id = ? AND status IN ('queued', 'running')").bind(c.id).first<{ n: number }>()
    expect(active!.n).toBe(1)
    // The database enforces it even if the application check is bypassed.
    await expect(env.DB.prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES ('x', ?, 'queued', 'queued', '[]', 'user-a', 0)").bind(c.id).run()).rejects.toThrow(
      /UNIQUE/,
    )
  })
})

describe('pilot: isolation and history', () => {
  it('account isolation: two users connecting the same AWS account see only their own data', async () => {
    const env = await testEnv()
    mocks.EC2Client.on(DescribeVpcsCommand).resolves({ Vpcs: [{ VpcId: 'vpc-shared' }] })
    const a = await connect(env, USER_A)
    const b = await connect(env, USER_B)
    const sa = await scan(env, a.id, USER_A)
    await scan(env, b.id, USER_B)
    for (const path of [`/api/cloud/scans/${sa.scan.id}`, `/api/cloud/connections/${a.id}/resources`, `/api/cloud/connections/${a.id}/findings`, `/api/cloud/connections/${a.id}/scans`])
      expect((await call(env, USER_B, 'GET', path)).status, path).toBe(404)
    expect((await call(env, USER_A, 'DELETE', `/api/cloud/connections/${a.id}`)).status).toBe(200)
    const rb = await call(env, USER_B, 'GET', `/api/cloud/connections/${b.id}/resources?type=ec2.vpc`)
    expect(rb.data.total).toBe(1)
    const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM cloud_resources WHERE connection_id = ?').bind(a.id).first<{ n: number }>()
    expect(left!.n).toBe(0)
  })

  it('scan history consistency: progress, counts, accounting and retention agree with stored data', async () => {
    const env = await testEnv()
    const c = await connect(env)
    // 55 old finished scans with stages and step metrics: retention must keep the latest 50 and cascade the rest.
    for (let i = 0; i < 55; i++) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
      await env.DB.prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES (?, ?, 'succeeded', 'done', '[]', 'user-a', ?)")
        .bind(id, c.id, i + 1)
        .run()
      await env.DB.prepare("INSERT INTO cloud_scan_stages (scan_id, region, collector, status, item_count, started_at, finished_at) VALUES (?, 'us-east-1', 'ec2-network', 'succeeded', 0, 0, 0)").bind(id).run()
      await env.DB.prepare("INSERT INTO cloud_step_metrics (scan_id, step, duration_ms, aws_requests, d1_queries, max_param_bytes, result_bytes, recorded_at) VALUES (?, 'plan', 1, 0, 0, 0, 0, 0)").bind(id).run()
    }
    let vpcs = 2
    mocks.EC2Client.on(DescribeVpcsCommand).callsFake(() => ({ Vpcs: Array.from({ length: vpcs }, (_, i) => ({ VpcId: `vpc-${i}` })) }))
    const seen: string[] = []
    for (let i = 0; i < 3; i++) {
      vpcs = 2 + i
      const s = await scan(env, c.id)
      seen.push(s.scan.id)
      expect(s.scan.collectorsDone).toBe(s.scan.collectorsTotal)
      expect(s.stages).toHaveLength(s.scan.collectorsTotal)
      const stored = await env.DB.prepare('SELECT COUNT(*) AS n FROM cloud_resources WHERE connection_id = ?').bind(c.id).first<{ n: number }>()
      expect(s.scan.resourceCount).toBe(stored!.n)
      const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM cloud_findings WHERE connection_id = ? AND state = 'open' AND last_scan_id = ?").bind(c.id, s.scan.id).first<{ n: number }>()
      expect(s.scan.findingCount).toBe(open!.n)
      const metricRows = await env.DB.prepare('SELECT COUNT(*) AS n FROM cloud_step_metrics WHERE scan_id = ?').bind(s.scan.id).first<{ n: number }>()
      expect(s.requests.steps).toBe(metricRows!.n)
    }
    const list = (await call(env, USER_A, 'GET', `/api/cloud/connections/${c.id}/scans`)).data.scans as { id: string; createdAt: number }[]
    expect(list.slice(0, 3).map((x) => x.id)).toEqual([...seen].reverse())
    const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM cloud_scans WHERE connection_id = ?').bind(c.id).first<{ n: number }>()
    expect(total!.n).toBe(50)
    const orphans = await env.DB.prepare(
      'SELECT (SELECT COUNT(*) FROM cloud_scan_stages WHERE scan_id NOT IN (SELECT id FROM cloud_scans)) + (SELECT COUNT(*) FROM cloud_step_metrics WHERE scan_id NOT IN (SELECT id FROM cloud_scans)) AS n',
    ).first<{ n: number }>()
    expect(orphans!.n).toBe(0)
    const added = await call(env, USER_A, 'GET', `/api/cloud/connections/${c.id}/changes?kind=added`)
    // One added event per VPC, each in the scan that first saw it (the synthetic history makes every scan record changes).
    const vpcAdds = (added.data.changes as { uid: string; scanId: string }[]).filter((x) => x.uid.includes(':ec2.vpc:'))
    expect(vpcAdds.map((x) => x.uid.split(':').pop()).sort()).toEqual(['vpc-0', 'vpc-1', 'vpc-2', 'vpc-3'])
  })
})

describe('pilot: Workflow fan-out', () => {
  /** A fake Workflow binding: each created instance runs its stage asynchronously, like a separate instance would. */
  function fakeBinding(env: CloudEnv, opts: { drop?: number } = {}) {
    const created: string[] = []
    const pending: Promise<void>[] = []
    const binding: WorkflowBinding = {
      async create({ id, params }) {
        if (created.includes(id!)) throw new Error('instance already exists')
        created.push(id!)
        const p = params as { scanId: string; region: string; collector: string; plan: Parameters<typeof runStageInstance>[2] }
        if (opts.drop !== undefined && created.length - 1 === opts.drop) return { id: id! }
        pending.push(new Promise((r) => setTimeout(r, 5)).then(() => runStageInstance(env, p.scanId, p.plan, p.region, p.collector, { do: (_n, fn) => fn() })))
        return { id: id! }
      },
      async get(id) {
        if (!created.includes(id)) throw new Error('not found')
        return { terminate: async () => undefined }
      },
    }
    return { binding, created, pending }
  }
  const durable = (): DurableStep & { names: string[] } => {
    const names: string[] = []
    return { names, do: (name, fn) => (names.push(name), fn()), sleep: async () => new Promise((r) => setTimeout(r, 5)) }
  }

  async function queued(env: CloudEnv, conn: string) {
    const id = crypto.randomUUID()
    await env.DB.prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES (?, ?, 'queued', 'queued', '[\"us-east-1\"]', 'user-a', ?)").bind(id, conn, Date.now()).run()
    return id
  }

  it('runs every stage in its own instance and gives the same result as running them in the scan instance', async () => {
    const env = await testEnv()
    const c = await connect(env)
    mocks.EC2Client.on(DescribeVpcsCommand).resolves({ Vpcs: [{ VpcId: 'vpc-1' }, { VpcId: 'vpc-2' }] })
    const inlineId = await queued(env, c.id)
    await runScan(env, inlineId, { do: (_n, fn) => fn() })
    const inline = await call(env, USER_A, 'GET', `/api/cloud/scans/${inlineId}`)

    const fanId = await queued(env, c.id)
    const { binding, created } = fakeBinding(env)
    const step = durable()
    await runScan(env, fanId, { do: step.do, fanOut: (plan) => fanOutStages(env, fanId, plan, step, binding, 5) })
    const fan = await call(env, USER_A, 'GET', `/api/cloud/scans/${fanId}`)
    expect(created).toHaveLength(fan.data.scan.collectorsTotal)
    expect(created.every((id, i) => id === `${fanId}-${i}`)).toBe(true)
    expect(fan.data.scan).toMatchObject({ status: inline.data.scan.status, resourceCount: inline.data.scan.resourceCount, findingCount: inline.data.scan.findingCount, collectorsDone: inline.data.scan.collectorsTotal })
    expect(step.names.filter((n) => n.startsWith('collect:'))).toEqual([])
  })

  it('tolerates a retried spawn step and records a stage that never reports as failed', async () => {
    const env = await testEnv()
    const c = await connect(env)
    const id = await queued(env, c.id)
    const { binding, created } = fakeBinding(env, { drop: 0 })
    const step = durable()
    let plan: Parameters<NonNullable<StepRunner['fanOut']>>[0] | null = null
    await runScan(env, id, {
      do: step.do,
      fanOut: async (p) => {
        plan = p
        // Spawn twice, as a retried step would: the second pass must not fail on existing instances.
        await fanOutStages(env, id, { ...p, stages: p.stages.slice(0, 2) }, step, binding, 5, 50).catch(() => null)
        return fanOutStages(env, id, p, step, binding, 5, 500)
      },
    })
    expect(new Set(created).size).toBe(created.length)
    const dropped = await env.DB.prepare('SELECT status, error_code FROM cloud_scan_stages WHERE scan_id = ? AND collector = ?').bind(id, plan!.stages[0].collector).first()
    expect(dropped).toEqual({ status: 'failed', error_code: 'timeout' })
    const scan = await env.DB.prepare('SELECT status FROM cloud_scans WHERE id = ?').bind(id).first<{ status: string }>()
    expect(scan!.status).toBe('partial')
  })

  it('stops waiting and cancels the scan when cancellation is requested', async () => {
    const env = await testEnv()
    const c = await connect(env)
    const id = await queued(env, c.id)
    const step = durable()
    const binding: WorkflowBinding = { create: async ({ id: i }) => ({ id: i! }), get: async () => ({ terminate: async () => undefined }) }
    setTimeout(() => void env.DB.prepare('UPDATE cloud_scans SET cancel_requested = 1 WHERE id = ?').bind(id).run(), 20)
    await runScan(env, id, { do: step.do, fanOut: (plan) => fanOutStages(env, id, plan, step, binding, 5) })
    const scan = await env.DB.prepare('SELECT status FROM cloud_scans WHERE id = ?').bind(id).first<{ status: string }>()
    expect(scan!.status).toBe('cancelled')
    expect(step.names).not.toContain('analyze')
  })
})
