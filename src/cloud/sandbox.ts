/**
 * The lab's simulated AWS account. Nothing here talks to AWS: the state is plain JSON stored per user, changed only by
 * validated actions on the server, and read by Cloud Intelligence through a simulated EC2 API, so the same collectors and
 * rules that scan real accounts scan this one.
 *
 * Time runs 60 times faster than real time for costs (one real minute is one simulated hour), so the cost of leaving a
 * server running or a disk behind becomes visible within a lesson.
 */
import { z } from 'zod'
import { EBS, EC2_HOURLY, HOURS_PER_MONTH, PUBLIC_IPV4_HOURLY, RDS_GP2_GB_MONTH, RDS_HOURLY, S3_STANDARD_GB_MONTH } from './pricing.ts'

export const SANDBOX_ACCOUNT_ID = '000000000000'
export const SANDBOX_REGION = 'us-east-1'
export const SANDBOX_PROFILES = ['basic', 'security', 'reliability'] as const
/** Collectors that read the simulated account. Other services do not exist in the lab yet. */
export const SANDBOX_COLLECTORS = ['ec2-network', 'ec2-compute', 'rds', 's3', 'iam'] as const
export const TIME_SPEED = 60
export const TRANSITION_MS = 4000
/** A terminated instance stays listed this long (real time), like the AWS console, then disappears. */
export const TERMINATED_VISIBLE_MS = 60_000
export const LIMITS = { instances: 8, volumes: 16, securityGroups: 10, rulesPerGroup: 20, buckets: 10, databases: 3, users: 10, keysPerUser: 2 }
const DAY_MS = 86_400_000

export const INSTANCE_TYPES = ['t2.micro', 't3.micro', 't3.small', 't3.medium', 't4g.micro', 't4g.small', 't4g.medium'] as const
export const OS_OPTIONS = ['al2023', 'ubuntu2404', 'al2'] as const
export const DB_CLASSES = ['db.t3.micro', 'db.t3.small', 'db.t4g.micro', 'db.t4g.small'] as const
export const DB_ENGINES = ['mysql', 'postgres'] as const
export type DbClass = (typeof DB_CLASSES)[number]
export type DbEngine = (typeof DB_ENGINES)[number]
export const DB_PORT: Record<DbEngine, number> = { mysql: 3306, postgres: 5432 }
export type InstanceTypeName = (typeof INSTANCE_TYPES)[number]
export type OsName = (typeof OS_OPTIONS)[number]
/** "My IP" in rule presets: a documentation address (TEST-NET-3), never a real one. */
export const MY_IP = '203.0.113.10/32'

export interface SimRule {
  protocol: 'tcp' | 'udp' | '-1'
  fromPort: number
  toPort: number
  /** An IPv4 or IPv6 CIDR, or 'self' for the group itself. */
  source: string
}
export interface SimSecurityGroup {
  id: string
  name: string
  description: string
  isDefault: boolean
  ingress: SimRule[]
  egress: SimRule[]
}
export interface SimVolume {
  id: string
  name: string | null
  type: 'gp2' | 'gp3'
  sizeGiB: number
  encrypted: boolean
  attachedTo: string | null
  deleteOnTermination: boolean
  createdAt: number
  preexisting?: boolean
}
export interface SimInstance {
  id: string
  name: string
  os: OsName
  type: InstanceTypeName
  state: 'pending' | 'running' | 'stopping' | 'stopped' | 'terminated'
  stateSince: number
  publicIpEnabled: boolean
  publicIp: string | null
  subnetId: string
  sgIds: string[]
  imdsv2: boolean
  monitoring: boolean
  rootVolumeId: string
  launchedAt: number
  /** Real milliseconds spent running before the current run. */
  runMs: number
  preexisting?: boolean
}
export interface SimBucket {
  name: string
  createdAt: number
  encryption: 'AES256' | 'aws:kms'
  /** All four Block Public Access settings of the bucket. */
  blockPublic: boolean
  /** A bucket policy that lets anyone read objects. */
  publicRead: boolean
  versioning: 'Enabled' | 'Suspended' | 'Disabled'
  logTarget: string | null
  lifecycle: boolean
  sizeGiB: number
  preexisting?: boolean
}
export interface SimAccessKey {
  id: string
  createdAt: number
  lastUsedAt: number | null
  active: boolean
}
export interface SimUser {
  name: string
  admin: boolean
  createdAt: number
  keys: SimAccessKey[]
  preexisting?: boolean
}
export interface SimIam {
  rootMfa: boolean
  rootAccessKeys: boolean
  passwordPolicy: 'none' | 'weak' | 'strong'
  users: SimUser[]
}
export interface SimDatabase {
  id: string
  engine: DbEngine
  cls: DbClass
  storageGiB: number
  encrypted: boolean
  public: boolean
  multiAz: boolean
  backupDays: number
  deletionProtection: boolean
  sgIds: string[]
  state: 'creating' | 'available' | 'stopping' | 'stopped' | 'starting'
  stateSince: number
  createdAt: number
  runMs: number
  preexisting?: boolean
}
export interface SimState {
  v: 1
  accountId: string
  region: string
  createdAt: number
  /** Last change made by the user; a scan older than this does not reflect the account. */
  changedAt: number
  vpc: { id: string; cidr: string }
  subnets: { id: string; az: string; cidr: string }[]
  igwId: string
  routeTableId: string
  naclId: string
  securityGroups: SimSecurityGroup[]
  instances: SimInstance[]
  volumes: SimVolume[]
  ebsDefaultEncryption: boolean
  /** VPC flow logs to CloudWatch Logs; their storage cost is left out of the meter. */
  flowLogs?: boolean
  buckets?: SimBucket[]
  s3AccountBlock?: boolean
  databases?: SimDatabase[]
  iam?: SimIam
  /** Cost of resources that no longer exist (simulated dollars). */
  accruedUsd: number
}

