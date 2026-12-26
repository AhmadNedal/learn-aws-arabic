/**
 * A small AWS CLI for the lab terminal. It parses a command line, answers read commands from the lab state in the shape
 * the real CLI prints (JSON with four-space indentation), and turns write commands into the same validated lab actions
 * the console uses. It never runs anything and never talks to AWS.
 */
import { INSTANCE_TYPES, OS_OPTIONS, simDate, type InstanceTypeName, type OsName, type SandboxActionInput, type SimState } from './sandbox.ts'

export type CliErrorCode = 'not_aws' | 'unknown_command' | 'missing_arg' | 'bad_value' | 'not_found' | 'one_at_a_time'
export type CliResult =
  | { kind: 'output'; text: string }
  | { kind: 'action'; action: SandboxActionInput; after?: (s: SimState) => string }
  | { kind: 'error'; code: CliErrorCode; detail?: string }
  | { kind: 'help' }
  | { kind: 'clear' }

/** Commands listed by `help`, grouped by service. */
export const CLI_COMMANDS = [
  'aws sts get-caller-identity',
  'aws ec2 describe-instances',
  'aws ec2 run-instances --image-id al2023 --instance-type t3.micro --security-group-ids sg-… [--no-associate-public-ip-address]',
  'aws ec2 start-instances | stop-instances | terminate-instances --instance-ids i-…',
  'aws ec2 modify-instance-metadata-options --instance-id i-… --http-tokens required',
  'aws ec2 describe-security-groups',
  'aws ec2 authorize-security-group-ingress | revoke-security-group-ingress --group-id sg-… --protocol tcp --port 80 --cidr 0.0.0.0/0',
  'aws ec2 describe-volumes',
  'aws ec2 delete-volume --volume-id vol-…',
  'aws s3 ls',
  'aws s3 mb s3://name | aws s3 rb s3://name',
  'aws s3api put-public-access-block --bucket name --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true',
  'aws s3api delete-bucket-policy --bucket name',
  'aws s3api put-bucket-versioning --bucket name --versioning-configuration Status=Enabled',
  'aws rds describe-db-instances',
  'aws rds modify-db-instance --db-instance-identifier app-db [--no-publicly-accessible] [--backup-retention-period 7] [--multi-az] [--deletion-protection]',
  'aws rds stop-db-instance | start-db-instance | delete-db-instance --db-instance-identifier app-db',
  'aws iam list-users',
  'aws iam list-access-keys --user-name name',
  'aws iam create-user | delete-user --user-name name',
  'aws iam create-access-key --user-name name',
  'aws iam delete-access-key --user-name name --access-key-id AKIA…',
  'aws iam attach-user-policy | detach-user-policy --user-name name --policy-arn arn:aws:iam::aws:policy/AdministratorAccess',
  'aws iam update-account-password-policy --minimum-password-length 14 --require-symbols',
] as const

const ADMIN_ARN = 'arn:aws:iam::aws:policy/AdministratorAccess'
const out = (v: unknown): CliResult => ({ kind: 'output', text: JSON.stringify(v, null, 4) })
const err = (code: CliErrorCode, detail?: string): CliResult => ({ kind: 'error', code, detail })
const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, '+00:00')

/** Splits a command line into words, keeping quoted parts together. */
export function tokenize(line: string): string[] {
  const words: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(line))) words.push(m[1] ?? m[2] ?? m[3])
  return words
}

/** Positional words and --options; an option takes every following word up to the next option. */
function parseArgs(words: string[]) {
  const positional: string[] = []
  const opts = new Map<string, string[]>()
  let current: string | null = null
  for (const w of words) {
    if (w.startsWith('--')) {
      current = w.slice(2)
      opts.set(current, [])
    } else if (current) opts.get(current)!.push(w)
    else positional.push(w)
  }
  return { positional, opts }
}

/** `Key=Value,Key=Value` shorthand used by many AWS CLI options. */
const shorthand = (v: string | undefined) => Object.fromEntries((v ?? '').split(',').map((kv) => kv.split('=').map((x) => x.trim()) as [string, string]).filter(([k]) => k))

