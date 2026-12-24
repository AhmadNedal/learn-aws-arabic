/**
 * Regression tests for the security and scalability hardening: sensitive metadata, idempotency and cancellation.
 */
import { GetStagesCommand } from '@aws-sdk/client-api-gateway'
import { GetStagesCommand as GetV2StagesCommand, GetApisCommand } from '@aws-sdk/client-apigatewayv2'
import { GetRestApisCommand } from '@aws-sdk/client-api-gateway'
import { ListDistributionsCommand } from '@aws-sdk/client-cloudfront'
import { DescribeVpcsCommand, DescribeRegionsCommand, EC2Client, DescribeSecurityGroupsCommand } from '@aws-sdk/client-ec2'
import { DescribeServicesCommand, DescribeTaskDefinitionCommand, ListClustersCommand, ListServicesCommand } from '@aws-sdk/client-ecs'
import { ListEventBusesCommand, ListRulesCommand, ListTargetsByRuleCommand } from '@aws-sdk/client-eventbridge'
import { ListFunctionsCommand } from '@aws-sdk/client-lambda'
import { DescribeStateMachineCommand, ListStateMachinesCommand } from '@aws-sdk/client-sfn'
import { ListSubscriptionsCommand } from '@aws-sdk/client-sns'
import { mockClient } from 'aws-sdk-client-mock'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetCredentialCache } from '../../worker/cloud/aws.ts'
import type { CloudEnv } from '../../worker/cloud/core.ts'
import { buildTemplate, SENSITIVE_METADATA_ACTIONS } from '../../worker/cloud/permissions.ts'
import { advisorContext } from '../../worker/cloud/router.ts'
import { resetSessions, runScan, type StepRunner } from '../../worker/cloud/scan.ts'
import { scrubResponse, stripForbiddenKeys } from '../../worker/cloud/sensitive.ts'
import { mockAllClients } from '../helpers/aws-mocks.ts'
import { BROKER_ARN, call, mockSts, testEnv, USER_A } from '../helpers/env.ts'
import { ACCOUNT } from '../helpers/fixtures.ts'

const CANARY = 'CANARY-SECRET-7f3a9c'
const ROLE = `arn:aws:iam::${ACCOUNT}:role/SahabaCloudIntelligenceReadOnly`
let logs: string[] = []

beforeEach(() => {
  resetCredentialCache()
  resetSessions()
  logs = []
  for (const k of ['log', 'warn', 'error'] as const) vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(' ')))
  mockSts({ accountId: ACCOUNT })
})
afterEach(() => vi.restoreAllMocks())

async function dumpDb(env: CloudEnv) {
  const tables = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>()
  let text = ''
  for (const t of tables.results) text += JSON.stringify((await env.DB.prepare(`SELECT * FROM ${t.name}`).all()).results)
  return text
}

async function activeConnection(env: CloudEnv, profiles: string[]) {
  mockClient(EC2Client)
    .on(DescribeRegionsCommand)
    .resolves({ Regions: [{ RegionName: 'us-east-1' }] })
  const c = (await call(env, USER_A, 'POST', '/api/cloud/connections', { label: 'H', profiles })).data.connection
  expect((await call(env, USER_A, 'POST', `/api/cloud/connections/${c.id}/validate`, { roleArn: ROLE })).status).toBe(200)
  return c.id as string
}

