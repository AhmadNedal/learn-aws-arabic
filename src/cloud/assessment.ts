/**
 * Disaster recovery scenarios and the Well-Architected pillar assessment.
 * DR results describe what the collected configuration supports; recovery figures cite documented AWS behavior, not measurements.
 */
import { categoryScores, grade, PILLARS, pillarOf, ScoreAccumulator, type CategoryScore } from './engine.ts'
import type { CloudResource } from './model.ts'
import type { RuleResult, WaPillar } from './rules/types.ts'

const str = (r: CloudResource, k: string) => (typeof r.config[k] === 'string' ? (r.config[k] as string) : null)
const bool = (r: CloudResource, k: string) => r.config[k] === true
const arr = (r: CloudResource, k: string) => (Array.isArray(r.config[k]) ? (r.config[k] as string[]) : [])
const num = (r: CloudResource, k: string) => (typeof r.config[k] === 'number' ? (r.config[k] as number) : null)

export interface ImpactedResource {
  uid: string
  type: string
  name: string
  reason: string
}

export interface AzScenario {
  region: string
  availabilityZone: string
  impacted: ImpactedResource[]
}

export type RecoveryBasis = 'multi_az_failover' | 'pitr' | 'automated_backup' | 'versioning' | 'cross_region_copy' | 'aws_backup' | 'none'

export interface DataStoreRecovery {
  uid: string
  type: string
  name: string
  region: string
  accidentalDeletion: RecoveryBasis[]
  regionFailure: RecoveryBasis[]
  deletionProtection: boolean | null
}

export interface DrAssessment {
  azScenarios: AzScenario[]
  dataStores: DataStoreRecovery[]
  regionReadiness: 'none' | 'backup_only' | 'partial' | 'replicated'
  regionsWithWorkloads: string[]
  summary: { singleAzRisks: number; storesWithoutDeletionRecovery: number; storesWithCrossRegionCopy: number; storesTotal: number }
}

export function assessDr(resources: CloudResource[]): DrAssessment {
  const subnets = new Map(resources.filter((r) => r.type === 'ec2.subnet').map((s) => [s.nativeId, s]))
  const azOf = (subnetId: string | null) => (subnetId ? str(subnets.get(subnetId) ?? ({ config: {} } as CloudResource), 'availabilityZone') : null)
  const protectedArns = new Set(resources.filter((r) => r.type === 'backup.protection').flatMap((p) => arr(p, 'resourceArns')))
  const scen = new Map<string, AzScenario>()
  const hit = (region: string, az: string | null, r: CloudResource, reason: string) => {
    if (!az) return
    const key = `${region}|${az}`
    const s = scen.get(key) ?? { region, availabilityZone: az, impacted: [] }
    s.impacted.push({ uid: r.uid, type: r.type, name: r.name ?? r.nativeId, reason })
    scen.set(key, s)
  }

  for (const r of resources) {
    switch (r.type) {
      case 'ec2.instance':
        if (str(r, 'state') === 'running' && !str(r, 'autoScalingGroup')) hit(r.region, str(r, 'availabilityZone'), r, 'standalone_instance')
        break
      case 'autoscaling.group': {
        const zones = arr(r, 'availabilityZones')
        if (zones.length === 1) hit(r.region, zones[0], r, 'single_az_group')
        break
      }
      case 'rds.instance':
        if (!bool(r, 'multiAz') && !str(r, 'clusterId')) hit(r.region, str(r, 'availabilityZone'), r, 'single_az_database')
        break
      case 'ec2.nat_gateway': {
        const vpc = str(r, 'vpcId')
        const others = resources.filter((n) => n.type === 'ec2.nat_gateway' && n.uid !== r.uid && str(n, 'vpcId') === vpc && str(n, 'state') === 'available')
        if (str(r, 'state') === 'available' && !others.length) hit(r.region, azOf(str(r, 'subnetId')), r, 'single_nat_gateway')
        break
      }
      case 'efs.file_system':
        if (bool(r, 'oneZone')) hit(r.region, azOf(arr(r, 'mountTargetSubnets')[0] ?? null), r, 'one_zone_storage')
        break
      case 'elasticache.cluster':
        if (!str(r, 'replicationGroupId')) hit(r.region, str(r, 'availabilityZone'), r, 'single_node_cache')
        break
    }
  }

  const stores: DataStoreRecovery[] = []
  const homeRegions = new Set(resources.filter((r) => r.region !== 'global').map((r) => r.region))
  for (const r of resources) {
    const base = { uid: r.uid, type: r.type, name: r.name ?? r.nativeId, region: r.region }
    if (r.type === 'rds.instance' && !str(r, 'clusterId') && !str(r, 'readReplicaSource')) {
      const del: RecoveryBasis[] = []
      if ((num(r, 'backupRetentionDays') ?? 0) > 0) del.push('pitr')
      if (r.arn && protectedArns.has(r.arn)) del.push('aws_backup')
      const crossRegion = arr(r, 'readReplicas').some((x) => x.startsWith('arn:') && !x.includes(`:${r.region}:`))
      stores.push({ ...base, accidentalDeletion: del.length ? del : ['none'], regionFailure: crossRegion ? ['cross_region_copy'] : ['none'], deletionProtection: bool(r, 'deletionProtection') })
    } else if (r.type === 'rds.cluster') {
      const del: RecoveryBasis[] = (num(r, 'backupRetentionDays') ?? 0) > 0 ? ['pitr'] : ['none']
      stores.push({ ...base, accidentalDeletion: del, regionFailure: bool(r, 'globalCluster') ? ['cross_region_copy'] : ['none'], deletionProtection: bool(r, 'deletionProtection') })
    } else if (r.type === 'dynamodb.table') {
      const del: RecoveryBasis[] = []
      if (bool(r, 'pointInTimeRecovery')) del.push('pitr')
      if (r.arn && protectedArns.has(r.arn)) del.push('aws_backup')
      stores.push({
        ...base,
        accidentalDeletion: del.length ? del : ['none'],
        regionFailure: arr(r, 'globalTableReplicas').some((x) => x !== r.region) ? ['cross_region_copy'] : ['none'],
        deletionProtection: bool(r, 'deletionProtection'),
      })
    } else if (r.type === 's3.bucket') {
      stores.push({
        ...base,
        region: str(r, 'bucketRegion') ?? 'global',
        accidentalDeletion: str(r, 'versioning') === 'Enabled' ? ['versioning'] : ['none'],
        regionFailure: (num(r, 'replicationRules') ?? 0) > 0 ? ['cross_region_copy'] : ['none'],
        deletionProtection: null,
      })
    } else if (r.type === 'efs.file_system') {
      stores.push({ ...base, accidentalDeletion: r.arn && protectedArns.has(r.arn) ? ['aws_backup'] : ['none'], regionFailure: ['none'], deletionProtection: null })
    }
  }
  for (const s of scen.values()) s.impacted = s.impacted.slice(0, 200)
  const withCopy = stores.filter((s) => s.regionFailure.includes('cross_region_copy')).length
  const withBackup = stores.filter((s) => !s.accidentalDeletion.includes('none')).length
  const regionReadiness = !stores.length ? 'none' : withCopy === stores.length ? 'replicated' : withCopy > 0 ? 'partial' : withBackup > 0 ? 'backup_only' : 'none'
  const azScenarios = [...scen.values()].sort((a, b) => b.impacted.length - a.impacted.length)
  return {
    azScenarios,
    dataStores: stores.slice(0, 1000),
    regionReadiness,
    regionsWithWorkloads: [...homeRegions].sort(),
    summary: {
      singleAzRisks: azScenarios.reduce((n, s) => n + s.impacted.length, 0),
      storesWithoutDeletionRecovery: stores.filter((s) => s.accidentalDeletion.includes('none')).length,
      storesWithCrossRegionCopy: withCopy,
      storesTotal: stores.length,
    },
  }
}

