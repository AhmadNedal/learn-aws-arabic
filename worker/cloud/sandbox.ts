/**
 * The lab: one simulated AWS account per user, stored as JSON. Cloud Intelligence scans it through a simulated EC2 API
 * that answers the same Describe calls the real collectors make, so the inventory, rules and findings are produced by
 * exactly the code that scans real accounts. No request ever leaves the platform.
 */
import {
  DescribeAddressesCommand,
  DescribeFlowLogsCommand,
  DescribeInstancesCommand,
  DescribeInternetGatewaysCommand,
  DescribeNatGatewaysCommand,
  DescribeNetworkAclsCommand,
  DescribeRouteTablesCommand,
  DescribeSecurityGroupsCommand,
  DescribeSnapshotsCommand,
  DescribeSubnetsCommand,
  DescribeVolumesCommand,
  DescribeVpcEndpointsCommand,
  DescribeVpcsCommand,
  EC2Client,
  GetEbsEncryptionByDefaultCommand,
  type IpPermission,
} from '@aws-sdk/client-ec2'
import type { PermissionProfile } from '../../src/cloud/model.ts'
import {
  applyAction,
  archOf,
  costSummary,
  SANDBOX_ACCOUNT_ID,
  SANDBOX_PROFILES,
  SANDBOX_REGION,
  type SandboxActionInput,
  SandboxError,
  seedState,
  settle,
  type SimRule,
  type SimState,
  webServerMission,
} from '../../src/cloud/sandbox.ts'
import type { D1Database } from '../db.ts'
import type { CollectorContext } from './collectors/common.ts'
import { getConnection, type ConnectionRecord } from './connections.ts'
import { audit, CloudError, type CloudErrorCode, newId } from './core.ts'
import { TEMPLATE_VERSION } from './permissions.ts'

export async function loadSandbox(db: D1Database, connectionId: string, now = Date.now()): Promise<SimState | null> {
  const r = await db.prepare('SELECT state FROM cloud_sandboxes WHERE connection_id = ?').bind(connectionId).first<{ state: string }>()
  if (!r) return null
  const s = JSON.parse(r.state) as SimState
  if (settle(s, now)) await saveSandbox(db, connectionId, s)
  return s
}

async function saveSandbox(db: D1Database, connectionId: string, s: SimState) {
  await db.prepare('UPDATE cloud_sandboxes SET state = ?, updated_at = ? WHERE connection_id = ?').bind(JSON.stringify(s), Date.now(), connectionId).run()
}

async function findSandbox(db: D1Database, userId: string): Promise<string | null> {
  const r = await db.prepare("SELECT id FROM cloud_connections WHERE user_id = ? AND kind = 'sandbox' LIMIT 1").bind(userId).first<{ id: string }>()
  return r?.id ?? null
}

/** The user's lab account, created on first use. It does not count towards the limit of real connections. */
export async function ensureSandbox(db: D1Database, userId: string): Promise<ConnectionRecord> {
  const existing = await findSandbox(db, userId)
  if (existing) return getConnection(db, userId, existing)
  const id = newId()
  const now = Date.now()
  const profiles: PermissionProfile[] = [...SANDBOX_PROFILES]
  await db.batch([
    db
      .prepare(
        "INSERT INTO cloud_connections (id, user_id, label, aws_account_id, external_id, status, profiles, regions, available_regions, template_version, cost_enabled, metrics_enabled, last_validated_at, created_at, updated_at, kind) VALUES (?, ?, 'sandbox', ?, ?, 'active', ?, ?, ?, ?, 0, 0, ?, ?, ?, 'sandbox')",
      )
      .bind(id, userId, SANDBOX_ACCOUNT_ID, `sandbox-${crypto.randomUUID()}`, JSON.stringify(profiles), JSON.stringify([SANDBOX_REGION]), JSON.stringify([SANDBOX_REGION]), TEMPLATE_VERSION, now, now, now),
    db.prepare('INSERT INTO cloud_sandboxes (connection_id, state, updated_at) VALUES (?, ?, ?)').bind(id, JSON.stringify(seedState(now)), now),
  ])
  await audit(db, userId, 'connection_created', 'success', id, 'sandbox')
  return getConnection(db, userId, id)
}

