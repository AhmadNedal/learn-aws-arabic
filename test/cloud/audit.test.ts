/**
 * Regression tests for defects found in the production-readiness audit.
 */
import { DescribeFileSystemsCommand, DescribeMountTargetsCommand } from '@aws-sdk/client-efs'
import { CloudTrailClient, DescribeTrailsCommand, GetEventSelectorsCommand, GetTrailStatusCommand } from '@aws-sdk/client-cloudtrail'
import { DescribeRegionsCommand, DescribeSecurityGroupsCommand, DescribeVpcsCommand, EC2Client } from '@aws-sdk/client-ec2'
import { GetAccountAuthorizationDetailsCommand, GetAccountSummaryCommand } from '@aws-sdk/client-iam'
import { AssumeRoleCommand, STSClient } from '@aws-sdk/client-sts'
import { mockClient } from 'aws-sdk-client-mock'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aggregateSavings, runRules } from '../../src/cloud/engine.ts'
import { handleAuth } from '../../worker/auth.ts'
import { collectorContext, RequestBudget, resetCredentialCache } from '../../worker/cloud/aws.ts'
import { efsCollector } from '../../worker/cloud/collectors/data.ts'
import { cloudTrailCollector, iamCollector } from '../../worker/cloud/collectors/governance.ts'
import { networkCollector } from '../../worker/cloud/collectors/network.ts'
import { classifyAwsError } from '../../worker/cloud/core.ts'
import { buildTemplate } from '../../worker/cloud/permissions.ts'
import { resetSessions } from '../../worker/cloud/scan.ts'
import { mockAllClients } from '../helpers/aws-mocks.ts'
import { BROKER_ARN, call, mockSts, testEnv, USER_A } from '../helpers/env.ts'
import { ACCOUNT, migratedDb, res } from '../helpers/fixtures.ts'

const session = { accountId: ACCOUNT, credentials: { accessKeyId: 'a', secretAccessKey: 'b', sessionToken: 'c' } }
const ROLE = `arn:aws:iam::${ACCOUNT}:role/SahabaCloudIntelligenceReadOnly`

beforeEach(() => {
  resetCredentialCache()
  resetSessions()
  for (const k of ['log', 'warn', 'error'] as const) vi.spyOn(console, k).mockImplementation(() => undefined)
})
afterEach(() => vi.restoreAllMocks())

const input = (resources: ReturnType<typeof res>[], extra: Partial<Parameters<typeof runRules>[0]> = {}) => ({
  accountId: ACCOUNT,
  profiles: ['basic' as const, 'security' as const, 'reliability' as const, 'workload' as const],
  regions: ['us-east-1'],
  resources,
  relationships: [],
  metrics: [],
  costs: [],
  metricsCollected: false,
  costsCollected: false,
  collectedTypes: [...new Set(resources.map((r) => r.type))],
  ...extra,
})
const status = (out: ReturnType<typeof runRules>, rule: string, uid?: string) => out.results.find((r) => r.ruleId === rule && (!uid || r.resourceUid === uid))?.status

describe('IAM template', () => {
  it('scopes apigateway:GET to API and stage listings and denies API keys and exports', () => {
    const tpl = buildTemplate({ brokerRoleArn: BROKER_ARN, externalId: 'x', profiles: ['basic'] }) as any
    const st = tpl.Resources.SahabaReadOnlyRole.Properties.Policies[0].PolicyDocument.Statement as { Sid: string; Effect: string; Action: string | string[]; Resource: string | string[] }[]
    const apigw = st.find((x) => x.Sid === 'ReadApiGatewayConfiguration')!
    expect(apigw.Resource).not.toContain('*')
    expect(apigw.Resource).toContain('arn:aws:apigateway:*::/restapis')
    const deny = st.find((x) => x.Sid === 'DenyApiGatewaySecrets')!
    expect(deny.Effect).toBe('Deny')
    expect(deny.Resource).toContain('arn:aws:apigateway:*::/apikeys/*')
    expect(st.filter((x) => x.Effect === 'Allow' && [x.Action].flat().includes('apigateway:GET') && [x.Resource].flat().includes('*'))).toEqual([])
  })
})

