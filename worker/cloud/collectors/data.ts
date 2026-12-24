/**
 * Storage and database collectors: S3 bucket settings, EFS, RDS / Aurora, DynamoDB, ElastiCache.
 * Only configuration APIs are called. Object listings and item reads are never performed (control C9).
 */
import { DescribeContinuousBackupsCommand, DescribeTableCommand, DynamoDBClient, ListTablesCommand } from '@aws-sdk/client-dynamodb'
import { DescribeFileSystemsCommand, DescribeMountTargetsCommand, EFSClient } from '@aws-sdk/client-efs'
import { DescribeCacheClustersCommand, DescribeReplicationGroupsCommand, ElastiCacheClient } from '@aws-sdk/client-elasticache'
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
import { type JsonValue, resourceUid } from '../../../src/cloud/model.ts'
import { awsErrorName } from '../core.ts'
import { type Collector, capped, clean, collectPages, emptyOutput, forEachLimited, iso, makeResource, parsePolicy, policyJson, rel, summarizePolicy, tagsFromList, uidFromArn } from './common.ts'

const MAX_BUCKETS = 150

/** Calls an S3 config API where "not configured" is reported as an error code. */
async function optional<T>(fn: () => Promise<T>, missing: string[]): Promise<T | null> {
  try {
    return await fn()
  } catch (err) {
    if (missing.includes(awsErrorName(err))) return null
    throw err
  }
}