const hex = (n: number) => {
  const b = new Uint8Array(Math.ceil(n / 2))
  globalThis.crypto.getRandomValues(b)
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, n)
}
const newId = (prefix: string) => `${prefix}-0${hex(16)}`
const publicIp = () => {
  const b = new Uint8Array(2)
  globalThis.crypto.getRandomValues(b)
  // 198.51.100.0/24 is reserved for documentation, so a simulated address can never be a real server.
  return `198.51.100.${1 + (b[0] % 254)}`
}

export const archOf = (type: string) => (type.startsWith('t4g') ? 'arm64' : 'x86_64')
export const hourlyOf = (type: string) => EC2_HOURLY[type] ?? 0
export const volumeMonthly = (v: Pick<SimVolume, 'type' | 'sizeGiB'>) => v.sizeGiB * (v.type === 'gp2' ? EBS.gp2 : EBS.gp3)
const simHours = (ms: number) => (ms * TIME_SPEED) / 3_600_000
/** The date AWS would report for a lab timestamp: real time elapsed since then, stretched by the lab speed. */
export const simDate = (ts: number, now: number) => new Date(now - Math.max(0, now - ts) * TIME_SPEED)
/** A real timestamp that the lab reports as this many simulated days before now. */
const simDaysAgo = (days: number, now: number) => now - (days * DAY_MS) / TIME_SPEED
const KEY_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const accessKeyId = () => {
  const b = new Uint8Array(13)
  globalThis.crypto.getRandomValues(b)
  // A recognisably fake prefix: these ids exist only in the lab and are not credentials.
  return `AKIALAB${[...b].map((x) => KEY_CHARS[x % 32]).join('')}`
}

/** Buckets, a database and IAM users of a new lab account, with the usual mistakes of an account that grew without care. */
function seedServices(s: SimState, now: number) {
  let dbSg = s.securityGroups.find((g) => g.name === 'legacy-db-sg')
  if (!dbSg) {
    dbSg = {
      id: newId('sg'),
      name: 'legacy-db-sg',
      description: 'legacy-db-sg opened for a quick test',
      isDefault: false,
      ingress: [{ protocol: 'tcp', fromPort: 3306, toPort: 3306, source: '0.0.0.0/0' }],
      egress: [{ protocol: '-1', fromPort: 0, toPort: 65535, source: '0.0.0.0/0' }],
    }
    s.securityGroups.push(dbSg)
  }
  s.buckets = [
    { name: `company-website-${hex(6)}`, createdAt: simDaysAgo(900, now), encryption: 'AES256', blockPublic: false, publicRead: true, versioning: 'Disabled', logTarget: null, lifecycle: false, sizeGiB: 20, preexisting: true },
    { name: `app-logs-${hex(6)}`, createdAt: simDaysAgo(600, now), encryption: 'AES256', blockPublic: true, publicRead: false, versioning: 'Disabled', logTarget: null, lifecycle: false, sizeGiB: 120, preexisting: true },
  ]
  s.s3AccountBlock = false
  s.databases = [
    {
      id: 'app-db',
      engine: 'mysql',
      cls: 'db.t3.micro',
      storageGiB: 20,
      encrypted: false,
      public: true,
      multiAz: false,
      backupDays: 1,
      deletionProtection: false,
      sgIds: [dbSg.id],
      state: 'available',
      stateSince: now,
      createdAt: now,
      runMs: 0,
      preexisting: true,
    },
  ]
  s.iam = {
    rootMfa: false,
    rootAccessKeys: true,
    passwordPolicy: 'none',
    users: [
      { name: 'admin', admin: true, createdAt: simDaysAgo(700, now), keys: [], preexisting: true },
      { name: 'deploy-bot', admin: false, createdAt: simDaysAgo(420, now), keys: [{ id: accessKeyId(), createdAt: simDaysAgo(400, now), lastUsedAt: simDaysAgo(2, now), active: true }], preexisting: true },
      { name: 'old-intern', admin: false, createdAt: simDaysAgo(230, now), keys: [{ id: accessKeyId(), createdAt: simDaysAgo(200, now), lastUsedAt: null, active: true }], preexisting: true },
    ],
  }
}

/** Adds the services introduced after a lab account was created, so older accounts keep working. */
export function upgradeState(s: SimState, now = Date.now()): boolean {
  if (s.buckets && s.databases && s.iam) return false
  seedServices(s, now)
  return true
}

