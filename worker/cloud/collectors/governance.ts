/**
 * Security, governance and operations collectors: IAM, KMS, CloudTrail, AWS Config, CloudWatch alarms and log groups, AWS Backup.
 * IAM uses GetAccountAuthorizationDetails, which returns every principal and policy in few paginated calls.
 * Secrets are never collected: access key IDs are reduced to their age and last use.
 */
import { BackupClient, ListBackupPlansCommand, ListBackupVaultsCommand, ListProtectedResourcesCommand } from '@aws-sdk/client-backup'
import { CloudTrailClient, DescribeTrailsCommand, GetEventSelectorsCommand, GetTrailStatusCommand } from '@aws-sdk/client-cloudtrail'
import { CloudWatchClient, DescribeAlarmsCommand } from '@aws-sdk/client-cloudwatch'
import { CloudWatchLogsClient, DescribeLogGroupsCommand } from '@aws-sdk/client-cloudwatch-logs'
import { ConfigServiceClient, DescribeConfigurationRecordersCommand, DescribeConfigurationRecorderStatusCommand } from '@aws-sdk/client-config-service'
import {
  GetAccessKeyLastUsedCommand,
  GetAccountAuthorizationDetailsCommand,
  GetAccountPasswordPolicyCommand,
  GetAccountSummaryCommand,
  IAMClient,
  ListAccessKeysCommand,
  type GetAccountAuthorizationDetailsCommandOutput,
} from '@aws-sdk/client-iam'
import { DescribeKeyCommand, GetKeyRotationStatusCommand, KMSClient, ListKeysCommand } from '@aws-sdk/client-kms'
import { resourceUid } from '../../../src/cloud/model.ts'
import { awsErrorName, failedOperation } from '../core.ts'
import { type Collector, capped, collectPages, emptyOutput, forEachLimited, iso, makeResource, parsePolicy, policyJson, rel, summarizePolicy, tagsFromList, uidFromArn } from './common.ts'

type AuthDetails = GetAccountAuthorizationDetailsCommandOutput

const days = (d: Date | undefined | null) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000) : null)