export const s3Collector: Collector = {
  id: 's3',
  service: 's3',
  scope: 'global',
  profile: 'basic',
  actions: [
    's3:ListAllMyBuckets',
    's3:GetBucketLocation',
    's3:GetEncryptionConfiguration',
    's3:GetBucketPublicAccessBlock',
    's3:GetBucketPolicyStatus',
    's3:GetBucketPolicy',
    's3:GetBucketVersioning',
    's3:GetBucketLogging',
    's3:GetLifecycleConfiguration',
    's3:GetReplicationConfiguration',
    's3:GetBucketTagging',
    's3:GetAccountPublicAccessBlock',
  ],
  resourceTypes: ['s3.bucket', 's3.account_settings'],
  async run(ctx) {
    const out = emptyOutput()
    const s3 = ctx.client(S3Client, 'us-east-1')
    // Account-level Block Public Access overrides bucket settings; without it every bucket-level gap would be a false positive.
    let known = true
    let ab: { BlockPublicAcls?: boolean; IgnorePublicAcls?: boolean; BlockPublicPolicy?: boolean; RestrictPublicBuckets?: boolean } | undefined
    try {
      const r = await optional(() => ctx.client(S3ControlClient, 'us-east-1').send(new GetAccountPublicAccessBlockCommand({ AccountId: ctx.accountId })), ['NoSuchPublicAccessBlockConfiguration'])
      ab = r?.PublicAccessBlockConfiguration
    } catch (err) {
      // Older role templates lack the permission; bucket rules then fall back to bucket settings only and say so in evidence.
      known = false
      void err
    }
    out.resources.push(
      makeResource(ctx, {
        region: 'global',
        type: 's3.account_settings',
        nativeId: 'public-access-block',
        name: null,
        sourceApi: 's3:GetAccountPublicAccessBlock',
        config: {
          blockPublicAcls: Boolean(ab?.BlockPublicAcls),
          ignorePublicAcls: Boolean(ab?.IgnorePublicAcls),
          blockPublicPolicy: Boolean(ab?.BlockPublicPolicy),
          restrictPublicBuckets: Boolean(ab?.RestrictPublicBuckets),
          known,
        },
      }),
    )
    const list = await s3.send(new ListBucketsCommand({ MaxBuckets: 1000 }))
    const buckets = (list.Buckets ?? []).slice(0, MAX_BUCKETS)
    if ((list.Buckets ?? []).length > MAX_BUCKETS) {
      out.partial = true
      out.warnings.push(`s3:bucket_cap_${MAX_BUCKETS}`)
    }
    await forEachLimited(
      buckets,
      4,
      async (b) => {
        const Bucket = b.Name!
        const loc = await s3.send(new GetBucketLocationCommand({ Bucket }))
        const region = loc.LocationConstraint || 'us-east-1'
        const regional = ctx.client(S3Client, region)
        const [enc, pab, status, policy, versioning, logging, lifecycle, replication, tagging] = await Promise.all([
          optional(() => regional.send(new GetBucketEncryptionCommand({ Bucket })), ['ServerSideEncryptionConfigurationNotFoundError']),
          optional(() => regional.send(new GetPublicAccessBlockCommand({ Bucket })), ['NoSuchPublicAccessBlockConfiguration']),
          optional(() => regional.send(new GetBucketPolicyStatusCommand({ Bucket })), ['NoSuchBucketPolicy']),
          optional(() => regional.send(new GetBucketPolicyCommand({ Bucket })), ['NoSuchBucketPolicy']),
          regional.send(new GetBucketVersioningCommand({ Bucket })),
          regional.send(new GetBucketLoggingCommand({ Bucket })),
          optional(() => regional.send(new GetBucketLifecycleConfigurationCommand({ Bucket })), ['NoSuchLifecycleConfiguration']),
          optional(() => regional.send(new GetBucketReplicationCommand({ Bucket })), ['ReplicationConfigurationNotFoundError']),
          optional(() => regional.send(new GetBucketTaggingCommand({ Bucket })), ['NoSuchTagSet']),
        ])
        const rule = enc?.ServerSideEncryptionConfiguration?.Rules?.[0]?.ApplyServerSideEncryptionByDefault
        const block = pab?.PublicAccessBlockConfiguration
        const pol = summarizePolicy(parsePolicy(policy?.Policy))
        const me = resourceUid(ctx.accountId, 'global', 's3.bucket', Bucket)
        out.resources.push(
          makeResource(ctx, {
            region: 'global',
            type: 's3.bucket',
            nativeId: Bucket,
            arn: `arn:aws:s3:::${Bucket}`,
            name: Bucket,
            tags: tagsFromList(tagging?.TagSet),
            sourceApi: 's3:ListBuckets',
            config: {
              bucketRegion: region,
              createdAt: iso(b.CreationDate),
              encryption: rule?.SSEAlgorithm ?? null,
              kmsKeyId: rule?.KMSMasterKeyID ?? null,
              blockPublicAcls: block ? Boolean(block.BlockPublicAcls) : false,
              ignorePublicAcls: block ? Boolean(block.IgnorePublicAcls) : false,
              blockPublicPolicy: block ? Boolean(block.BlockPublicPolicy) : false,
              restrictPublicBuckets: block ? Boolean(block.RestrictPublicBuckets) : false,
              policyIsPublic: Boolean(status?.PolicyStatus?.IsPublic),
              hasPolicy: Boolean(policy?.Policy),
              policy: policy?.Policy ? policyJson(pol) : null,
              versioning: versioning.Status ?? 'Disabled',
              mfaDelete: versioning.MFADelete ?? 'Disabled',
              accessLogging: Boolean(logging.LoggingEnabled),
              lifecycleRules: (lifecycle?.Rules ?? []).filter((r) => r.Status === 'Enabled').length,
              lifecycleTransitions: (lifecycle?.Rules ?? []).some((r) => r.Status === 'Enabled' && (r.Transitions?.length ?? 0) > 0),
              replicationRules: (replication?.ReplicationConfiguration?.Rules ?? []).length,
              replicationDestinations: (replication?.ReplicationConfiguration?.Rules ?? []).map((r) => r.Destination?.Bucket ?? '').filter(Boolean),
            },
          }),
        )
        const key = uidFromArn(rule?.KMSMasterKeyID)
        if (key) out.relationships.push(rel(me, key, 'uses_key', 'BucketEncryption.KMSMasterKeyID'))
        for (const d of replication?.ReplicationConfiguration?.Rules ?? []) {
          const dest = uidFromArn(d.Destination?.Bucket)
          if (dest) out.relationships.push(rel(me, resourceUid(ctx.accountId, 'global', 's3.bucket', dest.split(':').pop()!), 'replicates_to', 'Replication.Rules.Destination.Bucket'))
        }
        if (logging.LoggingEnabled?.TargetBucket) out.relationships.push(rel(me, resourceUid(ctx.accountId, 'global', 's3.bucket', logging.LoggingEnabled.TargetBucket), 'logs_to', 'BucketLogging.TargetBucket'))
      },
      out,
      's3:bucket',
    )
    return out
  },
}