/** Mission 2: a scan taken after the last change, with no failing security or cost finding. */
async function cleanupMission(db: D1Database, connectionId: string, s: SimState) {
  const scan = await db
    .prepare("SELECT id, created_at, status FROM cloud_scans WHERE connection_id = ? AND status IN ('succeeded', 'partial') ORDER BY created_at DESC LIMIT 1")
    .bind(connectionId)
    .first<{ id: string; created_at: number; status: string }>()
  const fresh = Boolean(scan && scan.created_at >= s.changedAt)
  const failing = scan
    ? ((await db.prepare("SELECT COUNT(*) AS n FROM cloud_findings WHERE connection_id = ? AND state = 'open' AND result = 'failed' AND category IN ('security', 'cost')").bind(connectionId).first<{ n: number }>())?.n ?? 0)
    : null
  const steps = [
    { id: 'scanned', done: fresh },
    { id: 'no_failures', done: fresh && failing === 0 },
  ]
  return { done: steps.every((x) => x.done), steps, failing, lastScanAt: scan?.created_at ?? null }
}

export async function sandboxView(db: D1Database, userId: string) {
  const c = await ensureSandbox(db, userId)
  const s = (await loadSandbox(db, c.id))!
  const now = Date.now()
  return { connectionId: c.id, state: s, cost: costSummary(s, now), now, missions: { webServer: webServerMission(s), cleanup: await cleanupMission(db, c.id, s) } }
}

export async function sandboxAction(db: D1Database, userId: string, action: SandboxActionInput) {
  const id = await findSandbox(db, userId)
  if (!id) throw new CloudError('not_found', 404)
  const s = (await loadSandbox(db, id))!
  let next: SimState
  try {
    next = applyAction(s, action)
  } catch (err) {
    if (err instanceof SandboxError) throw new CloudError(`sandbox_${err.code}` as CloudErrorCode, 409)
    throw err
  }
  await saveSandbox(db, id, next)
  return sandboxView(db, userId)
}

// ---------- simulated EC2 API ----------

const tagList = (name: string | null) => (name ? [{ Key: 'Name', Value: name }] : [])
const OS_PLATFORM = 'Linux/UNIX'

function permissions(rules: SimRule[], groupId: string): IpPermission[] {
  return rules.map((r) => {
    const base: IpPermission = r.protocol === '-1' ? { IpProtocol: '-1' } : { IpProtocol: r.protocol, FromPort: r.fromPort, ToPort: r.toPort }
    if (r.source === 'self') return { ...base, UserIdGroupPairs: [{ GroupId: groupId }] }
    if (r.source.includes(':')) return { ...base, Ipv6Ranges: [{ CidrIpv6: r.source }] }
    return { ...base, IpRanges: [{ CidrIp: r.source }] }
  })
}