export const iamCollector: Collector = {
  id: 'iam',
  service: 'iam',
  scope: 'global',
  profile: 'security',
  actions: ['iam:GetAccountAuthorizationDetails', 'iam:GetAccountSummary', 'iam:GetAccountPasswordPolicy', 'iam:ListAccessKeys', 'iam:GetAccessKeyLastUsed'],
  resourceTypes: ['iam.account', 'iam.user', 'iam.role', 'iam.policy'],
  async run(ctx) {
    const out = emptyOutput()
    const iam = ctx.client(IAMClient, 'us-east-1')
    const g = (type: string, id: string) => resourceUid(ctx.accountId, 'global', type, id)

    const summary = (await iam.send(new GetAccountSummaryCommand({}))).SummaryMap ?? {}
    let passwordPolicy: Record<string, unknown> | null = null
    try {
      const p = (await iam.send(new GetAccountPasswordPolicyCommand({}))).PasswordPolicy
      passwordPolicy = p
        ? {
            minimumLength: p.MinimumPasswordLength ?? null,
            requireSymbols: Boolean(p.RequireSymbols),
            requireNumbers: Boolean(p.RequireNumbers),
            requireUppercase: Boolean(p.RequireUppercaseCharacters),
            maxAgeDays: p.MaxPasswordAge ?? null,
            reusePrevention: p.PasswordReusePrevention ?? null,
          }
        : null
    } catch (err) {
      if (awsErrorName(err) !== 'NoSuchEntity' && awsErrorName(err) !== 'NoSuchEntityException') throw err
    }
    out.resources.push(
      makeResource(ctx, {
        region: 'global',
        type: 'iam.account',
        nativeId: ctx.accountId,
        name: ctx.accountId,
        sourceApi: 'iam:GetAccountSummary',
        config: {
          rootMfaEnabled: summary.AccountMFAEnabled === 1,
          rootAccessKeysPresent: (summary.AccountAccessKeysPresent ?? 0) > 0,
          users: summary.Users ?? 0,
          roles: summary.Roles ?? 0,
          policies: summary.Policies ?? 0,
          mfaDevicesInUse: summary.MFADevicesInUse ?? 0,
          passwordPolicy: passwordPolicy as never,
        },
      }),
    )

    const users: NonNullable<AuthDetails['UserDetailList']> = []
    const roles: NonNullable<AuthDetails['RoleDetailList']> = []
    const policies: NonNullable<AuthDetails['Policies']> = []
    const groups: NonNullable<AuthDetails['GroupDetailList']> = []
    const pages = await collectPages(async (Marker) => {
      const r = await iam.send(new GetAccountAuthorizationDetailsCommand({ Marker, MaxItems: 1000, Filter: ['User', 'Role', 'Group', 'LocalManagedPolicy'] }))
      users.push(...(r.UserDetailList ?? []))
      groups.push(...(r.GroupDetailList ?? []))
      roles.push(...(r.RoleDetailList ?? []))
      policies.push(...(r.Policies ?? []))
      return { items: [r], next: r.IsTruncated ? r.Marker : undefined }
    }, 20)

    const adminPolicyArns = new Set<string>(['arn:aws:iam::aws:policy/AdministratorAccess'])
    for (const p of policies) {
      const doc = p.PolicyVersionList?.find((v) => v.IsDefaultVersion)?.Document
      const s = summarizePolicy(parsePolicy(doc))
      if (s.allowsAll) adminPolicyArns.add(p.Arn!)
      out.resources.push(
        makeResource(ctx, {
          region: 'global',
          type: 'iam.policy',
          nativeId: p.Arn!,
          arn: p.Arn ?? null,
          name: p.PolicyName ?? null,
          sourceApi: 'iam:GetAccountAuthorizationDetails',
          config: { attachmentCount: p.AttachmentCount ?? 0, document: policyJson(s), updatedAt: iso(p.UpdateDate) },
        }),
      )
    }
    const inlineAdmin = (list: { PolicyDocument?: string }[] | undefined) => (list ?? []).some((p) => summarizePolicy(parsePolicy(p.PolicyDocument)).allowsAll)

    for (const r of roles) {
      const trust = summarizePolicy(parsePolicy(r.AssumeRolePolicyDocument))
      const attached = (r.AttachedManagedPolicies ?? []).map((p) => p.PolicyArn ?? '').filter(Boolean)
      const isServiceLinked = (r.Path ?? '').startsWith('/aws-service-role/')
      out.resources.push(
        makeResource(ctx, {
          region: 'global',
          type: 'iam.role',
          nativeId: r.RoleName!,
          arn: r.Arn ?? null,
          name: r.RoleName ?? null,
          tags: tagsFromList(r.Tags),
          sourceApi: 'iam:GetAccountAuthorizationDetails',
          config: {
            path: r.Path ?? '/',
            serviceLinked: isServiceLinked,
            trust: policyJson(trust),
            crossAccountPrincipals: trust.principalAccounts.filter((a) => a !== ctx.accountId),
            attachedPolicies: attached.slice(0, 30),
            inlinePolicyCount: (r.RolePolicyList ?? []).length,
            hasAdminAccess: attached.some((a) => adminPolicyArns.has(a)) || inlineAdmin(r.RolePolicyList),
            lastUsedDaysAgo: days(r.RoleLastUsed?.LastUsedDate),
            createdAt: iso(r.CreateDate),
            maxSessionDuration: null,
          },
        }),
      )
      for (const a of attached) if (!a.startsWith('arn:aws:iam::aws:')) out.relationships.push(rel(g('iam.role', r.RoleName!), g('iam.policy', a), 'attached_to', 'Role.AttachedManagedPolicies'))
    }

    // Users inherit permissions from their groups, so a group with full admin makes every member an admin.
    const adminGroups = new Set(groups.filter((gr) => (gr.AttachedManagedPolicies ?? []).some((p) => adminPolicyArns.has(p.PolicyArn ?? '')) || inlineAdmin(gr.GroupPolicyList)).map((gr) => gr.GroupName ?? ''))
    const keyInfo = new Map<string, { active: number; oldestDays: number | null; lastUsedDays: number | null }>()
    await forEachLimited(
      capped(users, 100, out, 'iam:access_keys'),
      4,
      async (u) => {
        const keys = (await iam.send(new ListAccessKeysCommand({ UserName: u.UserName }))).AccessKeyMetadata ?? []
        let oldest: number | null = null
        let lastUsed: number | null = null
        for (const k of keys.filter((k) => k.Status === 'Active')) {
          const age = days(k.CreateDate)
          if (age !== null && (oldest === null || age > oldest)) oldest = age
          const used = (await iam.send(new GetAccessKeyLastUsedCommand({ AccessKeyId: k.AccessKeyId }))).AccessKeyLastUsed?.LastUsedDate
          const ud = days(used)
          if (ud !== null && (lastUsed === null || ud < lastUsed)) lastUsed = ud
        }
        keyInfo.set(u.UserName!, { active: keys.filter((k) => k.Status === 'Active').length, oldestDays: oldest, lastUsedDays: lastUsed })
      },
      out,
      'iam:ListAccessKeys',
    )
    for (const u of users) {
      const attached = (u.AttachedManagedPolicies ?? []).map((p) => p.PolicyArn ?? '').filter(Boolean)
      const keys = keyInfo.get(u.UserName!)
      out.resources.push(
        makeResource(ctx, {
          region: 'global',
          type: 'iam.user',
          nativeId: u.UserName!,
          arn: u.Arn ?? null,
          name: u.UserName ?? null,
          tags: tagsFromList(u.Tags),
          sourceApi: 'iam:GetAccountAuthorizationDetails',
          config: {
            attachedPolicies: attached.slice(0, 30),
            inlinePolicyCount: (u.UserPolicyList ?? []).length,
            groups: u.GroupList ?? [],
            hasAdminAccess: attached.some((a) => adminPolicyArns.has(a)) || inlineAdmin(u.UserPolicyList) || (u.GroupList ?? []).some((gr) => adminGroups.has(gr)),
            adminViaGroup: (u.GroupList ?? []).filter((gr) => adminGroups.has(gr)),
            activeAccessKeys: keys?.active ?? null,
            oldestAccessKeyDays: keys?.oldestDays ?? null,
            accessKeyLastUsedDays: keys?.lastUsedDays ?? null,
            createdAt: iso(u.CreateDate),
          },
        }),
      )
    }
    out.partial = out.partial || pages.truncated
    return out
  },
}