export const efsCollector: Collector = {
  id: 'efs',
  service: 'efs',
  scope: 'regional',
  profile: 'basic',
  actions: ['elasticfilesystem:DescribeFileSystems', 'elasticfilesystem:DescribeMountTargets'],
  resourceTypes: ['efs.file_system'],
  async run(ctx) {
    const out = emptyOutput()
    const efs = ctx.client(EFSClient)
    const fss = await collectPages(async (Marker) => {
      const r = await efs.send(new DescribeFileSystemsCommand({ Marker }))
      return { items: r.FileSystems, next: r.NextMarker }
    })
    await forEachLimited(
      capped(fss.items, 100, out, 'efs:file_systems'),
      3,
      async (f) => {
        const mts = await efs.send(new DescribeMountTargetsCommand({ FileSystemId: f.FileSystemId }))
        const me = resourceUid(ctx.accountId, ctx.region, 'efs.file_system', f.FileSystemId!)
        const subnets = (mts.MountTargets ?? []).map((m) => m.SubnetId ?? '').filter(Boolean)
        out.resources.push(
          makeResource(ctx, {
            type: 'efs.file_system',
            nativeId: f.FileSystemId!,
            arn: f.FileSystemArn ?? null,
            name: f.Name ?? null,
            tags: tagsFromList(f.Tags),
            sourceApi: 'elasticfilesystem:DescribeFileSystems',
            config: {
              encrypted: Boolean(f.Encrypted),
              kmsKeyId: f.KmsKeyId ?? null,
              performanceMode: f.PerformanceMode ?? null,
              throughputMode: f.ThroughputMode ?? null,
              sizeBytes: f.SizeInBytes?.Value ?? null,
              oneZone: Boolean(f.AvailabilityZoneName),
              mountTargetSubnets: subnets,
            },
          }),
        )
        for (const s of subnets) out.relationships.push(rel(resourceUid(ctx.accountId, ctx.region, 'ec2.subnet', s), me, 'contains', 'MountTarget.SubnetId'))
      },
      out,
      'efs:DescribeMountTargets',
    )
    out.partial = out.partial || fss.truncated
    return out
  },
}

export const rdsCollector: Collector = {
  id: 'rds',
  service: 'rds',
  scope: 'regional',
  profile: 'basic',
  actions: ['rds:DescribeDBInstances', 'rds:DescribeDBClusters'],
  resourceTypes: ['rds.instance', 'rds.cluster'],
  async run(ctx) {
    const out = emptyOutput()
    const rds = ctx.client(RDSClient)
    const instances = await collectPages(async (Marker) => {
      const r = await rds.send(new DescribeDBInstancesCommand({ Marker }))
      return { items: r.DBInstances, next: r.Marker }
    })
    for (const d of instances.items) {
      const me = resourceUid(ctx.accountId, ctx.region, 'rds.instance', d.DBInstanceIdentifier!)
      const subnets = (d.DBSubnetGroup?.Subnets ?? []).map((s) => s.SubnetIdentifier ?? '').filter(Boolean)
      const sgs = (d.VpcSecurityGroups ?? []).map((g) => g.VpcSecurityGroupId ?? '').filter(Boolean)
      out.resources.push(
        makeResource(ctx, {
          type: 'rds.instance',
          nativeId: d.DBInstanceIdentifier!,
          arn: d.DBInstanceArn ?? null,
          name: d.DBInstanceIdentifier ?? null,
          tags: tagsFromList(d.TagList),
          sourceApi: 'rds:DescribeDBInstances',
          config: {
            engine: d.Engine ?? null,
            engineVersion: d.EngineVersion ?? null,
            instanceClass: d.DBInstanceClass ?? null,
            status: d.DBInstanceStatus ?? null,
            multiAz: Boolean(d.MultiAZ),
            storageType: d.StorageType ?? null,
            allocatedStorageGiB: d.AllocatedStorage ?? null,
            iops: d.Iops ?? null,
            storageEncrypted: Boolean(d.StorageEncrypted),
            kmsKeyId: d.KmsKeyId ?? null,
            publiclyAccessible: Boolean(d.PubliclyAccessible),
            backupRetentionDays: d.BackupRetentionPeriod ?? 0,
            deletionProtection: Boolean(d.DeletionProtection),
            autoMinorVersionUpgrade: Boolean(d.AutoMinorVersionUpgrade),
            performanceInsights: Boolean(d.PerformanceInsightsEnabled),
            iamAuth: Boolean(d.IAMDatabaseAuthenticationEnabled),
            clusterId: d.DBClusterIdentifier ?? null,
            availabilityZone: d.AvailabilityZone ?? null,
            vpcId: d.DBSubnetGroup?.VpcId ?? null,
            subnetIds: subnets,
            securityGroupIds: sgs,
            readReplicaSource: d.ReadReplicaSourceDBInstanceIdentifier ?? null,
            readReplicas: d.ReadReplicaDBInstanceIdentifiers ?? [],
            createdAt: iso(d.InstanceCreateTime),
          },
        }),
      )
      for (const g of sgs) out.relationships.push(rel(me, resourceUid(ctx.accountId, ctx.region, 'ec2.security_group', g), 'protected_by', 'DBInstance.VpcSecurityGroups'))
      for (const s of subnets) out.relationships.push(rel(resourceUid(ctx.accountId, ctx.region, 'ec2.subnet', s), me, 'contains', 'DBInstance.DBSubnetGroup.Subnets', 'inferred'))
      const key = uidFromArn(d.KmsKeyId)
      if (key) out.relationships.push(rel(me, key, 'uses_key', 'DBInstance.KmsKeyId'))
      if (d.DBClusterIdentifier) out.relationships.push(rel(resourceUid(ctx.accountId, ctx.region, 'rds.cluster', d.DBClusterIdentifier), me, 'contains', 'DBInstance.DBClusterIdentifier'))
      for (const r of d.ReadReplicaDBInstanceIdentifiers ?? []) {
        const target = r.startsWith('arn:') ? uidFromArn(r) : resourceUid(ctx.accountId, ctx.region, 'rds.instance', r)
        if (target) out.relationships.push(rel(me, target, 'replicates_to', 'DBInstance.ReadReplicaDBInstanceIdentifiers'))
      }
    }
    const clusters = await collectPages(async (Marker) => {
      const r = await rds.send(new DescribeDBClustersCommand({ Marker }))
      return { items: r.DBClusters, next: r.Marker }
    })
    for (const c of clusters.items) {
      out.resources.push(
        makeResource(ctx, {
          type: 'rds.cluster',
          nativeId: c.DBClusterIdentifier!,
          arn: c.DBClusterArn ?? null,
          name: c.DBClusterIdentifier ?? null,
          tags: tagsFromList(c.TagList),
          sourceApi: 'rds:DescribeDBClusters',
          config: {
            engine: c.Engine ?? null,
            engineVersion: c.EngineVersion ?? null,
            engineMode: c.EngineMode ?? null,
            status: c.Status ?? null,
            multiAz: Boolean(c.MultiAZ),
            members: (c.DBClusterMembers ?? []).map((m) => m.DBInstanceIdentifier ?? '').filter(Boolean),
            storageEncrypted: Boolean(c.StorageEncrypted),
            backupRetentionDays: c.BackupRetentionPeriod ?? 0,
            deletionProtection: Boolean(c.DeletionProtection),
            availabilityZones: c.AvailabilityZones ?? [],
            globalCluster: Boolean(c.GlobalClusterIdentifier),
            serverless: Boolean(c.ServerlessV2ScalingConfiguration) || c.EngineMode === 'serverless',
          },
        }),
      )
    }
    out.partial = instances.truncated || clusters.truncated
    return out
  },
}

