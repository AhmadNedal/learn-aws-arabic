/**
 * Reliability, performance and operational excellence rules.
 */
import type { CloudResource } from '../model.ts'
import { bool, ev, fail, isProdLike, list, na, noData, num, pass, review, type Rule, type RuleContext, str } from './types.ts'

function protectedArns(ctx: RuleContext): Set<string> | null {
  // Coverage can only be judged from a complete list of protected resources.
  if (!ctx.completeTypes.has('backup.protection')) return null
  // Built once per analysis, not once per evaluated resource.
  return ctx.memo('backup.protectedArns', () => {
    const set = new Set<string>()
    for (const p of ctx.byType('backup.protection')) for (const a of list(p, 'resourceArns')) set.add(String(a))
    return set
  })
}

function backupCoverage(id: string, types: string[], arnOf: (r: CloudResource, ctx: RuleContext) => string | null): Rule {
  return {
    id,
    version: 1,
    category: 'reliability',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'reliability',
    resourceTypes: types,
    requires: ['reliability'],
    docs: 'https://docs.aws.amazon.com/aws-backup/latest/devguide/assigning-resources.html',
    evaluate(r, ctx) {
      const set = protectedArns(ctx)
      if (!set) return noData()
      const arn = arnOf(r, ctx)
      if (!arn) return noData()
      return set.has(arn) ? pass() : fail([ev('awsBackupProtected', false, true)])
    },
  }
}

const hasAlarm = (ctx: RuleContext, uid: string) => ctx.edgesTo(uid, 'monitors').length > 0