export const kmsCollector: Collector = {
  id: 'kms',
  service: 'kms',
  scope: 'regional',
  profile: 'security',
  actions: ['kms:ListKeys', 'kms:DescribeKey', 'kms:GetKeyRotationStatus'],
  resourceTypes: ['kms.key'],
  async run(ctx) {
    const out = emptyOutput()
    const kms = ctx.client(KMSClient)
    const keys = await collectPages(async (Marker) => {
      const r = await kms.send(new ListKeysCommand({ Marker }))
      return { items: r.Keys, next: r.Truncated ? r.NextMarker : undefined }
    })
    await forEachLimited(
      capped(keys.items, 200, out, 'kms:keys'),
      5,
      async (k) => {
        const d = (await kms.send(new DescribeKeyCommand({ KeyId: k.KeyId }))).KeyMetadata
        if (!d || d.KeyManager !== 'CUSTOMER') return
        let rotation: boolean | null = null
        if (d.KeySpec === 'SYMMETRIC_DEFAULT' && d.KeyState === 'Enabled') rotation = Boolean((await kms.send(new GetKeyRotationStatusCommand({ KeyId: k.KeyId }))).KeyRotationEnabled)
        out.resources.push(
          makeResource(ctx, {
            type: 'kms.key',
            nativeId: d.KeyId!,
            arn: d.Arn ?? null,
            name: d.Description || d.KeyId || null,
            sourceApi: 'kms:DescribeKey',
            config: {
              state: d.KeyState ?? null,
              keySpec: d.KeySpec ?? null,
              keyUsage: d.KeyUsage ?? null,
              rotationEnabled: rotation,
              multiRegion: Boolean(d.MultiRegion),
              deletionDate: iso(d.DeletionDate),
              createdAt: iso(d.CreationDate),
            },
          }),
        )
      },
      out,
      'kms:DescribeKey',
    )
    out.partial = out.partial || keys.truncated
    return out
  },
}

