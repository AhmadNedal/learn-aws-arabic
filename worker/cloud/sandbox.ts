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
import { GetAccessKeyLastUsedCommand, GetAccountAuthorizationDetailsCommand, GetAccountPasswordPolicyCommand, GetAccountSummaryCommand, IAMClient, ListAccessKeysCommand } from '@aws-sdk/client-iam'
import { DescribeDBClustersCommand, DescribeDBInstancesCommand, RDSClient } from '@aws-sdk/client-rds'
import {
  GetBucketEncryptionCommand,
  GetBucketLifecycleConfigurationCommand,
  GetBucketLocationCommand,
  GetBucketLoggingCommand,
  GetBucketPolicyCommand,
  GetBucketPolicyStatusCommand,
  GetBucketReplicationCommand,
  GetBucketTaggingCommand,
  GetBucketVersioningCommand,
  GetPublicAccessBlockCommand,
  ListBucketsCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { GetPublicAccessBlockCommand as GetAccountPublicAccessBlockCommand, S3ControlClient } from '@aws-sdk/client-s3-control'
import type { PermissionProfile } from '../../src/cloud/model.ts'
import {
  applyAction,
  archOf,
  costSummary,
  privateDbMission,
  SANDBOX_ACCOUNT_ID,
  SANDBOX_PROFILES,
  SANDBOX_REGION,
  type SandboxActionInput,
  SandboxError,
  seedState,
  settle,
  simDate,
  type SimRule,
  type SimState,
  upgradeState,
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
  const upgraded = upgradeState(s, now)
  if (settle(s, now) || upgraded) await saveSandbox(db, connectionId, s)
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
  return { connectionId: c.id, state: s, cost: costSummary(s, now), now, missions: { webServer: webServerMission(s), privateDb: privateDbMission(s), cleanup: await cleanupMission(db, c.id, s) } }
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

type Handlers = Map<unknown, (input: Record<string, unknown>) => unknown>
const awsError = (name: string) => Object.assign(new Error(name), { name })

/** A client whose send() answers the given commands from the lab state and refuses everything else. */
function fakeClient(handlers: Handlers) {
  return {
    async send(cmd: { constructor: unknown; input?: unknown }) {
      const h = handlers.get(cmd.constructor)
      if (!h) throw awsError('UnsupportedOperation')
      return structuredClone(h((cmd.input ?? {}) as Record<string, unknown>))
    },
  }
}

/** Answers the EC2 Describe calls of the network and compute collectors from the lab state. */
function simulatedEc2(s: SimState, region: string) {
  const az0 = s.subnets[0]?.az ?? `${region}a`
  const handlers: Handlers = new Map<unknown, (input: Record<string, unknown>) => unknown>([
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
  return fakeClient(handlers)
}


const PUBLIC_READ_POLICY = (bucket: string) =>
  JSON.stringify({ Version: '2012-10-17', Statement: [{ Sid: 'PublicRead', Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: `arn:aws:s3:::${bucket}/*` }] })
const ALL_BLOCKED = { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true }

/** S3 bucket configuration calls, answered like AWS: settings that do not exist are errors with AWS error names. */
function simulatedS3(s: SimState, now: number) {
  const bucket = (input: Record<string, unknown>) => {
    const b = (s.buckets ?? []).find((x) => x.name === input.Bucket)
    if (!b) throw awsError('NoSuchBucket')
    return b
  }
  const handlers: Handlers = new Map<unknown, (input: Record<string, unknown>) => unknown>([
    [ListBucketsCommand, () => ({ Buckets: (s.buckets ?? []).map((b) => ({ Name: b.name, CreationDate: simDate(b.createdAt, now) })) })],
    [GetBucketLocationCommand, (i) => (bucket(i), { LocationConstraint: undefined })],
    [GetBucketEncryptionCommand, (i) => ({ ServerSideEncryptionConfiguration: { Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: bucket(i).encryption } }] } })],
    [
      GetPublicAccessBlockCommand,
      (i) => {
        if (!bucket(i).blockPublic) throw awsError('NoSuchPublicAccessBlockConfiguration')
        return { PublicAccessBlockConfiguration: ALL_BLOCKED }
      },
    ],
    [
      GetBucketPolicyStatusCommand,
      (i) => {
        if (!bucket(i).publicRead) throw awsError('NoSuchBucketPolicy')
        return { PolicyStatus: { IsPublic: true } }
      },
    ],
    [
      GetBucketPolicyCommand,
      (i) => {
        const b = bucket(i)
        if (!b.publicRead) throw awsError('NoSuchBucketPolicy')
        return { Policy: PUBLIC_READ_POLICY(b.name) }
      },
    ],
    [
      GetBucketVersioningCommand,
      (i) => {
        const v = bucket(i).versioning
        return v === 'Disabled' ? {} : { Status: v }
      },
    ],
    [
      GetBucketLoggingCommand,
      (i) => {
        const b = bucket(i)
        return b.logTarget ? { LoggingEnabled: { TargetBucket: b.logTarget, TargetPrefix: `${b.name}/` } } : {}
      },
    ],
    [
      GetBucketLifecycleConfigurationCommand,
      (i) => {
        if (!bucket(i).lifecycle) throw awsError('NoSuchLifecycleConfiguration')
        return { Rules: [{ ID: 'archive-old-objects', Status: 'Enabled', Filter: { Prefix: '' }, Transitions: [{ Days: 90, StorageClass: 'GLACIER_IR' }] }] }
      },
    ],
    [
      GetBucketReplicationCommand,
      (i) => {
        bucket(i)
        throw awsError('ReplicationConfigurationNotFoundError')
      },
    ],
    [
      GetBucketTaggingCommand,
      (i) => {
        bucket(i)
        throw awsError('NoSuchTagSet')
      },
    ],
  ])
  return fakeClient(handlers)
}

function simulatedS3Control(s: SimState) {
  return fakeClient(
    new Map<unknown, () => unknown>([
      [
        GetAccountPublicAccessBlockCommand,
        () => {
          if (!s.s3AccountBlock) throw awsError('NoSuchPublicAccessBlockConfiguration')
          return { PublicAccessBlockConfiguration: ALL_BLOCKED }
        },
      ],
    ]),
  )
}

const ENGINE_VERSION = { mysql: '8.0.39', postgres: '16.4' } as const

function simulatedRds(s: SimState, region: string, now: number) {
  return fakeClient(
    new Map<unknown, () => unknown>([
      [
        DescribeDBInstancesCommand,
        () => ({
          DBInstances: (s.databases ?? []).map((d) => ({
            DBInstanceIdentifier: d.id,
            DBInstanceArn: `arn:aws:rds:${region}:${s.accountId}:db:${d.id}`,
            Engine: d.engine,
            EngineVersion: ENGINE_VERSION[d.engine],
            DBInstanceClass: d.cls,
            DBInstanceStatus: d.state,
            MultiAZ: d.multiAz,
            StorageType: 'gp2',
            AllocatedStorage: d.storageGiB,
            StorageEncrypted: d.encrypted,
            PubliclyAccessible: d.public,
            BackupRetentionPeriod: d.backupDays,
            DeletionProtection: d.deletionProtection,
            AutoMinorVersionUpgrade: true,
            PerformanceInsightsEnabled: false,
            IAMDatabaseAuthenticationEnabled: false,
            AvailabilityZone: s.subnets[0]?.az,
            DBSubnetGroup: { VpcId: s.vpc.id, Subnets: s.subnets.map((x) => ({ SubnetIdentifier: x.id })) },
            VpcSecurityGroups: d.sgIds.map((id) => ({ VpcSecurityGroupId: id, Status: 'active' })),
            InstanceCreateTime: simDate(d.createdAt, now),
            TagList: [],
          })),
        }),
      ],
      [DescribeDBClustersCommand, () => ({ DBClusters: [] })],
    ]),
  )
}

const ADMIN_POLICY = 'arn:aws:iam::aws:policy/AdministratorAccess'
const READ_ONLY_POLICY = 'arn:aws:iam::aws:policy/ReadOnlyAccess'

function simulatedIam(s: SimState, now: number) {
  const iam = s.iam!
  const user = (input: Record<string, unknown>) => {
    const u = iam.users.find((x) => x.name === input.UserName)
    if (!u) throw awsError('NoSuchEntity')
    return u
  }
  return fakeClient(
    new Map<unknown, (input: Record<string, unknown>) => unknown>([
      [
        GetAccountSummaryCommand,
        () => ({ SummaryMap: { AccountMFAEnabled: iam.rootMfa ? 1 : 0, AccountAccessKeysPresent: iam.rootAccessKeys ? 1 : 0, Users: iam.users.length, Roles: 0, Policies: 0, MFADevicesInUse: iam.rootMfa ? 1 : 0 } }),
      ],
      [
        GetAccountPasswordPolicyCommand,
        () => {
          if (iam.passwordPolicy === 'none') throw awsError('NoSuchEntity')
          const strong = iam.passwordPolicy === 'strong'
          return { PasswordPolicy: { MinimumPasswordLength: strong ? 14 : 8, RequireSymbols: strong, RequireNumbers: strong, RequireUppercaseCharacters: strong, MaxPasswordAge: strong ? 90 : undefined, PasswordReusePrevention: strong ? 24 : undefined } }
        },
      ],
      [
        GetAccountAuthorizationDetailsCommand,
        () => ({
          UserDetailList: iam.users.map((u) => ({
            UserName: u.name,
            Arn: `arn:aws:iam::${s.accountId}:user/${u.name}`,
            CreateDate: simDate(u.createdAt, now),
            AttachedManagedPolicies: [{ PolicyArn: u.admin ? ADMIN_POLICY : READ_ONLY_POLICY, PolicyName: u.admin ? 'AdministratorAccess' : 'ReadOnlyAccess' }],
            GroupList: [],
            UserPolicyList: [],
            Tags: [],
          })),
          GroupDetailList: [],
          RoleDetailList: [],
          Policies: [],
          IsTruncated: false,
        }),
      ],
      [ListAccessKeysCommand, (i) => ({ AccessKeyMetadata: user(i).keys.map((k) => ({ AccessKeyId: k.id, UserName: i.UserName, Status: k.active ? 'Active' : 'Inactive', CreateDate: simDate(k.createdAt, now) })) })],
      [
        GetAccessKeyLastUsedCommand,
        (i) => {
          const k = iam.users.flatMap((u) => u.keys).find((x) => x.id === i.AccessKeyId)
          if (!k) throw awsError('NoSuchEntity')
          return { AccessKeyLastUsed: k.lastUsedAt === null ? { ServiceName: 'N/A', Region: 'N/A' } : { LastUsedDate: simDate(k.lastUsedAt, now), ServiceName: 's3', Region: 'us-east-1' } }
        },
      ],
    ]),
  )
}

/** A collector context backed by the lab state instead of AWS credentials. Only the EC2 client exists. */
export function sandboxContext(s: SimState, region: string, now = Date.now()): CollectorContext {
  upgradeState(s, now)
  const clients = new Map<unknown, unknown>([
    [EC2Client, simulatedEc2(s, region)],
    [S3Client, simulatedS3(s, now)],
    [S3ControlClient, simulatedS3Control(s)],
    [RDSClient, simulatedRds(s, region, now)],
    [IAMClient, simulatedIam(s, now)],
  ])
  return {
    accountId: s.accountId,
    region,
    client<C>(ctor: unknown): C {
      const c = clients.get(ctor)
      if (!c) throw awsError('UnsupportedOperation')
      return c as C
    },
  }
}
