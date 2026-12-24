/**
 * Architecture discovery: turns normalized inventory and relationships into a neutral graph
 * (nodes, containment zones, confirmed or inferred edges). The browser converts it to the builder format.
 */
import type { CloudRelationship, CloudResource, RelationshipConfidence, RelationshipKind } from './model.ts'

/** Builder service id for each visible resource type. Types not listed are configuration-only and not drawn. */
export const SERVICE_OF_TYPE: Record<string, string> = {
  'ec2.instance': 'ec2',
  'ec2.nat_gateway': 'natgateway',
  'ec2.internet_gateway': 'internet',
  'ec2.vpc_endpoint': 'vpc',
  'autoscaling.group': 'ec2',
  'lambda.function': 'lambda',
  'ecs.cluster': 'ecs',
  'ecs.service': 'fargate',
  'eks.cluster': 'eks',
  'efs.file_system': 'efs',
  'rds.instance': 'rds',
  'rds.cluster': 'aurora',
  'dynamodb.table': 'dynamodb',
  'elasticache.replication_group': 'elasticache',
  'elasticache.cluster': 'elasticache',
  'elb.load_balancer': 'elb',
  'apigateway.rest_api': 'apigateway',
  'apigateway.http_api': 'apigateway',
  'sqs.queue': 'sqs',
  'sns.topic': 'sns',
  'eventbridge.rule': 'eventbridge',
  'sfn.state_machine': 'stepfunctions',
  'kms.key': 'kms',
  'cloudtrail.trail': 'cloudtrail',
  's3.bucket': 's3',
  'cloudfront.distribution': 'cloudfront',
  'route53.hosted_zone': 'route53',
  'ec2.volume': 'ebs',
  'backup.vault': 'backup',
}

/** Hidden types whose edges are collapsed so the drawn graph stays connected (for example load balancer -> target group -> instance). */
const PASS_THROUGH = new Set(['elb.target_group'])
const FLOW_KINDS = new Set<RelationshipKind>(['routes_to', 'targets', 'triggers', 'publishes_to', 'reads_from', 'replicates_to', 'logs_to'])

export interface GraphNode {
  id: string
  type: string
  serviceId: string
  label: string
  region: string
  vpcId: string | null
  subnetId: string | null
  availabilityZone: string | null
  publicSubnet: boolean
  /** Set when the node stands for an Auto Scaling group member list collapsed into one node. */
  memberCount?: number
}

export interface GraphEdge {
  from: string
  to: string
  kind: RelationshipKind
  confidence: RelationshipConfidence
  evidence: string
}

export interface GraphZone {
  id: string
  kind: 'region' | 'vpc' | 'az' | 'public-subnet' | 'private-subnet'
  label: string
  parent: string | null
}

export interface CloudGraph {
  nodes: GraphNode[]
  edges: GraphEdge[]
  zones: GraphZone[]
  truncated: boolean
}

export interface GraphOptions {
  regions?: string[]
  vpcId?: string
  query?: string
  services?: string[]
  includeVolumes?: boolean
  maxNodes?: number
}

const str = (r: CloudResource, k: string) => (typeof r.config[k] === 'string' ? (r.config[k] as string) : null)
const arr = (r: CloudResource, k: string) => (Array.isArray(r.config[k]) ? (r.config[k] as string[]) : [])