function seedSecrets(mocks: ReturnType<typeof mockAllClients>) {
  mocks.LambdaClient.on(ListFunctionsCommand).resolves({
    Functions: [{ FunctionName: 'api', FunctionArn: `arn:aws:lambda:us-east-1:${ACCOUNT}:function:api`, Runtime: 'nodejs22.x', Environment: { Variables: { DB_PASSWORD: CANARY } } }],
  })
  mocks.ECSClient.on(ListClustersCommand).resolves({ clusterArns: [`arn:aws:ecs:us-east-1:${ACCOUNT}:cluster/main`] })
  mocks.ECSClient.on(ListServicesCommand).resolves({ serviceArns: [`arn:aws:ecs:us-east-1:${ACCOUNT}:service/main/web`] })
  mocks.ECSClient.on(DescribeServicesCommand).resolves({
    services: [{ serviceArn: `arn:aws:ecs:us-east-1:${ACCOUNT}:service/main/web`, serviceName: 'web', taskDefinition: `arn:aws:ecs:us-east-1:${ACCOUNT}:task-definition/web:3` }],
  })
  mocks.ECSClient.on(DescribeTaskDefinitionCommand).resolves({
    taskDefinition: {
      family: 'web',
      revision: 3,
      containerDefinitions: [
        {
          name: 'app',
          environment: [
            { name: 'API_KEY', value: CANARY },
            { name: 'X', value: CANARY },
          ],
          secrets: [{ name: 'S', valueFrom: `arn:aws:secretsmanager:us-east-1:${ACCOUNT}:secret:${CANARY}` }],
          environmentFiles: [{ type: 's3', value: `arn:aws:s3:::${CANARY}/app.env` }],
          repositoryCredentials: { credentialsParameter: CANARY },
          logConfiguration: { logDriver: 'awslogs' },
        },
      ],
    },
  })
  mocks.APIGatewayClient.on(GetRestApisCommand).resolves({ items: [{ id: 'r1', name: 'rest' }] })
  mocks.APIGatewayClient.on(GetStagesCommand).resolves({ item: [{ stageName: 'prod', variables: { token: CANARY } }] })
  mocks.ApiGatewayV2Client.on(GetApisCommand).resolves({ Items: [{ ApiId: 'h1', Name: 'http' }] })
  mocks.ApiGatewayV2Client.on(GetV2StagesCommand).resolves({ Items: [{ StageName: '$default', StageVariables: { token: CANARY } }] })
  mocks.CloudFrontClient.on(ListDistributionsCommand).resolves({
    DistributionList: {
      Items: [
        {
          Id: 'D1',
          ARN: 'arn:aws:cloudfront::x:distribution/D1',
          Origins: { Quantity: 1, Items: [{ Id: 'o', DomainName: 'origin.example.com', CustomHeaders: { Quantity: 1, Items: [{ HeaderName: 'X-Origin-Secret', HeaderValue: CANARY }] } }] },
        },
      ] as never,
    },
  })
  mocks.EventBridgeClient.on(ListEventBusesCommand).resolves({ EventBuses: [{ Name: 'default', Arn: `arn:aws:events:us-east-1:${ACCOUNT}:event-bus/default` }] })
  mocks.EventBridgeClient.on(ListRulesCommand).resolves({ Rules: [{ Name: 'r', Arn: `arn:aws:events:us-east-1:${ACCOUNT}:rule/r` }] })
  mocks.EventBridgeClient.on(ListTargetsByRuleCommand).resolves({
    Targets: [
      { Id: 't', Arn: `arn:aws:lambda:us-east-1:${ACCOUNT}:function:api`, Input: `{"key":"${CANARY}"}`, HttpParameters: { HeaderParameters: { Authorization: CANARY }, QueryStringParameters: { token: CANARY } } },
      { Id: 'u', Arn: `arn:aws:lambda:us-east-1:${ACCOUNT}:function:api`, InputTransformer: { InputPathsMap: { a: '$.a' }, InputTemplate: `{"secret":"${CANARY}"}` } },
    ],
  })
  mocks.SFNClient.on(ListStateMachinesCommand).resolves({ stateMachines: [{ stateMachineArn: `arn:aws:states:us-east-1:${ACCOUNT}:stateMachine:flow`, name: 'flow' }] })
  mocks.SFNClient.on(DescribeStateMachineCommand).resolves({ definition: `{"States":{"A":{"Resource":"arn:aws:lambda:us-east-1:${ACCOUNT}:function:api","Parameters":{"password":"${CANARY}"}}}}`, type: 'STANDARD' })
  mocks.SNSClient.on(ListSubscriptionsCommand).resolves({
    Subscriptions: [
      { Protocol: 'email', Endpoint: `${CANARY}@example.com`, TopicArn: `arn:aws:sns:us-east-1:${ACCOUNT}:t` },
      { Protocol: 'sms', Endpoint: `+1555${CANARY}`, TopicArn: `arn:aws:sns:us-east-1:${ACCOUNT}:t` },
      { Protocol: 'https', Endpoint: `https://hooks.example.com/${CANARY}`, TopicArn: `arn:aws:sns:us-east-1:${ACCOUNT}:t` },
    ],
  })
}