export const cloudTrailCollector: Collector = {
  id: 'cloudtrail',
  service: 'cloudtrail',
  // Global: a multi-region trail is visible from every region as a shadow trail, so one call in the scan's first region
  // finds every trail that covers the account, whatever its home region. Single-region trails elsewhere cover only their region.
  scope: 'global',
  globalRegion: 'scan',
  profile: 'security',
  actions: ['cloudtrail:DescribeTrails', 'cloudtrail:GetTrailStatus', 'cloudtrail:GetEventSelectors'],
  resourceTypes: ['cloudtrail.trail'],
  async run(ctx) {
    const out = emptyOutput()
    const ct = ctx.client(CloudTrailClient)
    const trails = (await ct.send(new DescribeTrailsCommand({ includeShadowTrails: true }))).trailList ?? []
    await forEachLimited(
      trails,
      3,
      async (t) => {
        const home = ctx.client(CloudTrailClient, t.HomeRegion || ctx.region)
        // A trail is kept even if one of its detail calls is refused (an organization trail seen from a member account, for
        // example); the missing fields stay null and the stage is recorded as partial with the call that failed.
        const [st, sel] = await Promise.allSettled([home.send(new GetTrailStatusCommand({ Name: t.TrailARN })), home.send(new GetEventSelectorsCommand({ TrailName: t.TrailARN }))])
        for (const [r, label] of [[st, 'cloudtrail:GetTrailStatus'], [sel, 'cloudtrail:GetEventSelectors']] as const) {
          if (r.status === 'fulfilled') continue
          out.partial = true
          if (out.warnings.length < 20) out.warnings.push(`${label}:${awsErrorName(r.reason)}`)
          if (!out.failedOperation) out.failedOperation = failedOperation(r.reason)
        }
        const status = st.status === 'fulfilled' ? st.value : null
        const selectors = sel.status === 'fulfilled' ? sel.value : null
        const me = resourceUid(ctx.accountId, 'global', 'cloudtrail.trail', t.TrailARN!)
        out.resources.push(
          makeResource(ctx, {
            region: 'global',
            type: 'cloudtrail.trail',
            nativeId: t.TrailARN!,
            arn: t.TrailARN ?? null,
            name: t.Name ?? null,
            sourceApi: 'cloudtrail:DescribeTrails',
            config: {
              homeRegion: t.HomeRegion ?? null,
              isLogging: status ? Boolean(status.IsLogging) : null,
              multiRegion: Boolean(t.IsMultiRegionTrail),
              organizationTrail: Boolean(t.IsOrganizationTrail),
              logFileValidation: Boolean(t.LogFileValidationEnabled),
              kmsKeyId: t.KmsKeyId ?? null,
              s3Bucket: t.S3BucketName ?? null,
              cloudWatchLogs: Boolean(t.CloudWatchLogsLogGroupArn),
              includeGlobalEvents: Boolean(t.IncludeGlobalServiceEvents),
              managementEvents: selectors ? (selectors.EventSelectors ?? []).some((s) => s.IncludeManagementEvents !== false) || Boolean(selectors.AdvancedEventSelectors?.length) : null,
              latestDeliveryError: status?.LatestDeliveryError ? 'present' : null,
            },
          }),
        )
        if (t.S3BucketName) out.relationships.push(rel(me, resourceUid(ctx.accountId, 'global', 's3.bucket', t.S3BucketName), 'logs_to', 'Trail.S3BucketName'))
        const key = uidFromArn(t.KmsKeyId)
        if (key) out.relationships.push(rel(me, key, 'uses_key', 'Trail.KmsKeyId'))
      },
      out,
      'cloudtrail:GetTrailStatus',
    )
    return out
  },
}