export function runCli(line: string, s: SimState, now = Date.now()): CliResult {
  const words = tokenize(line.trim())
  if (!words.length) return { kind: 'output', text: '' }
  if (words[0] === 'help' || (words[0] === 'aws' && (words[1] === 'help' || words.length === 1))) return { kind: 'help' }
  if (words[0] === 'clear') return { kind: 'clear' }
  if (words[0] !== 'aws') return err('not_aws', words[0])
  const [service, command] = [words[1], words[2]]
  const { positional, opts } = parseArgs(words.slice(3))
  const one = (name: string) => opts.get(name)?.[0]
  const need = (name: string) => {
    const v = one(name)
    if (v === undefined) throw new CliFailure('missing_arg', `--${name}`)
    return v
  }
  const flag = (name: string) => (opts.has(name) ? true : opts.has(`no-${name}`) ? false : undefined)
  const single = (name: string) => {
    const v = opts.get(name) ?? []
    if (!v.length) throw new CliFailure('missing_arg', `--${name}`)
    if (v.length > 1) throw new CliFailure('one_at_a_time', `--${name}`)
    return v[0]
  }
  try {
    switch (`${service} ${command}`) {
      case 'sts get-caller-identity':
        return out({ UserId: 'AIDALABSTUDENT000000', Account: s.accountId, Arn: `arn:aws:iam::${s.accountId}:user/lab-student` })

      case 'ec2 describe-instances':
        return out({
          Reservations: s.instances.length
            ? [
                {
                  Instances: s.instances.map((i) => ({
                    InstanceId: i.id,
                    InstanceType: i.type,
                    State: { Name: i.state },
                    PublicIpAddress: i.publicIp ?? undefined,
                    SecurityGroups: i.sgIds.map((id) => ({ GroupId: id, GroupName: s.securityGroups.find((g) => g.id === id)?.name })),
                    MetadataOptions: { HttpTokens: i.imdsv2 ? 'required' : 'optional' },
                    Tags: [{ Key: 'Name', Value: i.name }],
                  })),
                },
              ]
            : [],
        })
      case 'ec2 run-instances': {
        const os = need('image-id') as OsName
        if (!OS_OPTIONS.includes(os)) throw new CliFailure('bad_value', `--image-id ${os} (${OS_OPTIONS.join(', ')})`)
        const type = (one('instance-type') ?? 't3.micro') as InstanceTypeName
        if (!INSTANCE_TYPES.includes(type)) throw new CliFailure('bad_value', `--instance-type ${type}`)
        const sg = single('security-group-ids')
        const tags = (opts.get('tag-specifications') ?? []).join(' ')
        const name = /Key=Name,Value=([^}\],]+)/.exec(tags)?.[1] ?? `cli-${s.instances.length + 1}`
        const md = shorthand(one('metadata-options'))
        return {
          kind: 'action',
          action: {
            action: 'launch',
            name,
            os,
            instanceType: type,
            publicIp: flag('associate-public-ip-address') ?? true,
            securityGroupId: sg,
            volumeType: 'gp3',
            volumeSizeGiB: 8,
            encrypted: false,
            deleteOnTermination: true,
            // Amazon Linux 2023 images ask for IMDSv2 by default; the others do not.
            imdsv2: md.HttpTokens ? md.HttpTokens === 'required' : os === 'al2023',
            monitoring: false,
          },
          after: (n) => {
            const i = n.instances[n.instances.length - 1]
            return JSON.stringify({ Instances: [{ InstanceId: i.id, InstanceType: i.type, State: { Name: i.state } }] }, null, 4)
          },
        }
      }
      case 'ec2 start-instances':
      case 'ec2 stop-instances':
      case 'ec2 terminate-instances': {
        const id = single('instance-ids')
        const verb = command.split('-')[0] as 'start' | 'stop' | 'terminate'
        const before = s.instances.find((i) => i.id === id)?.state
        const key = { start: 'StartingInstances', stop: 'StoppingInstances', terminate: 'TerminatingInstances' }[verb]
        return { kind: 'action', action: { action: verb, instanceId: id }, after: (n) => JSON.stringify({ [key]: [{ InstanceId: id, CurrentState: { Name: n.instances.find((i) => i.id === id)?.state ?? 'terminated' }, PreviousState: { Name: before } }] }, null, 4) }
      }
      case 'ec2 modify-instance-metadata-options': {
        const tokens = need('http-tokens')
        if (tokens !== 'required' && tokens !== 'optional') throw new CliFailure('bad_value', `--http-tokens ${tokens}`)
        const id = need('instance-id')
        return { kind: 'action', action: { action: 'set_imds', instanceId: id, required: tokens === 'required' }, after: () => JSON.stringify({ InstanceId: id, InstanceMetadataOptions: { State: 'pending', HttpTokens: tokens } }, null, 4) }
      }
      case 'ec2 describe-security-groups':
        return out({
          SecurityGroups: s.securityGroups.map((g) => ({
            GroupId: g.id,
            GroupName: g.name,
            Description: g.description,
            IpPermissions: g.ingress.map((r) => ({
              IpProtocol: r.protocol,
              FromPort: r.protocol === '-1' ? undefined : r.fromPort,
              ToPort: r.protocol === '-1' ? undefined : r.toPort,
              ...(r.source === 'self' ? { UserIdGroupPairs: [{ GroupId: g.id }] } : r.source.includes(':') ? { Ipv6Ranges: [{ CidrIpv6: r.source }] } : { IpRanges: [{ CidrIp: r.source }] }),
            })),
          })),
        })
      case 'ec2 authorize-security-group-ingress':
      case 'ec2 revoke-security-group-ingress': {
        const groupId = need('group-id')
        const protocol = need('protocol')
        const proto = protocol === 'all' || protocol === '-1' ? '-1' : protocol === 'tcp' || protocol === 'udp' ? protocol : null
        if (!proto) throw new CliFailure('bad_value', `--protocol ${protocol}`)
        const [from, to] = proto === '-1' ? [0, 65535] : need('port').split('-').map(Number)
        const toPort = to ?? from
        if (!Number.isInteger(from) || !Number.isInteger(toPort)) throw new CliFailure('bad_value', '--port')
        const cidr = need('cidr')
        if (command.startsWith('authorize')) return { kind: 'action', action: { action: 'sg_add_rule', securityGroupId: groupId, direction: 'ingress', protocol: proto, fromPort: from, toPort, source: cidr }, after: () => JSON.stringify({ Return: true }, null, 4) }
        const g = s.securityGroups.find((x) => x.id === groupId)
        if (!g) throw new CliFailure('not_found', groupId)
        const index = g.ingress.findIndex((r) => r.protocol === proto && r.source === cidr && (proto === '-1' || (r.fromPort === from && r.toPort === toPort)))
        if (index < 0) throw new CliFailure('not_found', `${protocol} ${proto === '-1' ? '' : need('port')} ${cidr}`.replace(/\s+/g, ' '))
        return { kind: 'action', action: { action: 'sg_remove_rule', securityGroupId: groupId, direction: 'ingress', index }, after: () => JSON.stringify({ Return: true }, null, 4) }
      }
      case 'ec2 describe-volumes':
        return out({
          Volumes: s.volumes.map((v) => ({
            VolumeId: v.id,
            VolumeType: v.type,
            Size: v.sizeGiB,
            Encrypted: v.encrypted,
            State: v.attachedTo ? 'in-use' : 'available',
            Attachments: v.attachedTo ? [{ InstanceId: v.attachedTo, DeleteOnTermination: v.deleteOnTermination }] : [],
          })),
        })
      case 'ec2 delete-volume':
        return { kind: 'action', action: { action: 'volume_delete', volumeId: need('volume-id') } }

      case 's3 ls':
        return { kind: 'output', text: (s.buckets ?? []).map((b) => `${iso(simDate(b.createdAt, now)).slice(0, 19).replace('T', ' ')} ${b.name}`).join('\n') }
      case 's3 mb':
      case 's3 rb': {
        const target = positional[0] ?? ''
        if (!target.startsWith('s3://')) throw new CliFailure('missing_arg', 's3://bucket-name')
        const name = target.slice(5).replace(/\/$/, '')
        // New buckets block public access and use SSE-S3 by default, as in AWS since 2023.
        const action: SandboxActionInput = command === 'mb' ? { action: 's3_create', name, blockPublic: true, versioning: false, encryption: 'AES256' } : { action: 's3_delete', name }
        return { kind: 'action', action, after: () => `${command === 'mb' ? 'make_bucket' : 'remove_bucket'}: ${name}` }
      }
      case 's3api put-public-access-block': {
        const cfg = shorthand(need('public-access-block-configuration'))
        const keys = ['BlockPublicAcls', 'IgnorePublicAcls', 'BlockPublicPolicy', 'RestrictPublicBuckets']
        return { kind: 'action', action: { action: 's3_set_block_public', name: need('bucket'), enabled: keys.every((k) => cfg[k] === 'true') } }
      }
      case 's3api delete-bucket-policy':
        return { kind: 'action', action: { action: 's3_set_public_read', name: need('bucket'), enabled: false } }
      case 's3api put-bucket-versioning': {
        const status = shorthand(need('versioning-configuration')).Status
        if (status !== 'Enabled' && status !== 'Suspended') throw new CliFailure('bad_value', `Status=${status ?? ''}`)
        return { kind: 'action', action: { action: 's3_set_versioning', name: need('bucket'), enabled: status === 'Enabled' } }
      }

      case 'rds describe-db-instances':
        return out({
          DBInstances: (s.databases ?? []).map((d) => ({
            DBInstanceIdentifier: d.id,
            DBInstanceClass: d.cls,
            Engine: d.engine,
            DBInstanceStatus: d.state,
            PubliclyAccessible: d.public,
            StorageEncrypted: d.encrypted,
            MultiAZ: d.multiAz,
            BackupRetentionPeriod: d.backupDays,
            DeletionProtection: d.deletionProtection,
            VpcSecurityGroups: d.sgIds.map((id) => ({ VpcSecurityGroupId: id, Status: 'active' })),
          })),
        })
      case 'rds modify-db-instance': {
        const id = need('db-instance-identifier')
        const retention = one('backup-retention-period')
        const days = retention === undefined ? undefined : Number(retention)
        if (days !== undefined && (!Number.isInteger(days) || days < 0 || days > 35)) throw new CliFailure('bad_value', `--backup-retention-period ${retention}`)
        const cls = one('db-instance-class')
        return {
          kind: 'action',
          action: { action: 'rds_modify', id, public: flag('publicly-accessible'), multiAz: flag('multi-az'), deletionProtection: flag('deletion-protection'), backupDays: days, cls: cls as never },
          after: (n) => JSON.stringify({ DBInstance: { DBInstanceIdentifier: id, DBInstanceStatus: n.databases?.find((d) => d.id === id)?.state } }, null, 4),
        }
      }
      case 'rds stop-db-instance':
      case 'rds start-db-instance':
      case 'rds delete-db-instance': {
        const id = need('db-instance-identifier')
        const verb = command.split('-')[0] as 'stop' | 'start' | 'delete'
        return { kind: 'action', action: { action: `rds_${verb}`, id }, after: (n) => JSON.stringify({ DBInstance: { DBInstanceIdentifier: id, DBInstanceStatus: n.databases?.find((d) => d.id === id)?.state ?? 'deleting' } }, null, 4) }
      }

      case 'iam list-users':
        return out({ Users: (s.iam?.users ?? []).map((u) => ({ UserName: u.name, Arn: `arn:aws:iam::${s.accountId}:user/${u.name}`, CreateDate: iso(simDate(u.createdAt, now)) })) })
      case 'iam list-access-keys': {
        const name = need('user-name')
        const u = s.iam?.users.find((x) => x.name === name)
        if (!u) throw new CliFailure('not_found', name)
        return out({ AccessKeyMetadata: u.keys.map((k) => ({ UserName: name, AccessKeyId: k.id, Status: k.active ? 'Active' : 'Inactive', CreateDate: iso(simDate(k.createdAt, now)) })) })
      }
      case 'iam create-user': {
        const name = need('user-name')
        return { kind: 'action', action: { action: 'iam_create_user', name, admin: false }, after: () => JSON.stringify({ User: { UserName: name, Arn: `arn:aws:iam::${s.accountId}:user/${name}` } }, null, 4) }
      }
      case 'iam delete-user':
        return { kind: 'action', action: { action: 'iam_delete_user', name: need('user-name') } }
      case 'iam create-access-key': {
        const name = need('user-name')
        return {
          kind: 'action',
          action: { action: 'iam_create_key', name },
          after: (n) => {
            const k = n.iam?.users.find((u) => u.name === name)?.keys.at(-1)
            // The real CLI prints the secret once; the lab has no secret to print.
            return JSON.stringify({ AccessKey: { UserName: name, AccessKeyId: k?.id, Status: 'Active', SecretAccessKey: '(simulated: not shown in the lab)' } }, null, 4)
          },
        }
      }
      case 'iam delete-access-key':
        return { kind: 'action', action: { action: 'iam_delete_key', name: need('user-name'), keyId: need('access-key-id') } }
      case 'iam update-access-key': {
        const status = need('status')
        if (status !== 'Active' && status !== 'Inactive') throw new CliFailure('bad_value', `--status ${status}`)
        return { kind: 'action', action: { action: 'iam_set_key_active', name: need('user-name'), keyId: need('access-key-id'), active: status === 'Active' } }
      }
      case 'iam attach-user-policy':
      case 'iam detach-user-policy': {
        const arn = need('policy-arn')
        if (arn !== ADMIN_ARN) throw new CliFailure('bad_value', `--policy-arn (${ADMIN_ARN})`)
        return { kind: 'action', action: { action: 'iam_set_admin', name: need('user-name'), admin: command.startsWith('attach') } }
      }
      case 'iam update-account-password-policy': {
        const length = Number(one('minimum-password-length') ?? 8)
        return { kind: 'action', action: { action: 'iam_set_password_policy', policy: length >= 14 && opts.has('require-symbols') ? 'strong' : 'weak' } }
      }
      case 'iam delete-account-password-policy':
        return { kind: 'action', action: { action: 'iam_set_password_policy', policy: 'none' } }
      default:
        return err('unknown_command', [service, command].filter(Boolean).join(' '))
    }
  } catch (e) {
    if (e instanceof CliFailure) return err(e.code, e.detail)
    throw e
  }
}

class CliFailure extends Error {
  code: CliErrorCode
  detail?: string
  constructor(code: CliErrorCode, detail?: string) {
    super(code)
    this.code = code
    this.detail = detail
  }
}
