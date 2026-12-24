/**
 * Security rules. Severity follows exposure: internet-reachable or account-wide weaknesses are high or critical.
 */
import type { CloudResource, JsonValue } from '../model.ts'
import { bool, daysSince, ev, fail, list, na, noData, num, pass, review, type Rule, str } from './types.ts'

interface Perm {
  protocol: string
  fromPort: number | null
  toPort: number | null
  cidrs: string[]
  ipv6Cidrs: string[]
}

const WORLD4 = '0.0.0.0/0'
const WORLD6 = '::/0'

export function worldOpenPorts(sg: CloudResource, ports: number[] | 'all'): { index: number; perm: Perm }[] {
  const out: { index: number; perm: Perm }[] = []
  ;(list(sg, 'ingress') as unknown as Perm[]).forEach((p, index) => {
    const world = p.cidrs.includes(WORLD4) || p.ipv6Cidrs.includes(WORLD6)
    if (!world) return
    const allProto = p.protocol === '-1'
    if (ports === 'all') {
      if (allProto) out.push({ index, perm: p })
      return
    }
    if (!allProto && p.protocol !== 'tcp' && p.protocol !== '6') return
    const from = allProto ? 0 : (p.fromPort ?? 0)
    const to = allProto ? 65535 : (p.toPort ?? 65535)
    if (ports.some((port) => port >= from && port <= to)) out.push({ index, perm: p })
  })
  return out
}

function openPortRule(id: string, ports: number[], severity: Rule['severity']): Rule {
  return {
    id,
    version: 1,
    category: 'security',
    severity,
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['ec2.security_group'],
    docs: 'https://docs.aws.amazon.com/vpc/latest/userguide/security-group-rules.html',
    evaluate(sg) {
      // All-protocol rules are reported once by sec.sg.all_traffic_open instead of by every port rule.
      const hits = worldOpenPorts(sg, ports).filter((h) => h.perm.protocol !== '-1')
      if (!hits.length) return pass()
      return fail(
        hits
          .slice(0, 5)
          .map((h) => ev(`ingress.${h.index}`, { protocol: h.perm.protocol, fromPort: h.perm.fromPort, toPort: h.perm.toPort, cidrs: [...h.perm.cidrs, ...h.perm.ipv6Cidrs] } as JsonValue, 'no 0.0.0.0/0 or ::/0')),
      )
    },
  }
}

const DB_PORTS = [3306, 5432, 1433, 1521, 27017, 6379, 11211, 9200, 5439, 9042]
/** Lambda runtimes already past AWS end of support. */
export const DEPRECATED_RUNTIMES = new Set([
  'nodejs',
  'nodejs4.3',
  'nodejs6.10',
  'nodejs8.10',
  'nodejs10.x',
  'nodejs12.x',
  'nodejs14.x',
  'nodejs16.x',
  'python2.7',
  'python3.6',
  'python3.7',
  'python3.8',
  'ruby2.5',
  'ruby2.7',
  'java8',
  'dotnetcore1.0',
  'dotnetcore2.0',
  'dotnetcore2.1',
  'dotnetcore3.1',
  'dotnet5.0',
  'dotnet6',
  'go1.x',
  'provided',
])
/** Deprecation dates (UTC) from the Lambda runtime documentation, evaluated against the scan time. Keep this table current. */
export const RUNTIME_DEPRECATION: Record<string, string> = { 'nodejs18.x': '2025-09-01', 'python3.9': '2025-12-15', 'ruby3.2': '2026-03-31', 'nodejs20.x': '2026-04-30' }
/** End of EKS standard support (UTC). Versions below the oldest listed entry are always outdated. */
export const EKS_STANDARD_SUPPORT_END: Record<string, string> = { '1.29': '2025-03-23', '1.30': '2025-07-23', '1.31': '2025-11-26', '1.32': '2026-03-23' }
const WEAK_TLS = /^(TLSv1|TLSv1_2016|SSLv3|TLSv1\.1_2016)$/
const WEAK_ELB_POLICY = /ELBSecurityPolicy-(2015|2016-08|TLS-1-0|TLS-1-1|TLS13-1-0|TLS13-1-1|FS-2018-06|FS-1-1)/