/** A new lab account, deliberately untidy: the first scan has something real to find and fix. */
export function seedState(now = Date.now()): SimState {
  const vpc = { id: newId('vpc'), cidr: '172.31.0.0/16' }
  const subnets = ['a', 'b', 'c'].map((z, i) => ({ id: newId('subnet'), az: `${SANDBOX_REGION}${z}`, cidr: `172.31.${i * 16}.0/20` }))
  const defaultSg: SimSecurityGroup = {
    id: newId('sg'),
    name: 'default',
    description: 'default VPC security group',
    isDefault: true,
    ingress: [{ protocol: '-1', fromPort: 0, toPort: 65535, source: 'self' }],
    egress: [{ protocol: '-1', fromPort: 0, toPort: 65535, source: '0.0.0.0/0' }],
  }
  const wizardSg: SimSecurityGroup = {
    id: newId('sg'),
    name: 'launch-wizard-1',
    description: 'launch-wizard-1 created by an earlier launch',
    isDefault: false,
    ingress: [{ protocol: 'tcp', fromPort: 22, toPort: 22, source: '0.0.0.0/0' }],
    egress: [{ protocol: '-1', fromPort: 0, toPort: 65535, source: '0.0.0.0/0' }],
  }
  const legacyRoot: SimVolume = { id: newId('vol'), name: null, type: 'gp2', sizeGiB: 8, encrypted: false, attachedTo: null, deleteOnTermination: true, createdAt: now, preexisting: true }
  const legacy: SimInstance = {
    id: newId('i'),
    name: 'legacy-app',
    os: 'al2',
    type: 't2.micro',
    state: 'stopped',
    stateSince: now,
    publicIpEnabled: true,
    publicIp: null,
    subnetId: subnets[0].id,
    sgIds: [wizardSg.id],
    imdsv2: false,
    monitoring: false,
    rootVolumeId: legacyRoot.id,
    launchedAt: now,
    runMs: 0,
    preexisting: true,
  }
  legacyRoot.attachedTo = legacy.id
  const oldDisk: SimVolume = { id: newId('vol'), name: 'old-backup-disk', type: 'gp2', sizeGiB: 50, encrypted: false, attachedTo: null, deleteOnTermination: false, createdAt: now, preexisting: true }
  const state: SimState = {
    v: 1,
    accountId: SANDBOX_ACCOUNT_ID,
    region: SANDBOX_REGION,
    createdAt: now,
    changedAt: now,
    vpc,
    subnets,
    igwId: newId('igw'),
    routeTableId: newId('rtb'),
    naclId: newId('acl'),
    securityGroups: [defaultSg, wizardSg],
    instances: [legacy],
    volumes: [legacyRoot, oldDisk],
    ebsDefaultEncryption: false,
    flowLogs: false,
    accruedUsd: 0,
  }
  seedServices(state, now)
  return state
}

const instanceRunMs = (i: SimInstance, now: number) => i.runMs + (i.state === 'running' ? Math.max(0, now - i.stateSince) : 0)
/** Compute plus the public IPv4 address, which AWS bills by the hour while the instance runs. */
export const instanceHourly = (i: Pick<SimInstance, 'type' | 'publicIpEnabled'>) => hourlyOf(i.type) + (i.publicIpEnabled ? PUBLIC_IPV4_HOURLY : 0)
export const instanceCost = (i: SimInstance, now: number) => simHours(instanceRunMs(i, now)) * instanceHourly(i)
export const volumeCost = (v: SimVolume, now: number) => (simHours(Math.max(0, now - v.createdAt)) / HOURS_PER_MONTH) * volumeMonthly(v)
export const bucketMonthly = (b: Pick<SimBucket, 'sizeGiB'>) => b.sizeGiB * S3_STANDARD_GB_MONTH
const bucketCost = (b: SimBucket, now: number, from: number) => (simHours(Math.max(0, now - Math.max(b.createdAt, from))) / HOURS_PER_MONTH) * bucketMonthly(b)
export const dbHourly = (d: Pick<SimDatabase, 'cls' | 'multiAz'>) => (RDS_HOURLY[d.cls] ?? 0) * (d.multiAz ? 2 : 1)
export const dbStorageMonthly = (d: Pick<SimDatabase, 'storageGiB' | 'multiAz'>) => d.storageGiB * RDS_GP2_GB_MONTH * (d.multiAz ? 2 : 1)
const dbRunMs = (d: SimDatabase, now: number) => d.runMs + (d.state === 'available' ? Math.max(0, now - d.stateSince) : 0)
export const dbCost = (d: SimDatabase, now: number) => simHours(dbRunMs(d, now)) * dbHourly(d) + (simHours(Math.max(0, now - d.createdAt)) / HOURS_PER_MONTH) * dbStorageMonthly(d)

/** Simulated spend so far, and the rate it grows per simulated hour. */
export function costSummary(s: SimState, now = Date.now()) {
  const live = s.instances.filter((i) => i.state !== 'terminated')
  const instances = live.reduce((a, i) => a + instanceCost(i, now), 0)
  const volumes = s.volumes.reduce((a, v) => a + volumeCost(v, now), 0)
  // Buckets that existed before the account was created are billed only from then on.
  const buckets = (s.buckets ?? []).reduce((a, b) => a + bucketCost(b, now, s.createdAt), 0)
  const databases = (s.databases ?? []).reduce((a, d) => a + dbCost(d, now), 0)
  const perHour =
    live.filter((i) => i.state === 'running').reduce((a, i) => a + instanceHourly(i), 0) +
    s.volumes.reduce((a, v) => a + volumeMonthly(v) / HOURS_PER_MONTH, 0) +
    (s.buckets ?? []).reduce((a, b) => a + bucketMonthly(b) / HOURS_PER_MONTH, 0) +
    (s.databases ?? []).reduce((a, d) => a + (d.state === 'available' ? dbHourly(d) : 0) + dbStorageMonthly(d) / HOURS_PER_MONTH, 0)
  return {
    totalUsd: s.accruedUsd + instances + volumes + buckets + databases,
    instancesUsd: instances,
    volumesUsd: volumes,
    bucketsUsd: buckets,
    databasesUsd: databases,
    perHourUsd: perHour,
    perMonthUsd: perHour * HOURS_PER_MONTH,
    simulatedHours: simHours(now - s.createdAt),
  }
}

