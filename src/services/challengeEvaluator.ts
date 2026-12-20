import type { ArchitectureGraph, Challenge, ChallengeCheck, ServiceNode, ZoneNodeData } from '@/types'
import { serviceNodes } from '@/utils/graph'

export interface CheckResult {
  check: ChallengeCheck
  passed: boolean
}

export interface ChallengeEvaluation {
  score: number
  passed: boolean
  results: CheckResult[]
}

const PASS_MARK = 70
const PUBLIC_ENTRY = new Set(['users', 'internet', 'route53', 'cloudfront', 'apigateway', 'elb'])

function evaluateRule(rule: NonNullable<ChallengeCheck['rule']>, g: ArchitectureGraph, svc: ServiceNode[]): boolean {
  const of = (id: string) => svc.filter((n) => n.data.serviceId === id)
  const has = (id: string) => of(id).length > 0
  const cfg = (n: ServiceNode, k: string) => n.data.config?.[k]
  const zones = g.nodes.filter((n) => n.type === 'zone').map((n) => (n.data as ZoneNodeData).kind)
  const dbs = svc.filter((n) => ['rds', 'aurora', 'documentdb', 'neptune'].includes(n.data.serviceId))

  switch (rule) {
    case 'scalable-compute':
      return (
        ['ecs', 'eks', 'fargate', 'lambda'].some(has) ||
        of('ec2').some((n) => cfg(n, 'autoScaling') === true || Number(cfg(n, 'count') ?? 1) >= 2) ||
        of('ec2').length >= 2 ||
        of('beanstalk').some((n) => cfg(n, 'envType') === 'lb')
      )
    case 'multi-az-compute':
      return (
        of('ec2').length >= 2 ||
        of('ec2').some((n) => cfg(n, 'multiAz') === true && (Number(cfg(n, 'count') ?? 1) >= 2 || cfg(n, 'autoScaling') === true)) ||
        [...of('ecs'), ...of('eks')].some((n) => cfg(n, 'multiAz') === true) ||
        has('lambda') ||
        has('fargate')
      )
    case 'multi-az-db':
      return [...of('rds'), ...of('aurora')].some((n) => cfg(n, 'multiAz') === true) || has('dynamodb')
    case 'db-private': {
      const all = [...dbs, ...of('elasticache')]
      if (all.length === 0 && !has('dynamodb')) return false
      if (all.some((n) => cfg(n, 'publiclyAccessible') === true)) return false
      return !g.edges.some((e) => {
        const s = svc.find((n) => n.id === e.source)
        const t = svc.find((n) => n.id === e.target)
        return s && t && PUBLIC_ENTRY.has(s.data.serviceId) && all.some((d) => d.id === t.id)
      })
    }
    case 'db-encrypted':
      return dbs.length > 0 && dbs.every((n) => cfg(n, 'encryption') !== false)
    case 'has-vpc':
      return zones.includes('vpc') || has('vpc')
    case 'private-subnet':
      return zones.includes('private-subnet')
    case 'dlq':
      return [...of('sqs'), ...of('lambda'), ...of('eventbridge')].some((n) => cfg(n, 'dlq') === true)
    case 'auth':
      return has('cognito') || of('apigateway').some((n) => cfg(n, 'auth') !== 'none')
  }
}

function evaluateCheck(check: ChallengeCheck, g: ArchitectureGraph, svc: ServiceNode[]): boolean {
  const ids = new Set(svc.map((n) => n.data.serviceId))
  if (check.anyOf && !check.anyOf.some((id) => ids.has(id))) return false
  if (check.noneOf && check.noneOf.some((id) => ids.has(id))) return false
  if (check.minCount && svc.filter((n) => check.minCount!.serviceIds.includes(n.data.serviceId)).length < check.minCount.count) return false
  if (check.config && !svc.some((n) => check.config!.serviceIds.includes(n.data.serviceId) && n.data.config?.[check.config!.key] === check.config!.value)) return false
  if (check.connected) {
    const [a, b] = check.connected
    const ok = g.edges.some((e) => {
      const s = svc.find((n) => n.id === e.source)?.data.serviceId
      const t = svc.find((n) => n.id === e.target)?.data.serviceId
      return Boolean(s && t && ((a.includes(s) && b.includes(t)) || (a.includes(t) && b.includes(s))))
    })
    if (!ok) return false
  }
  if (check.rule && !evaluateRule(check.rule, g, svc)) return false
  return true
}

export function evaluateChallenge(challenge: Challenge, g: ArchitectureGraph): ChallengeEvaluation {
  const svc = serviceNodes(g)
  const results = challenge.checks.map((check) => ({ check, passed: svc.length > 0 && evaluateCheck(check, g, svc) }))
  const total = challenge.checks.reduce((s, c) => s + c.weight, 0)
  const got = results.filter((r) => r.passed).reduce((s, r) => s + r.check.weight, 0)
  const score = total ? Math.round((got / total) * 100) : 0
  return { score, passed: score >= PASS_MARK, results }
}