export const configCollector: Collector = {
  id: 'config',
  service: 'config',
  scope: 'regional',
  profile: 'security',
  actions: ['config:DescribeConfigurationRecorders', 'config:DescribeConfigurationRecorderStatus'],
  resourceTypes: ['config.recorder'],
  async run(ctx) {
    const out = emptyOutput()
    const cfg = ctx.client(ConfigServiceClient)
    const [recorders, statuses] = await Promise.all([cfg.send(new DescribeConfigurationRecordersCommand({})), cfg.send(new DescribeConfigurationRecorderStatusCommand({}))])
    const list = recorders.ConfigurationRecorders ?? []
    // A synthetic per-region record makes "Config not enabled" visible to rules.
    out.resources.push(
      makeResource(ctx, {
        type: 'config.recorder',
        nativeId: list[0]?.name ?? 'none',
        name: list[0]?.name ?? null,
        sourceApi: 'config:DescribeConfigurationRecorders',
        config: {
          exists: list.length > 0,
          recording: (statuses.ConfigurationRecordersStatus ?? []).some((s) => s.recording),
          allSupported: Boolean(list[0]?.recordingGroup?.allSupported),
          includeGlobalResources: Boolean(list[0]?.recordingGroup?.includeGlobalResourceTypes),
        },
      }),
    )
    return out
  },
}

export const cloudWatchCollector: Collector = {
  id: 'cloudwatch',
  service: 'cloudwatch',
  scope: 'regional',
  profile: 'basic',
  actions: ['cloudwatch:DescribeAlarms', 'logs:DescribeLogGroups'],
  resourceTypes: ['cloudwatch.alarm', 'logs.log_group'],
  async run(ctx) {
    const out = emptyOutput()
    const cw = ctx.client(CloudWatchClient)
    const alarms = await collectPages(async (NextToken) => {
      const r = await cw.send(new DescribeAlarmsCommand({ NextToken, MaxRecords: 100 }))
      return { items: r.MetricAlarms, next: r.NextToken }
    }, 10)
    for (const a of alarms.items) {
      const me = resourceUid(ctx.accountId, ctx.region, 'cloudwatch.alarm', a.AlarmName!)
      const dims = Object.fromEntries((a.Dimensions ?? []).map((d) => [d.Name ?? '', d.Value ?? '']))
      out.resources.push(
        makeResource(ctx, {
          type: 'cloudwatch.alarm',
          nativeId: a.AlarmName!,
          arn: a.AlarmArn ?? null,
          name: a.AlarmName ?? null,
          sourceApi: 'cloudwatch:DescribeAlarms',
          config: { namespace: a.Namespace ?? null, metric: a.MetricName ?? null, state: a.StateValue ?? null, actionsEnabled: Boolean(a.ActionsEnabled), alarmActions: (a.AlarmActions ?? []).length, dimensions: dims },
        }),
      )
      const targetUid = dims.InstanceId
        ? resourceUid(ctx.accountId, ctx.region, 'ec2.instance', dims.InstanceId)
        : dims.DBInstanceIdentifier
          ? resourceUid(ctx.accountId, ctx.region, 'rds.instance', dims.DBInstanceIdentifier)
          : dims.FunctionName
            ? resourceUid(ctx.accountId, ctx.region, 'lambda.function', dims.FunctionName)
            : dims.QueueName
              ? resourceUid(ctx.accountId, ctx.region, 'sqs.queue', dims.QueueName)
              : dims.TableName
                ? resourceUid(ctx.accountId, ctx.region, 'dynamodb.table', dims.TableName)
                : dims.AutoScalingGroupName
                  ? resourceUid(ctx.accountId, ctx.region, 'autoscaling.group', dims.AutoScalingGroupName)
                  : null
      if (targetUid) out.relationships.push(rel(me, targetUid, 'monitors', 'Alarm.Dimensions'))
    }
    const logs = ctx.client(CloudWatchLogsClient)
    const groups = await collectPages(async (nextToken) => {
      const r = await logs.send(new DescribeLogGroupsCommand({ nextToken, limit: 50 }))
      return { items: r.logGroups, next: r.nextToken }
    }, 20)
    for (const lg of groups.items) {
      out.resources.push(
        makeResource(ctx, {
          type: 'logs.log_group',
          nativeId: lg.logGroupName!,
          arn: lg.arn ?? null,
          name: lg.logGroupName ?? null,
          sourceApi: 'logs:DescribeLogGroups',
          config: { retentionDays: lg.retentionInDays ?? null, storedBytes: lg.storedBytes ?? 0, kmsKeyId: lg.kmsKeyId ?? null, logGroupClass: lg.logGroupClass ?? null },
        }),
      )
    }
    out.partial = alarms.truncated || groups.truncated
    return out
  },
}