/** Completes pending and stopping transitions and drops terminated instances after a while. Returns true if anything changed. */
export function settle(s: SimState, now = Date.now()): boolean {
  let changed = false
  for (const i of s.instances) {
    if (i.state === 'pending' && now - i.stateSince >= TRANSITION_MS) {
      i.state = 'running'
      i.stateSince += TRANSITION_MS
      if (i.publicIpEnabled && !i.publicIp) i.publicIp = publicIp()
      changed = true
    } else if (i.state === 'stopping' && now - i.stateSince >= TRANSITION_MS) {
      i.state = 'stopped'
      i.stateSince += TRANSITION_MS
      i.publicIp = null
      changed = true
    }
  }
  for (const d of s.databases ?? []) {
    if ((d.state === 'creating' || d.state === 'starting') && now - d.stateSince >= TRANSITION_MS) {
      d.state = 'available'
      d.stateSince += TRANSITION_MS
      changed = true
    } else if (d.state === 'stopping' && now - d.stateSince >= TRANSITION_MS) {
      d.state = 'stopped'
      d.stateSince += TRANSITION_MS
      changed = true
    }
  }
  const before = s.instances.length
  s.instances = s.instances.filter((i) => !(i.state === 'terminated' && now - i.stateSince >= TERMINATED_VISIBLE_MS))
  return changed || before !== s.instances.length
}

const Name = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[\p{L}\p{N} ._:/@+=-]+$/u)
const Id = z.string().regex(/^[a-z]+-0[0-9a-f]{16}$/)
const Cidr = z.string().refine((v) => isCidr(v), 'cidr')
const BucketName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/)
  .refine((v) => !v.includes('..') && !v.startsWith('xn--') && !/^\d+\.\d+\.\d+\.\d+$/.test(v), 'bucket')
const DbId = z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/).max(40)
const UserName = z.string().regex(/^[A-Za-z0-9+=,.@_-]{1,40}$/)
const KeyId = z.string().regex(/^AKIA[A-Z0-9]{16}$/)
export const RULE_PRESETS = {
  ssh_world: { protocol: 'tcp', fromPort: 22, toPort: 22, source: '0.0.0.0/0' },
  ssh_myip: { protocol: 'tcp', fromPort: 22, toPort: 22, source: MY_IP },
  http: { protocol: 'tcp', fromPort: 80, toPort: 80, source: '0.0.0.0/0' },
  https: { protocol: 'tcp', fromPort: 443, toPort: 443, source: '0.0.0.0/0' },
  rdp_world: { protocol: 'tcp', fromPort: 3389, toPort: 3389, source: '0.0.0.0/0' },
  mysql_world: { protocol: 'tcp', fromPort: 3306, toPort: 3306, source: '0.0.0.0/0' },
} as const satisfies Record<string, SimRule>
export type RulePreset = keyof typeof RULE_PRESETS

