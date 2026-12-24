import { describe, expect, it } from 'vitest'
import { detectAnomalies, summarizeCosts, summarizePoints, percentile } from '../../src/cloud/analytics.ts'
import { buildCloudGraph, compareGraphs } from '../../src/cloud/architecture.ts'
import { assessDr, assessWellArchitected } from '../../src/cloud/assessment.ts'
import { categorizePath, diffConfig } from '../../src/cloud/drift.ts'
import { aggregateSavings, grade, runRules, scoreResults } from '../../src/cloud/engine.ts'
import type { CostDay } from '../../src/cloud/model.ts'
import { ebsMonthly, gp2ToGp3, smallerSize, swapFamily, GRAVITON } from '../../src/cloud/pricing.ts'
import { ALL_RULES } from '../../src/cloud/rules/index.ts'
import { worldOpenPorts } from '../../src/cloud/rules/security.ts'
import { ar } from '../../src/localization/ar.ts'
import { ACCOUNT, res } from '../helpers/fixtures.ts'

const input = (resources: ReturnType<typeof res>[], extra: Partial<Parameters<typeof runRules>[0]> = {}) => ({
  accountId: ACCOUNT,
  profiles: ['basic' as const, 'security' as const],
  regions: ['us-east-1'],
  resources,
  relationships: [],
  metrics: [],
  costs: [],
  metricsCollected: false,
  costsCollected: false,
  collectedTypes: [...new Set(resources.map((r) => r.type))],
  ...extra,
})

