import { DescribeRegionsCommand } from '@aws-sdk/client-ec2'
import {
  DescribeAddressesCommand,
  DescribeFlowLogsCommand,
  DescribeInstancesCommand,
  DescribeRouteTablesCommand,
  DescribeSecurityGroupsCommand,
  DescribeSubnetsCommand,
  DescribeVolumesCommand,
  DescribeVpcsCommand,
  GetEbsEncryptionByDefaultCommand,
} from '@aws-sdk/client-ec2'
import { DescribeTrailsCommand, GetEventSelectorsCommand, GetTrailStatusCommand } from '@aws-sdk/client-cloudtrail'
import { GetAccountAuthorizationDetailsCommand, GetAccountSummaryCommand } from '@aws-sdk/client-iam'
import { ListFunctionsCommand } from '@aws-sdk/client-lambda'
import { GetBucketLocationCommand, GetBucketVersioningCommand, GetPublicAccessBlockCommand, ListBucketsCommand } from '@aws-sdk/client-s3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetCredentialCache } from '../../worker/cloud/aws.ts'
import { resetSessions } from '../../worker/cloud/scan.ts'
import { mockAllClients } from '../helpers/aws-mocks.ts'
import { call, FAKE_SECRET, mockSts, testEnv, USER_A, USER_B } from '../helpers/env.ts'
import { ACCOUNT } from '../helpers/fixtures.ts'

const ROLE = `arn:aws:iam::${ACCOUNT}:role/SahabaCloudIntelligenceReadOnly`

let mocks: ReturnType<typeof mockAllClients>
let sshOpen = true

function seedAccount() {
  const ec2 = mocks.EC2Client
  ec2.on(DescribeRegionsCommand).resolves({ Regions: [{ RegionName: 'us-east-1' }] })
  ec2.on(DescribeVpcsCommand).resolves({ Vpcs: [{ VpcId: 'vpc-1', CidrBlock: '10.0.0.0/16', IsDefault: false, Tags: [{ Key: 'Name', Value: 'main' }] }] })
  ec2.on(DescribeSubnetsCommand).resolves({
    Subnets: [
      { SubnetId: 'subnet-pub', VpcId: 'vpc-1', CidrBlock: '10.0.1.0/24', AvailabilityZone: 'us-east-1a' },
      { SubnetId: 'subnet-priv', VpcId: 'vpc-1', CidrBlock: '10.0.2.0/24', AvailabilityZone: 'us-east-1b' },
    ],
  })
  ec2.on(DescribeRouteTablesCommand).resolves({
    RouteTables: [
      { RouteTableId: 'rtb-pub', VpcId: 'vpc-1', Associations: [{ SubnetId: 'subnet-pub' }], Routes: [{ DestinationCidrBlock: '0.0.0.0/0', GatewayId: 'igw-1' }] },
      { RouteTableId: 'rtb-main', VpcId: 'vpc-1', Associations: [{ Main: true }], Routes: [{ DestinationCidrBlock: '10.0.0.0/16', GatewayId: 'local' }] },
    ],
  })
  ec2.on(DescribeFlowLogsCommand).resolves({ FlowLogs: [] })
  ec2.on(DescribeSecurityGroupsCommand).callsFake(() => ({
    SecurityGroups: [
      { GroupId: 'sg-web', GroupName: 'web', VpcId: 'vpc-1', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: sshOpen ? '0.0.0.0/0' : '10.0.0.0/8' }] }], IpPermissionsEgress: [] },
    ],
  }))
  ec2.on(DescribeAddressesCommand).resolves({ Addresses: [{ AllocationId: 'eipalloc-1', PublicIp: '203.0.113.10', Domain: 'vpc' }] })
  ec2.on(DescribeInstancesCommand).resolves({
    Reservations: [
      {
        Instances: [
          {
            InstanceId: 'i-web',
            InstanceType: 't2.micro',
            State: { Name: 'running' },
            SubnetId: 'subnet-pub',
            VpcId: 'vpc-1',
            Placement: { AvailabilityZone: 'us-east-1a' },
            SecurityGroups: [{ GroupId: 'sg-web' }],
            PublicIpAddress: '198.51.100.1',
            MetadataOptions: { HttpTokens: 'optional', HttpEndpoint: 'enabled' },
            Tags: [{ Key: 'Name', Value: '<script>alert(1)</script>' }],
          },
        ],
      },
    ],
  })
  ec2.on(DescribeVolumesCommand).resolves({ Volumes: [{ VolumeId: 'vol-free', VolumeType: 'gp2', Size: 100, State: 'available', Encrypted: false, AvailabilityZone: 'us-east-1a' }] })
  ec2.on(GetEbsEncryptionByDefaultCommand).resolves({ EbsEncryptionByDefault: false })
  mocks.S3Client.on(ListBucketsCommand).resolves({ Buckets: [{ Name: 'logs-bucket', CreationDate: new Date('2024-01-01') }] })
  mocks.S3Client.on(GetBucketLocationCommand).resolves({ LocationConstraint: 'eu-west-1' as never })
  mocks.S3Client.on(GetPublicAccessBlockCommand).rejects(Object.assign(new Error('none'), { name: 'NoSuchPublicAccessBlockConfiguration' }))
  mocks.S3Client.on(GetBucketVersioningCommand).resolves({ Status: 'Enabled' })
  mocks.IAMClient.on(GetAccountSummaryCommand).resolves({ SummaryMap: { AccountMFAEnabled: 0, AccountAccessKeysPresent: 0, Users: 0 } })
  mocks.IAMClient.on(GetAccountAuthorizationDetailsCommand).resolves({ RoleDetailList: [], UserDetailList: [], Policies: [], IsTruncated: false })
  mocks.LambdaClient.on(ListFunctionsCommand).rejects(Object.assign(new Error('denied ' + FAKE_SECRET), { name: 'AccessDeniedException' }))
}