export const reliabilityRules: Rule[] = [
  {
    id: 'rel.rds.multi_az',
    version: 1,
    category: 'reliability',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'reliability',
    resourceTypes: ['rds.instance'],
    docs: 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZ.html',
    evaluate(d) {
      if (str(d, 'clusterId') || str(d, 'readReplicaSource')) return na()
      if (bool(d, 'multiAz')) return pass()
      return isProdLike(d) ? fail([ev('multiAz', false, true)], null, 'high') : review([ev('multiAz', false, true)])
    },
  },
  {
    id: 'rel.rds.backup_retention',
    version: 1,
    category: 'reliability',
    severity: 'high',
    confidence: 'high',
    pillar: 'reliability',
    resourceTypes: ['rds.instance', 'rds.cluster'],
    docs: 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithAutomatedBackups.html',
    evaluate(d) {
      if (d.type === 'rds.instance' && (str(d, 'clusterId') || str(d, 'readReplicaSource'))) return na()
      const days = num(d, 'backupRetentionDays') ?? 0
      if (days === 0) return fail([ev('backupRetentionDays', 0, '>= 7')])
      return days < 7 ? review([ev('backupRetentionDays', days, '>= 7')]) : pass()
    },
  },
  {
    id: 'rel.rds.deletion_protection',
    version: 1,
    category: 'reliability',
    severity: 'low',
    confidence: 'high',
    pillar: 'reliability',
    resourceTypes: ['rds.instance', 'rds.cluster'],
    docs: 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_DeleteInstance.html#USER_DeletionProtection',
    evaluate: (d) => (d.type === 'rds.instance' && str(d, 'clusterId') ? na() : bool(d, 'deletionProtection') ? pass() : fail([ev('deletionProtection', false, true)])),
  },
  {
    id: 'rel.dynamodb.pitr',
    version: 1,
    category: 'reliability',
    severity: 'medium',
    confidence: 'high',
    pillar: 'reliability',
    resourceTypes: ['dynamodb.table'],
    docs: 'https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/PointInTimeRecovery.html',
    evaluate: (t) => (bool(t, 'pointInTimeRecovery') ? pass() : fail([ev('pointInTimeRecovery', false, true)])),
  },
  {
    id: 'rel.dynamodb.deletion_protection',
    version: 1,
    category: 'reliability',
    severity: 'low',
    confidence: 'high',
    pillar: 'reliability',
    resourceTypes: ['dynamodb.table'],
    docs: 'https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/WorkingWithTables.Basics.html#WorkingWithTables.Basics.DeletionProtection',
    evaluate: (t) => (bool(t, 'deletionProtection') ? pass() : fail([ev('deletionProtection', false, true)])),
  },
  {
    id: 'rel.s3.versioning',
    version: 1,
    category: 'reliability',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'reliability',
    resourceTypes: ['s3.bucket'],
    docs: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/Versioning.html',
    evaluate: (b) => (str(b, 'versioning') === 'Enabled' ? pass() : fail([ev('versioning', str(b, 'versioning'), 'Enabled')])),
  },
  {
    id: 'rel.asg.single_az',
    version: 1,
    category: 'reliability',
    severity: 'medium',
    confidence: 'high',
    pillar: 'reliability',
    resourceTypes: ['autoscaling.group'],
    docs: 'https://docs.aws.amazon.com/autoscaling/ec2/userguide/ec2-auto-scaling-availability-zone-balanced.html',
    evaluate: (g) => (list(g, 'availabilityZones').length >= 2 ? pass() : fail([ev('availabilityZones', list(g, 'availabilityZones'), '>= 2 zones')])),
  },
  {
    id: 'rel.asg.elb_health_check',
    version: 1,
    category: 'reliability',
    severity: 'low',
    confidence: 'medium',
    pillar: 'reliability',
    resourceTypes: ['autoscaling.group'],
    docs: 'https://docs.aws.amazon.com/autoscaling/ec2/userguide/ec2-auto-scaling-health-checks.html',
    evaluate(g) {
      if (!list(g, 'targetGroupArns').length) return na()
      return str(g, 'healthCheckType') === 'ELB' ? pass() : fail([ev('healthCheckType', str(g, 'healthCheckType'), 'ELB')])
    },
  },
  {
    id: 'rel.ec2.standalone',
    version: 1,
    category: 'reliability',
    severity: 'low',
    confidence: 'low',
    pillar: 'reliability',
    resourceTypes: ['ec2.instance'],
    docs: 'https://docs.aws.amazon.com/autoscaling/ec2/userguide/what-is-amazon-ec2-auto-scaling.html',
    evaluate(i, ctx) {
      if (str(i, 'state') !== 'running' || str(i, 'autoScalingGroup')) return na()
      const behindLb = ctx.edgesTo(i.uid, 'targets').length > 0
      return behindLb ? review([ev('autoScalingGroup', null, 'managed by an Auto Scaling group'), ev('loadBalancerTarget', true)]) : pass()
    },
  },
  {
    id: 'rel.nat.single_az',
    version: 1,
    category: 'reliability',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'reliability',
    resourceTypes: ['ec2.vpc'],
    docs: 'https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-scenarios.html',
    evaluate(v, ctx) {
      const subnets = ctx.where('ec2.subnet', 'vpcId', v.nativeId)
      const nats = ctx.where('ec2.nat_gateway', 'vpcId', v.nativeId).filter((n) => str(n, 'state') === 'available')
      if (!nats.length) return na()
      const privateAzs = new Set(subnets.filter((s) => !bool(s, 'isPublic')).map((s) => str(s, 'availabilityZone')))
      const natAzs = new Set(nats.map((n) => str(subnets.find((s) => s.nativeId === str(n, 'subnetId')) ?? n, 'availabilityZone')))
      if (privateAzs.size < 2) return na()
      return natAzs.size >= Math.min(2, privateAzs.size) ? pass() : fail([ev('natGatewayZones', [...natAzs].filter(Boolean) as string[]), ev('privateSubnetZones', [...privateAzs].filter(Boolean) as string[])])
    },
  },
  {
    id: 'rel.elasticache.failover',
    version: 1,
    category: 'reliability',
    severity: 'medium',
    confidence: 'high',
    pillar: 'reliability',
    resourceTypes: ['elasticache.replication_group'],
    docs: 'https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/AutoFailover.html',
    evaluate: (g) => (str(g, 'automaticFailover') === 'enabled' ? pass() : fail([ev('automaticFailover', str(g, 'automaticFailover'), 'enabled')])),
  },
  {
    id: 'rel.sqs.dlq',
    version: 1,
    category: 'reliability',
    severity: 'low',
    confidence: 'medium',
    pillar: 'reliability',
    resourceTypes: ['sqs.queue'],
    docs: 'https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html',
    evaluate(q, ctx) {
      if (str(q, 'deadLetterTargetArn')) return pass()
      // A queue that is itself a dead-letter queue does not need one; that can only be known from a complete queue list.
      if (!ctx.completeTypes.has('sqs.queue')) return noData()
      const isDlq = ctx.where('sqs.queue', 'deadLetterTargetArn', q.arn).length > 0
      return isDlq ? na() : fail([ev('deadLetterTargetArn', null, 'dead-letter queue')])
    },
  },
  {
    id: 'rel.ecs.circuit_breaker',
    version: 1,
    category: 'reliability',
    severity: 'low',
    confidence: 'high',
    pillar: 'reliability',
    resourceTypes: ['ecs.service'],
    docs: 'https://docs.aws.amazon.com/AmazonECS/latest/developerguide/deployment-circuit-breaker.html',
    evaluate: (s) => (bool(s, 'deploymentCircuitBreaker') ? pass() : fail([ev('deploymentCircuitBreaker', false, true)])),
  },
  {
    id: 'rel.ecs.single_task',
    version: 1,
    category: 'reliability',
    severity: 'low',
    confidence: 'medium',
    pillar: 'reliability',
    resourceTypes: ['ecs.service'],
    docs: 'https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-auto-scaling.html',
    evaluate: (s) => ((num(s, 'desiredCount') ?? 0) === 1 && list(s, 'targetGroupArns').length ? review([ev('desiredCount', 1, '>= 2')]) : pass()),
  },
  {
    id: 'rel.elb.deletion_protection',
    version: 1,
    category: 'reliability',
    severity: 'low',
    confidence: 'high',
    pillar: 'reliability',
    resourceTypes: ['elb.load_balancer'],
    docs: 'https://docs.aws.amazon.com/elasticloadbalancing/latest/application/application-load-balancers.html#deletion-protection',
    evaluate: (lb) => (bool(lb, 'deletionProtection') ? pass() : fail([ev('deletionProtection', false, true)])),
  },
  {
    id: 'rel.elb.unhealthy_targets',
    version: 1,
    category: 'reliability',
    severity: 'high',
    confidence: 'high',
    pillar: 'reliability',
    resourceTypes: ['elb.target_group'],
    docs: 'https://docs.aws.amazon.com/elasticloadbalancing/latest/application/target-group-health-checks.html',
    evaluate(t) {
      const total = num(t, 'targetCount') ?? 0
      const unhealthy = num(t, 'unhealthyCount') ?? 0
      if (!total) return na()
      return unhealthy > 0 ? fail([ev('unhealthyCount', unhealthy, 0), ev('targetCount', total)]) : pass()
    },
  },
  {
    id: 'rel.efs.one_zone',
    version: 1,
    category: 'reliability',
    severity: 'low',
    confidence: 'medium',
    pillar: 'reliability',
    resourceTypes: ['efs.file_system'],
    docs: 'https://docs.aws.amazon.com/efs/latest/ug/availability-durability.html',
    evaluate: (f) => (bool(f, 'oneZone') ? review([ev('oneZone', true, false)]) : pass()),
  },
  {
    id: 'rel.lambda.async_dlq',
    version: 1,
    category: 'reliability',
    severity: 'low',
    confidence: 'low',
    pillar: 'reliability',
    resourceTypes: ['lambda.function'],
    requires: ['workload'],
    docs: 'https://docs.aws.amazon.com/lambda/latest/dg/invocation-async-retain-records.html',
    evaluate(f, ctx) {
      const asyncSources = ctx.edgesTo(f.uid).filter((e) => e.kind === 'publishes_to' || (e.kind === 'triggers' && e.from.includes(':eventbridge.rule:')))
      if (!asyncSources.length) return na()
      return str(f, 'deadLetterTarget') ? pass() : review([ev('deadLetterTarget', null, 'SQS or SNS target'), ev('asyncSources', asyncSources.length)])
    },
  },
  backupCoverage('rel.backup.ec2', ['ec2.instance'], (r, ctx) => (str(r, 'state') === 'running' ? `arn:aws:ec2:${r.region}:${ctx.accountId}:instance/${r.nativeId}` : null)),
  backupCoverage('rel.backup.ebs', ['ec2.volume'], (r, ctx) => (str(r, 'state') === 'in-use' ? `arn:aws:ec2:${r.region}:${ctx.accountId}:volume/${r.nativeId}` : null)),
  backupCoverage('rel.backup.efs', ['efs.file_system'], (r) => r.arn),
  {
    id: 'rel.backup.vault_empty',
    version: 1,
    category: 'reliability',
    severity: 'informational',
    confidence: 'medium',
    pillar: 'reliability',
    resourceTypes: ['backup.vault'],
    requires: ['reliability'],
    docs: 'https://docs.aws.amazon.com/aws-backup/latest/devguide/vaults.html',
    evaluate: (v) => ((num(v, 'recoveryPoints') ?? 0) > 0 ? pass() : review([ev('recoveryPoints', 0, '> 0')])),
  },
]