/* ------------------------------------------------------------------ Well-Architected */

export interface PillarAssessment {
  pillar: WaPillar
  score: CategoryScore
  grade: ReturnType<typeof grade>
  topRisks: { ruleId: string; failed: number; severity: string }[]
}

export interface WaAssessment {
  pillars: PillarAssessment[]
  overall: number | null
  rulesEvaluated: number
}

/** Incremental Well-Architected assessment: memory grows with the number of rules, not with results. */
export class WaAccumulator {
  private score = new Map<WaPillar, ScoreAccumulator>(PILLARS.map((p) => [p, new ScoreAccumulator()]))
  private risks = new Map<WaPillar, Map<string, { failed: number; severity: string }>>(PILLARS.map((p) => [p, new Map()]))
  private evaluated = new Set<string>()
  add(r: Pick<RuleResult, 'ruleId' | 'status' | 'severity'>) {
    const pillar = pillarOf(r.ruleId)
    this.score.get(pillar)?.add(r)
    if (r.status === 'passed' || r.status === 'failed' || r.status === 'needs_review') this.evaluated.add(r.ruleId)
    if (r.status !== 'failed' && r.status !== 'needs_review') return
    const m = this.risks.get(pillar)
    if (!m) return
    const e = m.get(r.ruleId) ?? { failed: 0, severity: r.severity }
    e.failed++
    m.set(r.ruleId, e)
  }
  result(): WaAssessment {
    const order = { critical: 0, high: 1, medium: 2, low: 3, informational: 4 } as Record<string, number>
    const pillars = PILLARS.map((pillar) => {
      const score = this.score.get(pillar)!.result()
      const topRisks = [...this.risks.get(pillar)!.entries()]
        .map(([ruleId, v]) => ({ ruleId, ...v }))
        .sort((a, b) => order[a.severity] - order[b.severity] || b.failed - a.failed)
        .slice(0, 5)
      return { pillar, score, grade: grade(score.score), topRisks }
    })
    const scored = pillars.filter((p) => p.score.score !== null)
    return { pillars, overall: scored.length ? Math.round(scored.reduce((a, p) => a + p.score.score!, 0) / scored.length) : null, rulesEvaluated: this.evaluated.size }
  }
}

export function assessWellArchitected(results: Pick<RuleResult, 'ruleId' | 'status' | 'severity'>[]): WaAssessment {
  const acc = new WaAccumulator()
  for (const r of results) acc.add(r)
  return acc.result()
}

export { categoryScores }
