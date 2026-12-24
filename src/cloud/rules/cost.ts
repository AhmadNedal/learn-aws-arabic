/**
 * Cost optimization rules. Savings use reference prices from pricing.ts; each estimate names its cost component
 * so that two rules targeting the same spend (for example rightsizing and Graviton for one instance) are not added together.
 */
import type { CloudResource } from '../model.ts'
import {
  ebsMonthly,
  ec2Monthly,
  EBS,
  familyOf,
  FLAT_MONTHLY,
  GRAVITON,
  gp2ToGp3,
  LAMBDA,
  PREVIOUS_GENERATION,
  PRICE_REGION,
  PRICE_SOURCE,
  rdsMonthly,
  smallerSize,
  swapFamily,
  DYNAMODB,
  HOURS_PER_MONTH,
} from '../pricing.ts'
import { bool, daysSince, ev, fail, list, na, noData, num, pass, review, type Rule, type RuleContext, savings, str } from './types.ts'

const regionAssumption = (r: CloudResource) => (r.region === PRICE_REGION || r.region === 'global' ? [] : [`Reference ${PRICE_REGION} prices used for ${r.region}; regional prices differ.`])
const regionConfidence = (r: CloudResource) => (r.region === PRICE_REGION ? 'medium' : 'low') as 'medium' | 'low'

const METRIC_WINDOW = '14 days of hourly CloudWatch data'

/** Reference prices are Linux, shared-tenancy, on-demand. Other pricing models get findings without a dollar estimate. */
function ec2Priceable(i: CloudResource): boolean {
  const platform = str(i, 'platform')
  if (str(i, 'lifecycle') === 'spot' || str(i, 'lifecycle') === 'scheduled') return false
  if (str(i, 'tenancy') && str(i, 'tenancy') !== 'default') return false
  return !platform || /^linux\/unix$/i.test(platform)
}

/** Reference RDS prices are MySQL / PostgreSQL / MariaDB instance prices; Aurora and licensed engines differ. */
function rdsPriceable(d: CloudResource): { ok: boolean; aurora: boolean } {
  const engine = str(d, 'engine') ?? ''
  const aurora = engine.startsWith('aurora') || Boolean(str(d, 'clusterId'))
  return { ok: /^(mysql|postgres|mariadb|aurora-mysql|aurora-postgresql)$/.test(engine), aurora }
}

function cpu(ctx: RuleContext, uid: string) {
  return ctx.metric(uid, 'CPUUtilization')
}