export const dynamodbCollector: Collector = {
  id: 'dynamodb',
  service: 'dynamodb',
  scope: 'regional',
  profile: 'basic',
  actions: ['dynamodb:ListTables', 'dynamodb:DescribeTable', 'dynamodb:DescribeContinuousBackups'],
  resourceTypes: ['dynamodb.table'],
  async run(ctx) {
    const out = emptyOutput()
    const ddb = ctx.client(DynamoDBClient)
    const names = await collectPages(async (ExclusiveStartTableName) => {
      const r = await ddb.send(new ListTablesCommand({ ExclusiveStartTableName }))
      return { items: r.TableNames, next: r.LastEvaluatedTableName }
    })
    await forEachLimited(
      capped(names.items, 200, out, 'dynamodb:tables'),
      4,
      async (TableName) => {
        const [t, b] = await Promise.all([ddb.send(new DescribeTableCommand({ TableName })), ddb.send(new DescribeContinuousBackupsCommand({ TableName }))])
        const d = t.Table
        if (!d) return
        out.resources.push(
          makeResource(ctx, {
            type: 'dynamodb.table',
            nativeId: TableName,
            arn: d.TableArn ?? null,
            name: TableName,
            sourceApi: 'dynamodb:DescribeTable',
            config: {
              status: d.TableStatus ?? null,
              billingMode: d.BillingModeSummary?.BillingMode ?? 'PROVISIONED',
              readCapacity: d.ProvisionedThroughput?.ReadCapacityUnits ?? null,
              writeCapacity: d.ProvisionedThroughput?.WriteCapacityUnits ?? null,
              itemCount: d.ItemCount ?? null,
              sizeBytes: d.TableSizeBytes ?? null,
              gsiCount: d.GlobalSecondaryIndexes?.length ?? 0,
              sseType: d.SSEDescription?.SSEType ?? 'AWS_OWNED',
              pointInTimeRecovery: b.ContinuousBackupsDescription?.PointInTimeRecoveryDescription?.PointInTimeRecoveryStatus === 'ENABLED',
              deletionProtection: Boolean(d.DeletionProtectionEnabled),
              globalTableReplicas: (d.Replicas ?? []).map((r) => r.RegionName ?? '').filter(Boolean),
              streamEnabled: Boolean(d.StreamSpecification?.StreamEnabled),
              tableClass: d.TableClassSummary?.TableClass ?? 'STANDARD',
            },
          }),
        )
      },
      out,
      'dynamodb:DescribeTable',
    )
    out.partial = out.partial || names.truncated
    return out
  },
}