export const backupCollector: Collector = {
  id: 'backup',
  service: 'backup',
  scope: 'regional',
  profile: 'reliability',
  actions: ['backup:ListBackupPlans', 'backup:ListBackupVaults', 'backup:ListProtectedResources'],
  resourceTypes: ['backup.plan', 'backup.vault', 'backup.protection'],
  async run(ctx) {
    const out = emptyOutput()
    const backup = ctx.client(BackupClient)
    const plans = await collectPages(async (NextToken) => {
      const r = await backup.send(new ListBackupPlansCommand({ NextToken }))
      return { items: r.BackupPlansList, next: r.NextToken }
    }, 5)
    for (const p of plans.items) {
      out.resources.push(
        makeResource(ctx, {
          type: 'backup.plan',
          nativeId: p.BackupPlanId!,
          arn: p.BackupPlanArn ?? null,
          name: p.BackupPlanName ?? null,
          sourceApi: 'backup:ListBackupPlans',
          config: { lastExecution: iso(p.LastExecutionDate) },
        }),
      )
    }
    const vaults = await collectPages(async (NextToken) => {
      const r = await backup.send(new ListBackupVaultsCommand({ NextToken }))
      return { items: r.BackupVaultList, next: r.NextToken }
    }, 5)
    for (const v of vaults.items) {
      out.resources.push(
        makeResource(ctx, {
          type: 'backup.vault',
          nativeId: v.BackupVaultName!,
          arn: v.BackupVaultArn ?? null,
          name: v.BackupVaultName ?? null,
          sourceApi: 'backup:ListBackupVaults',
          config: { recoveryPoints: v.NumberOfRecoveryPoints ?? 0, locked: Boolean(v.Locked), encryptionKeyArn: v.EncryptionKeyArn ?? null },
        }),
      )
    }
    const protectedRes = await collectPages(async (NextToken) => {
      const r = await backup.send(new ListProtectedResourcesCommand({ NextToken }))
      return { items: r.Results, next: r.NextToken }
    }, 10)
    // One record holds the protected resource ARNs of the region so rules can test coverage without one row per resource.
    out.resources.push(
      makeResource(ctx, {
        type: 'backup.protection',
        nativeId: 'protected-resources',
        name: null,
        sourceApi: 'backup:ListProtectedResources',
        config: {
          resourceArns: protectedRes.items
            .map((r) => r.ResourceArn ?? '')
            .filter(Boolean)
            .slice(0, 2000),
          lastBackups: protectedRes.items.slice(0, 2000).map((r) => iso(r.LastBackupTime)),
        },
      }),
    )
    out.partial = plans.truncated || vaults.truncated || protectedRes.truncated || protectedRes.items.length > 2000
    return out
  },
}