describe('AWS error handling', () => {
  it('treats credential errors as failures, not disabled regions', () => {
    expect(classifyAwsError({ name: 'OptInRequired' })).toBe('region_disabled')
    for (const name of ['AuthFailure', 'UnrecognizedClientException', 'InvalidClientTokenId']) expect(classifyAwsError({ name })).toBe('aws_error')
  })

  it('stops a collector at the request budget instead of exceeding Worker subrequest limits', async () => {
    const ec2 = mockClient(EC2Client)
    ec2.onAnyCommand().resolves({})
    const ctx = collectorContext({ DB: null as never }, session, 'us-east-1', new RequestBudget(3))
    await expect(networkCollector.run(ctx)).rejects.toMatchObject({ name: 'RequestBudgetExceeded' })
  })
})

describe('collector completeness', () => {
  it('marks a stage partial when an item cap drops resources', async () => {
    const efs = mockAllClients().EFSClient
    efs.on(DescribeFileSystemsCommand).resolves({ FileSystems: Array.from({ length: 101 }, (_, i) => ({ FileSystemId: `fs-${i}`, Tags: [] }) as never) })
    efs.on(DescribeMountTargetsCommand).resolves({ MountTargets: [] })
    const out = await efsCollector.run(collectorContext({ DB: null as never }, session, 'us-east-1'))
    expect(out.resources).toHaveLength(100)
    expect(out.partial).toBe(true)
    expect(out.warnings[0]).toBe('efs:file_systems:cap_100')
  })

  it('keeps internet-open rules when security group permissions are truncated', async () => {
    const ec2 = mockAllClients().EC2Client
    const perms = Array.from({ length: 120 }, (_, i) => ({ IpProtocol: 'tcp', FromPort: 1000 + i, ToPort: 1000 + i, IpRanges: [{ CidrIp: `10.0.${i}.0/24` }] }))
    perms.push({ IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [...Array.from({ length: 60 }, (_, i) => ({ CidrIp: `10.1.${i}.0/24` })), { CidrIp: '0.0.0.0/0' }] })
    ec2.on(DescribeSecurityGroupsCommand).resolves({ SecurityGroups: [{ GroupId: 'sg-1', GroupName: 'big', VpcId: 'vpc-1', IpPermissions: perms, IpPermissionsEgress: [] }] })
    ec2.on(DescribeVpcsCommand).resolves({ Vpcs: [] })
    const out = await networkCollector.run(collectorContext({ DB: null as never }, session, 'us-east-1'))
    const sg = out.resources.find((r) => r.type === 'ec2.security_group')!
    expect(status(runRules(input([sg])), 'sec.sg.ssh_open')).toBe('failed')
  })

  it('treats users in an admin group as administrators', async () => {
    const iam = mockAllClients().IAMClient
    iam.on(GetAccountSummaryCommand).resolves({ SummaryMap: {} })
    iam.on(GetAccountAuthorizationDetailsCommand).resolves({
      UserDetailList: [{ UserName: 'alice', Arn: 'arn:aws:iam::123456789012:user/alice', GroupList: ['Admins'] }],
      GroupDetailList: [{ GroupName: 'Admins', AttachedManagedPolicies: [{ PolicyArn: 'arn:aws:iam::aws:policy/AdministratorAccess' }] }],
      RoleDetailList: [],
      Policies: [],
      IsTruncated: false,
    })
    const out = await iamCollector.run(collectorContext({ DB: null as never }, session, 'us-east-1'))
    const alice = out.resources.find((r) => r.type === 'iam.user')!
    expect(alice.config.hasAdminAccess).toBe(true)
    expect(alice.config.adminViaGroup).toEqual(['Admins'])
  })

  it('finds a multi-region trail whose home region is not scanned', async () => {
    const ct = mockClient(CloudTrailClient)
    ct.on(DescribeTrailsCommand).resolves({ trailList: [{ Name: 'org', TrailARN: 'arn:aws:cloudtrail:eu-west-1:123456789012:trail/org', HomeRegion: 'eu-west-1', IsMultiRegionTrail: true }] })
    ct.on(GetTrailStatusCommand).resolves({ IsLogging: true })
    ct.on(GetEventSelectorsCommand).resolves({ EventSelectors: [{ IncludeManagementEvents: true }] })
    const out = await cloudTrailCollector.run(collectorContext({ DB: null as never }, session, 'us-east-1'))
    expect(cloudTrailCollector.scope).toBe('global')
    expect(ct.commandCalls(DescribeTrailsCommand)[0].args[0].input.includeShadowTrails).toBe(true)
    expect(out.resources[0].region).toBe('global')
    expect(status(runRules(input(out.resources)), 'sec.cloudtrail.enabled')).toBe('passed')
  })
})