beforeEach(() => {
  resetCredentialCache()
  resetSessions()
  sshOpen = true
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  mocks = mockAllClients()
  mockSts({ accountId: ACCOUNT })
  seedAccount()
})
afterEach(() => vi.restoreAllMocks())

async function activeConnection(env: Awaited<ReturnType<typeof testEnv>>) {
  const c = (await call(env, USER_A, 'POST', '/api/cloud/connections', { label: 'Main', profiles: ['basic', 'security', 'reliability', 'workload'] })).data.connection
  const v = await call(env, USER_A, 'POST', `/api/cloud/connections/${c.id}/validate`, { roleArn: ROLE })
  expect(v.status).toBe(200)
  return c.id as string
}

async function scan(env: Awaited<ReturnType<typeof testEnv>>, id: string) {
  const r = await call(env, USER_A, 'POST', `/api/cloud/connections/${id}/scans`)
  expect(r.status).toBe(202)
  return (await call(env, USER_A, 'GET', `/api/cloud/scans/${r.data.scanId}`)).data
}

describe('end-to-end scan (mocked AWS)', () => {
  it('collects inventory, records stage status, and produces evidence-backed findings', async () => {
    const env = await testEnv()
    const id = await activeConnection(env)
    const s = await scan(env, id)
    expect(s.scan.status).toBe('partial')
    const lambda = s.stages.find((x: { collector: string }) => x.collector === 'lambda')
    expect(lambda.status).toBe('insufficient_permission')
    expect(lambda.errorCode).toBe('AccessDeniedException')
    expect(lambda.errorOperation).toBe('Lambda.ListFunctions')
    expect(JSON.stringify(s)).not.toContain(FAKE_SECRET)
    expect(s.stages.filter((x: { status: string }) => x.status === 'succeeded').length).toBeGreaterThan(10)

    const res = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/resources?type=ec2.instance`)
    expect(res.data.total).toBe(1)
    expect(res.data.resources[0].name).toBe('<script>alert(1)</script>')

    const f = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/findings`)
    const ids = f.data.findings.map((x: { rule_id: string }) => x.rule_id)
    for (const rule of [
      'sec.sg.ssh_open',
      'sec.ec2.imdsv1',
      'cost.ebs.unattached',
      'cost.ec2.unused_eip',
      'sec.s3.public_access_block',
      'sec.iam.root_mfa',
      'sec.vpc.flow_logs',
      'sec.ebs.default_encryption_off',
      'cost.ec2.previous_generation',
    ]) {
      expect(ids, rule).toContain(rule)
    }
    const ssh = f.data.findings.find((x: { rule_id: string }) => x.rule_id === 'sec.sg.ssh_open')
    expect(ssh.severity).toBe('high')
    expect(ssh.evidence[0].value.cidrs).toContain('0.0.0.0/0')
    const vol = f.data.findings.find((x: { rule_id: string }) => x.rule_id === 'cost.ebs.unattached')
    expect(vol.impact.currentMonthlyUsd).toBe(10)
    expect(vol.impact.costComponent).toContain('vol-free#storage')
    // Data for a rule whose collector was denied is reported as missing, not as passed.
    expect(ids).not.toContain('sec.lambda.deprecated_runtime')

    const o = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/overview`)
    expect(o.data.summary.securityScore).toBeGreaterThanOrEqual(0)
    expect(o.data.summary.securityScore).toBeLessThan(100)
    expect(o.data.summary.savings.monthlyUsd).toBeGreaterThan(10)

    const arch = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/architecture`)
    const nodeTypes = arch.data.graph.nodes.map((n: { type: string }) => n.type)
    expect(nodeTypes).toContain('ec2.instance')
    expect(nodeTypes).toContain('s3.bucket')
    expect(arch.data.graph.zones.map((z: { kind: string }) => z.kind)).toEqual(expect.arrayContaining(['region', 'vpc', 'az', 'public-subnet']))
    const inst = arch.data.graph.nodes.find((n: { type: string }) => n.type === 'ec2.instance')
    expect(inst.subnetId).toBe('subnet-pub')
    expect(inst.publicSubnet).toBe(true)

    const wa = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/wa`)
    expect(wa.data.wa.data.pillars).toHaveLength(6)
    const report = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/report`)
    expect(report.data.findings.length).toBe(f.data.findings.length)
    expect(report.text).not.toContain('externalId')
    expect(report.text).not.toContain(FAKE_SECRET)
  })

  it('records drift and resolves fixed findings on the next scan', async () => {
    const env = await testEnv()
    const id = await activeConnection(env)
    await scan(env, id)
    const first = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/changes`)
    expect(first.data.changes).toEqual([])

    sshOpen = false
    const s2 = await scan(env, id)
    expect(s2.scan.status).toBe('partial')
    const changes = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/changes?scan=${s2.scan.id}`)
    expect(changes.data.changes).toHaveLength(1)
    expect(changes.data.changes[0].change_kind).toBe('modified')
    expect(changes.data.changes[0].categories).toEqual(['security'])
    expect(changes.data.changes[0].paths[0]).toMatch(/^config\.ingress\.0\.cidrs/)

    const open = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/findings`)
    expect(open.data.findings.map((x: { rule_id: string }) => x.rule_id)).not.toContain('sec.sg.ssh_open')
    const resolved = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/findings?state=resolved`)
    expect(resolved.data.findings.map((x: { rule_id: string }) => x.rule_id)).toContain('sec.sg.ssh_open')

    const snaps = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/architecture/snapshots`)
    expect(snaps.data.snapshots).toHaveLength(2)
    const cmp = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/architecture/compare?base=${snaps.data.snapshots[1].id}&target=${snaps.data.snapshots[0].id}`)
    expect(cmp.data.diff.addedNodes).toEqual([])

    const history = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/scans`)
    expect(history.data.scans).toHaveLength(2)
  })

  it('keeps inventory when a collector fails instead of treating resources as deleted', async () => {
    const env = await testEnv()
    const id = await activeConnection(env)
    await scan(env, id)
    mocks.EC2Client.on(DescribeInstancesCommand).rejects(Object.assign(new Error('slow down'), { name: 'RequestLimitExceeded' }))
    const s2 = await scan(env, id)
    expect(s2.stages.find((x: { collector: string }) => x.collector === 'ec2-compute').status).toBe('failed')
    const res = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/resources?type=ec2.instance`)
    expect(res.data.total).toBe(1)
    const changes = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/changes?kind=removed`)
    expect(changes.data.changes).toEqual([])
  })

  it('fails the scan cleanly when the role can no longer be assumed', async () => {
    const env = await testEnv()
    const id = await activeConnection(env)
    resetSessions()
    resetCredentialCache()
    mockSts({ accountId: '000000000000' })
    const s = await scan(env, id)
    expect(s.scan.status).toBe('failed')
    expect(s.scan.error).toBe('assume_role_denied')
    const c = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}`)
    expect(c.data.connection.status).toBe('error')
  })

  it('names the refused call when CloudTrail is denied, and keeps a trail whose detail call is refused', async () => {
    const env = await testEnv()
    const id = await activeConnection(env)
    const denied = () => Object.assign(new Error('denied'), { name: 'AccessDeniedException', $metadata: { httpStatusCode: 400 } })
    mocks.CloudTrailClient.on(DescribeTrailsCommand).rejects(denied())
    const s1 = await scan(env, id)
    const ct1 = s1.stages.find((x: { collector: string }) => x.collector === 'cloudtrail')
    expect(ct1).toMatchObject({ status: 'insufficient_permission', errorCode: 'AccessDeniedException', errorOperation: 'CloudTrail.DescribeTrails' })

    const arn = `arn:aws:cloudtrail:us-east-1:${ACCOUNT}:trail/org-trail`
    mocks.CloudTrailClient.on(DescribeTrailsCommand).resolves({ trailList: [{ Name: 'org-trail', TrailARN: arn, HomeRegion: 'us-east-1', IsMultiRegionTrail: true, IsOrganizationTrail: true }] })
    mocks.CloudTrailClient.on(GetTrailStatusCommand).resolves({ IsLogging: true })
    mocks.CloudTrailClient.on(GetEventSelectorsCommand).rejects(denied())
    const s2 = await scan(env, id)
    const ct2 = s2.stages.find((x: { collector: string }) => x.collector === 'cloudtrail')
    expect(ct2).toMatchObject({ status: 'partial', itemCount: 1, errorOperation: 'CloudTrail.GetEventSelectors' })
    const res = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/resources?type=cloudtrail.trail`)
    expect(res.data.total).toBe(1)
    // Missing data is not a finding: the trail check reports no data instead of "CloudTrail disabled".
    const f = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/findings`)
    expect(f.data.findings.map((x: { rule_id: string }) => x.rule_id)).not.toContain('sec.cloudtrail.enabled')
  })

  it('reads CloudTrail from the first scanned region, so a region-deny policy on us-east-1 does not hide it', async () => {
    const env = await testEnv()
    mocks.EC2Client.on(DescribeRegionsCommand).resolves({ Regions: [{ RegionName: 'eu-north-1' }, { RegionName: 'us-east-1' }] })
    const id = await activeConnection(env)
    expect((await call(env, USER_A, 'PATCH', `/api/cloud/connections/${id}`, { regions: ['eu-north-1'] })).status).toBe(200)
    const regions: string[] = []
    mocks.CloudTrailClient.on(DescribeTrailsCommand).callsFake(async (_input: unknown, getClient: () => { config: { region: () => Promise<string> } }) => {
      regions.push(await getClient().config.region())
      return { trailList: [] }
    })
    const s = await scan(env, id)
    expect(s.stages.find((x: { collector: string }) => x.collector === 'cloudtrail').status).toBe('succeeded')
    expect(regions).toEqual(['eu-north-1'])
  })

  it('flags a region where every stage was refused as blocked as a whole', async () => {
    const env = await testEnv()
    const id = await activeConnection(env)
    const s = await scan(env, id)
    for (const c of ['ec2-compute', 'lambda', 'rds']) {
      await env.DB.prepare("INSERT INTO cloud_scan_stages (scan_id, region, collector, status, item_count, error_code, started_at, finished_at) VALUES (?, 'us-east-2', ?, 'insufficient_permission', 0, 'AccessDenied', 0, 0)").bind(s.scan.id, c).run()
    }
    const v = (await call(env, USER_A, 'GET', `/api/cloud/scans/${s.scan.id}`)).data.verification
    expect(v.checks.find((x: { id: string }) => x.id === 'regions_blocked')).toMatchObject({ state: 'warn', items: ['us-east-2'] })
    // A region with one refused stage among successful ones is a missing permission, not a blocked region.
    expect(v.checks.find((x: { id: string }) => x.id === 'regions_blocked').items).not.toContain('us-east-1')
  })

  it('fails only the scan when the platform identity is missing, leaving the connection active', async () => {
    const env = await testEnv()
    const id = await activeConnection(env)
    resetSessions()
    resetCredentialCache()
    delete (env as { SAHABA_AWS_SECRET_ACCESS_KEY?: string }).SAHABA_AWS_SECRET_ACCESS_KEY
    const s = await scan(env, id)
    expect(s.scan.status).toBe('failed')
    expect(s.scan.error).toBe('platform_not_configured')
    const c = await call(env, USER_A, 'GET', `/api/cloud/connections/${id}`)
    expect(c.data.connection.status).toBe('active')
    expect(c.data.connection.lastError).toBeNull()
  })

  it('verifies a finished scan: incomplete stages, read-only calls and evidence', async () => {
    const env = await testEnv()
    const id = await activeConnection(env)
    const s = await scan(env, id)
    const v = s.verification
    const check = (k: string) => v.checks.find((x: { id: string }) => x.id === k)
    expect(v.state).toBe('fail')
    expect(check('stages_complete').state).toBe('fail')
    expect(check('stages_complete').items.some((x: string) => x.startsWith('lambda@'))).toBe(true)
    // The SDK mock bypasses the HTTP middleware, so no per-operation counts exist yet: the check cannot prove anything.
    expect(check('read_only').state).toBe('warn')
    expect(check('platform_limits').state).toBe('pass')
    expect(check('evidence').state).toBe('pass')
    const setOps = (ops: Record<string, number>) => env.DB.prepare("UPDATE cloud_step_metrics SET operation_counts = ? WHERE scan_id = ? AND step = 'plan'").bind(JSON.stringify(ops), s.scan.id).run()
    const readOnly = async () => (await call(env, USER_A, 'GET', `/api/cloud/scans/${s.scan.id}`)).data.verification.checks.find((x: { id: string }) => x.id === 'read_only')
    await setOps({ 'STS.AssumeRole': 2, 'EC2.DescribeInstances': 3, 'S3.ListBuckets': 1, 'IAM.GetAccountAuthorizationDetails': 1 })
    expect(await readOnly()).toMatchObject({ state: 'pass', values: { requests: 7, operations: 4, nonRead: 0 } })
    // A recorded call that is not a read fails the read-only check and is named.
    await setOps({ 'EC2.DescribeInstances': 3, 'EC2.TerminateInstances': 1 })
    expect(await readOnly()).toMatchObject({ state: 'fail', items: ['EC2.TerminateInstances'] })
    // Another user cannot see the scan or its verification.
    expect((await call(env, USER_B, 'GET', `/api/cloud/scans/${s.scan.id}`)).status).toBe(404)
  })

  it('shows aggregate platform metrics to the configured operator only, without identifiers', async () => {
    const env = await testEnv({ SAHABA_ADMIN_EMAILS: ' Ops@Example.com , user-a@example.com ' })
    const id = await activeConnection(env)
    await scan(env, id)
    expect((await call(env, USER_B, 'GET', '/api/cloud/admin/metrics')).status).toBe(404)
    expect((await call(env, USER_B, 'GET', '/api/cloud/status')).data.operator).toBe(false)
    expect((await call(env, USER_A, 'GET', '/api/cloud/status')).data.operator).toBe(true)
    const r = await call(env, USER_A, 'GET', '/api/cloud/admin/metrics?days=30')
    expect(r.status).toBe(200)
    const m = r.data.metrics
    expect(m.days).toBe(30)
    expect(m.scans.total).toBe(1)
    expect(m.scans.byStatus.partial).toBe(1)
    expect(m.requests.steps).toBeGreaterThan(0)
    expect(m.stages.problems.find((p: { collector: string }) => p.collector === 'lambda')).toMatchObject({ code: 'AccessDeniedException', operation: 'Lambda.ListFunctions' })
    const text = JSON.stringify(m)
    expect(text).not.toContain(id)
    expect(text).not.toContain(ACCOUNT)
    expect(text).not.toContain('user-a')
    // Without the setting nobody is an operator.
    const plain = await testEnv()
    expect((await call(plain, USER_A, 'GET', '/api/cloud/admin/metrics')).status).toBe(404)
  })

  it('caps scans per AWS account and platform-wide, and checks ownership before spending a connection allowance', async () => {
    const env = await testEnv({ CLOUD_INLINE_SCANS: 'true' })
    const a = await activeConnection(env)
    // Another user connects the same AWS account (possible only if its trust policy allows it).
    const b = (await call(env, USER_B, 'POST', '/api/cloud/connections', { label: 'Same account', profiles: ['basic'] })).data.connection.id
    expect((await call(env, USER_B, 'POST', `/api/cloud/connections/${b}/validate`, { roleArn: ROLE })).status).toBe(200)
    await env.DB.prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES ('00000000-0000-4000-8000-0000000000aa', ?, 'running', 'collecting', '[]', 'user-a', ?)").bind(a, Date.now()).run()
    const r = await call(env, USER_B, 'POST', `/api/cloud/connections/${b}/scans`)
    expect(r).toMatchObject({ status: 409, data: { error: 'scan_in_progress' } })
    // Platform-wide ceiling.
    const busy = await testEnv({ CLOUD_INLINE_SCANS: 'true', CLOUD_MAX_ACTIVE_SCANS: '1' })
    const x = await activeConnection(busy)
    await busy.DB.prepare("INSERT INTO cloud_connections (id, user_id, label, status, external_id, profiles, regions, template_version, created_at, updated_at) SELECT '00000000-0000-4000-8000-0000000000bb', 'user-b', 'Other', 'active', 'sahaba-other', profiles, regions, template_version, created_at, updated_at FROM cloud_connections WHERE id = ?").bind(x).run()
    await busy.DB.prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES ('00000000-0000-4000-8000-0000000000cc', '00000000-0000-4000-8000-0000000000bb', 'running', 'collecting', '[]', 'user-b', ?)").bind(Date.now()).run()
    expect(await call(busy, USER_A, 'POST', `/api/cloud/connections/${x}/scans`)).toMatchObject({ status: 503, data: { error: 'platform_busy' } })
    // A stranger probing a connection id gets 404 and does not use up the owner's allowance.
    const own = await testEnv({ CLOUD_INLINE_SCANS: 'true' })
    const y = await activeConnection(own)
    for (let i = 0; i < 7; i++) expect((await call(own, USER_B, 'POST', `/api/cloud/connections/${y}/scans`)).status).toBe(404)
    expect((await call(own, USER_A, 'POST', `/api/cloud/connections/${y}/scans`)).status).toBe(202)
  })

  it('answers malformed paging and path input with 4xx, not 500', async () => {
    const env = await testEnv()
    const id = await activeConnection(env)
    await scan(env, id)
    expect((await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/findings?offset=Infinity`)).status).toBe(200)
    expect((await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/findings?offset=1.5`)).status).toBe(200)
    expect((await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/resources/%E0%A4%A`)).status).toBe(400)
  })

  it('prevents concurrent scans, supports cancel, and isolates scans between users', async () => {
    const env = await testEnv({ CLOUD_INLINE_SCANS: 'true' })
    const id = await activeConnection(env)
    // Queue a scan without running it by inserting the row directly.
    await env.DB.prepare("INSERT INTO cloud_scans (id, connection_id, status, phase, regions, requested_by, created_at) VALUES ('00000000-0000-4000-8000-000000000001', ?, 'queued', 'queued', '[]', 'user-a', ?)")
      .bind(id, Date.now())
      .run()
    const r = await call(env, USER_A, 'POST', `/api/cloud/connections/${id}/scans`)
    expect(r.data.error).toBe('scan_in_progress')
    expect((await call(env, USER_B, 'GET', '/api/cloud/scans/00000000-0000-4000-8000-000000000001')).status).toBe(404)
    expect((await call(env, USER_B, 'POST', '/api/cloud/scans/00000000-0000-4000-8000-000000000001/cancel')).status).toBe(404)
    expect((await call(env, USER_A, 'POST', '/api/cloud/scans/00000000-0000-4000-8000-000000000001/cancel')).status).toBe(200)
    const s = await call(env, USER_A, 'GET', '/api/cloud/scans/00000000-0000-4000-8000-000000000001')
    expect(s.data.scan.status).toBe('cancelled')
  })

  it('returns 503 when no scan runner is configured', async () => {
    const env = await testEnv({ CLOUD_INLINE_SCANS: undefined })
    const id = await activeConnection(env)
    const r = await call(env, USER_A, 'POST', `/api/cloud/connections/${id}/scans`)
    expect(r.status).toBe(503)
    expect(r.data.error).toBe('scans_unavailable')
  })
})