/** Answers the EC2 Describe calls of the network and compute collectors from the lab state. */
function simulatedEc2(s: SimState, region: string) {
  const az0 = s.subnets[0]?.az ?? `${region}a`
  const handlers = new Map<unknown, () => unknown>([
    [DescribeFlowLogsCommand, () => ({ FlowLogs: s.flowLogs ? [{ FlowLogId: `fl-${s.vpc.id.slice(4)}`, ResourceId: s.vpc.id, FlowLogStatus: 'ACTIVE', TrafficType: 'ALL', LogDestinationType: 'cloud-watch-logs' }] : [] })],
    [DescribeVpcsCommand, () => ({ Vpcs: [{ VpcId: s.vpc.id, CidrBlock: s.vpc.cidr, IsDefault: true, State: 'available', Tags: [] }] })],
    [
      DescribeRouteTablesCommand,
      () => ({
        RouteTables: [
          {
            RouteTableId: s.routeTableId,
            VpcId: s.vpc.id,
            Associations: [{ Main: true, RouteTableId: s.routeTableId }],
            Routes: [
              { DestinationCidrBlock: s.vpc.cidr, GatewayId: 'local', State: 'active' },
              { DestinationCidrBlock: '0.0.0.0/0', GatewayId: s.igwId, State: 'active' },
            ],
            Tags: [],
          },
        ],
      }),
    ],
    [DescribeSubnetsCommand, () => ({ Subnets: s.subnets.map((x) => ({ SubnetId: x.id, VpcId: s.vpc.id, CidrBlock: x.cidr, AvailabilityZone: x.az, MapPublicIpOnLaunch: true, AvailableIpAddressCount: 4091, Tags: [] })) })],
    [DescribeInternetGatewaysCommand, () => ({ InternetGateways: [{ InternetGatewayId: s.igwId, Attachments: [{ VpcId: s.vpc.id, State: 'available' }], Tags: [] }] })],
    [DescribeNatGatewaysCommand, () => ({ NatGateways: [] })],
    [
      DescribeSecurityGroupsCommand,
      () => ({
        SecurityGroups: s.securityGroups.map((g) => ({ GroupId: g.id, GroupName: g.name, Description: g.description, VpcId: s.vpc.id, IpPermissions: permissions(g.ingress, g.id), IpPermissionsEgress: permissions(g.egress, g.id), Tags: [] })),
      }),
    ],
    [
      DescribeNetworkAclsCommand,
      () => ({
        NetworkAcls: [
          {
            NetworkAclId: s.naclId,
            VpcId: s.vpc.id,
            IsDefault: true,
            Entries: [
              { RuleNumber: 100, Egress: false, RuleAction: 'allow', Protocol: '-1', CidrBlock: '0.0.0.0/0' },
              { RuleNumber: 100, Egress: true, RuleAction: 'allow', Protocol: '-1', CidrBlock: '0.0.0.0/0' },
            ],
            Associations: s.subnets.map((x) => ({ SubnetId: x.id, NetworkAclId: s.naclId })),
            Tags: [],
          },
        ],
      }),
    ],
    [DescribeAddressesCommand, () => ({ Addresses: [] })],
    [DescribeVpcEndpointsCommand, () => ({ VpcEndpoints: [] })],
    [
      DescribeInstancesCommand,
      () => ({
        Reservations: [
          {
            Instances: s.instances.map((i) => ({
              InstanceId: i.id,
              InstanceType: i.type,
              State: { Name: i.state },
              Placement: { AvailabilityZone: s.subnets.find((x) => x.id === i.subnetId)?.az ?? az0, Tenancy: 'default' },
              VpcId: s.vpc.id,
              SubnetId: i.subnetId,
              SecurityGroups: i.sgIds.map((id) => ({ GroupId: id, GroupName: s.securityGroups.find((g) => g.id === id)?.name })),
              PublicIpAddress: i.state === 'running' && i.publicIp ? i.publicIp : undefined,
              MetadataOptions: { HttpTokens: i.imdsv2 ? 'required' : 'optional', HttpEndpoint: 'enabled' },
              Monitoring: { State: i.monitoring ? 'enabled' : 'disabled' },
              PlatformDetails: OS_PLATFORM,
              Architecture: archOf(i.type),
              EbsOptimized: true,
              LaunchTime: new Date(i.launchedAt),
              BlockDeviceMappings: s.volumes.filter((v) => v.attachedTo === i.id).map((v) => ({ DeviceName: v.id === i.rootVolumeId ? '/dev/xvda' : '/dev/sdf', Ebs: { VolumeId: v.id } })),
              Tags: tagList(i.name),
            })),
          },
        ],
      }),
    ],
    [
      DescribeVolumesCommand,
      () => ({
        Volumes: s.volumes.map((v) => ({
          VolumeId: v.id,
          VolumeType: v.type,
          Size: v.sizeGiB,
          Iops: v.type === 'gp3' ? 3000 : Math.max(100, v.sizeGiB * 3),
          Throughput: v.type === 'gp3' ? 125 : undefined,
          Encrypted: v.encrypted,
          State: v.attachedTo ? 'in-use' : 'available',
          AvailabilityZone: az0,
          Attachments: v.attachedTo ? [{ InstanceId: v.attachedTo, VolumeId: v.id, State: 'attached' }] : [],
          CreateTime: new Date(v.createdAt),
          Tags: tagList(v.name),
        })),
      }),
    ],
    [DescribeSnapshotsCommand, () => ({ Snapshots: [] })],
    [GetEbsEncryptionByDefaultCommand, () => ({ EbsEncryptionByDefault: s.ebsDefaultEncryption })],
  ])
  return {
    async send(cmd: { constructor: unknown }) {
      const h = handlers.get(cmd.constructor)
      if (!h) throw Object.assign(new Error('Not available in the lab'), { name: 'UnsupportedOperation' })
      return structuredClone(h())
    },
  }
}

/** A collector context backed by the lab state instead of AWS credentials. Only the EC2 client exists. */
export function sandboxContext(s: SimState, region: string): CollectorContext {
  const ec2 = simulatedEc2(s, region)
  return {
    accountId: s.accountId,
    region,
    client<C>(ctor: unknown): C {
      if (ctor !== EC2Client) throw Object.assign(new Error('Not available in the lab'), { name: 'UnsupportedOperation' })
      return ec2 as C
    },
  }
}