export const SandboxAction = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('launch'),
    name: Name,
    os: z.enum(OS_OPTIONS),
    instanceType: z.enum(INSTANCE_TYPES),
    publicIp: z.boolean(),
    securityGroupId: Id.optional(),
    newGroupRules: z.array(z.enum(Object.keys(RULE_PRESETS) as [RulePreset, ...RulePreset[]])).max(6).optional(),
    volumeType: z.enum(['gp2', 'gp3']),
    volumeSizeGiB: z.number().int().min(8).max(100),
    encrypted: z.boolean(),
    deleteOnTermination: z.boolean(),
    imdsv2: z.boolean(),
    monitoring: z.boolean(),
  }),
  z.object({ action: z.enum(['start', 'stop', 'terminate']), instanceId: Id }),
  z.object({ action: z.literal('change_type'), instanceId: Id, instanceType: z.enum(INSTANCE_TYPES) }),
  z.object({ action: z.literal('set_imds'), instanceId: Id, required: z.boolean() }),
  z.object({ action: z.literal('set_public_ip'), instanceId: Id, enabled: z.boolean() }),
  z.object({ action: z.literal('set_groups'), instanceId: Id, securityGroupIds: z.array(Id).min(1).max(5) }),
  z.object({ action: z.literal('sg_create'), name: Name }),
  z.object({ action: z.literal('sg_delete'), securityGroupId: Id }),
  z.object({
    action: z.literal('sg_add_rule'),
    securityGroupId: Id,
    direction: z.enum(['ingress', 'egress']),
    protocol: z.enum(['tcp', 'udp', '-1']),
    fromPort: z.number().int().min(0).max(65535),
    toPort: z.number().int().min(0).max(65535),
    source: z.union([Cidr, z.literal('self')]),
  }),
  z.object({ action: z.literal('sg_remove_rule'), securityGroupId: Id, direction: z.enum(['ingress', 'egress']), index: z.number().int().min(0).max(50) }),
  z.object({ action: z.literal('volume_delete'), volumeId: Id }),
  z.object({ action: z.literal('volume_modify'), volumeId: Id, type: z.enum(['gp2', 'gp3']) }),
  z.object({ action: z.literal('volume_encrypt'), volumeId: Id }),
  z.object({ action: z.literal('set_ebs_default_encryption'), enabled: z.boolean() }),
  z.object({ action: z.literal('set_flow_logs'), enabled: z.boolean() }),
  z.object({ action: z.literal('s3_create'), name: BucketName, blockPublic: z.boolean(), versioning: z.boolean(), encryption: z.enum(['AES256', 'aws:kms']) }),
  z.object({ action: z.literal('s3_delete'), name: BucketName }),
  z.object({ action: z.enum(['s3_set_block_public', 's3_set_public_read', 's3_set_versioning', 's3_set_lifecycle']), name: BucketName, enabled: z.boolean() }),
  z.object({ action: z.literal('s3_set_logging'), name: BucketName, target: BucketName.nullable() }),
  z.object({ action: z.literal('s3_set_account_block'), enabled: z.boolean() }),
  z.object({
    action: z.literal('rds_create'),
    id: DbId,
    engine: z.enum(DB_ENGINES),
    cls: z.enum(DB_CLASSES),
    storageGiB: z.number().int().min(20).max(200),
    encrypted: z.boolean(),
    public: z.boolean(),
    multiAz: z.boolean(),
    backupDays: z.number().int().min(0).max(35),
    deletionProtection: z.boolean(),
    securityGroupId: Id,
  }),
  z.object({ action: z.enum(['rds_delete', 'rds_stop', 'rds_start', 'rds_encrypt']), id: DbId }),
  z.object({
    action: z.literal('rds_modify'),
    id: DbId,
    public: z.boolean().optional(),
    multiAz: z.boolean().optional(),
    backupDays: z.number().int().min(0).max(35).optional(),
    deletionProtection: z.boolean().optional(),
    cls: z.enum(DB_CLASSES).optional(),
    securityGroupIds: z.array(Id).min(1).max(5).optional(),
  }),
  z.object({ action: z.literal('iam_set_root_mfa'), enabled: z.boolean() }),
  z.object({ action: z.literal('iam_delete_root_keys') }),
  z.object({ action: z.literal('iam_set_password_policy'), policy: z.enum(['none', 'weak', 'strong']) }),
  z.object({ action: z.literal('iam_create_user'), name: UserName, admin: z.boolean() }),
  z.object({ action: z.literal('iam_delete_user'), name: UserName }),
  z.object({ action: z.literal('iam_set_admin'), name: UserName, admin: z.boolean() }),
  z.object({ action: z.literal('iam_create_key'), name: UserName }),
  z.object({ action: z.literal('iam_delete_key'), name: UserName, keyId: KeyId }),
  z.object({ action: z.literal('iam_set_key_active'), name: UserName, keyId: KeyId, active: z.boolean() }),
  z.object({ action: z.literal('reset') }),
])
export type SandboxActionInput = z.infer<typeof SandboxAction>

export function isCidr(v: string): boolean {
  const m4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(v)
  if (m4) return m4.slice(1, 5).every((x) => Number(x) <= 255) && Number(m4[5]) <= 32
  return v === '::/0' || /^[0-9a-f:]{2,39}\/\d{1,3}$/i.test(v)
}