export const costRules: Rule[] = [
  {
    id: 'cost.ebs.unattached',
    version: 1,
    category: 'cost',
    severity: 'medium',
    confidence: 'high',
    pillar: 'cost',
    resourceTypes: ['ec2.volume'],
    docs: 'https://docs.aws.amazon.com/ebs/latest/userguide/ebs-deleting-volume.html',
    evaluate(v, ctx) {
      if (str(v, 'state') !== 'available') return pass()
      const monthly = ebsMonthly({ volumeType: str(v, 'volumeType') ?? '', sizeGiB: num(v, 'sizeGiB') ?? 0, iops: num(v, 'iops'), throughput: num(v, 'throughput') })
      const age = daysSince(v.config.createdAt, ctx.now)
      const impact =
        monthly === null
          ? null
          : savings({
              current: monthly,
              proposed: 0,
              component: `${v.uid}#storage`,
              methodology: 'Volume size and type multiplied by the EBS GB-month price. Snapshot before deleting.',
              priceSource: PRICE_SOURCE,
              assumptions: regionAssumption(v),
            })
      return fail([ev('state', 'available', 'in-use'), ev('sizeGiB', num(v, 'sizeGiB')), ev('createdAt', v.config.createdAt ?? null), ev('ageDays', age)], impact, regionConfidence(v))
    },
  },
  {
    id: 'cost.ebs.gp2_to_gp3',
    version: 1,
    category: 'cost',
    severity: 'low',
    confidence: 'high',
    pillar: 'cost',
    resourceTypes: ['ec2.volume'],
    docs: 'https://docs.aws.amazon.com/ebs/latest/userguide/requesting-ebs-volume-modifications.html',
    evaluate(v) {
      if (str(v, 'volumeType') !== 'gp2' || str(v, 'state') === 'available') return na()
      const size = num(v, 'sizeGiB') ?? 0
      const current = ebsMonthly({ volumeType: 'gp2', sizeGiB: size })!
      const target = gp2ToGp3(size)
      if (target.monthly >= current) return pass()
      return fail(
        [ev('volumeType', 'gp2', 'gp3'), ev('sizeGiB', size)],
        savings({
          current,
          proposed: target.monthly,
          component: `${v.uid}#storage`,
          methodology: `gp3 at the same size with ${target.iops} IOPS and ${target.throughput} MiB/s, matching the gp2 baseline performance.`,
          priceSource: PRICE_SOURCE,
          assumptions: regionAssumption(v),
        }),
        regionConfidence(v) === 'low' ? 'medium' : 'high',
      )
    },
  },
  {
    id: 'cost.ebs.old_snapshots',
    version: 1,
    category: 'cost',
    severity: 'low',
    confidence: 'low',
    pillar: 'cost',
    resourceTypes: ['ec2.snapshot'],
    docs: 'https://docs.aws.amazon.com/ebs/latest/userguide/ebs-deleting-snapshot.html',
    evaluate(s, ctx) {
      const age = daysSince(s.config.startTime, ctx.now)
      if (age === null) return noData()
      if (age <= 180) return pass()
      const size = num(s, 'sizeGiB') ?? 0
      return review(
        [ev('ageDays', age, '<= 180'), ev('sizeGiB', size), ev('storageTier', str(s, 'storageTier'))],
        savings({
          current: size * EBS.snapshot,
          proposed: 0,
          component: `${s.uid}#storage`,
          methodology: 'Upper bound: full source volume size at the snapshot GB-month price. Snapshots are incremental, so actual savings are usually lower.',
          priceSource: PRICE_SOURCE,
          assumptions: ['Snapshot is not required by a retention policy.', ...regionAssumption(s)],
        }),
      )
    },
  },
  {
    id: 'cost.ec2.unused_eip',
    version: 1,
    category: 'cost',
    severity: 'low',
    confidence: 'high',
    pillar: 'cost',
    resourceTypes: ['ec2.elastic_ip'],
    docs: 'https://aws.amazon.com/vpc/pricing/',
    evaluate: (e) =>
      bool(e, 'associated')
        ? pass()
        : fail(
            [ev('associated', false, true), ev('publicIp', str(e, 'publicIp'))],
            savings({
              current: FLAT_MONTHLY.publicIpv4,
              proposed: 0,
              component: `${e.uid}#ipv4`,
              methodology: 'Public IPv4 address hourly charge for 730 hours.',
              priceSource: PRICE_SOURCE,
              assumptions: regionAssumption(e),
            }),
          ),
  },
  {
    id: 'cost.ec2.stopped_with_volumes',
    version: 1,
    category: 'cost',
    severity: 'low',
    confidence: 'medium',
    pillar: 'cost',
    resourceTypes: ['ec2.instance'],
    docs: 'https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/Stop_Start.html',
    evaluate(i, ctx) {
      if (str(i, 'state') !== 'stopped') return na()
      const vols = list(i, 'volumeIds')
        .map((id) => (typeof id === 'string' ? ctx.byNativeId('ec2.volume', id) : undefined))
        .filter(Boolean) as CloudResource[]
      const monthly = vols.reduce((n, v) => n + (ebsMonthly({ volumeType: str(v, 'volumeType') ?? '', sizeGiB: num(v, 'sizeGiB') ?? 0, iops: num(v, 'iops'), throughput: num(v, 'throughput') }) ?? 0), 0)
      if (!vols.length) return review([ev('state', 'stopped')])
      return review(
        [ev('state', 'stopped'), ev('volumeIds', list(i, 'volumeIds'))],
        monthly > 0
          ? savings({
              current: monthly,
              proposed: 0,
              component: `${i.uid}#attached-storage`,
              methodology: 'EBS storage of the attached volumes keeps billing while the instance is stopped. Savings apply only if the instance is no longer needed.',
              priceSource: PRICE_SOURCE,
              assumptions: ['Instance can be terminated after an AMI or snapshot.', ...regionAssumption(i)],
            })
          : null,
        monthly > 0 ? 'medium' : 'low',
      )
    },
  },
  {
    id: 'cost.ec2.idle',
    version: 1,
    category: 'cost',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'cost',
    resourceTypes: ['ec2.instance'],
    requires: ['metrics'],
    docs: 'https://docs.aws.amazon.com/cost-management/latest/userguide/ce-rightsizing.html',
    evaluate(i, ctx) {
      if (str(i, 'state') !== 'running') return na()
      const m = cpu(ctx, i.uid)
      if (!m || m.points < 24 * 7) return noData([ev('metrics.CPUUtilization.points', m?.points ?? 0, '>= 168')])
      if ((m.maximum ?? 100) >= 5 || (m.average ?? 100) >= 2) return pass()
      const price = ec2Priceable(i) ? ec2Monthly(str(i, 'instanceType') ?? '', i.region) : null
      return fail(
        [ev('metrics.CPUUtilization.average', m.average), ev('metrics.CPUUtilization.maximumHourlyAverage', m.maximum, '< 5'), ev('instanceType', str(i, 'instanceType'))],
        price
          ? savings({
              current: price.monthly,
              proposed: 0,
              component: `${i.uid}#compute`,
              methodology: `On-demand hourly price for 730 hours. CPU maximum under 5% across ${METRIC_WINDOW}. Stop or terminate after confirming the workload.`,
              priceSource: PRICE_SOURCE,
              assumptions: ['On-demand pricing; Savings Plans or Reserved Instances reduce the real figure.', ...regionAssumption(i)],
            })
          : null,
      )
    },
  },
  {
    id: 'cost.ec2.oversized',
    version: 1,
    category: 'cost',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'cost',
    resourceTypes: ['ec2.instance'],
    requires: ['metrics'],
    docs: 'https://docs.aws.amazon.com/cost-management/latest/userguide/ce-rightsizing.html',
    evaluate(i, ctx) {
      if (str(i, 'state') !== 'running') return na()
      const m = cpu(ctx, i.uid)
      if (!m || m.points < 24 * 7) return noData()
      if ((m.maximum ?? 100) < 5) return na()
      if ((m.average ?? 100) >= 10 || (m.p95 ?? 100) >= 40) return pass()
      const type = str(i, 'instanceType') ?? ''
      const smaller = smallerSize(type)
      const cur = ec2Priceable(i) ? ec2Monthly(type, i.region) : null
      const next = smaller ? ec2Monthly(smaller, i.region) : null
      if (!smaller || !cur || !next) return review([ev('metrics.CPUUtilization.average', m.average, '>= 10'), ev('metrics.CPUUtilization.p95', m.p95, '>= 40')])
      return fail(
        [ev('instanceType', type, smaller), ev('metrics.CPUUtilization.average', m.average, '>= 10'), ev('metrics.CPUUtilization.p95', m.p95, '>= 40')],
        savings({
          current: cur.monthly,
          proposed: next.monthly,
          component: `${i.uid}#compute`,
          methodology: `One size smaller in the same family. CPU p95 below 40% across ${METRIC_WINDOW}. Memory is not measured by default and must be checked.`,
          priceSource: PRICE_SOURCE,
          assumptions: ['Memory utilization not observed.', ...regionAssumption(i)],
        }),
      )
    },
  },
  {
    id: 'cost.ec2.previous_generation',
    version: 1,
    category: 'cost',
    severity: 'low',
    confidence: 'high',
    pillar: 'cost',
    resourceTypes: ['ec2.instance'],
    docs: 'https://aws.amazon.com/ec2/previous-generation/',
    evaluate(i) {
      if (str(i, 'state') !== 'running') return na()
      const type = str(i, 'instanceType') ?? ''
      const next = swapFamily(type, PREVIOUS_GENERATION)
      if (!next) return familyOf(type) && PREVIOUS_GENERATION[familyOf(type)!.family] ? review([ev('instanceType', type)]) : pass()
      if (!ec2Priceable(i)) return fail([ev('instanceType', type, next)])
      const cur = ec2Monthly(type, i.region)!
      const nxt = ec2Monthly(next, i.region)!
      return fail(
        [ev('instanceType', type, next)],
        savings({
          current: cur.monthly,
          proposed: Math.min(cur.monthly, nxt.monthly),
          component: `${i.uid}#compute`,
          methodology: 'Same size in the current-generation family, which also gives better performance per dollar.',
          priceSource: PRICE_SOURCE,
          assumptions: regionAssumption(i),
        }),
      )
    },
  },
  {
    id: 'cost.ec2.graviton',
    version: 1,
    category: 'sustainability',
    severity: 'low',
    confidence: 'low',
    pillar: 'sustainability',
    resourceTypes: ['ec2.instance'],
    docs: 'https://aws.amazon.com/ec2/graviton/',
    evaluate(i) {
      if (str(i, 'state') !== 'running' || str(i, 'architecture') === 'arm64') return na()
      if (str(i, 'platform') && /windows/i.test(str(i, 'platform')!)) return na()
      const type = str(i, 'instanceType') ?? ''
      const next = swapFamily(type, GRAVITON)
      if (!next || !ec2Priceable(i)) return na()
      const cur = ec2Monthly(type, i.region)!
      const nxt = ec2Monthly(next, i.region)!
      return review(
        [ev('instanceType', type, next), ev('architecture', str(i, 'architecture'), 'arm64')],
        savings({
          current: cur.monthly,
          proposed: nxt.monthly,
          component: `${i.uid}#compute`,
          methodology: 'Same size Graviton (arm64) family. Requires arm64-compatible software.',
          priceSource: PRICE_SOURCE,
          assumptions: ['Application and dependencies support arm64.', ...regionAssumption(i)],
        }),
      )
    },
  },
  {
    id: 'cost.nat.idle',
    version: 1,
    category: 'cost',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'cost',
    resourceTypes: ['ec2.nat_gateway'],
    docs: 'https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-pricing.html',
    evaluate(n, ctx) {
      if (str(n, 'state') !== 'available') return na()
      const impact = savings({
        current: FLAT_MONTHLY.natGatewayHours,
        proposed: 0,
        component: `${n.uid}#hours`,
        methodology: 'NAT gateway hourly charge for 730 hours; data processing charges excluded.',
        priceSource: PRICE_SOURCE,
        assumptions: regionAssumption(n),
      })
      const routed = ctx.edgesTo(n.uid, 'routes_to').length > 0
      if (!routed) return ctx.completeTypes.has('ec2.route_table') ? fail([ev('routeTablesReferencing', 0, '>= 1')], impact) : noData()
      if (!ctx.metricsCollected) return pass()
      const m = ctx.metric(n.uid, 'BytesOutToDestination')
      if (!m) return noData()
      return (m.maximum ?? 1) === 0 ? fail([ev('metrics.BytesOutToDestination.maximum', 0, '> 0')], impact) : pass()
    },
  },
  {
    id: 'cost.elb.idle',
    version: 1,
    category: 'cost',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'cost',
    resourceTypes: ['elb.load_balancer'],
    docs: 'https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-delete.html',
    evaluate(lb, ctx) {
      const tgs = ctx
        .edgesFrom(lb.uid, 'routes_to')
        .map((e) => ctx.byUid(e.to))
        .filter(Boolean) as CloudResource[]
      const targets = tgs.reduce((n, t) => n + (num(t, 'targetCount') ?? 0), 0)
      const hourly = str(lb, 'lbType') === 'network' ? FLAT_MONTHLY.nlbHours : FLAT_MONTHLY.albHours
      const impact = savings({
        current: hourly,
        proposed: 0,
        component: `${lb.uid}#hours`,
        methodology: 'Load balancer hourly charge for 730 hours; capacity unit charges excluded.',
        priceSource: PRICE_SOURCE,
        assumptions: regionAssumption(lb),
      })
      if (str(lb, 'lbType') === 'gateway') return na()
      if (targets === 0) return ctx.completeTypes.has('elb.target_group') ? fail([ev('registeredTargets', 0, '>= 1'), ev('targetGroups', tgs.length)], impact) : noData()
      const m = ctx.metric(lb.uid, 'RequestCount')
      if (m && m.points >= 24 * 7 && (m.maximum ?? 1) === 0) return fail([ev('metrics.RequestCount.maximum', 0, '> 0')], impact)
      return pass()
    },
  },
  {
    id: 'cost.rds.idle',
    version: 1,
    category: 'cost',
    severity: 'medium',
    confidence: 'medium',
    pillar: 'cost',
    resourceTypes: ['rds.instance'],
    requires: ['metrics'],
    docs: 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_StopInstance.html',
    evaluate(d, ctx) {
      if (str(d, 'status') !== 'available') return na()
      const m = ctx.metric(d.uid, 'DatabaseConnections')
      if (!m || m.points < 24 * 7) return noData()
      if ((m.maximum ?? 1) > 0) return pass()
      const pr = rdsPriceable(d)
      const price = pr.ok ? rdsMonthly(str(d, 'instanceClass') ?? '', bool(d, 'multiAz'), d.region) : null
      return fail(
        [ev('metrics.DatabaseConnections.maximum', 0, '> 0'), ev('instanceClass', str(d, 'instanceClass')), ev('engine', str(d, 'engine'))],
        price
          ? savings({
              current: price.monthly,
              proposed: 0,
              component: `${d.uid}#compute`,
              methodology: `Instance hourly price for 730 hours (doubled for Multi-AZ). No connections across ${METRIC_WINDOW}. Snapshot before deleting.`,
              priceSource: PRICE_SOURCE,
              assumptions: ['Storage and backup charges continue until the instance is deleted.', ...regionAssumption(d)],
            })
          : null,
      )
    },
  },
  {
    id: 'cost.rds.previous_generation',
    version: 1,
    category: 'cost',
    severity: 'low',
    confidence: 'high',
    pillar: 'cost',
    resourceTypes: ['rds.instance'],
    docs: 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.DBInstanceClass.html',
    evaluate(d) {
      const cls = str(d, 'instanceClass') ?? ''
      const next = swapFamily(cls, PREVIOUS_GENERATION)
      if (!next) return pass()
      const pr = rdsPriceable(d)
      if (!pr.ok) return fail([ev('instanceClass', cls, next), ev('engine', str(d, 'engine'))])
      const cur = rdsMonthly(cls, bool(d, 'multiAz'), d.region)!
      const nxt = rdsMonthly(next, bool(d, 'multiAz'), d.region)!
      const assumptions = [...regionAssumption(d), ...(pr.aurora ? ['RDS for MySQL/PostgreSQL instance prices used; Aurora prices differ.'] : [])]
      return fail(
        [ev('instanceClass', cls, next)],
        savings({ current: cur.monthly, proposed: Math.min(cur.monthly, nxt.monthly), component: `${d.uid}#compute`, methodology: 'Same size in the current-generation class.', priceSource: PRICE_SOURCE, assumptions }),
        pr.aurora ? 'low' : undefined,
      )
    },
  },
  {
    id: 'cost.rds.graviton',
    version: 1,
    category: 'sustainability',
    severity: 'low',
    confidence: 'low',
    pillar: 'sustainability',
    resourceTypes: ['rds.instance'],
    docs: 'https://aws.amazon.com/rds/instance-types/',
    evaluate(d) {
      const cls = str(d, 'instanceClass') ?? ''
      const next = swapFamily(cls, GRAVITON)
      if (!next || !rdsPriceable(d).ok) return na()
      const cur = rdsMonthly(cls, bool(d, 'multiAz'), d.region)!
      const nxt = rdsMonthly(next, bool(d, 'multiAz'), d.region)!
      return review(
        [ev('instanceClass', cls, next)],
        savings({
          current: cur.monthly,
          proposed: nxt.monthly,
          component: `${d.uid}#compute`,
          methodology: 'Same size Graviton database class; requires a supported engine version.',
          priceSource: PRICE_SOURCE,
          assumptions: regionAssumption(d),
        }),
      )
    },
  },
  {
    id: 'cost.lambda.arm64',
    version: 1,
    category: 'sustainability',
    severity: 'informational',
    confidence: 'low',
    pillar: 'sustainability',
    resourceTypes: ['lambda.function'],
    requires: ['workload'],
    docs: 'https://docs.aws.amazon.com/lambda/latest/dg/foundation-arch.html',
    evaluate(f, ctx) {
      if (list(f, 'architectures').includes('arm64') || str(f, 'packageType') === 'Image') return na()
      const inv = ctx.metric(f.uid, 'Invocations')
      const dur = ctx.metric(f.uid, 'Duration')
      const mem = (num(f, 'memoryMb') ?? 128) / 1024
      if (!inv || !dur || inv.average === null || dur.average === null) return review([ev('architectures', list(f, 'architectures'), ['arm64'])])
      // Invocations is collected as an hourly Sum, Duration as an hourly Average (ms).
      const gbSeconds = inv.average * HOURS_PER_MONTH * (dur.average / 1000) * mem
      const current = gbSeconds * LAMBDA.x86PerGbSecond
      if (current < 1) return pass()
      return review(
        [ev('architectures', list(f, 'architectures'), ['arm64']), ev('metrics.Invocations.average', inv.average), ev('metrics.Duration.average', dur.average)],
        savings({
          current,
          proposed: gbSeconds * LAMBDA.armPerGbSecond,
          component: `${f.uid}#compute`,
          methodology: 'Monthly GB-seconds from observed hourly invocations and average duration, priced for x86 and arm64. Request charges unchanged.',
          priceSource: PRICE_SOURCE,
          assumptions: ['Code and dependencies support arm64.', ...regionAssumption(f)],
        }),
      )
    },
  },
  {
    id: 'cost.logs.no_retention',
    version: 1,
    category: 'cost',
    severity: 'low',
    confidence: 'high',
    pillar: 'cost',
    resourceTypes: ['logs.log_group'],
    docs: 'https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/Working-with-log-groups-and-streams.html#SettingLogRetention',
    evaluate(g) {
      if (num(g, 'retentionDays') !== null) return pass()
      const gb = (num(g, 'storedBytes') ?? 0) / 1024 ** 3
      return fail([ev('retentionDays', null, 'retention configured'), ev('storedBytes', num(g, 'storedBytes'))], null, gb > 1 ? 'high' : 'medium')
    },
  },
  {
    id: 'cost.dynamodb.underused_provisioned',
    version: 1,
    category: 'cost',
    severity: 'low',
    // Hourly sums hide spikes inside the hour, so the proposed capacity needs validation.
    confidence: 'low',
    pillar: 'cost',
    resourceTypes: ['dynamodb.table'],
    requires: ['metrics'],
    docs: 'https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/capacity-mode.html',
    evaluate(t, ctx) {
      if (str(t, 'billingMode') !== 'PROVISIONED') return na()
      const rcu = num(t, 'readCapacity') ?? 0
      const wcu = num(t, 'writeCapacity') ?? 0
      const r = ctx.metric(t.uid, 'ConsumedReadCapacityUnits')
      const w = ctx.metric(t.uid, 'ConsumedWriteCapacityUnits')
      if (!r || !w || r.maximum === null || w.maximum === null) return noData()
      // Consumed capacity is collected as hourly Sum; divide by 3600 for units per second.
      const peakR = r.maximum / 3600
      const peakW = w.maximum / 3600
      if ((rcu === 0 || peakR / rcu >= 0.2) && (wcu === 0 || peakW / wcu >= 0.2)) return pass()
      const current = (rcu * DYNAMODB.rcuHour + wcu * DYNAMODB.wcuHour) * HOURS_PER_MONTH
      const proposed = (Math.max(1, Math.ceil(peakR * 1.5)) * DYNAMODB.rcuHour + Math.max(1, Math.ceil(peakW * 1.5)) * DYNAMODB.wcuHour) * HOURS_PER_MONTH
      return fail(
        [ev('readCapacity', rcu), ev('writeCapacity', wcu), ev('peakConsumedReadPerSecond', Math.round(peakR * 100) / 100), ev('peakConsumedWritePerSecond', Math.round(peakW * 100) / 100)],
        proposed < current
          ? savings({
              current,
              proposed,
              component: `${t.uid}#capacity`,
              methodology: 'Provisioned capacity reduced to 150% of the observed hourly peak (or use auto scaling / on-demand).',
              priceSource: PRICE_SOURCE,
              assumptions: regionAssumption(t),
            })
          : null,
      )
    },
  },
  {
    id: 'cost.s3.no_lifecycle',
    version: 1,
    category: 'cost',
    severity: 'informational',
    confidence: 'low',
    pillar: 'cost',
    resourceTypes: ['s3.bucket'],
    docs: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lifecycle-mgmt.html',
    evaluate(b) {
      if ((num(b, 'lifecycleRules') ?? 0) > 0) return pass()
      return review([ev('lifecycleRules', 0, '>= 1')])
    },
  },
  {
    id: 'cost.cloudfront.price_class',
    version: 1,
    category: 'cost',
    severity: 'informational',
    confidence: 'low',
    pillar: 'cost',
    resourceTypes: ['cloudfront.distribution'],
    docs: 'https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/PriceClass.html',
    evaluate: (d) => (str(d, 'priceClass') === 'PriceClass_All' ? review([ev('priceClass', 'PriceClass_All', 'PriceClass_100 or PriceClass_200 if viewers are regional')]) : pass()),
  },
]