export const performanceRules: Rule[] = [
  {
    id: 'perf.ec2.cpu_high',
    version: 1,
    category: 'performance',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'performance',
    resourceTypes: ['ec2.instance'],
    requires: ['metrics'],
    docs: 'https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/viewing_metrics_with_cloudwatch.html',
    evaluate(i, ctx) {
      if (str(i, 'state') !== 'running') return na()
      const m = ctx.metric(i.uid, 'CPUUtilization')
      if (!m || m.p95 === null) return noData()
      return m.p95 > 85 ? fail([ev('metrics.CPUUtilization.p95', m.p95, '<= 85'), ev('metrics.CPUUtilization.average', m.average)]) : pass()
    },
  },
  {
    id: 'perf.rds.cpu_high',
    version: 1,
    category: 'performance',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'performance',
    resourceTypes: ['rds.instance'],
    requires: ['metrics'],
    docs: 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-metrics.html',
    evaluate(d, ctx) {
      const m = ctx.metric(d.uid, 'CPUUtilization')
      if (!m || m.p95 === null) return noData()
      return m.p95 > 80 ? fail([ev('metrics.CPUUtilization.p95', m.p95, '<= 80')]) : pass()
    },
  },
  {
    id: 'perf.rds.storage_low',
    version: 1,
    category: 'reliability',
    severity: 'high',
    confidence: 'high',
    pillar: 'reliability',
    resourceTypes: ['rds.instance'],
    requires: ['metrics'],
    docs: 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIOPS.Autoscaling.html',
    evaluate(d, ctx) {
      if (str(d, 'clusterId')) return na()
      const m = ctx.metric(d.uid, 'FreeStorageSpace')
      const alloc = num(d, 'allocatedStorageGiB')
      if (!m || m.average === null || !alloc) return noData()
      const freeGiB = m.average / 1024 ** 3
      const ratio = freeGiB / alloc
      return ratio < 0.1 ? fail([ev('metrics.FreeStorageSpace.averageGiB', Math.round(freeGiB * 10) / 10), ev('allocatedStorageGiB', alloc), ev('freeRatio', Math.round(ratio * 1000) / 1000, '>= 0.1')]) : pass()
    },
  },
  {
    id: 'perf.lambda.throttles',
    version: 1,
    category: 'performance',
    severity: 'medium',
    confidence: 'high',
    pillar: 'performance',
    resourceTypes: ['lambda.function'],
    requires: ['metrics', 'workload'],
    docs: 'https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html',
    evaluate(f, ctx) {
      const m = ctx.metric(f.uid, 'Throttles')
      if (!m) return noData()
      return (m.maximum ?? 0) > 0 ? fail([ev('metrics.Throttles.maximum', m.maximum, 0), ev('reservedConcurrency', f.config.reservedConcurrency ?? null)]) : pass()
    },
  },
  {
    id: 'perf.lambda.errors',
    version: 1,
    category: 'reliability',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'reliability',
    resourceTypes: ['lambda.function'],
    requires: ['metrics', 'workload'],
    docs: 'https://docs.aws.amazon.com/lambda/latest/dg/monitoring-metrics.html',
    evaluate(f, ctx) {
      const e = ctx.metric(f.uid, 'Errors')
      const inv = ctx.metric(f.uid, 'Invocations')
      if (!e || !inv || !inv.average) return noData()
      const rate = (e.average ?? 0) / inv.average
      return rate > 0.05 ? fail([ev('errorRate', Math.round(rate * 1000) / 1000, '<= 0.05')]) : pass()
    },
  },
  {
    id: 'perf.lambda.near_timeout',
    version: 1,
    category: 'performance',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'performance',
    resourceTypes: ['lambda.function'],
    requires: ['metrics', 'workload'],
    docs: 'https://docs.aws.amazon.com/lambda/latest/dg/configuration-timeout.html',
    evaluate(f, ctx) {
      const d = ctx.metric(f.uid, 'DurationMax') ?? ctx.metric(f.uid, 'Duration')
      const timeout = (num(f, 'timeoutSeconds') ?? 3) * 1000
      if (!d || d.maximum === null) return noData()
      return d.maximum > timeout * 0.8 ? fail([ev('metrics.Duration.maximumMs', d.maximum, `<= ${Math.round(timeout * 0.8)}`), ev('timeoutSeconds', num(f, 'timeoutSeconds'))]) : pass()
    },
  },
  {
    id: 'perf.dynamodb.throttles',
    version: 1,
    category: 'performance',
    severity: 'medium',
    confidence: 'high',
    pillar: 'performance',
    resourceTypes: ['dynamodb.table'],
    requires: ['metrics'],
    docs: 'https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/TroubleshootingThrottling.html',
    evaluate(t, ctx) {
      const r = ctx.metric(t.uid, 'ReadThrottleEvents')
      const w = ctx.metric(t.uid, 'WriteThrottleEvents')
      if (!r && !w) return noData()
      const peak = Math.max(r?.maximum ?? 0, w?.maximum ?? 0)
      return peak > 0 ? fail([ev('metrics.ReadThrottleEvents.maximum', r?.maximum ?? null, 0), ev('metrics.WriteThrottleEvents.maximum', w?.maximum ?? null, 0), ev('billingMode', str(t, 'billingMode'))]) : pass()
    },
  },
  {
    id: 'perf.sqs.backlog',
    version: 1,
    category: 'performance',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'performance',
    resourceTypes: ['sqs.queue'],
    requires: ['metrics'],
    docs: 'https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-available-cloudwatch-metrics.html',
    evaluate(q, ctx) {
      const m = ctx.metric(q.uid, 'ApproximateAgeOfOldestMessage')
      if (!m) return noData()
      return (m.p95 ?? 0) > 3600 ? fail([ev('metrics.ApproximateAgeOfOldestMessage.p95Seconds', m.p95, '<= 3600')]) : pass()
    },
  },
  {
    id: 'perf.elb.5xx',
    version: 1,
    category: 'reliability',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'reliability',
    resourceTypes: ['elb.load_balancer'],
    requires: ['metrics'],
    docs: 'https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-cloudwatch-metrics.html',
    evaluate(lb, ctx) {
      if (str(lb, 'lbType') !== 'application') return na()
      const e = ctx.metric(lb.uid, 'HTTPCode_Target_5XX_Count')
      const r = ctx.metric(lb.uid, 'RequestCount')
      if (!e || !r || !r.average) return noData()
      const rate = (e.average ?? 0) / r.average
      return rate > 0.01 ? fail([ev('target5xxRate', Math.round(rate * 10000) / 10000, '<= 0.01')]) : pass()
    },
  },
  {
    id: 'perf.elb.latency',
    version: 1,
    category: 'performance',
    severity: 'low',
    confidence: 'medium',
    pillar: 'performance',
    resourceTypes: ['elb.load_balancer'],
    requires: ['metrics'],
    docs: 'https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-cloudwatch-metrics.html',
    evaluate(lb, ctx) {
      if (str(lb, 'lbType') !== 'application') return na()
      const m = ctx.metric(lb.uid, 'TargetResponseTime')
      if (!m || m.p95 === null) return noData()
      return m.p95 > 1 ? fail([ev('metrics.TargetResponseTime.p95Seconds', m.p95, '<= 1')]) : pass()
    },
  },
  {
    id: 'perf.ebs.gp2_small_burst',
    version: 1,
    category: 'performance',
    severity: 'informational',
    confidence: 'medium',
    pillar: 'performance',
    resourceTypes: ['ec2.volume'],
    docs: 'https://docs.aws.amazon.com/ebs/latest/userguide/general-purpose.html',
    evaluate: (v) =>
      str(v, 'volumeType') === 'gp2' && (num(v, 'sizeGiB') ?? 0) < 334 && str(v, 'state') === 'in-use'
        ? review([ev('volumeType', 'gp2', 'gp3'), ev('baselineIops', Math.max(100, (num(v, 'sizeGiB') ?? 0) * 3), 3000)])
        : pass(),
  },
]