/** Why an action was refused; the UI shows the matching text from the localization file. */
export class SandboxError extends Error {
  code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

/** Applies one validated action. Throws SandboxError when the action is not possible in the current state. */
export function applyAction(s: SimState, a: SandboxActionInput, now = Date.now()): SimState {
  upgradeState(s, now)
  settle(s, now)
  const inst = (id: string) => {
    const i = s.instances.find((x) => x.id === id && x.state !== 'terminated')
    if (!i) throw new SandboxError('not_found')
    return i
  }
  const group = (id: string) => {
    const g = s.securityGroups.find((x) => x.id === id)
    if (!g) throw new SandboxError('not_found')
    return g
  }
  const vol = (id: string) => {
    const v = s.volumes.find((x) => x.id === id)
    if (!v) throw new SandboxError('not_found')
    return v
  }
  const stopped = (i: SimInstance) => {
    if (i.state !== 'stopped') throw new SandboxError('must_be_stopped')
  }
  switch (a.action) {
    case 'reset':
      return seedState(now)
    case 'launch': {
      if (s.instances.filter((i) => i.state !== 'terminated').length >= LIMITS.instances) throw new SandboxError('limit')
      if (s.volumes.length >= LIMITS.volumes) throw new SandboxError('limit')
      let sgId = a.securityGroupId
      if (sgId) group(sgId)
      else {
        if (s.securityGroups.length >= LIMITS.securityGroups) throw new SandboxError('limit')
        const n = s.securityGroups.filter((g) => g.name.startsWith('launch-wizard-')).length + 1
        const g: SimSecurityGroup = {
          id: newId('sg'),
          name: `launch-wizard-${n}`,
          description: `launch-wizard-${n}`,
          isDefault: false,
          ingress: [...new Set(a.newGroupRules ?? [])].map((p) => ({ ...RULE_PRESETS[p] })),
          egress: [{ protocol: '-1', fromPort: 0, toPort: 65535, source: '0.0.0.0/0' }],
        }
        s.securityGroups.push(g)
        sgId = g.id
      }
      const v: SimVolume = { id: newId('vol'), name: null, type: a.volumeType, sizeGiB: a.volumeSizeGiB, encrypted: a.encrypted || s.ebsDefaultEncryption, attachedTo: null, deleteOnTermination: a.deleteOnTermination, createdAt: now }
      const i: SimInstance = {
        id: newId('i'),
        name: a.name,
        os: a.os,
        type: a.instanceType,
        state: 'pending',
        stateSince: now,
        publicIpEnabled: a.publicIp,
        publicIp: null,
        subnetId: s.subnets[0].id,
        sgIds: [sgId],
        imdsv2: a.imdsv2,
        monitoring: a.monitoring,
        rootVolumeId: v.id,
        launchedAt: now,
        runMs: 0,
      }
      v.attachedTo = i.id
      s.volumes.push(v)
      s.instances.push(i)
      break
    }
    case 'start': {
      const i = inst(a.instanceId)
      stopped(i)
      i.state = 'pending'
      i.stateSince = now
      break
    }
    case 'stop': {
      const i = inst(a.instanceId)
      if (i.state !== 'running') throw new SandboxError('must_be_running')
      i.runMs += now - i.stateSince
      i.state = 'stopping'
      i.stateSince = now
      break
    }
    case 'terminate': {
      const i = inst(a.instanceId)
      if (i.state === 'running') i.runMs += now - i.stateSince
      s.accruedUsd += instanceCost({ ...i, state: 'stopped' }, now)
      i.state = 'terminated'
      i.stateSince = now
      i.publicIp = null
      for (const v of s.volumes.filter((x) => x.attachedTo === i.id)) {
        v.attachedTo = null
        if (v.deleteOnTermination) {
          s.accruedUsd += volumeCost(v, now)
          s.volumes = s.volumes.filter((x) => x.id !== v.id)
        }
      }
      break
    }
    case 'change_type': {
      const i = inst(a.instanceId)
      stopped(i)
      // Billing so far stays at the old price.
      s.accruedUsd += instanceCost({ ...i, state: 'stopped' }, now)
      i.runMs = 0
      i.type = a.instanceType
      break
    }
    case 'set_imds':
      inst(a.instanceId).imdsv2 = a.required
      break
    case 'set_public_ip': {
      const i = inst(a.instanceId)
      stopped(i)
      // Running time so far is billed with the address setting it had.
      s.accruedUsd += instanceCost({ ...i, state: 'stopped' }, now)
      i.runMs = 0
      i.publicIpEnabled = a.enabled
      break
    }
    case 'set_groups': {
      const i = inst(a.instanceId)
      for (const id of a.securityGroupIds) group(id)
      i.sgIds = [...new Set(a.securityGroupIds)]
      break
    }
    case 'sg_create': {
      if (s.securityGroups.length >= LIMITS.securityGroups) throw new SandboxError('limit')
      if (s.securityGroups.some((g) => g.name === a.name)) throw new SandboxError('duplicate_name')
      s.securityGroups.push({ id: newId('sg'), name: a.name, description: a.name, isDefault: false, ingress: [], egress: [{ protocol: '-1', fromPort: 0, toPort: 65535, source: '0.0.0.0/0' }] })
      break
    }
    case 'sg_delete': {
      const g = group(a.securityGroupId)
      if (g.isDefault) throw new SandboxError('default_group')
      if (s.instances.some((i) => i.state !== 'terminated' && i.sgIds.includes(g.id)) || (s.databases ?? []).some((d) => d.sgIds.includes(g.id))) throw new SandboxError('in_use')
      s.securityGroups = s.securityGroups.filter((x) => x.id !== g.id)
      break
    }
    case 'sg_add_rule': {
      const g = group(a.securityGroupId)
      const list = g[a.direction]
      if (list.length >= LIMITS.rulesPerGroup) throw new SandboxError('limit')
      const rule: SimRule = a.protocol === '-1' ? { protocol: '-1', fromPort: 0, toPort: 65535, source: a.source } : { protocol: a.protocol, fromPort: Math.min(a.fromPort, a.toPort), toPort: Math.max(a.fromPort, a.toPort), source: a.source }
      if (list.some((r) => r.protocol === rule.protocol && r.fromPort === rule.fromPort && r.toPort === rule.toPort && r.source === rule.source)) throw new SandboxError('duplicate_rule')
      list.push(rule)
      break
    }
    case 'sg_remove_rule': {
      const g = group(a.securityGroupId)
      if (a.index >= g[a.direction].length) throw new SandboxError('not_found')
      g[a.direction].splice(a.index, 1)
      break
    }
    case 'volume_delete': {
      const v = vol(a.volumeId)
      if (v.attachedTo) throw new SandboxError('in_use')
      s.accruedUsd += volumeCost(v, now)
      s.volumes = s.volumes.filter((x) => x.id !== v.id)
      break
    }
    case 'volume_modify': {
      const v = vol(a.volumeId)
      s.accruedUsd += volumeCost(v, now)
      v.createdAt = now
      v.type = a.type
      break
    }
    case 'volume_encrypt': {
      // AWS cannot encrypt a volume in place: a snapshot is copied with encryption and a new volume replaces the old one.
      const v = vol(a.volumeId)
      if (v.encrypted) throw new SandboxError('already_encrypted')
      const owner = v.attachedTo ? s.instances.find((i) => i.id === v.attachedTo) : null
      if (owner && owner.state !== 'stopped') throw new SandboxError('must_be_stopped')
      s.accruedUsd += volumeCost(v, now)
      const copy: SimVolume = { ...v, id: newId('vol'), encrypted: true, createdAt: now, preexisting: undefined }
      s.volumes = s.volumes.map((x) => (x.id === v.id ? copy : x))
      if (owner && owner.rootVolumeId === v.id) owner.rootVolumeId = copy.id
      break
    }
    case 'set_ebs_default_encryption':
      s.ebsDefaultEncryption = a.enabled
      break
    case 'set_flow_logs':
      s.flowLogs = a.enabled
      break
    default:
      applyServiceAction(s, a, now)
  }
  s.changedAt = now
  return s
}

/** S3, RDS and IAM actions. The state was upgraded before this runs, so the service fields exist. */
function applyServiceAction(s: SimState, a: SandboxActionInput, now: number) {
  const buckets = s.buckets!
  const dbs = s.databases!
  const iam = s.iam!
  const bucket = (name: string) => {
    const b = buckets.find((x) => x.name === name)
    if (!b) throw new SandboxError('not_found')
    return b
  }
  const db = (id: string) => {
    const d = dbs.find((x) => x.id === id)
    if (!d) throw new SandboxError('not_found')
    return d
  }
  const user = (name: string) => {
    const u = iam.users.find((x) => x.name === name)
    if (!u) throw new SandboxError('not_found')
    return u
  }
  const key = (name: string, id: string) => {
    const k = user(name).keys.find((x) => x.id === id)
    if (!k) throw new SandboxError('not_found')
    return k
  }
  const group = (id: string) => {
    if (!s.securityGroups.some((g) => g.id === id)) throw new SandboxError('not_found')
  }
  /** Closes the running period of a database so a change of price applies from now on. */
  const closeRun = (d: SimDatabase) => {
    s.accruedUsd += dbCost(d, now)
    d.runMs = 0
    d.createdAt = now
    if (d.state === 'available') d.stateSince = now
  }
  switch (a.action) {
    case 's3_create': {
      if (buckets.length >= LIMITS.buckets) throw new SandboxError('limit')
      if (buckets.some((b) => b.name === a.name)) throw new SandboxError('duplicate_name')
      buckets.push({ name: a.name, createdAt: now, encryption: a.encryption, blockPublic: a.blockPublic, publicRead: false, versioning: a.versioning ? 'Enabled' : 'Disabled', logTarget: null, lifecycle: false, sizeGiB: 1 })
      break
    }
    case 's3_delete': {
      const b = bucket(a.name)
      s.accruedUsd += bucketCost(b, now, s.createdAt)
      s.buckets = buckets.filter((x) => x.name !== a.name).map((x) => (x.logTarget === a.name ? { ...x, logTarget: null } : x))
      break
    }
    case 's3_set_block_public':
      bucket(a.name).blockPublic = a.enabled
      break
    case 's3_set_public_read': {
      const b = bucket(a.name)
      // Like AWS, Block Public Access refuses a public bucket policy instead of silently ignoring it.
      if (a.enabled && (b.blockPublic || s.s3AccountBlock)) throw new SandboxError('blocked_by_bpa')
      b.publicRead = a.enabled
      break
    }
    case 's3_set_versioning': {
      const b = bucket(a.name)
      // Versioning can be suspended but never returns to "never enabled".
      b.versioning = a.enabled ? 'Enabled' : b.versioning === 'Disabled' ? 'Disabled' : 'Suspended'
      break
    }
    case 's3_set_lifecycle':
      bucket(a.name).lifecycle = a.enabled
      break
    case 's3_set_logging': {
      const b = bucket(a.name)
      if (a.target !== null) {
        bucket(a.target)
        if (a.target === a.name) throw new SandboxError('same_bucket')
      }
      b.logTarget = a.target
      break
    }
    case 's3_set_account_block':
      s.s3AccountBlock = a.enabled
      break
    case 'rds_create': {
      if (dbs.length >= LIMITS.databases) throw new SandboxError('limit')
      if (dbs.some((d) => d.id === a.id)) throw new SandboxError('duplicate_name')
      group(a.securityGroupId)
      dbs.push({
        id: a.id,
        engine: a.engine,
        cls: a.cls,
        storageGiB: a.storageGiB,
        encrypted: a.encrypted,
        public: a.public,
        multiAz: a.multiAz,
        backupDays: a.backupDays,
        deletionProtection: a.deletionProtection,
        sgIds: [a.securityGroupId],
        state: 'creating',
        stateSince: now,
        createdAt: now,
        runMs: 0,
      })
      break
    }
    case 'rds_delete': {
      const d = db(a.id)
      if (d.deletionProtection) throw new SandboxError('deletion_protected')
      s.accruedUsd += dbCost(d, now)
      s.databases = dbs.filter((x) => x.id !== a.id)
      break
    }
    case 'rds_stop': {
      const d = db(a.id)
      if (d.state !== 'available') throw new SandboxError('must_be_running')
      d.runMs += now - d.stateSince
      d.state = 'stopping'
      d.stateSince = now
      break
    }
    case 'rds_start': {
      const d = db(a.id)
      if (d.state !== 'stopped') throw new SandboxError('must_be_stopped')
      d.state = 'starting'
      d.stateSince = now
      break
    }
    case 'rds_encrypt': {
      // AWS cannot encrypt a database in place: an encrypted copy of a snapshot is restored as a new instance.
      const d = db(a.id)
      if (d.encrypted) throw new SandboxError('already_encrypted')
      if (d.state !== 'available' && d.state !== 'stopped') throw new SandboxError('must_be_stopped')
      closeRun(d)
      d.encrypted = true
      d.state = 'creating'
      d.stateSince = now
      break
    }
    case 'rds_modify': {
      const d = db(a.id)
      if (d.state === 'creating' || d.state === 'stopping' || d.state === 'starting') throw new SandboxError('busy')
      if (a.securityGroupIds) for (const id of a.securityGroupIds) group(id)
      if (a.cls !== undefined || a.multiAz !== undefined) closeRun(d)
      if (a.public !== undefined) d.public = a.public
      if (a.multiAz !== undefined) d.multiAz = a.multiAz
      if (a.backupDays !== undefined) d.backupDays = a.backupDays
      if (a.deletionProtection !== undefined) d.deletionProtection = a.deletionProtection
      if (a.cls !== undefined) d.cls = a.cls
      if (a.securityGroupIds) d.sgIds = [...new Set(a.securityGroupIds)]
      break
    }
    case 'iam_set_root_mfa':
      iam.rootMfa = a.enabled
      break
    case 'iam_delete_root_keys':
      iam.rootAccessKeys = false
      break
    case 'iam_set_password_policy':
      iam.passwordPolicy = a.policy
      break
    case 'iam_create_user': {
      if (iam.users.length >= LIMITS.users) throw new SandboxError('limit')
      if (iam.users.some((u) => u.name.toLowerCase() === a.name.toLowerCase())) throw new SandboxError('duplicate_name')
      iam.users.push({ name: a.name, admin: a.admin, createdAt: now, keys: [] })
      break
    }
    case 'iam_delete_user':
      user(a.name)
      iam.users = iam.users.filter((u) => u.name !== a.name)
      break
    case 'iam_set_admin':
      user(a.name).admin = a.admin
      break
    case 'iam_create_key': {
      const u = user(a.name)
      if (u.keys.length >= LIMITS.keysPerUser) throw new SandboxError('limit')
      u.keys.push({ id: accessKeyId(), createdAt: now, lastUsedAt: null, active: true })
      break
    }
    case 'iam_delete_key': {
      const u = user(a.name)
      key(a.name, a.keyId)
      u.keys = u.keys.filter((k) => k.id !== a.keyId)
      break
    }
    case 'iam_set_key_active':
      key(a.name, a.keyId).active = a.active
      break
    default:
      throw new SandboxError('not_found')
  }
}

/** Ingress rules of an instance's groups that are open to the whole internet on one of these ports. */
export function worldOpen(s: SimState, i: Pick<SimInstance, 'sgIds'>, port: number) {
  return s.securityGroups
    .filter((g) => i.sgIds.includes(g.id))
    .some((g) => g.ingress.some((r) => (r.source === '0.0.0.0/0' || r.source === '::/0') && (r.protocol === '-1' || (r.protocol === 'tcp' && port >= r.fromPort && port <= r.toPort))))
}

export type MissionStep = { id: string; done: boolean }
/** Mission 1: a public web server that is reachable on HTTP or HTTPS and otherwise locked down. */
export function webServerMission(s: SimState): { done: boolean; steps: MissionStep[]; instanceId: string | null } {
  const candidates = s.instances.filter((i) => i.state !== 'terminated')
  const score = (i: SimInstance) => {
    const root = s.volumes.find((v) => v.id === i.rootVolumeId)
    const steps: MissionStep[] = [
      { id: 'running', done: i.state === 'running' },
      { id: 'public_ip', done: i.publicIpEnabled },
      { id: 'web_open', done: worldOpen(s, i, 80) || worldOpen(s, i, 443) },
      { id: 'ssh_closed', done: !worldOpen(s, i, 22) && !worldOpen(s, i, 3389) },
      { id: 'imdsv2', done: i.imdsv2 },
      { id: 'encrypted', done: Boolean(root?.encrypted) },
    ]
    return steps
  }
  const empty = ['running', 'public_ip', 'web_open', 'ssh_closed', 'imdsv2', 'encrypted'].map((id) => ({ id, done: false }))
  let best: { steps: MissionStep[]; id: string | null } = { steps: empty, id: null }
  const doneCount = (x: MissionStep[]) => x.filter((m) => m.done).length
  for (const i of candidates) {
    const st = score(i)
    if (best.id === null || doneCount(st) > doneCount(best.steps)) best = { steps: st, id: i.id }
  }
  return { done: best.steps.every((x) => x.done), steps: best.steps, instanceId: best.id }
}

/** Mission 3: a database that only the application can reach, encrypted and backed up. */
export function privateDbMission(s: SimState): { done: boolean; steps: MissionStep[]; dbId: string | null } {
  const doneCount = (x: MissionStep[]) => x.filter((m) => m.done).length
  let best: { steps: MissionStep[]; id: string | null } = { steps: ['available', 'not_public', 'port_closed', 'encrypted', 'backups'].map((id) => ({ id, done: false })), id: null }
  for (const d of s.databases ?? []) {
    const steps = [
      { id: 'available', done: d.state === 'available' },
      { id: 'not_public', done: !d.public },
      { id: 'port_closed', done: !worldOpen(s, d, DB_PORT[d.engine]) },
      { id: 'encrypted', done: d.encrypted },
      { id: 'backups', done: d.backupDays >= 7 },
    ]
    if (best.id === null || doneCount(steps) > doneCount(best.steps)) best = { steps, id: d.id }
  }
  return { done: best.id !== null && best.steps.every((x) => x.done), steps: best.steps, dbId: best.id }
}