export const elasticacheCollector: Collector = {
  id: 'elasticache',
  service: 'elasticache',
  scope: 'regional',
  profile: 'basic',
  actions: ['elasticache:DescribeCacheClusters', 'elasticache:DescribeReplicationGroups'],
  resourceTypes: ['elasticache.cluster', 'elasticache.replication_group'],
  async run(ctx) {
    const out = emptyOutput()
    const ec = ctx.client(ElastiCacheClient)
    const groups = await collectPages(async (Marker) => {
      const r = await ec.send(new DescribeReplicationGroupsCommand({ Marker }))
      return { items: r.ReplicationGroups, next: r.Marker }
    })
    for (const g of groups.items) {
      out.resources.push(
        makeResource(ctx, {
          type: 'elasticache.replication_group',
          nativeId: g.ReplicationGroupId!,
          arn: g.ARN ?? null,
          name: g.ReplicationGroupId ?? null,
          sourceApi: 'elasticache:DescribeReplicationGroups',
          config: {
            status: g.Status ?? null,
            nodeType: g.CacheNodeType ?? null,
            automaticFailover: g.AutomaticFailover ?? null,
            multiAz: g.MultiAZ ?? null,
            atRestEncryption: Boolean(g.AtRestEncryptionEnabled),
            transitEncryption: Boolean(g.TransitEncryptionEnabled),
            authToken: Boolean(g.AuthTokenEnabled),
            snapshotRetentionDays: g.SnapshotRetentionLimit ?? 0,
            memberClusters: g.MemberClusters ?? [],
            engine: g.Engine ?? null,
          },
        }),
      )
    }
    const clusters = await collectPages(async (Marker) => {
      const r = await ec.send(new DescribeCacheClustersCommand({ Marker }))
      return { items: r.CacheClusters, next: r.Marker }
    })
    for (const c of clusters.items) {
      const me = resourceUid(ctx.accountId, ctx.region, 'elasticache.cluster', c.CacheClusterId!)
      const config: Record<string, JsonValue> = {
        engine: c.Engine ?? null,
        engineVersion: c.EngineVersion ?? null,
        nodeType: c.CacheNodeType ?? null,
        nodes: c.NumCacheNodes ?? null,
        status: c.CacheClusterStatus ?? null,
        availabilityZone: c.PreferredAvailabilityZone ?? null,
        replicationGroupId: c.ReplicationGroupId ?? null,
        securityGroupIds: (c.SecurityGroups ?? []).map((g) => g.SecurityGroupId ?? '').filter(Boolean),
        atRestEncryption: Boolean(c.AtRestEncryptionEnabled),
        transitEncryption: Boolean(c.TransitEncryptionEnabled),
        snapshotRetentionDays: c.SnapshotRetentionLimit ?? 0,
        subnetGroup: clean(c.CacheSubnetGroupName),
      }
      out.resources.push(makeResource(ctx, { type: 'elasticache.cluster', nativeId: c.CacheClusterId!, arn: c.ARN ?? null, name: c.CacheClusterId ?? null, sourceApi: 'elasticache:DescribeCacheClusters', config }))
      for (const g of c.SecurityGroups ?? [])
        if (g.SecurityGroupId) out.relationships.push(rel(me, resourceUid(ctx.accountId, ctx.region, 'ec2.security_group', g.SecurityGroupId), 'protected_by', 'CacheCluster.SecurityGroups'))
      if (c.ReplicationGroupId) out.relationships.push(rel(resourceUid(ctx.accountId, ctx.region, 'elasticache.replication_group', c.ReplicationGroupId), me, 'contains', 'CacheCluster.ReplicationGroupId'))
    }
    out.partial = groups.truncated || clusters.truncated
    return out
  },
}