describe('rule catalog', () => {
  it('has unique ids, docs links and Arabic text for every rule', () => {
    const ids = ALL_RULES.map((r) => r.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.length).toBeGreaterThanOrEqual(90)
    const texts = (ar as unknown as { cloud: { rules: Record<string, { title: string; description: string; remediation: string }> } }).cloud.rules
    for (const r of ALL_RULES) {
      expect(r.docs, r.id).toMatch(/^https:\/\/(docs\.)?aws\.amazon\.com\//)
      expect(texts[r.id], r.id).toBeDefined()
      for (const k of ['title', 'description', 'remediation'] as const) expect(texts[r.id][k], `${r.id}.${k}`).toMatch(/[\u0600-\u06FF]/)
    }
  })
})

describe('security rules', () => {
  const sg = (ingress: unknown[]) => res('ec2.security_group', 'sg-1', { ingress: ingress as never, egress: [], isDefault: false })
  it('detects world-open ports including ranges and all-protocol rules', () => {
    expect(worldOpenPorts(sg([{ protocol: 'tcp', fromPort: 0, toPort: 65535, cidrs: ['0.0.0.0/0'], ipv6Cidrs: [] }]), [22])).toHaveLength(1)
    expect(worldOpenPorts(sg([{ protocol: '-1', fromPort: null, toPort: null, cidrs: [], ipv6Cidrs: ['::/0'] }]), [3389])).toHaveLength(1)
    expect(worldOpenPorts(sg([{ protocol: 'tcp', fromPort: 443, toPort: 443, cidrs: ['0.0.0.0/0'], ipv6Cidrs: [] }]), [22])).toHaveLength(0)
    expect(worldOpenPorts(sg([{ protocol: 'tcp', fromPort: 22, toPort: 22, cidrs: ['10.0.0.0/8'], ipv6Cidrs: [] }]), [22])).toHaveLength(0)
    expect(worldOpenPorts(sg([{ protocol: 'udp', fromPort: 22, toPort: 22, cidrs: ['0.0.0.0/0'], ipv6Cidrs: [] }]), [22])).toHaveLength(0)
  })

  it('marks rules needing a missing profile as unsupported, and metric rules as insufficient data', () => {
    const out = runRules(input([res('ec2.instance', 'i-1', { state: 'running', instanceType: 't3.large' })], { profiles: ['basic'] }))
    const idle = out.results.find((r) => r.ruleId === 'cost.ec2.idle')!
    expect(idle.status).toBe('insufficient_data')
    const root = out.stats.find((s) => s.ruleId === 'sec.iam.root_mfa')!
    expect(root.counts.unsupported).toBe(1)
  })

  it('does not pass CloudTrail when trails were not collected', () => {
    const out = runRules(input([], { collectedTypes: [] }))
    expect(out.results.find((r) => r.ruleId === 'sec.cloudtrail.enabled')!.status).toBe('insufficient_data')
    const ok = runRules(input([res('cloudtrail.trail', 't', { isLogging: true, multiRegion: true, managementEvents: true })]))
    expect(ok.results.find((r) => r.ruleId === 'sec.cloudtrail.enabled')!.status).toBe('passed')
  })

  it('flags cross-account trust without ExternalId', () => {
    const role = res('iam.role', 'vendor', { crossAccountPrincipals: ['111122223333'], serviceLinked: false, trust: { externalIdRequired: false, conditions: false } }, { region: 'global' })
    expect(runRules(input([role])).results.find((r) => r.ruleId === 'sec.iam.cross_account_no_external_id')!.status).toBe('failed')
  })
})

describe('cost rules and savings', () => {
  it('prices EBS and gp2 to gp3 conversions', () => {
    expect(ebsMonthly({ volumeType: 'gp2', sizeGiB: 100 })).toBe(10)
    expect(gp2ToGp3(100).monthly).toBe(8)
    expect(gp2ToGp3(2000).iops).toBe(6000)
    expect(smallerSize('m5.xlarge')).toBe('m5.large')
    expect(smallerSize('t3.nano')).toBeNull()
    expect(swapFamily('m5.large', GRAVITON)).toBe('m6g.large')
  })

  it('counts one saving per cost component and caps by actual spend', () => {
    const imp = (component: string, cur: number, next: number) => ({ currentMonthlyUsd: cur, proposedMonthlyUsd: next, costComponent: component, methodology: '', priceSource: '', assumptions: [] })
    const uid = `${ACCOUNT}:us-east-1:ec2.instance:i-1`
    const s = aggregateSavings([
      { impact: imp(`${uid}#compute`, 100, 0), category: 'cost', resourceUid: uid },
      { impact: imp(`${uid}#compute`, 100, 50), category: 'cost', resourceUid: uid },
      { impact: imp(`${uid}#compute`, 100, 80), category: 'sustainability', resourceUid: uid },
      { impact: imp('vol#storage', 10, 0), category: 'cost', resourceUid: `${ACCOUNT}:us-east-1:ec2.volume:v` },
    ])
    expect(s.monthlyUsd).toBe(110)
    expect(s.overlapping).toBe(2)
    expect(s.opportunities).toBe(2)
    const capped = aggregateSavings([{ impact: imp('x', 500, 0), category: 'cost', resourceUid: uid }], { ec2: 120 })
    expect(capped.monthlyUsd).toBe(120)
    expect(capped.cappedBySpend).toBe(true)
  })

  it('uses metrics for idle instance detection', () => {
    const i = res('ec2.instance', 'i-1', { state: 'running', instanceType: 'm5.large' })
    const metric = { uid: i.uid, metric: 'CPUUtilization', stat: 'Average', periodSeconds: 3600, start: 0, end: 0, points: 336, average: 0.8, maximum: 2.1, p95: 1.5, trendPerDay: 0 }
    const out = runRules(input([i], { metrics: [metric], metricsCollected: true }))
    const idle = out.results.find((r) => r.ruleId === 'cost.ec2.idle')!
    expect(idle.status).toBe('failed')
    expect(idle.impact!.currentMonthlyUsd).toBe(70.08)
    expect(out.results.find((r) => r.ruleId === 'cost.ec2.oversized')!.status).toBe('not_applicable')
  })
})

describe('scores', () => {
  it('weights each check once by severity and excludes missing data', () => {
    const r = (ruleId: string, status: string, severity: string) => ({ ruleId, ruleVersion: 1, resourceUid: 'u', status, category: 'security', severity, confidence: 'high', evidence: [], impact: null }) as never
    const s = scoreResults([r('a', 'passed', 'critical'), r('b', 'failed', 'low'), r('c', 'insufficient_data', 'critical'), r('d', 'needs_review', 'medium')])
    // total = 10 + 1 + 3 = 14, lost = 1 + 1.5 = 2.5
    expect(s.score).toBe(82)
    expect(s.insufficientData).toBe(1)
    expect(grade(82)).toBe('B')
    expect(scoreResults([]).score).toBeNull()
  })

  it('does not let one check with many resources dominate the score', () => {
    const r = (ruleId: string, status: string, severity: string, i = 0) =>
      ({ ruleId, ruleVersion: 1, resourceUid: `u${i}`, status, category: 'security', severity, confidence: 'high', evidence: [], impact: null }) as never
    const many = Array.from({ length: 1000 }, (_, i) => r('snapshots', 'failed', 'low', i))
    expect(scoreResults([r('root', 'passed', 'critical'), ...many]).score).toBe(91)
    // Half of the resources failing a high check costs half of its weight.
    expect(scoreResults([r('root', 'passed', 'critical'), r('sg', 'failed', 'high', 1), r('sg', 'passed', 'high', 2)]).score).toBe(81)
  })

  it('produces six Well-Architected pillars', () => {
    const out = runRules(input([res('ec2.volume', 'v', { state: 'available', volumeType: 'gp2', sizeGiB: 10, encrypted: false })]))
    const wa = assessWellArchitected(out.results)
    expect(wa.pillars.map((p) => p.pillar)).toEqual(['operational', 'security', 'reliability', 'performance', 'cost', 'sustainability'])
  })
})

describe('analytics', () => {
  it('summarizes metric points', () => {
    const pts = Array.from({ length: 100 }, (_, i) => ({ t: i * 3_600_000, v: i }))
    const s = summarizePoints(pts)
    expect(s.average).toBe(49.5)
    expect(s.maximum).toBe(99)
    expect(s.p95).toBe(94)
    expect(s.trendPerDay).toBeCloseTo(24, 5)
    expect(percentile([], 95)).toBeNull()
  })

  it('detects a cost spike against a 14-day baseline', () => {
    const costs: CostDay[] = []
    for (let d = 1; d <= 20; d++) costs.push({ day: `2026-11-${String(d).padStart(2, '0')}`, service: 'EC2 - Other', region: 'us-east-1', unblended: d === 18 ? 60 : 10 + (d % 2), amortized: 0, currency: 'USD' })
    const a = detectAnomalies(costs)
    expect(a).toHaveLength(1)
    expect(a[0].day).toBe('2026-11-18')
    expect(a[0].topServices[0].service).toBe('EC2 - Other')
    const s = summarizeCosts(costs, '2026-11-20')
    expect(s.monthlySpendByService.ec2).toBeGreaterThan(0)
    expect(s.byService[0].share).toBe(100)
  })
})

describe('drift', () => {
  it('diffs nested configs and classifies paths', () => {
    const d = diffConfig({ config: { instanceType: 't3.micro', ingress: [{ cidrs: ['10.0.0.0/8'] }] } }, { config: { instanceType: 't3.large', ingress: [{ cidrs: ['0.0.0.0/0'] }] } })
    expect(d.map((x) => x.path)).toEqual(['config.ingress.0.cidrs', 'config.instanceType'])
    expect(categorizePath('config.ingress.0.cidrs')).toBe('security')
    expect(categorizePath('config.instanceType')).toBe('cost')
    expect(categorizePath('config.multiAz')).toBe('reliability')
    expect(categorizePath('tags.Owner')).toBe('tags')
    expect(diffConfig({ a: 1 }, { a: 1 })).toEqual([])
  })
})

describe('architecture graph', () => {
  it('places resources in subnets, collapses ASG members and target groups', () => {
    const sub = res('ec2.subnet', 'subnet-1', { vpcId: 'vpc-1', availabilityZone: 'us-east-1a', isPublic: false, cidr: '10.0.1.0/24' })
    const vpc = res('ec2.vpc', 'vpc-1', {})
    const asg = res('autoscaling.group', 'web', { instanceIds: ['i-1', 'i-2'], subnetIds: ['subnet-1'] })
    const i1 = res('ec2.instance', 'i-1', { subnetId: 'subnet-1', state: 'running' })
    const lb = res('elb.load_balancer', 'arn:lb', { subnetIds: ['subnet-1', 'subnet-2'], vpcId: 'vpc-1' })
    const tg = res('elb.target_group', 'arn:tg', {})
    const g = buildCloudGraph(
      [sub, vpc, asg, i1, lb, tg],
      [
        { from: lb.uid, to: tg.uid, kind: 'routes_to', confidence: 'confirmed', evidence: 'a' },
        { from: tg.uid, to: i1.uid, kind: 'targets', confidence: 'confirmed', evidence: 'b' },
      ],
    )
    expect(g.nodes.map((n) => n.type).sort()).toEqual(['autoscaling.group', 'elb.load_balancer'])
    expect(g.edges).toEqual([expect.objectContaining({ from: lb.uid, to: asg.uid, confidence: 'confirmed' })])
    expect(g.nodes.find((n) => n.type === 'autoscaling.group')!.memberCount).toBe(2)
    expect(g.zones.map((z) => z.kind)).toEqual(['region', 'vpc', 'az', 'private-subnet'])
    const g2 = buildCloudGraph([sub, vpc, lb], [])
    expect(compareGraphs(g, g2).removedNodes.map((n) => n.type)).toEqual(['autoscaling.group'])
  })
})

describe('disaster recovery', () => {
  it('lists single-AZ risks and data stores without recovery', () => {
    const dr = assessDr([
      res('rds.instance', 'db', { multiAz: false, availabilityZone: 'us-east-1a', backupRetentionDays: 0, readReplicas: [] }),
      res('ec2.instance', 'i-1', { state: 'running', availabilityZone: 'us-east-1a' }),
      res('s3.bucket', 'b', { versioning: 'Enabled', replicationRules: 1, bucketRegion: 'us-east-1' }, { region: 'global' }),
    ])
    expect(dr.azScenarios[0].availabilityZone).toBe('us-east-1a')
    expect(dr.azScenarios[0].impacted.map((x) => x.reason).sort()).toEqual(['single_az_database', 'standalone_instance'])
    expect(dr.summary.storesWithoutDeletionRecovery).toBe(1)
    expect(dr.regionReadiness).toBe('partial')
  })
})