describe('rule accuracy', () => {
  it('reports an all-traffic rule once instead of under every port rule', () => {
    const sg = res('ec2.security_group', 'sg', { isDefault: false, egress: [], ingress: [{ protocol: '-1', fromPort: null, toPort: null, cidrs: ['0.0.0.0/0'], ipv6Cidrs: [] }] })
    const out = runRules(input([sg]))
    expect(status(out, 'sec.sg.all_traffic_open')).toBe('failed')
    for (const r of ['sec.sg.ssh_open', 'sec.sg.rdp_open', 'sec.sg.db_ports_open']) expect(status(out, r)).toBe('passed')
  })

  it('honors account-level S3 Block Public Access', () => {
    const b = res('s3.bucket', 'b', { blockPublicAcls: false, ignorePublicAcls: false, blockPublicPolicy: false, restrictPublicBuckets: false, accessLogging: false }, { region: 'global' })
    const on = res('s3.account_settings', 'public-access-block', { blockPublicAcls: true, ignorePublicAcls: true, blockPublicPolicy: true, restrictPublicBuckets: true, known: true }, { region: 'global' })
    expect(status(runRules(input([b, on])), 'sec.s3.public_access_block')).toBe('passed')
    const unknown = { ...on, config: { known: false } }
    expect(status(runRules(input([b, unknown])), 'sec.s3.public_access_block')).toBe('needs_review')
  })

  it('does not ask a log bucket to log itself', () => {
    const logs = res('s3.bucket', 'logs', { accessLogging: false }, { region: 'global' })
    const app = res('s3.bucket', 'app', { accessLogging: true }, { region: 'global' })
    const out = runRules(input([logs, app], { relationships: [{ from: app.uid, to: logs.uid, kind: 'logs_to', confidence: 'confirmed', evidence: 'x' }] }))
    expect(status(out, 'sec.s3.access_logging', logs.uid)).toBe('not_applicable')
  })

  it('evaluates runtime and EKS support against the scan date', () => {
    const fn = res('lambda.function', 'f', { runtime: 'nodejs20.x' })
    expect(status(runRules(input([fn], { now: Date.UTC(2026, 0, 1) })), 'sec.lambda.deprecated_runtime')).toBe('passed')
    expect(status(runRules(input([fn], { now: Date.UTC(2026, 2, 15) })), 'sec.lambda.deprecated_runtime')).toBe('needs_review')
    expect(status(runRules(input([fn], { now: Date.UTC(2026, 11, 1) })), 'sec.lambda.deprecated_runtime')).toBe('failed')
    const eks = res('eks.cluster', 'c', { version: '1.31' })
    expect(status(runRules(input([eks], { now: Date.UTC(2025, 5, 1) })), 'sec.eks.version')).toBe('passed')
    expect(status(runRules(input([eks], { now: Date.UTC(2026, 0, 1) })), 'sec.eks.version')).toBe('failed')
  })

  it('does not price spot, Windows or licensed-engine resources with Linux on-demand prices', () => {
    const metric = (uid: string) => ({ uid, metric: 'CPUUtilization', stat: 'Average', periodSeconds: 3600, start: 0, end: 0, points: 336, average: 0.5, maximum: 1, p95: 1, trendPerDay: 0 })
    const spot = res('ec2.instance', 'i-spot', { state: 'running', instanceType: 'm5.large', lifecycle: 'spot' })
    const win = res('ec2.instance', 'i-win', { state: 'running', instanceType: 'm5.large', platform: 'Windows' })
    const out = runRules(input([spot, win], { metrics: [metric(spot.uid), metric(win.uid)], metricsCollected: true }))
    for (const uid of [spot.uid, win.uid]) {
      const r = out.results.find((x) => x.ruleId === 'cost.ec2.idle' && x.resourceUid === uid)!
      expect(r.status).toBe('failed')
      expect(r.impact).toBeNull()
    }
    const oracle = res('rds.instance', 'db', { engine: 'oracle-se2', instanceClass: 'db.m4.large', multiAz: false })
    const prev = runRules(input([oracle])).results.find((x) => x.ruleId === 'cost.rds.previous_generation')!
    expect(prev.status).toBe('failed')
    expect(prev.impact).toBeNull()
  })

  it('counts gp2 conversion only for gp2 volumes', () => {
    const gp3 = res('ec2.volume', 'v', { volumeType: 'gp3', sizeGiB: 10, state: 'in-use' })
    expect(status(runRules(input([gp3])), 'cost.ebs.gp2_to_gp3')).toBe('not_applicable')
  })

  it('needs complete data before concluding that something is missing', () => {
    const inst = res('ec2.instance', 'i-1', { state: 'running' })
    const prot = res('backup.protection', 'protected-resources', { resourceArns: [] })
    const partial = runRules(input([inst, prot], { completeTypes: ['ec2.instance'] }))
    expect(status(partial, 'rel.backup.ec2')).toBe('insufficient_data')
    expect(status(partial, 'sec.cloudtrail.enabled')).toBe('insufficient_data')
    expect(status(runRules(input([inst, prot])), 'rel.backup.ec2')).toBe('failed')
  })

  it('keeps low-confidence savings out of the headline total', () => {
    const imp = (component: string, cur: number) => ({ currentMonthlyUsd: cur, proposedMonthlyUsd: 0, costComponent: component, methodology: '', priceSource: '', assumptions: [] })
    const uid = `${ACCOUNT}:us-east-1:ec2.snapshot:s`
    const s = aggregateSavings([
      { impact: imp('a', 100), category: 'cost', resourceUid: uid, confidence: 'low' },
      { impact: imp('b', 10), category: 'cost', resourceUid: uid, confidence: 'high' },
      { impact: imp('b', 50), category: 'cost', resourceUid: uid, confidence: 'low' },
    ])
    expect(s.monthlyUsd).toBe(10)
    expect(s.potentialMonthlyUsd).toBe(100)
  })
})

