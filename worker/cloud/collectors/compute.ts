/**
 * Compute collectors: EC2 instances and EBS volumes, Auto Scaling groups, Lambda, ECS, EKS.
 * Lambda ListFunctions and ECS DescribeTaskDefinition return application environment variables, so those collectors
 * belong to the opt-in `workload` profile, and their responses are scrubbed before collector code sees them (sensitive.ts).
 */
import { AutoScalingClient, DescribeAutoScalingGroupsCommand } from '@aws-sdk/client-auto-scaling'
import { DescribeInstancesCommand, DescribeSnapshotsCommand, DescribeVolumesCommand, EC2Client, GetEbsEncryptionByDefaultCommand } from '@aws-sdk/client-ec2'
import {
  DescribeClustersCommand as DescribeEcsClustersCommand,
  DescribeServicesCommand,
  DescribeTaskDefinitionCommand,
  ECSClient,
  ListClustersCommand as ListEcsClustersCommand,
  ListServicesCommand,
} from '@aws-sdk/client-ecs'
import { DescribeClusterCommand as DescribeEksClusterCommand, EKSClient, ListClustersCommand as ListEksClustersCommand, ListNodegroupsCommand, DescribeNodegroupCommand } from '@aws-sdk/client-eks'
import { GetFunctionConcurrencyCommand, LambdaClient, ListEventSourceMappingsCommand, ListFunctionsCommand } from '@aws-sdk/client-lambda'
import { resourceUid } from '../../../src/cloud/model.ts'
import { type Collector, capped, clean, collectPages, emptyOutput, forEachLimited, forEachPage, iso, makeResource, nameTag, rel, tagsFromList, tagsFromMap, uidFromArn } from './common.ts'