export const securityRules: Rule[] = [
  openPortRule('sec.sg.ssh_open', [22], 'high'),
  openPortRule('sec.sg.rdp_open', [3389], 'high'),
  openPortRule('sec.sg.db_ports_open', DB_PORTS, 'critical'),
  {
    id: 'sec.sg.all_traffic_open',
    version: 1,
    category: 'security',
    severity: 'critical',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['ec2.security_group'],
    docs: 'https://docs.aws.amazon.com/vpc/latest/userguide/security-group-rules.html',
    evaluate(sg) {
      const hits = worldOpenPorts(sg, 'all')
      return hits.length ? fail(hits.map((h) => ev(`ingress.${h.index}.protocol`, h.perm.protocol, 'specific protocol and port'))) : pass()
    },
  },
  {
    id: 'sec.sg.default_has_rules',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['ec2.security_group'],
    docs: 'https://docs.aws.amazon.com/securityhub/latest/userguide/ec2-controls.html#ec2-2',
    evaluate(sg) {
      if (!bool(sg, 'isDefault')) return na()
      const ingress = list(sg, 'ingress').length
      const egress = list(sg, 'egress').length
      return ingress + egress > 0 ? fail([ev('ingress', ingress, 0), ev('egress', egress, 0)]) : pass()
    },
  },
  {
    id: 'sec.ec2.imdsv1',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['ec2.instance'],
    docs: 'https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configuring-IMDS-existing-instances.html',
    evaluate(i) {
      if (str(i, 'imdsEndpoint') === 'disabled') return pass()
      const tokens = str(i, 'imdsHttpTokens')
      if (!tokens) return noData()
      return tokens === 'required' ? pass() : fail([ev('imdsHttpTokens', tokens, 'required')])
    },
  },
  {
    id: 'sec.ec2.public_instance',
    version: 1,
    category: 'security',
    severity: 'low',
    confidence: 'medium',
    pillar: 'security',
    resourceTypes: ['ec2.instance'],
    docs: 'https://docs.aws.amazon.com/vpc/latest/userguide/vpc-ip-addressing.html',
    evaluate(i, ctx) {
      if (!bool(i, 'hasPublicIp') || str(i, 'state') !== 'running') return pass()
      const exposed = list(i, 'securityGroupIds').some((g) => {
        const sg = typeof g === 'string' ? ctx.byNativeId('ec2.security_group', g) : undefined
        return sg ? worldOpenPorts(sg, [22, 3389, ...DB_PORTS]).length > 0 || worldOpenPorts(sg, 'all').length > 0 : false
      })
      return exposed ? fail([ev('hasPublicIp', true, false), ev('securityGroupIds', list(i, 'securityGroupIds'))]) : review([ev('hasPublicIp', true)])
    },
  },
  {
    id: 'sec.ebs.unencrypted',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['ec2.volume'],
    docs: 'https://docs.aws.amazon.com/ebs/latest/userguide/ebs-encryption.html',
    evaluate: (v) => (bool(v, 'encrypted') ? pass() : fail([ev('encrypted', false, true)])),
  },
  {
    id: 'sec.ebs.default_encryption_off',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['ec2.account_settings'],
    docs: 'https://docs.aws.amazon.com/ebs/latest/userguide/encryption-by-default.html',
    evaluate: (s) => (bool(s, 'ebsEncryptionByDefault') ? pass() : fail([ev('ebsEncryptionByDefault', false, true)])),
  },
  {
    id: 'sec.ebs.snapshot_unencrypted',
    version: 1,
    category: 'security',
    severity: 'low',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['ec2.snapshot'],
    docs: 'https://docs.aws.amazon.com/ebs/latest/userguide/ebs-encryption.html',
    evaluate: (s) => (bool(s, 'encrypted') ? pass() : fail([ev('encrypted', false, true)])),
  },
  {
    id: 'sec.s3.public_access_block',
    version: 1,
    category: 'security',
    severity: 'high',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['s3.bucket'],
    docs: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html',
    evaluate(b, ctx) {
      // The effective setting is the account-level block OR the bucket-level block.
      const account = ctx.byType('s3.account_settings')[0]
      const keys = ['blockPublicAcls', 'ignorePublicAcls', 'blockPublicPolicy', 'restrictPublicBuckets']
      const off = keys.filter((k) => !bool(b, k) && !(account && bool(account, k)))
      if (!off.length) return pass()
      const evidence = off.map((k) => ev(k, false, true))
      if (!account || account.config.known === false) return review([...evidence, ev('accountPublicAccessBlock', 'unknown')])
      return fail([
        ...evidence,
        ev(
          'accountPublicAccessBlock',
          keys.filter((k) => bool(account, k)),
        ),
      ])
    },
  },
  {
    id: 'sec.s3.public_policy',
    version: 1,
    category: 'security',
    severity: 'critical',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['s3.bucket'],
    docs: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-policy-language-overview.html',
    evaluate(b) {
      if (bool(b, 'policyIsPublic')) return fail([ev('policyIsPublic', true, false)])
      const p = b.config.policy as { publicPrincipal?: boolean } | null
      return p?.publicPrincipal ? review([ev('policy.publicPrincipal', true, false)]) : pass()
    },
  },
  {
    id: 'sec.s3.no_encryption',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['s3.bucket'],
    docs: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/default-bucket-encryption.html',
    evaluate: (b) => (str(b, 'encryption') ? pass() : fail([ev('encryption', null, 'AES256 or aws:kms')])),
  },
  {
    id: 'sec.s3.access_logging',
    version: 1,
    category: 'security',
    severity: 'low',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['s3.bucket'],
    docs: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/ServerLogs.html',
    evaluate(b, ctx) {
      if (bool(b, 'accessLogging')) return pass()
      // A bucket that receives access logs does not need its own access logs.
      if (ctx.edgesTo(b.uid, 'logs_to').length) return na()
      return fail([ev('accessLogging', false, true)])
    },
  },
  {
    id: 'sec.rds.public',
    version: 1,
    category: 'security',
    severity: 'high',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['rds.instance'],
    docs: 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_VPC.WorkingWithRDSInstanceinaVPC.html',
    evaluate: (d) => (bool(d, 'publiclyAccessible') ? fail([ev('publiclyAccessible', true, false)]) : pass()),
  },
  {
    id: 'sec.rds.unencrypted',
    version: 1,
    category: 'security',
    severity: 'high',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['rds.instance', 'rds.cluster'],
    docs: 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Overview.Encryption.html',
    evaluate(d) {
      if (d.type === 'rds.instance' && str(d, 'clusterId')) return na()
      return bool(d, 'storageEncrypted') ? pass() : fail([ev('storageEncrypted', false, true)])
    },
  },
  {
    id: 'sec.iam.root_mfa',
    version: 1,
    category: 'security',
    severity: 'critical',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['iam.account'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/IAM/latest/UserGuide/enable-virt-mfa-for-root.html',
    evaluate: (a) => (bool(a, 'rootMfaEnabled') ? pass() : fail([ev('rootMfaEnabled', false, true)])),
  },
  {
    id: 'sec.iam.root_access_keys',
    version: 1,
    category: 'security',
    severity: 'critical',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['iam.account'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/IAM/latest/UserGuide/id_root-user_manage_delete-key.html',
    evaluate: (a) => (bool(a, 'rootAccessKeysPresent') ? fail([ev('rootAccessKeysPresent', true, false)]) : pass()),
  },
  {
    id: 'sec.iam.password_policy',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['iam.account'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_passwords_account-policy.html',
    evaluate(a) {
      const p = a.config.passwordPolicy as { minimumLength?: number | null; requireSymbols?: boolean; requireNumbers?: boolean } | null
      if (!p) return (num(a, 'users') ?? 0) > 0 ? fail([ev('passwordPolicy', null, 'configured')]) : na()
      const weak = (p.minimumLength ?? 0) < 14 || !p.requireSymbols || !p.requireNumbers
      return weak ? fail([ev('passwordPolicy.minimumLength', p.minimumLength ?? null, 14), ev('passwordPolicy.requireSymbols', Boolean(p.requireSymbols), true)]) : pass()
    },
  },
  {
    id: 'sec.iam.user_admin',
    version: 1,
    category: 'security',
    severity: 'high',
    confidence: 'medium',
    pillar: 'security',
    resourceTypes: ['iam.user'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html#grant-least-privilege',
    evaluate: (u) => (bool(u, 'hasAdminAccess') ? review([ev('hasAdminAccess', true, false), ev('attachedPolicies', list(u, 'attachedPolicies'))]) : pass()),
  },
  {
    id: 'sec.iam.access_key_age',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['iam.user'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_access-keys.html#rotating_access_keys_console',
    evaluate(u) {
      const age = num(u, 'oldestAccessKeyDays')
      if (u.config.activeAccessKeys === null) return noData()
      if (!num(u, 'activeAccessKeys')) return na()
      return age !== null && age > 90 ? fail([ev('oldestAccessKeyDays', age, '<= 90')]) : pass()
    },
  },
  {
    id: 'sec.iam.unused_access_key',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['iam.user'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_finding-unused.html',
    evaluate(u) {
      if (!num(u, 'activeAccessKeys')) return na()
      const used = num(u, 'accessKeyLastUsedDays')
      const age = num(u, 'oldestAccessKeyDays') ?? 0
      if (used === null) return age > 30 ? fail([ev('accessKeyLastUsedDays', null, 'used within 90 days'), ev('oldestAccessKeyDays', age)]) : pass()
      return used > 90 ? fail([ev('accessKeyLastUsedDays', used, '<= 90')]) : pass()
    },
  },
  {
    id: 'sec.iam.role_trust_public',
    version: 1,
    category: 'security',
    severity: 'critical',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['iam.role'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_terms-and-concepts.html',
    evaluate(r) {
      const t = r.config.trust as { publicPrincipal?: boolean } | null
      return t?.publicPrincipal ? fail([ev('trust.publicPrincipal', true, false)]) : pass()
    },
  },
  {
    id: 'sec.iam.cross_account_no_external_id',
    version: 1,
    category: 'security',
    severity: 'high',
    confidence: 'medium',
    pillar: 'security',
    resourceTypes: ['iam.role'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/IAM/latest/UserGuide/confused-deputy.html',
    evaluate(r) {
      const accounts = list(r, 'crossAccountPrincipals')
      if (!accounts.length || bool(r, 'serviceLinked')) return na()
      const t = r.config.trust as { externalIdRequired?: boolean; conditions?: boolean } | null
      if (t?.externalIdRequired) return pass()
      return t?.conditions ? review([ev('crossAccountPrincipals', accounts), ev('trust.externalIdRequired', false, true)]) : fail([ev('crossAccountPrincipals', accounts), ev('trust.externalIdRequired', false, true)])
    },
  },
  {
    id: 'sec.iam.policy_full_admin',
    version: 1,
    category: 'security',
    severity: 'high',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['iam.policy'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html#grant-least-privilege',
    evaluate(p) {
      const d = p.config.document as { allowsAll?: boolean } | null
      if (!d?.allowsAll) return pass()
      return (num(p, 'attachmentCount') ?? 0) > 0 ? fail([ev('document.allowsAll', true, false), ev('attachmentCount', num(p, 'attachmentCount'))]) : review([ev('document.allowsAll', true, false)])
    },
  },
  {
    id: 'sec.kms.rotation',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['kms.key'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/kms/latest/developerguide/rotate-keys.html',
    evaluate(k) {
      if (k.config.rotationEnabled === null || str(k, 'state') !== 'Enabled') return na()
      return k.config.rotationEnabled ? pass() : fail([ev('rotationEnabled', false, true)])
    },
  },
  {
    id: 'sec.kms.pending_deletion',
    version: 1,
    category: 'security',
    severity: 'high',
    confidence: 'high',
    pillar: 'reliability',
    resourceTypes: ['kms.key'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/kms/latest/developerguide/deleting-keys.html',
    evaluate: (k) => (str(k, 'state') === 'PendingDeletion' ? review([ev('state', 'PendingDeletion'), ev('deletionDate', k.config.deletionDate ?? null)]) : pass()),
  },
  {
    id: 'sec.cloudtrail.enabled',
    version: 1,
    category: 'security',
    severity: 'critical',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['account'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-create-and-update-a-trail.html',
    evaluate(_a, ctx) {
      if (!ctx.completeTypes.has('cloudtrail.trail')) return noData()
      const trails = ctx.byType('cloudtrail.trail')
      const good = trails.filter((t) => bool(t, 'isLogging') && bool(t, 'multiRegion') && bool(t, 'managementEvents'))
      if (good.length) return pass()
      const logging = trails.filter((t) => bool(t, 'isLogging'))
      return logging.length ? fail([ev('trails.multiRegionLogging', 0, '>= 1'), ev('trails.logging', logging.length)]) : fail([ev('trails.logging', 0, '>= 1')])
    },
  },
  {
    id: 'sec.cloudtrail.log_validation',
    version: 1,
    category: 'security',
    severity: 'low',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['cloudtrail.trail'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-log-file-validation-enabling.html',
    evaluate: (t) => (bool(t, 'logFileValidation') ? pass() : fail([ev('logFileValidation', false, true)])),
  },
  {
    id: 'sec.cloudtrail.kms',
    version: 1,
    category: 'security',
    severity: 'low',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['cloudtrail.trail'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/awscloudtrail/latest/userguide/encrypting-cloudtrail-log-files-with-aws-kms.html',
    evaluate: (t) => (str(t, 'kmsKeyId') ? pass() : fail([ev('kmsKeyId', null, 'KMS key ARN')])),
  },
  {
    id: 'sec.config.recorder',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'operational',
    resourceTypes: ['config.recorder'],
    requires: ['security'],
    docs: 'https://docs.aws.amazon.com/config/latest/developerguide/stop-start-recorder.html',
    evaluate: (c) => (bool(c, 'exists') && bool(c, 'recording') ? pass() : fail([ev('exists', bool(c, 'exists'), true), ev('recording', bool(c, 'recording'), true)])),
  },
  {
    id: 'sec.vpc.flow_logs',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['ec2.vpc'],
    docs: 'https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs.html',
    evaluate: (v) => (bool(v, 'flowLogsEnabled') ? pass() : fail([ev('flowLogsEnabled', false, true)])),
  },
  {
    id: 'sec.lambda.deprecated_runtime',
    version: 1,
    category: 'security',
    severity: 'high',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['lambda.function'],
    requires: ['workload'],
    docs: 'https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html#runtimes-deprecated',
    evaluate(f, ctx) {
      const rt = str(f, 'runtime')
      if (!rt) return na()
      if (DEPRECATED_RUNTIMES.has(rt)) return fail([ev('runtime', rt, 'supported runtime')])
      const date = RUNTIME_DEPRECATION[rt]
      if (!date) return pass()
      const t = Date.parse(`${date}T00:00:00Z`)
      if (ctx.now >= t) return fail([ev('runtime', rt, 'supported runtime'), ev('deprecatedOn', date)])
      // Within 90 days of deprecation: plan the upgrade.
      return t - ctx.now <= 90 * 86_400_000 ? review([ev('runtime', rt), ev('deprecatedOn', date)]) : pass()
    },
  },
  {
    id: 'sec.elb.http_listener',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['elb.load_balancer'],
    docs: 'https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-listeners.html',
    evaluate(lb) {
      if (str(lb, 'lbType') !== 'application') return na()
      const ls = list(lb, 'listeners') as { protocol?: string; redirectsToHttps?: boolean }[]
      const bad = ls.map((l, i) => ({ l, i })).filter(({ l }) => l.protocol === 'HTTP' && !l.redirectsToHttps)
      return bad.length ? fail(bad.map(({ l, i }) => ev(`listeners.${i}.protocol`, l.protocol ?? null, 'HTTPS or redirect to HTTPS'))) : pass()
    },
  },
  {
    id: 'sec.elb.weak_tls',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['elb.load_balancer'],
    docs: 'https://docs.aws.amazon.com/elasticloadbalancing/latest/application/describe-ssl-policies.html',
    evaluate(lb) {
      const ls = list(lb, 'listeners') as { sslPolicy?: string | null }[]
      const tls = ls.map((l, i) => ({ l, i })).filter(({ l }) => l.sslPolicy)
      if (!tls.length) return na()
      const weak = tls.filter(({ l }) => WEAK_ELB_POLICY.test(l.sslPolicy ?? '') || l.sslPolicy === 'ELBSecurityPolicy-2016-08')
      return weak.length ? fail(weak.map(({ l, i }) => ev(`listeners.${i}.sslPolicy`, l.sslPolicy ?? null, 'ELBSecurityPolicy-TLS13-1-2-2021-06'))) : pass()
    },
  },
  {
    id: 'sec.elb.drop_invalid_headers',
    version: 1,
    category: 'security',
    severity: 'low',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['elb.load_balancer'],
    docs: 'https://docs.aws.amazon.com/elasticloadbalancing/latest/application/application-load-balancers.html#load-balancer-attributes',
    evaluate: (lb) => (str(lb, 'lbType') !== 'application' ? na() : bool(lb, 'dropInvalidHeaders') ? pass() : fail([ev('dropInvalidHeaders', false, true)])),
  },
  {
    id: 'sec.cloudfront.viewer_https',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['cloudfront.distribution'],
    docs: 'https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-https-viewers-to-cloudfront.html',
    evaluate: (d) => (str(d, 'viewerProtocolPolicy') === 'allow-all' ? fail([ev('viewerProtocolPolicy', 'allow-all', 'redirect-to-https')]) : pass()),
  },
  {
    id: 'sec.cloudfront.min_tls',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['cloudfront.distribution'],
    docs: 'https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/secure-connections-supported-viewer-protocols-ciphers.html',
    evaluate(d) {
      const v = str(d, 'minimumProtocolVersion')
      if (!v || !list(d, 'aliases').length) return na()
      return WEAK_TLS.test(v) ? fail([ev('minimumProtocolVersion', v, 'TLSv1.2_2021')]) : pass()
    },
  },
  {
    id: 'sec.cloudfront.s3_origin_oac',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'security',
    resourceTypes: ['cloudfront.distribution'],
    docs: 'https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html',
    evaluate(d) {
      const origins = list(d, 'origins') as { s3?: boolean; oac?: boolean; id?: string }[]
      const s3 = origins.map((o, i) => ({ o, i })).filter(({ o }) => o.s3)
      if (!s3.length) return na()
      const bad = s3.filter(({ o }) => !o.oac)
      return bad.length ? review(bad.map(({ i }) => ev(`origins.${i}.oac`, false, true))) : pass()
    },
  },
  {
    id: 'sec.cloudfront.waf',
    version: 1,
    category: 'security',
    severity: 'low',
    confidence: 'medium',
    pillar: 'security',
    resourceTypes: ['cloudfront.distribution'],
    docs: 'https://docs.aws.amazon.com/waf/latest/developerguide/cloudfront-features.html',
    evaluate: (d) => (str(d, 'webAclId') ? pass() : review([ev('webAclId', null, 'AWS WAF web ACL')])),
  },
  {
    id: 'sec.eks.public_endpoint',
    version: 1,
    category: 'security',
    severity: 'high',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['eks.cluster'],
    docs: 'https://docs.aws.amazon.com/eks/latest/userguide/cluster-endpoint.html',
    evaluate(c) {
      if (!bool(c, 'endpointPublicAccess')) return pass()
      const cidrs = list(c, 'publicAccessCidrs')
      return cidrs.includes(WORLD4) ? fail([ev('endpointPublicAccess', true, false), ev('publicAccessCidrs', cidrs, 'restricted CIDRs')]) : pass()
    },
  },
  {
    id: 'sec.eks.secrets_encryption',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['eks.cluster'],
    docs: 'https://docs.aws.amazon.com/eks/latest/userguide/enable-kms.html',
    evaluate: (c) => (bool(c, 'secretsEncryption') ? pass() : fail([ev('secretsEncryption', false, true)])),
  },
  {
    id: 'sec.eks.version',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'security',
    resourceTypes: ['eks.cluster'],
    docs: 'https://docs.aws.amazon.com/eks/latest/userguide/kubernetes-versions.html',
    evaluate(c, ctx) {
      const v = str(c, 'version')
      const m = v ? /^1\.(\d+)$/.exec(v) : null
      if (!m) return noData()
      if (Number(m[1]) < 29) return fail([ev('version', v, 'version in EKS standard support')])
      const end = EKS_STANDARD_SUPPORT_END[v!]
      if (!end) return pass()
      return ctx.now >= Date.parse(`${end}T00:00:00Z`) ? fail([ev('version', v, 'version in EKS standard support'), ev('standardSupportEnded', end)]) : pass()
    },
  },
  {
    id: 'sec.sqs.encryption',
    version: 1,
    category: 'security',
    severity: 'low',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['sqs.queue'],
    docs: 'https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-server-side-encryption.html',
    evaluate: (q) => (bool(q, 'sseKms') || bool(q, 'sseSqs') ? pass() : fail([ev('sseSqs', false, true)])),
  },
  {
    id: 'sec.messaging.public_policy',
    version: 1,
    category: 'security',
    severity: 'high',
    confidence: 'medium',
    pillar: 'security',
    resourceTypes: ['sqs.queue', 'sns.topic'],
    docs: 'https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-basic-examples-of-sqs-policies.html',
    evaluate(r) {
      const p = r.config.policy as { publicPrincipal?: boolean } | null
      return p?.publicPrincipal ? fail([ev('policy.publicPrincipal', true, false)]) : pass()
    },
  },
  {
    id: 'sec.sns.encryption',
    version: 1,
    category: 'security',
    severity: 'low',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['sns.topic'],
    docs: 'https://docs.aws.amazon.com/sns/latest/dg/sns-server-side-encryption.html',
    evaluate: (t) => (bool(t, 'sseKms') ? pass() : fail([ev('sseKms', false, true)])),
  },
  {
    id: 'sec.elasticache.encryption',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['elasticache.replication_group'],
    docs: 'https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/encryption.html',
    evaluate(g) {
      const bad = ['atRestEncryption', 'transitEncryption'].filter((k) => !bool(g, k))
      return bad.length ? fail(bad.map((k) => ev(k, false, true))) : pass()
    },
  },
  {
    id: 'sec.elasticache.auth',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'security',
    resourceTypes: ['elasticache.replication_group'],
    docs: 'https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/auth.html',
    evaluate(g) {
      if (str(g, 'engine') && !/redis|valkey/i.test(str(g, 'engine')!)) return na()
      return bool(g, 'authToken') ? pass() : review([ev('authToken', false, true)])
    },
  },
  {
    id: 'sec.efs.encryption',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['efs.file_system'],
    docs: 'https://docs.aws.amazon.com/efs/latest/ug/encryption.html',
    evaluate: (f) => (bool(f, 'encrypted') ? pass() : fail([ev('encrypted', false, true)])),
  },
  {
    id: 'sec.ecs.privileged',
    version: 1,
    category: 'security',
    severity: 'high',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['ecs.task_definition'],
    requires: ['workload'],
    docs: 'https://docs.aws.amazon.com/AmazonECS/latest/developerguide/security-tasks-containers.html',
    evaluate: (td) => (bool(td, 'privileged') ? fail([ev('privileged', true, false)]) : pass()),
  },
  {
    id: 'sec.ecs.public_ip',
    version: 1,
    category: 'security',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'security',
    resourceTypes: ['ecs.service'],
    docs: 'https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-task-networking.html',
    evaluate: (s) => (str(s, 'assignPublicIp') === 'ENABLED' ? review([ev('assignPublicIp', 'ENABLED', 'DISABLED')]) : pass()),
  },
  {
    id: 'sec.acm.expiring',
    version: 1,
    category: 'security',
    severity: 'high',
    confidence: 'high',
    pillar: 'reliability',
    resourceTypes: ['acm.certificate'],
    docs: 'https://docs.aws.amazon.com/acm/latest/userguide/managed-renewal.html',
    evaluate(c, ctx) {
      if (!bool(c, 'inUse')) return na()
      const left = daysSince(c.config.notAfter, ctx.now)
      if (left === null) return noData()
      const daysLeft = -left
      if (daysLeft < 0) return fail([ev('notAfter', c.config.notAfter ?? null, 'future date')], null, 'high')
      if (daysLeft <= 30 && str(c, 'renewalEligibility') !== 'ELIGIBLE') return fail([ev('notAfter', c.config.notAfter ?? null), ev('renewalEligibility', str(c, 'renewalEligibility'), 'ELIGIBLE')])
      return daysLeft <= 30 ? review([ev('notAfter', c.config.notAfter ?? null)]) : pass()
    },
  },
  {
    id: 'sec.apigw.waf',
    version: 1,
    category: 'security',
    severity: 'low',
    confidence: 'medium',
    pillar: 'security',
    resourceTypes: ['apigateway.rest_api'],
    docs: 'https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-control-access-aws-waf.html',
    evaluate(a) {
      const stages = list(a, 'stages') as { webAcl?: boolean }[]
      const types = list(a, 'endpointTypes')
      if (!stages.length || types.includes('PRIVATE')) return na()
      return stages.every((s) => s.webAcl) ? pass() : review([ev('stages.webAcl', false, true)])
    },
  },
]