export function buildCloudGraph(resources: CloudResource[], relationships: CloudRelationship[], opts: GraphOptions = {}): CloudGraph {
  const max = opts.maxNodes ?? 400
  const subnets = new Map(resources.filter((r) => r.type === 'ec2.subnet').map((s) => [s.nativeId, s]))
  const vpcs = new Map(resources.filter((r) => r.type === 'ec2.vpc').map((v) => [v.nativeId, v]))

  // Instances managed by an Auto Scaling group are drawn once, as the group.
  const asgMembers = new Set<string>()
  for (const g of resources.filter((r) => r.type === 'autoscaling.group')) for (const i of arr(g, 'instanceIds')) asgMembers.add(i)

  const q = opts.query?.trim().toLowerCase()
  const visible = resources.filter((r) => {
    if (!SERVICE_OF_TYPE[r.type]) return false
    if (r.type === 'ec2.volume' && !opts.includeVolumes) return false
    if (r.type === 'ec2.instance' && asgMembers.has(r.nativeId)) return false
    if (r.type === 'ec2.instance' && str(r, 'state') === 'terminated') return false
    if (opts.regions?.length && r.region !== 'global' && !opts.regions.includes(r.region)) return false
    if (opts.services?.length && !opts.services.includes(SERVICE_OF_TYPE[r.type])) return false
    if (opts.vpcId && placement(r, subnets).vpcId !== opts.vpcId) return false
    if (q && !`${r.name ?? ''} ${r.nativeId} ${r.type}`.toLowerCase().includes(q)) return false
    return true
  })
  const truncated = visible.length > max
  const shown = visible.slice(0, max)
  const ids = new Set(shown.map((r) => r.uid))

  const nodes: GraphNode[] = shown.map((r) => {
    const p = placement(r, subnets)
    return {
      id: r.uid,
      type: r.type,
      serviceId: SERVICE_OF_TYPE[r.type],
      label: (r.name ?? r.nativeId).slice(0, 60),
      region: r.region,
      ...p,
      ...(r.type === 'autoscaling.group' ? { memberCount: arr(r, 'instanceIds').length } : {}),
    }
  })

  // Map members to their group so edges to instances land on the group node.
  const instanceToGroup = new Map<string, string>()
  for (const g of resources.filter((r) => r.type === 'autoscaling.group')) for (const i of arr(g, 'instanceIds')) instanceToGroup.set(`${g.accountId}:${g.region}:ec2.instance:${i}`, g.uid)
  const resolve = (uid: string) => instanceToGroup.get(uid) ?? uid

  const edges = new Map<string, GraphEdge>()
  const add = (e: GraphEdge) => {
    const from = resolve(e.from)
    const to = resolve(e.to)
    if (from === to || !ids.has(from) || !ids.has(to)) return
    const key = `${from}|${to}|${e.kind}`
    const prev = edges.get(key)
    if (!prev || (prev.confidence === 'inferred' && e.confidence === 'confirmed')) edges.set(key, { ...e, from, to })
  }
  for (const e of relationships) if (FLOW_KINDS.has(e.kind)) add(e)
  // Collapse pass-through nodes: A -> T -> B becomes A -> B with the weaker confidence.
  for (const t of resources.filter((r) => PASS_THROUGH.has(r.type))) {
    const ins = relationships.filter((e) => e.to === t.uid && FLOW_KINDS.has(e.kind))
    const outs = relationships.filter((e) => e.from === t.uid && FLOW_KINDS.has(e.kind))
    for (const a of ins)
      for (const b of outs)
        add({ from: a.from, to: b.to, kind: 'routes_to', confidence: a.confidence === 'confirmed' && b.confidence === 'confirmed' ? 'confirmed' : 'inferred', evidence: `${a.evidence} + ${b.evidence}` })
  }

  const zones: GraphZone[] = []
  const regionSet = new Set(nodes.filter((n) => n.region !== 'global').map((n) => n.region))
  for (const region of [...regionSet].sort()) zones.push({ id: `region:${region}`, kind: 'region', label: region, parent: null })
  const vpcIds = new Set(nodes.map((n) => n.vpcId).filter(Boolean) as string[])
  for (const id of [...vpcIds].sort()) {
    const v = vpcs.get(id)
    const region = v?.region ?? nodes.find((n) => n.vpcId === id)!.region
    zones.push({ id: `vpc:${id}`, kind: 'vpc', label: v?.name ? `${v.name} (${id})` : id, parent: `region:${region}` })
  }
  const subnetIds = new Set(nodes.map((n) => n.subnetId).filter(Boolean) as string[])
  const azs = new Set<string>()
  for (const id of subnetIds) {
    const s = subnets.get(id)
    if (!s) continue
    const az = str(s, 'availabilityZone') ?? 'unknown'
    const vpcId = str(s, 'vpcId')!
    const azId = `az:${vpcId}:${az}`
    if (!azs.has(azId)) {
      azs.add(azId)
      zones.push({ id: azId, kind: 'az', label: az, parent: `vpc:${vpcId}` })
    }
  }
  for (const id of [...subnetIds].sort()) {
    const s = subnets.get(id)
    if (!s) continue
    const pub = s.config.isPublic === true
    zones.push({
      id: `subnet:${id}`,
      kind: pub ? 'public-subnet' : 'private-subnet',
      label: s.name ? `${s.name} (${str(s, 'cidr') ?? id})` : (str(s, 'cidr') ?? id),
      parent: `az:${str(s, 'vpcId')}:${str(s, 'availabilityZone') ?? 'unknown'}`,
    })
  }
  return { nodes, edges: [...edges.values()], zones, truncated }
}

/** Where a resource sits in the network. Multi-subnet resources sit at the VPC level. */
export function placement(r: CloudResource, subnets: Map<string, CloudResource>): Pick<GraphNode, 'vpcId' | 'subnetId' | 'availabilityZone' | 'publicSubnet'> {
  const single = str(r, 'subnetId')
  const many = arr(r, 'subnetIds').length ? arr(r, 'subnetIds') : arr(r, 'mountTargetSubnets')
  const sid = single ?? (many.length === 1 ? many[0] : null)
  const s = sid ? subnets.get(sid) : undefined
  const vpcId =
    str(r, 'vpcId') ??
    (s ? str(s, 'vpcId') : null) ??
    (many.length ? (subnets.get(many[0]) ? str(subnets.get(many[0])!, 'vpcId') : null) : null) ??
    (r.type === 'ec2.internet_gateway' ? (arr(r, 'vpcIds')[0] ?? null) : null)
  return { vpcId, subnetId: s ? sid : null, availabilityZone: s ? str(s, 'availabilityZone') : null, publicSubnet: s ? s.config.isPublic === true : false }
}

/* ------------------------------------------------------------------ snapshot comparison */

export interface GraphDiff {
  addedNodes: GraphNode[]
  removedNodes: GraphNode[]
  addedEdges: GraphEdge[]
  removedEdges: GraphEdge[]
}

export function compareGraphs(before: CloudGraph, after: CloudGraph): GraphDiff {
  const bn = new Map(before.nodes.map((n) => [n.id, n]))
  const an = new Map(after.nodes.map((n) => [n.id, n]))
  const key = (e: GraphEdge) => `${e.from}|${e.to}|${e.kind}`
  const be = new Map(before.edges.map((e) => [key(e), e]))
  const ae = new Map(after.edges.map((e) => [key(e), e]))
  return {
    addedNodes: [...an.values()].filter((n) => !bn.has(n.id)),
    removedNodes: [...bn.values()].filter((n) => !an.has(n.id)),
    addedEdges: [...ae.values()].filter((e) => !be.has(key(e))),
    removedEdges: [...be.values()].filter((e) => !ae.has(key(e))),
  }
}