export const ec2Collector: Collector = {
  id: 'ec2-compute',
  service: 'ec2',
  scope: 'regional',
  profile: 'basic',
  actions: ['ec2:DescribeInstances', 'ec2:DescribeVolumes', 'ec2:DescribeSnapshots', 'ec2:GetEbsEncryptionByDefault'],
  resourceTypes: ['ec2.instance', 'ec2.volume', 'ec2.snapshot', 'ec2.account_settings'],
  async run(ctx) {
    const out = emptyOutput()
    const ec2 = ctx.client(EC2Client)
    const uid = (type: string, id: string) => resourceUid(ctx.accountId, ctx.region, type, id)

    // Each page is normalized as it arrives, so at most one page of SDK objects is held (about 5 KB per instance).
    const reservations = await forEachPage(
      async (NextToken) => {
        const r = await ec2.send(new DescribeInstancesCommand({ NextToken, MaxResults: 1000 }))
        return { items: r.Reservations, next: r.NextToken }
      },
      (page) => {
        for (const res of page) {
          for (const i of res.Instances ?? []) {
            if (i.State?.Name === 'terminated') continue
            const tags = tagsFromList(i.Tags)
            const me = uid('ec2.instance', i.InstanceId!)
            const sgIds = (i.SecurityGroups ?? []).map((g) => g.GroupId ?? '').filter(Boolean)
            out.resources.push(
              makeResource(ctx, {
                type: 'ec2.instance',
                nativeId: i.InstanceId!,
                name: nameTag(tags),
                tags,
                sourceApi: 'ec2:DescribeInstances',
                config: {
                  instanceType: i.InstanceType ?? null,
                  state: i.State?.Name ?? null,
                  availabilityZone: i.Placement?.AvailabilityZone ?? null,
                  tenancy: i.Placement?.Tenancy ?? null,
                  vpcId: i.VpcId ?? null,
                  subnetId: i.SubnetId ?? null,
                  securityGroupIds: sgIds,
                  hasPublicIp: Boolean(i.PublicIpAddress),
                  iamInstanceProfile: i.IamInstanceProfile?.Arn ?? null,
                  imdsHttpTokens: i.MetadataOptions?.HttpTokens ?? null,
                  imdsEndpoint: i.MetadataOptions?.HttpEndpoint ?? null,
                  monitoring: i.Monitoring?.State ?? null,
                  platform: i.PlatformDetails ?? null,
                  architecture: i.Architecture ?? null,
                  lifecycle: i.InstanceLifecycle ?? 'on-demand',
                  ebsOptimized: Boolean(i.EbsOptimized),
                  launchTime: iso(i.LaunchTime),
                  volumeIds: (i.BlockDeviceMappings ?? []).map((b) => b.Ebs?.VolumeId ?? '').filter(Boolean),
                  autoScalingGroup: tags['aws:autoscaling:groupName'] ?? null,
                },
              }),
            )
            if (i.SubnetId) out.relationships.push(rel(uid('ec2.subnet', i.SubnetId), me, 'contains', 'Instance.SubnetId'))
            for (const g of sgIds) out.relationships.push(rel(me, uid('ec2.security_group', g), 'protected_by', 'Instance.SecurityGroups'))
          }
        }
      },
    )

    const volumes = await forEachPage(
      async (NextToken) => {
        const r = await ec2.send(new DescribeVolumesCommand({ NextToken, MaxResults: 500 }))
        return { items: r.Volumes, next: r.NextToken }
      },
      (page) => {
        for (const v of page) {
          const tags = tagsFromList(v.Tags)
          const me = uid('ec2.volume', v.VolumeId!)
          const attachedTo = (v.Attachments ?? []).map((a) => a.InstanceId ?? '').filter(Boolean)
          out.resources.push(
            makeResource(ctx, {
              type: 'ec2.volume',
              nativeId: v.VolumeId!,
              name: nameTag(tags),
              tags,
              sourceApi: 'ec2:DescribeVolumes',
              config: {
                volumeType: v.VolumeType ?? null,
                sizeGiB: v.Size ?? null,
                iops: v.Iops ?? null,
                throughput: v.Throughput ?? null,
                encrypted: Boolean(v.Encrypted),
                kmsKeyId: v.KmsKeyId ?? null,
                state: v.State ?? null,
                availabilityZone: v.AvailabilityZone ?? null,
                attachedInstanceIds: attachedTo,
                createdAt: iso(v.CreateTime),
              },
            }),
          )
          for (const inst of attachedTo) out.relationships.push(rel(me, uid('ec2.instance', inst), 'attached_to', 'Volume.Attachments.InstanceId'))
          const key = uidFromArn(v.KmsKeyId)
          if (key) out.relationships.push(rel(me, key, 'uses_key', 'Volume.KmsKeyId'))
        }
      },
    )

    const snapshots = await forEachPage(
      async (NextToken) => {
        const r = await ec2.send(new DescribeSnapshotsCommand({ OwnerIds: ['self'], NextToken, MaxResults: 1000 }))
        return { items: r.Snapshots, next: r.NextToken }
      },
      (page) => {
        for (const s of page) {
          const tags = tagsFromList(s.Tags)
          out.resources.push(
            makeResource(ctx, {
              type: 'ec2.snapshot',
              nativeId: s.SnapshotId!,
              name: nameTag(tags),
              tags,
              sourceApi: 'ec2:DescribeSnapshots',
              config: { volumeId: s.VolumeId ?? null, sizeGiB: s.VolumeSize ?? null, encrypted: Boolean(s.Encrypted), startTime: iso(s.StartTime), storageTier: s.StorageTier ?? null, state: s.State ?? null },
            }),
          )
        }
      },
      5,
    )

    const enc = await ec2.send(new GetEbsEncryptionByDefaultCommand({}))
    out.resources.push(
      makeResource(ctx, { type: 'ec2.account_settings', nativeId: 'ebs', name: null, sourceApi: 'ec2:GetEbsEncryptionByDefault', config: { ebsEncryptionByDefault: Boolean(enc.EbsEncryptionByDefault) } }),
    )

    out.partial = reservations.truncated || volumes.truncated || snapshots.truncated
    return out
  },
}