export const operationsRules: Rule[] = [
  {
    id: 'ops.alarms.missing',
    version: 1,
    category: 'operations',
    severity: 'low',
    confidence: 'medium',
    pillar: 'operational',
    resourceTypes: ['ec2.instance', 'rds.instance', 'lambda.function', 'sqs.queue'],
    docs: 'https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Best_Practice_Recommended_Alarms_AWS_Services.html',
    evaluate(r, ctx) {
      if (!ctx.completeTypes.has('cloudwatch.alarm')) return noData()
      if (r.type === 'ec2.instance' && (str(r, 'state') !== 'running' || str(r, 'autoScalingGroup'))) return na()
      if (r.type === 'rds.instance' && str(r, 'clusterId')) return na()
      return hasAlarm(ctx, r.uid) ? pass() : fail([ev('cloudWatchAlarms', 0, '>= 1')])
    },
  },
  {
    id: 'ops.lambda.tracing',
    version: 1,
    category: 'operations',
    severity: 'informational',
    confidence: 'high',
    pillar: 'operational',
    resourceTypes: ['lambda.function'],
    requires: ['workload'],
    docs: 'https://docs.aws.amazon.com/lambda/latest/dg/services-xray.html',
    evaluate: (f) => (str(f, 'tracingMode') === 'Active' ? pass() : review([ev('tracingMode', str(f, 'tracingMode'), 'Active')])),
  },
  {
    id: 'ops.ecs.container_insights',
    version: 1,
    category: 'operations',
    severity: 'low',
    confidence: 'high',
    pillar: 'operational',
    resourceTypes: ['ecs.cluster'],
    docs: 'https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/ContainerInsights.html',
    evaluate: (c) => ((num(c, 'activeServices') ?? 0) === 0 ? na() : str(c, 'containerInsights') !== 'disabled' ? pass() : fail([ev('containerInsights', 'disabled', 'enabled')])),
  },
  {
    id: 'ops.ecs.logging',
    version: 1,
    category: 'operations',
    severity: 'medium',
    confidence: 'high',
    pillar: 'operational',
    resourceTypes: ['ecs.task_definition'],
    requires: ['workload'],
    docs: 'https://docs.aws.amazon.com/AmazonECS/latest/developerguide/using_awslogs.html',
    evaluate: (td) => (bool(td, 'logging') ? pass() : fail([ev('logging', false, true)])),
  },
  {
    id: 'ops.rds.performance_insights',
    version: 1,
    category: 'operations',
    severity: 'informational',
    confidence: 'high',
    pillar: 'performance',
    resourceTypes: ['rds.instance'],
    docs: 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PerfInsights.html',
    evaluate: (d) => (bool(d, 'performanceInsights') ? pass() : review([ev('performanceInsights', false, true)])),
  },
  {
    id: 'ops.rds.minor_upgrades',
    version: 1,
    category: 'operations',
    severity: 'low',
    confidence: 'high',
    pillar: 'security',
    resourceTypes: ['rds.instance'],
    docs: 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_UpgradeDBInstance.Maintenance.html',
    evaluate: (d) => (bool(d, 'autoMinorVersionUpgrade') ? pass() : fail([ev('autoMinorVersionUpgrade', false, true)])),
  },
  {
    id: 'ops.eks.control_plane_logs',
    version: 1,
    category: 'operations',
    severity: 'low',
    confidence: 'high',
    pillar: 'operational',
    resourceTypes: ['eks.cluster'],
    docs: 'https://docs.aws.amazon.com/eks/latest/userguide/control-plane-logs.html',
    evaluate(c) {
      const enabled = list(c, 'loggingEnabled')
      return ['api', 'audit', 'authenticator'].every((t) => enabled.includes(t)) ? pass() : fail([ev('loggingEnabled', enabled, ['api', 'audit', 'authenticator'])])
    },
  },
  {
    id: 'ops.elb.access_logs',
    version: 1,
    category: 'operations',
    severity: 'low',
    confidence: 'high',
    pillar: 'operational',
    resourceTypes: ['elb.load_balancer'],
    docs: 'https://docs.aws.amazon.com/elasticloadbalancing/latest/application/enable-access-logging.html',
    evaluate: (lb) => (str(lb, 'lbType') === 'gateway' ? na() : bool(lb, 'accessLogs') ? pass() : fail([ev('accessLogs', false, true)])),
  },
  {
    id: 'ops.apigw.access_logs',
    version: 1,
    category: 'operations',
    severity: 'low',
    confidence: 'high',
    pillar: 'operational',
    resourceTypes: ['apigateway.rest_api', 'apigateway.http_api'],
    docs: 'https://docs.aws.amazon.com/apigateway/latest/developerguide/set-up-logging.html',
    evaluate(a) {
      const stages = list(a, 'stages') as { accessLogs?: boolean; name?: string }[]
      if (!stages.length) return na()
      const missing = stages.filter((s) => !s.accessLogs).map((s) => s.name ?? '')
      return missing.length ? fail([ev('stagesWithoutAccessLogs', missing, [])]) : pass()
    },
  },
  {
    id: 'ops.sfn.logging',
    version: 1,
    category: 'operations',
    severity: 'low',
    confidence: 'high',
    pillar: 'operational',
    resourceTypes: ['sfn.state_machine'],
    requires: ['workload'],
    docs: 'https://docs.aws.amazon.com/step-functions/latest/dg/cw-logs.html',
    evaluate: (m) => (str(m, 'loggingLevel') && str(m, 'loggingLevel') !== 'OFF' ? pass() : fail([ev('loggingLevel', str(m, 'loggingLevel'), 'ERROR or ALL')])),
  },
  {
    id: 'ops.vpc.default_in_use',
    version: 1,
    category: 'operations',
    severity: 'low',
    confidence: 'medium',
    pillar: 'security',
    resourceTypes: ['ec2.vpc'],
    docs: 'https://docs.aws.amazon.com/vpc/latest/userguide/default-vpc.html',
    evaluate(v, ctx) {
      if (!bool(v, 'isDefault')) return na()
      const used = ctx.where('ec2.instance', 'vpcId', v.nativeId).some((i) => str(i, 'state') !== 'terminated') || ctx.where('rds.instance', 'vpcId', v.nativeId).length > 0
      return used ? review([ev('isDefault', true), ev('workloadsInDefaultVpc', true, false)]) : pass()
    },
  },
  {
    id: 'ops.tags.missing',
    version: 1,
    category: 'operations',
    severity: 'informational',
    confidence: 'high',
    pillar: 'operational',
    resourceTypes: ['ec2.instance', 'rds.instance', 's3.bucket', 'ec2.vpc', 'elb.load_balancer', 'dynamodb.table', 'efs.file_system'],
    docs: 'https://docs.aws.amazon.com/whitepapers/latest/tagging-best-practices/tagging-best-practices.html',
    evaluate(r) {
      const keys = Object.keys(r.tags).filter((k) => !k.startsWith('aws:'))
      if (r.type === 'dynamodb.table') return na()
      return keys.length === 0 ? fail([ev('tags', 0, 'owner / environment tags')]) : pass()
    },
  },
]