describe('scan safety', () => {
  async function connected(env: Awaited<ReturnType<typeof testEnv>>) {
    mockClient(EC2Client)
      .on(DescribeRegionsCommand)
      .resolves({ Regions: [{ RegionName: 'us-east-1' }] })
    const c = (await call(env, USER_A, 'POST', '/api/cloud/connections', { label: 'A', profiles: ['basic'] })).data.connection
    expect((await call(env, USER_A, 'POST', `/api/cloud/connections/${c.id}/validate`, { roleArn: ROLE })).status).toBe(200)
    return c.id as string
  }
  const scan = async (env: Awaited<ReturnType<typeof testEnv>>, id: string) => {
    const r = await call(env, USER_A, 'POST', `/api/cloud/connections/${id}/scans`)
    return (await call(env, USER_A, 'GET', `/api/cloud/scans/${r.data.scanId}`)).data
  }

  it('fails a scan in which every stage was skipped', async () => {
    mockSts({ accountId: ACCOUNT })
    const env = await testEnv()
    const id = await connected(env)
    const mocks = mockAllClients()
    for (const m of Object.values(mocks)) m.onAnyCommand().rejects(Object.assign(new Error('opt in'), { name: 'OptInRequired' }))
    const s = await scan(env, id)
    expect(s.stages.every((x: { status: string }) => x.status === 'skipped')).toBe(true)
    expect(s.scan.status).toBe('failed')
    expect(s.scan.error).toBe('no_data_collected')
  })

  it('enforces the per-connection inventory limit and reports it', async () => {
    mockSts({ accountId: ACCOUNT })
    const env = await testEnv({ CLOUD_MAX_RESOURCES: '3' })
    const id = await connected(env)
    const mocks = mockAllClients()
    mocks.EC2Client.on(DescribeVpcsCommand).resolves({ Vpcs: Array.from({ length: 5 }, (_, i) => ({ VpcId: `vpc-${i}` })) })
    const s = await scan(env, id)
    const net = s.stages.find((x: { collector: string }) => x.collector === 'ec2-network')
    expect(net.status).toBe('partial')
    expect(net.errorCode).toBe('inventory_limit')
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM cloud_resources').first<{ n: number }>()
    expect(n!.n).toBeLessThanOrEqual(3)
  })

  it('reports the request budget as a stage error', async () => {
    mockSts({ accountId: ACCOUNT })
    // Three requests cover the plan step's STS calls (customer role, identity, ExternalId probe) but not a full collector.
    const env = await testEnv({ CLOUD_REQUEST_BUDGET: '3' })
    const id = await connected(env)
    mockAllClients()
    const s = await scan(env, id)
    expect(s.stages.find((x: { collector: string }) => x.collector === 'ec2-network').errorCode).toBe('request_budget')
  })

  it('assumes the new role after re-validation instead of reusing cached credentials', async () => {
    const sts = mockSts({ accountId: ACCOUNT })
    const env = await testEnv()
    const id = await connected(env)
    mockAllClients()
    await scan(env, id)
    const other = `arn:aws:iam::${ACCOUNT}:role/OtherReadOnly`
    expect((await call(env, USER_A, 'POST', `/api/cloud/connections/${id}/validate`, { roleArn: other })).status).toBe(200)
    await scan(env, id)
    const assumed = sts.commandCalls(AssumeRoleCommand).map((c) => c.args[0].input.RoleArn)
    expect(assumed.at(-1)).toBe(other)
    expect(sts.commandCalls(AssumeRoleCommand).every((c) => c.args[0].input.RoleArn === BROKER_ARN || c.args[0].input.ExternalId)).toBe(true)
  })

  it('removes every cloud row when the account is deleted', async () => {
    mockSts({ accountId: ACCOUNT })
    const db = await migratedDb()
    const reg = await handleAuth(
      '/api/auth/register',
      new Request('https://x.test/api/auth/register', { method: 'POST', body: JSON.stringify({ email: 'del@example.com', password: 'long-password-1' }), headers: { 'content-type': 'application/json' } }),
      db,
    )
    const cookie = reg.headers.get('set-cookie')!.split(';')[0]
    const user = (await reg.json()) as { user: { id: string } }
    const env = await testEnv()
    env.DB = db
    const u = { id: user.user.id, email: 'del@example.com', name: '', created_at: 0 }
    mockClient(EC2Client)
      .on(DescribeRegionsCommand)
      .resolves({ Regions: [{ RegionName: 'us-east-1' }] })
    const c = (await call(env, u, 'POST', '/api/cloud/connections', { label: 'A', profiles: ['basic'] })).data.connection
    await call(env, u, 'POST', `/api/cloud/connections/${c.id}/validate`, { roleArn: ROLE })
    mockAllClients()
    await call(env, u, 'POST', `/api/cloud/connections/${c.id}/scans`)
    const del = await handleAuth('/api/me', new Request('https://x.test/api/me', { method: 'DELETE', headers: { cookie } }), db)
    expect(del.status).toBe(200)
    for (const t of ['cloud_connections', 'cloud_scans', 'cloud_resources', 'cloud_findings', 'cloud_audit_log', 'cloud_snapshots']) {
      const n = await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>()
      expect(n!.n, t).toBe(0)
    }
  })
})

describe('STS credentials', () => {
  it('does not send an empty session token for the platform key', async () => {
    const sts = mockClient(STSClient)
    sts.on(AssumeRoleCommand).resolves({ Credentials: { AccessKeyId: 'ASIA', SecretAccessKey: 's', SessionToken: 't', Expiration: new Date(Date.now() + 900_000) } })
    const { assumeCustomerRole } = await import('../../worker/cloud/aws.ts')
    const env = await testEnv()
    await assumeCustomerRole(env, ROLE, 'ext', 'test').catch(() => undefined)
    const first = sts.commandCalls(AssumeRoleCommand)[0]
    const creds = await (first.thisValue as STSClient).config.credentials()
    expect(creds.sessionToken).toBeUndefined()
  })
})