export const autoScalingCollector: Collector = {
  id: 'autoscaling',
  service: 'autoscaling',
  scope: 'regional',
  profile: 'basic',
  actions: ['autoscaling:DescribeAutoScalingGroups'],
  resourceTypes: ['autoscaling.group'],
  async run(ctx) {
    const out = emptyOutput()
    const asg = ctx.client(AutoScalingClient)
    const groups = await collectPages(async (NextToken) => {
      const r = await asg.send(new DescribeAutoScalingGroupsCommand({ NextToken }))
      return { items: r.AutoScalingGroups, next: r.NextToken }
    })
    for (const g of groups.items) {
      const me = resourceUid(ctx.accountId, ctx.region, 'autoscaling.group', g.AutoScalingGroupName!)
      const subnets = (g.VPCZoneIdentifier ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      out.resources.push(
        makeResource(ctx, {
          type: 'autoscaling.group',
          nativeId: g.AutoScalingGroupName!,
          arn: g.AutoScalingGroupARN ?? null,
          name: g.AutoScalingGroupName ?? null,
          tags: tagsFromList(g.Tags as { Key?: string; Value?: string }[]),
          sourceApi: 'autoscaling:DescribeAutoScalingGroups',
          config: {
            minSize: g.MinSize ?? null,
            maxSize: g.MaxSize ?? null,
            desiredCapacity: g.DesiredCapacity ?? null,
            availabilityZones: g.AvailabilityZones ?? [],
            subnetIds: subnets,
            healthCheckType: g.HealthCheckType ?? null,
            targetGroupArns: g.TargetGroupARNs ?? [],
            instanceIds: (g.Instances ?? []).map((i) => i.InstanceId ?? '').filter(Boolean),
            hasMixedInstancesPolicy: Boolean(g.MixedInstancesPolicy),
            capacityRebalance: Boolean(g.CapacityRebalance),
          },
        }),
      )
      for (const s of subnets) out.relationships.push(rel(me, resourceUid(ctx.accountId, ctx.region, 'ec2.subnet', s), 'member_of', 'AutoScalingGroup.VPCZoneIdentifier'))
      for (const i of g.Instances ?? []) if (i.InstanceId) out.relationships.push(rel(me, resourceUid(ctx.accountId, ctx.region, 'ec2.instance', i.InstanceId), 'contains', 'AutoScalingGroup.Instances'))
      for (const tg of g.TargetGroupARNs ?? []) {
        const t = uidFromArn(tg)
        if (t) out.relationships.push(rel(t, me, 'targets', 'AutoScalingGroup.TargetGroupARNs'))
      }
    }
    out.partial = groups.truncated
    return out
  },
}

export const lambdaCollector: Collector = {
  id: 'lambda',
  service: 'lambda',
  scope: 'regional',
  // ListFunctions has no way to omit environment variables, so Lambda inventory needs explicit consent.
  profile: 'workload',
  actions: ['lambda:ListFunctions', 'lambda:ListEventSourceMappings', 'lambda:GetFunctionConcurrency'],
  resourceTypes: ['lambda.function'],
  async run(ctx) {
    const out = emptyOutput()
    const lambda = ctx.client(LambdaClient)
    const fns = await collectPages(async (Marker) => {
      const r = await lambda.send(new ListFunctionsCommand({ Marker, MaxItems: 50 }))
      return { items: r.Functions, next: r.NextMarker }
    })
    const concurrency = new Map<string, number | null>()
    await forEachLimited(
      capped(fns.items, 200, out, 'lambda:concurrency'),
      4,
      async (f) => {
        const r = await lambda.send(new GetFunctionConcurrencyCommand({ FunctionName: f.FunctionName }))
        concurrency.set(f.FunctionName!, r.ReservedConcurrentExecutions ?? null)
      },
      out,
      'lambda:GetFunctionConcurrency',
    )
    for (const f of fns.items) {
      const me = resourceUid(ctx.accountId, ctx.region, 'lambda.function', f.FunctionName!)
      const subnetIds = f.VpcConfig?.SubnetIds ?? []
      const sgIds = f.VpcConfig?.SecurityGroupIds ?? []
      out.resources.push(
        makeResource(ctx, {
          type: 'lambda.function',
          nativeId: f.FunctionName!,
          arn: f.FunctionArn ?? null,
          name: f.FunctionName ?? null,
          sourceApi: 'lambda:ListFunctions',
          config: {
            runtime: f.Runtime ?? null,
            memoryMb: f.MemorySize ?? null,
            timeoutSeconds: f.Timeout ?? null,
            architectures: f.Architectures ?? [],
            packageType: f.PackageType ?? null,
            codeSizeBytes: f.CodeSize ?? null,
            role: f.Role ?? null,
            vpcId: f.VpcConfig?.VpcId || null,
            subnetIds,
            securityGroupIds: sgIds,
            // The response was scrubbed before reaching this code; only the variable count survives.
            environmentVariableCount: (f as { EnvironmentVariableCount?: number }).EnvironmentVariableCount ?? 0,
            kmsKeyArn: f.KMSKeyArn ?? null,
            tracingMode: f.TracingConfig?.Mode ?? null,
            deadLetterTarget: f.DeadLetterConfig?.TargetArn ?? null,
            reservedConcurrency: concurrency.has(f.FunctionName!) ? concurrency.get(f.FunctionName!)! : null,
            ephemeralStorageMb: f.EphemeralStorage?.Size ?? null,
            lastModified: clean(f.LastModified, 40),
          },
        }),
      )
      for (const s of subnetIds) out.relationships.push(rel(resourceUid(ctx.accountId, ctx.region, 'ec2.subnet', s), me, 'contains', 'Function.VpcConfig.SubnetIds'))
      for (const g of sgIds) out.relationships.push(rel(me, resourceUid(ctx.accountId, ctx.region, 'ec2.security_group', g), 'protected_by', 'Function.VpcConfig.SecurityGroupIds'))
      const role = uidFromArn(f.Role)
      if (role) out.relationships.push(rel(me, role, 'attached_to', 'Function.Role'))
      const dlq = uidFromArn(f.DeadLetterConfig?.TargetArn)
      if (dlq) out.relationships.push(rel(me, dlq, 'publishes_to', 'Function.DeadLetterConfig.TargetArn'))
    }
    const mappings = await collectPages(async (Marker) => {
      const r = await lambda.send(new ListEventSourceMappingsCommand({ Marker }))
      return { items: r.EventSourceMappings, next: r.NextMarker }
    })
    for (const m of mappings.items) {
      const src = uidFromArn(m.EventSourceArn)
      const fn = uidFromArn(m.FunctionArn)
      if (src && fn) out.relationships.push(rel(src, fn, 'triggers', 'EventSourceMapping'))
    }
    out.partial = out.partial || fns.truncated || mappings.truncated
    return out
  },
}

export const ecsCollector: Collector = {
  id: 'ecs',
  service: 'ecs',
  scope: 'regional',
  profile: 'basic',
  actions: ['ecs:ListClusters', 'ecs:DescribeClusters', 'ecs:ListServices', 'ecs:DescribeServices'],
  resourceTypes: ['ecs.cluster', 'ecs.service'],
  async run(ctx) {
    const out = emptyOutput()
    const ecs = ctx.client(ECSClient)
    const arns = await collectPages(async (nextToken) => {
      const r = await ecs.send(new ListEcsClustersCommand({ nextToken }))
      return { items: r.clusterArns, next: r.nextToken }
    })
    for (let i = 0; i < arns.items.length; i += 100) {
      const r = await ecs.send(new DescribeEcsClustersCommand({ clusters: arns.items.slice(i, i + 100), include: ['SETTINGS', 'TAGS'] }))
      for (const c of r.clusters ?? []) {
        out.resources.push(
          makeResource(ctx, {
            type: 'ecs.cluster',
            nativeId: c.clusterArn!,
            arn: c.clusterArn ?? null,
            name: c.clusterName ?? null,
            tags: tagsFromList((c.tags ?? []).map((t) => ({ Key: t.key, Value: t.value }))),
            sourceApi: 'ecs:DescribeClusters',
            config: {
              status: c.status ?? null,
              runningTasks: c.runningTasksCount ?? 0,
              activeServices: c.activeServicesCount ?? 0,
              containerInsights: (c.settings ?? []).find((s) => s.name === 'containerInsights')?.value ?? 'disabled',
              capacityProviders: c.capacityProviders ?? [],
            },
          }),
        )
      }
    }
    for (const clusterArn of capped(arns.items, 20, out, 'ecs:clusters')) {
      const svcArns = await collectPages(async (nextToken) => {
        const r = await ecs.send(new ListServicesCommand({ cluster: clusterArn, nextToken }))
        return { items: r.serviceArns, next: r.nextToken }
      }, 10)
      if (svcArns.truncated) out.partial = true
      for (let i = 0; i < svcArns.items.length; i += 10) {
        const r = await ecs.send(new DescribeServicesCommand({ cluster: clusterArn, services: svcArns.items.slice(i, i + 10) }))
        for (const s of r.services ?? []) {
          const me = resourceUid(ctx.accountId, ctx.region, 'ecs.service', s.serviceArn!)
          const net = s.networkConfiguration?.awsvpcConfiguration
          out.resources.push(
            makeResource(ctx, {
              type: 'ecs.service',
              nativeId: s.serviceArn!,
              arn: s.serviceArn ?? null,
              name: s.serviceName ?? null,
              sourceApi: 'ecs:DescribeServices',
              config: {
                clusterArn,
                launchType: s.launchType ?? (s.capacityProviderStrategy?.length ? 'CAPACITY_PROVIDER' : null),
                desiredCount: s.desiredCount ?? 0,
                runningCount: s.runningCount ?? 0,
                taskDefinition: s.taskDefinition ?? null,
                subnetIds: net?.subnets ?? [],
                securityGroupIds: net?.securityGroups ?? [],
                assignPublicIp: net?.assignPublicIp ?? null,
                targetGroupArns: (s.loadBalancers ?? []).map((l) => l.targetGroupArn ?? '').filter(Boolean),
                deploymentCircuitBreaker: Boolean(s.deploymentConfiguration?.deploymentCircuitBreaker?.enable),
              },
            }),
          )
          out.relationships.push(rel(resourceUid(ctx.accountId, ctx.region, 'ecs.cluster', clusterArn), me, 'contains', 'Service.ClusterArn'))
          for (const sub of net?.subnets ?? []) out.relationships.push(rel(resourceUid(ctx.accountId, ctx.region, 'ec2.subnet', sub), me, 'contains', 'Service.NetworkConfiguration.Subnets'))
          for (const g of net?.securityGroups ?? []) out.relationships.push(rel(me, resourceUid(ctx.accountId, ctx.region, 'ec2.security_group', g), 'protected_by', 'Service.NetworkConfiguration.SecurityGroups'))
          for (const l of s.loadBalancers ?? []) {
            const tg = uidFromArn(l.targetGroupArn)
            if (tg) out.relationships.push(rel(tg, me, 'targets', 'Service.LoadBalancers.TargetGroupArn'))
          }
        }
      }
    }
    out.partial = out.partial || arns.truncated
    return out
  },
}

/** Task definitions (opt-in `workload` profile): the API returns container environment values, which are scrubbed on receipt. */
export const ecsTaskDefinitionCollector: Collector = {
  id: 'ecs-task-definitions',
  service: 'ecs',
  scope: 'regional',
  profile: 'workload',
  actions: ['ecs:ListClusters', 'ecs:ListServices', 'ecs:DescribeServices', 'ecs:DescribeTaskDefinition'],
  resourceTypes: ['ecs.task_definition'],
  async run(ctx) {
    const out = emptyOutput()
    const ecs = ctx.client(ECSClient)
    const arns = await collectPages(async (nextToken) => {
      const r = await ecs.send(new ListEcsClustersCommand({ nextToken }))
      return { items: r.clusterArns, next: r.nextToken }
    })
    const usedBy = new Map<string, string[]>()
    for (const clusterArn of capped(arns.items, 20, out, 'ecs:clusters')) {
      const svcArns = await collectPages(async (nextToken) => {
        const r = await ecs.send(new ListServicesCommand({ cluster: clusterArn, nextToken }))
        return { items: r.serviceArns, next: r.nextToken }
      }, 10)
      if (svcArns.truncated) out.partial = true
      for (let i = 0; i < svcArns.items.length; i += 10) {
        const r = await ecs.send(new DescribeServicesCommand({ cluster: clusterArn, services: svcArns.items.slice(i, i + 10) }))
        for (const svc of r.services ?? []) if (svc.taskDefinition && svc.serviceArn) usedBy.set(svc.taskDefinition, [...(usedBy.get(svc.taskDefinition) ?? []), svc.serviceArn])
      }
    }
    await forEachLimited(
      capped([...usedBy.keys()], 50, out, 'ecs:task_definitions'),
      4,
      async (tdArn) => {
        const d = (await ecs.send(new DescribeTaskDefinitionCommand({ taskDefinition: tdArn }))).taskDefinition
        if (!d) return
        const cs = (d.containerDefinitions ?? []) as ((typeof d.containerDefinitions & object)[number] & { environmentCount?: number; secretsCount?: number })[]
        const me = resourceUid(ctx.accountId, ctx.region, 'ecs.task_definition', tdArn)
        out.resources.push(
          makeResource(ctx, {
            type: 'ecs.task_definition',
            nativeId: tdArn,
            arn: tdArn,
            name: d.family && d.revision ? `${d.family}:${d.revision}` : tdArn,
            sourceApi: 'ecs:DescribeTaskDefinition',
            config: {
              cpu: d.cpu ?? null,
              memory: d.memory ?? null,
              networkMode: d.networkMode ?? null,
              compatibilities: d.requiresCompatibilities ?? [],
              containers: cs.length,
              privileged: cs.some((x) => x.privileged),
              readonlyRoot: cs.length > 0 && cs.every((x) => x.readonlyRootFilesystem),
              logging: cs.length > 0 && cs.every((x) => Boolean(x.logConfiguration)),
              environmentVariableCount: cs.reduce((n, x) => n + (x.environmentCount ?? 0), 0),
              secretReferenceCount: cs.reduce((n, x) => n + (x.secretsCount ?? 0), 0),
            },
          }),
        )
        for (const svc of usedBy.get(tdArn) ?? []) out.relationships.push(rel(resourceUid(ctx.accountId, ctx.region, 'ecs.service', svc), me, 'attached_to', 'Service.TaskDefinition'))
      },
      out,
      'ecs:DescribeTaskDefinition',
    )
    out.partial = out.partial || arns.truncated
    return out
  },
}

export const eksCollector: Collector = {
  id: 'eks',
  service: 'eks',
  scope: 'regional',
  profile: 'basic',
  actions: ['eks:ListClusters', 'eks:DescribeCluster', 'eks:ListNodegroups', 'eks:DescribeNodegroup'],
  resourceTypes: ['eks.cluster', 'eks.nodegroup'],
  async run(ctx) {
    const out = emptyOutput()
    const eks = ctx.client(EKSClient)
    const names = await collectPages(async (nextToken) => {
      const r = await eks.send(new ListEksClustersCommand({ nextToken }))
      return { items: r.clusters, next: r.nextToken }
    })
    await forEachLimited(
      capped(names.items, 30, out, 'eks:clusters'),
      3,
      async (name) => {
        const r = await eks.send(new DescribeEksClusterCommand({ name }))
        const c = r.cluster
        if (!c) return
        const me = resourceUid(ctx.accountId, ctx.region, 'eks.cluster', name)
        const vpc = c.resourcesVpcConfig
        out.resources.push(
          makeResource(ctx, {
            type: 'eks.cluster',
            nativeId: name,
            arn: c.arn ?? null,
            name,
            tags: tagsFromMap(c.tags),
            sourceApi: 'eks:DescribeCluster',
            config: {
              version: c.version ?? null,
              status: c.status ?? null,
              endpointPublicAccess: Boolean(vpc?.endpointPublicAccess),
              endpointPrivateAccess: Boolean(vpc?.endpointPrivateAccess),
              publicAccessCidrs: vpc?.publicAccessCidrs ?? [],
              vpcId: vpc?.vpcId ?? null,
              subnetIds: vpc?.subnetIds ?? [],
              secretsEncryption: Boolean(c.encryptionConfig?.length),
              loggingEnabled: (c.logging?.clusterLogging ?? []).filter((l) => l.enabled).flatMap((l) => l.types ?? []),
            },
          }),
        )
        for (const s of vpc?.subnetIds ?? []) out.relationships.push(rel(resourceUid(ctx.accountId, ctx.region, 'ec2.subnet', s), me, 'contains', 'Cluster.ResourcesVpcConfig.SubnetIds'))
        const ngs = await eks.send(new ListNodegroupsCommand({ clusterName: name }))
        if (ngs.nextToken || (ngs.nodegroups ?? []).length > 20) out.partial = true
        for (const ng of (ngs.nodegroups ?? []).slice(0, 20)) {
          const d = (await eks.send(new DescribeNodegroupCommand({ clusterName: name, nodegroupName: ng }))).nodegroup
          if (!d) continue
          const ngUid = resourceUid(ctx.accountId, ctx.region, 'eks.nodegroup', `${name}/${ng}`)
          out.resources.push(
            makeResource(ctx, {
              type: 'eks.nodegroup',
              nativeId: `${name}/${ng}`,
              arn: d.nodegroupArn ?? null,
              name: ng,
              tags: tagsFromMap(d.tags),
              sourceApi: 'eks:DescribeNodegroup',
              config: {
                cluster: name,
                instanceTypes: d.instanceTypes ?? [],
                capacityType: d.capacityType ?? null,
                minSize: d.scalingConfig?.minSize ?? null,
                maxSize: d.scalingConfig?.maxSize ?? null,
                desiredSize: d.scalingConfig?.desiredSize ?? null,
                subnetIds: d.subnets ?? [],
              },
            }),
          )
          out.relationships.push(rel(me, ngUid, 'contains', 'Nodegroup.ClusterName'))
        }
      },
      out,
      'eks:DescribeCluster',
    )
    out.partial = out.partial || names.truncated
    return out
  },
}