describe('sensitive AWS metadata', () => {
  it('denies secret-bearing APIs unless the workload profile is chosen', () => {
    const st = (profiles: Parameters<typeof buildTemplate>[0]['profiles']) =>
      (buildTemplate({ brokerRoleArn: BROKER_ARN, externalId: 'x', profiles }) as any).Resources.SahabaReadOnlyRole.Properties.Policies[0].PolicyDocument.Statement as { Sid: string; Action: string | string[] }[]
    const basic = st(['basic', 'security'])
    expect([basic.find((s) => s.Sid === 'ReadConfiguration')!.Action].flat()).not.toEqual(expect.arrayContaining(['lambda:ListFunctions']))
    expect(basic.find((s) => s.Sid === 'DenyWorkloadSecrets')!.Action).toEqual(SENSITIVE_METADATA_ACTIONS)
    const workload = st(['basic', 'workload'])
    expect([workload.find((s) => s.Sid === 'ReadConfiguration')!.Action].flat()).toEqual(expect.arrayContaining(SENSITIVE_METADATA_ACTIONS))
    expect(workload.find((s) => s.Sid === 'DenyWorkloadSecrets')).toBeUndefined()
  })

  it('scrubs responses and guards persistence', () => {
    const r = scrubResponse({
      Functions: [{ Environment: { Variables: { A: CANARY, B: CANARY } } }],
      containerDefinitions: [{ environment: [{ value: CANARY }], secrets: [{}] }],
      definition: `arn:aws:lambda:us-east-1:${ACCOUNT}:function:f ${CANARY}`,
      Protocol: 'email',
      Endpoint: CANARY,
    })
    expect(JSON.stringify(r)).not.toContain(CANARY)
    expect((r as any).Functions[0].EnvironmentVariableCount).toBe(2)
    expect((r as any).containerDefinitions[0]).toMatchObject({ environmentCount: 1, secretsCount: 1 })
    expect((r as any).DefinitionResourceArns).toEqual([`arn:aws:lambda:us-east-1:${ACCOUNT}:function:f`])
    const cfg = { a: 1, nested: { Environment: CANARY, list: [{ password: CANARY }] } }
    expect(stripForbiddenKeys(cfg)).toBe(2)
    expect(JSON.stringify(cfg)).not.toContain(CANARY)
  })

  it('never stores, logs, reports or sends a secret from any collector to the advisor', async () => {
    const env = await testEnv()
    const id = await activeConnection(env, ['basic', 'security', 'reliability', 'workload'])
    const mocks = mockAllClients()
    seedSecrets(mocks)
    const r = await call(env, USER_A, 'POST', `/api/cloud/connections/${id}/scans`)
    // A second scan with changed configs, so drift events (before and after values) exist for the secret-bearing resources.
    mocks.LambdaClient.on(ListFunctionsCommand).resolves({
      Functions: [{ FunctionName: 'api', FunctionArn: `arn:aws:lambda:us-east-1:${ACCOUNT}:function:api`, Runtime: 'nodejs20.x', Environment: { Variables: { DB_PASSWORD: CANARY, NEW: CANARY } } }],
    })
    const r2 = await call(env, USER_A, 'POST', `/api/cloud/connections/${id}/scans`)
    const scan = await call(env, USER_A, 'GET', `/api/cloud/scans/${r.data.scanId}`)
    const scan2 = await call(env, USER_A, 'GET', `/api/cloud/scans/${r2.data.scanId}`)
    expect(['succeeded', 'partial']).toContain(scan.data.scan.status)
    const texts = [await dumpDb(env), logs.join('\n'), scan.text, scan2.text, (await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/scans`)).text]
    for (const path of ['overview', 'resources?limit=500', 'findings', 'changes', 'changes?kind=modified', 'architecture', 'report', 'wa', 'dr', 'costs', 'rules'])
      texts.push((await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/${path}`)).text)
    // Every resource detail view (config, edges, findings, change history).
    const uids = (await env.DB.prepare('SELECT uid FROM cloud_resources').all<{ uid: string }>()).results.map((x) => x.uid)
    for (const uid of uids) texts.push((await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/resources/${encodeURIComponent(uid)}`)).text)
    texts.push(JSON.stringify(await advisorContext(env, id, ['us-east-1'])))
    const modified = await env.DB.prepare("SELECT COUNT(*) AS n FROM cloud_changes WHERE change_kind = 'modified' AND type = 'lambda.function'").first<{ n: number }>()
    expect(modified!.n).toBe(1)
    for (const t of texts) expect(t).not.toContain(CANARY)
    const fn = await env.DB.prepare("SELECT config FROM cloud_resources WHERE type = 'lambda.function'").first<{ config: string }>()
    expect(JSON.parse(fn!.config).environmentVariableCount).toBe(2)
    const td = await env.DB.prepare("SELECT config FROM cloud_resources WHERE type = 'ecs.task_definition'").first<{ config: string }>()
    expect(JSON.parse(td!.config)).toMatchObject({ environmentVariableCount: 2, secretReferenceCount: 1, logging: true })
    const sfnEdge = await env.DB.prepare("SELECT COUNT(*) AS n FROM cloud_relationships WHERE from_uid LIKE '%sfn.state_machine%' AND to_uid LIKE '%lambda.function:api'").first<{ n: number }>()
    expect(sfnEdge!.n).toBe(1)
  })

  it('does not call secret-bearing APIs without the workload profile', async () => {
    const env = await testEnv()
    const id = await activeConnection(env, ['basic', 'security'])
    const mocks = mockAllClients()
    seedSecrets(mocks)
    await call(env, USER_A, 'POST', `/api/cloud/connections/${id}/scans`)
    expect(mocks.LambdaClient.commandCalls(ListFunctionsCommand)).toHaveLength(0)
    expect(mocks.ECSClient.commandCalls(DescribeTaskDefinitionCommand)).toHaveLength(0)
    expect(mocks.SFNClient.commandCalls(DescribeStateMachineCommand)).toHaveLength(0)
  })
})

/** Executes every step twice, as a Workflow retry after a failure at the end of a step would. */
const twice: StepRunner = {
  async do(_name, fn) {
    await fn()
    return fn()
  },
}
/** Runs every step, then throws once (side effects done, result lost), then retries. */
function failingOnce(): StepRunner {
  const failed = new Set<string>()
  return {
    async do(name, fn) {
      for (;;) {
        const r = await fn()
        if (failed.has(name)) return r
        failed.add(name)
      }
    },
  }
}

async function queuedScan(env: CloudEnv, connectionId: string) {
  const id = crypto.randomUUID()
  await env.DB.prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES (?, ?, 'queued', 'queued', '[\"us-east-1\"]', 'user-a', ?)")
    .bind(id, connectionId, Date.now())
    .run()
  return id
}

async function counts(env: CloudEnv) {
  const q = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())!.n
  return {
    changes: await q('SELECT COUNT(*) AS n FROM cloud_changes'),
    findings: await q('SELECT COUNT(*) AS n FROM cloud_findings'),
    events: await q('SELECT COUNT(*) AS n FROM cloud_finding_events'),
    snapshots: await q('SELECT COUNT(*) AS n FROM cloud_snapshots'),
    stages: await q('SELECT COUNT(*) AS n FROM cloud_scan_stages'),
    metrics: await q('SELECT COUNT(*) AS n FROM cloud_step_metrics'),
    resources: await q('SELECT COUNT(*) AS n FROM cloud_resources'),
  }
}

describe('workflow idempotency', () => {
  async function scenario(runner: StepRunner) {
    const env = await testEnv()
    const conn = await activeConnection(env, ['basic', 'security'])
    const mocks = mockAllClients()
    let open = true
    mocks.EC2Client.on(DescribeVpcsCommand).resolves({ Vpcs: [{ VpcId: 'vpc-1' }] })
    mocks.EC2Client.on(DescribeSecurityGroupsCommand).callsFake(() => ({
      SecurityGroups: [{ GroupId: 'sg-1', GroupName: 'g', VpcId: 'vpc-1', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: open ? '0.0.0.0/0' : '10.0.0.0/8' }] }] }],
    }))
    const s1 = await queuedScan(env, conn)
    await runScan(env, s1, runner)
    open = false
    const s2 = await queuedScan(env, conn)
    await runScan(env, s2, runner)
    const scans = await env.DB.prepare('SELECT id, status, collectors_done, collectors_total, collectors_failed FROM cloud_scans ORDER BY created_at').all<{
      id: string
      status: string
      collectors_done: number
      collectors_total: number
      collectors_failed: number
    }>()
    return { env, c: await counts(env), scans: scans.results, s2 }
  }

  it('produces identical results when every step runs twice or fails once after its side effects', async () => {
    const once = await scenario({ do: (_n, fn) => fn() })
    for (const runner of [twice, failingOnce()]) {
      const again = await scenario(runner)
      expect(again.c).toEqual(once.c)
      expect(again.scans.map((s) => s.status)).toEqual(once.scans.map((s) => s.status))
      for (const s of again.scans) expect(s.collectors_done).toBe(s.collectors_total)
    }
    // Second scan: exactly one change (the security group) and one resolved event, no duplicates.
    const ch = await once.env.DB.prepare('SELECT change_kind FROM cloud_changes WHERE scan_id = ?').bind(once.s2).all()
    expect(ch.results).toEqual([{ change_kind: 'modified' }])
    const snaps = await once.env.DB.prepare('SELECT scan_id, kind, COUNT(*) AS n FROM cloud_snapshots GROUP BY scan_id, kind HAVING n > 1').all()
    expect(snaps.results).toEqual([])
  })

  it('ignores a repeated execution of a finished scan', async () => {
    const { env, scans, c } = await scenario({ do: (_n, fn) => fn() })
    await runScan(env, scans[1].id, { do: (_n, fn) => fn() })
    expect(await counts(env)).toEqual(c)
    const after = await env.DB.prepare('SELECT status FROM cloud_scans WHERE id = ?').bind(scans[1].id).first<{ status: string }>()
    expect(after!.status).toBe(scans[1].status)
  })
})

describe('cancellation', () => {
  it('stops a collector during an AWS request, persists nothing from it, and stops the scan', async () => {
    const env = await testEnv({ CLOUD_CANCEL_POLL_MS: '20' })
    const conn = await activeConnection(env, ['basic'])
    const mocks = mockAllClients()
    const scanId = await queuedScan(env, conn)
    mocks.EC2Client.on(DescribeVpcsCommand).callsFake(async () => {
      await env.DB.prepare('UPDATE cloud_scans SET cancel_requested = 1 WHERE id = ?').bind(scanId).run()
      await new Promise((r) => setTimeout(r, 120))
      return { Vpcs: Array.from({ length: 5 }, (_, i) => ({ VpcId: `vpc-${i}` })) }
    })
    await runScan(env, scanId, { do: (_n, fn) => fn() })
    const scan = await env.DB.prepare('SELECT status FROM cloud_scans WHERE id = ?').bind(scanId).first<{ status: string }>()
    expect(scan!.status).toBe('cancelled')
    const stage = await env.DB.prepare('SELECT status, error_code FROM cloud_scan_stages WHERE scan_id = ?').bind(scanId).all()
    expect(stage.results).toEqual([{ status: 'skipped', error_code: 'cancelled' }])
    expect((await counts(env)).resources).toBe(0)
    expect((await counts(env)).snapshots).toBe(0)
  })

  it('terminates the Workflow instance and keeps the cancelled status if a running step finishes later', async () => {
    const terminate = vi.fn(async () => undefined)
    const env = await testEnv({ CLOUD_INLINE_SCANS: undefined, SCAN_WORKFLOW: { create: vi.fn(async ({ id }) => ({ id: id! })), get: vi.fn(async () => ({ terminate })) } })
    const conn = await activeConnection(env, ['basic'])
    mockAllClients()
    const r = await call(env, USER_A, 'POST', `/api/cloud/connections/${conn}/scans`)
    expect(r.status).toBe(202)
    expect((await call(env, USER_A, 'POST', `/api/cloud/scans/${r.data.scanId}/cancel`)).status).toBe(200)
    expect(terminate).toHaveBeenCalledOnce()
    // A step that was already running cannot revive the scan.
    await runScan(env, r.data.scanId, { do: (_n, fn) => fn() })
    const s = await call(env, USER_A, 'GET', `/api/cloud/scans/${r.data.scanId}`)
    expect(s.data.scan.status).toBe('cancelled')
    expect(s.data.stages).toEqual([])
  })

  it('stops between steps and keeps completed stages consistent', async () => {
    const env = await testEnv()
    const conn = await activeConnection(env, ['basic'])
    mockAllClients()
      .EC2Client.on(DescribeVpcsCommand)
      .resolves({ Vpcs: [{ VpcId: 'vpc-1' }] })
    const scanId = await queuedScan(env, conn)
    let n = 0
    await runScan(env, scanId, {
      async do(name, fn) {
        const out = await fn()
        if (name.startsWith('collect:') && ++n === 2) await env.DB.prepare('UPDATE cloud_scans SET cancel_requested = 1 WHERE id = ?').bind(scanId).run()
        return out
      },
    })
    const scan = await env.DB.prepare('SELECT status, collectors_done FROM cloud_scans WHERE id = ?').bind(scanId).first<{ status: string; collectors_done: number }>()
    expect(scan).toEqual({ status: 'cancelled', collectors_done: 2 })
    expect((await counts(env)).snapshots).toBe(0)
    expect((await counts(env)).resources).toBeGreaterThan(0)
  })

  it('marks the scan failed when the Workflow cannot be created', async () => {
    const env = await testEnv({ CLOUD_INLINE_SCANS: undefined, SCAN_WORKFLOW: { create: vi.fn(async () => Promise.reject(new Error('boom'))), get: vi.fn() } })
    const conn = await activeConnection(env, ['basic'])
    const r = await call(env, USER_A, 'POST', `/api/cloud/connections/${conn}/scans`)
    expect(r.status).toBe(503)
    const s = await env.DB.prepare('SELECT status, error FROM cloud_scans').first()
    expect(s).toEqual({ status: 'failed', error: 'scans_unavailable' })
  })
})

describe('step instrumentation', () => {
  it('records duration, AWS requests, D1 queries and payload sizes once per step', async () => {
    const env = await testEnv()
    const conn = await activeConnection(env, ['basic'])
    mockAllClients()
      .EC2Client.on(DescribeVpcsCommand)
      .resolves({ Vpcs: [{ VpcId: 'vpc-1' }] })
    const scanId = await queuedScan(env, conn)
    await runScan(env, scanId, twice)
    const rows = (
      await env.DB.prepare('SELECT step, aws_requests, d1_queries, max_param_bytes, result_bytes FROM cloud_step_metrics WHERE scan_id = ?')
        .bind(scanId)
        .all<{ step: string; aws_requests: number; d1_queries: number; max_param_bytes: number; result_bytes: number }>()
    ).results
    const steps = rows.map((r) => r.step)
    expect(new Set(steps).size).toBe(steps.length)
    expect(steps).toEqual(expect.arrayContaining(['plan', 'collect:us-east-1:ec2-network', 'reconcile', 'analyze', 'finalize']))
    const net = rows.find((r) => r.step === 'collect:us-east-1:ec2-network')!
    expect(net.aws_requests).toBeGreaterThan(5)
    expect(net.d1_queries).toBeGreaterThan(0)
    expect(net.max_param_bytes).toBeGreaterThan(0)
    expect(rows.every((r) => r.result_bytes < 1_000_000)).toBe(true)
  })
})
