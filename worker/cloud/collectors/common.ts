/**
 * Collector framework: shared types and normalization helpers.
 * A collector calls read-only AWS APIs for one service in one region (or globally) and returns normalized resources.
 * Collectors never store raw responses; they copy whitelisted fields into `config`.
 */
import type { CloudRelationship, CloudResource, JsonObject, JsonValue, PermissionProfile, RelationshipKind } from '../../../src/cloud/model.ts'
import { resourceUid } from '../../../src/cloud/model.ts'
import { failedOperation } from '../core.ts'

export interface AwsCredentials {
  accessKeyId: string
  secretAccessKey: string
  /** Absent only for the platform principal's long-lived key. */
  sessionToken?: string
  expiration?: Date
}

// AWS SDK client constructors accept a config object; this loose signature lets collectors use any client.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ClientCtor<C> = new (config: any) => C

export interface CollectorContext {
  accountId: string
  /** Region of this run; global collectors receive the home region. */
  region: string
  client<C>(ctor: ClientCtor<C>, region?: string): C
}

export interface CollectorOutput {
  resources: CloudResource[]
  relationships: CloudRelationship[]
  /** True when some sub-calls failed or a safety cap was reached; the stage is recorded as partial. */
  partial: boolean
  warnings: string[]
  /** First API call that failed inside a partial stage, for example CloudTrail.GetEventSelectors. */
  failedOperation?: string | null
}

export interface Collector {
  id: string
  service: string
  scope: 'regional' | 'global'
  /**
   * Region a global collector calls. 'home' (default) is us-east-1, where truly global services (IAM, S3 listing,
   * Route 53, CloudFront) answer. 'scan' is the first region of the scan, for account-wide views served by a regional API
   * (CloudTrail), so accounts that may only use some regions (an organization's region-deny SCP) still answer.
   */
  globalRegion?: 'home' | 'scan'
  profile: PermissionProfile
  /** IAM actions the collector calls. Used to generate the CloudFormation template and checked by tests. */
  actions: string[]
  resourceTypes: string[]
  run(ctx: CollectorContext): Promise<CollectorOutput>
}

export const MAX_PAGES = 100
export const MAX_ITEMS_PER_COLLECTOR = 5000

/** Iterates token-based pagination with a hard page cap. Returns whether the cap was hit. */
export async function collectPages<T>(fetchPage: (token: string | undefined) => Promise<{ items: T[] | undefined; next: string | undefined }>, maxPages = MAX_PAGES): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = []
  let token: string | undefined
  for (let page = 0; page < maxPages; page++) {
    const r = await fetchPage(token)
    if (r.items) items.push(...r.items)
    token = r.next
    if (!token || items.length >= MAX_ITEMS_PER_COLLECTOR) return { items, truncated: Boolean(token) }
  }
  return { items, truncated: true }
}

/**
 * Streaming form of collectPages: each page is handed to `onPage` and nothing is kept, so only one page of SDK response
 * objects is alive at a time. Normalized output still accumulates in the collector. Same caps as collectPages.
 */
export async function forEachPage<T>(
  fetchPage: (token: string | undefined) => Promise<{ items: T[] | undefined; next: string | undefined }>,
  onPage: (items: T[]) => void,
  maxPages = MAX_PAGES,
): Promise<{ count: number; truncated: boolean }> {
  let count = 0
  let token: string | undefined
  for (let page = 0; page < maxPages; page++) {
    const r = await fetchPage(token)
    if (r.items) {
      onPage(r.items)
      count += r.items.length
    }
    token = r.next
    if (!token || count >= MAX_ITEMS_PER_COLLECTOR) return { count, truncated: Boolean(token) }
  }
  return { count, truncated: true }
}

/* ------------------------------------------------------------------ sanitizing untrusted strings */

// Line and paragraph separators are included: some YAML parsers treat them as line breaks (a tag could inject lines).
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g

export function clean(v: unknown, max = 256): string | null {
  if (v === undefined || v === null) return null
  return String(v).replace(CONTROL, '').slice(0, max)
}

export function tagsFromList(list: { Key?: string; Value?: string }[] | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const t of list ?? []) {
    const k = clean(t.Key, 128)
    if (k) out[k] = clean(t.Value, 256) ?? ''
    if (Object.keys(out).length >= 50) break
  }
  return out
}

export function tagsFromMap(map: Record<string, string> | undefined): Record<string, string> {
  return tagsFromList(Object.entries(map ?? {}).map(([Key, Value]) => ({ Key, Value })))
}

export const nameTag = (tags: Record<string, string>) => tags.Name ?? tags.name ?? null

export function iso(d: Date | string | undefined | null): string | null {
  if (!d) return null
  const date = d instanceof Date ? d : new Date(d)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Removes undefined values so configs hash consistently. */
export function compact(obj: Record<string, JsonValue | undefined>): JsonObject {
  const out: JsonObject = {}
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v
  return out
}

export function makeResource(
  ctx: CollectorContext,
  p: { region?: string; type: string; nativeId: string; arn?: string | null; name?: string | null; tags?: Record<string, string>; config: Record<string, JsonValue | undefined>; sourceApi: string },
): CloudResource {
  const region = p.region ?? ctx.region
  return {
    uid: resourceUid(ctx.accountId, region, p.type, p.nativeId),
    accountId: ctx.accountId,
    region,
    service: p.type.split('.')[0],
    type: p.type,
    nativeId: p.nativeId,
    arn: p.arn ?? null,
    name: clean(p.name ?? null),
    tags: p.tags ?? {},
    config: compact(p.config),
    sourceApi: p.sourceApi,
  }
}

export function rel(from: string, to: string, kind: RelationshipKind, evidence: string, confidence: 'confirmed' | 'inferred' = 'confirmed'): CloudRelationship {
  return { from, to, kind, confidence, evidence }
}

/** Builds the uid of a resource referenced by ARN, for the services Sahaba collects. Returns null when unknown. */
export function uidFromArn(arn: string | undefined | null): string | null {
  if (!arn) return null
  const m = /^arn:aws:([a-z0-9-]+):([a-z0-9-]*):(\d{12}|):(.+)$/.exec(arn)
  if (!m) return null
  const [, service, region, account, rest] = m
  const r = region || 'global'
  switch (service) {
    case 'sqs':
      return resourceUid(account, r, 'sqs.queue', rest)
    case 'sns':
      return resourceUid(account, r, 'sns.topic', arn)
    case 'lambda': {
      const fm = /^function:([^:]+)/.exec(rest)
      return fm ? resourceUid(account, r, 'lambda.function', fm[1]) : null
    }
    case 'dynamodb': {
      const tm = /^table\/([^/]+)/.exec(rest)
      return tm ? resourceUid(account, r, 'dynamodb.table', tm[1]) : null
    }
    case 'elasticloadbalancing':
      if (rest.startsWith('loadbalancer/')) return resourceUid(account, r, 'elb.load_balancer', arn)
      if (rest.startsWith('targetgroup/')) return resourceUid(account, r, 'elb.target_group', arn)
      return null
    case 's3':
      return rest.includes('/') ? null : resourceUid(account || '', 'global', 's3.bucket', rest)
    case 'kms': {
      const km = /^key\/(.+)$/.exec(rest)
      return km ? resourceUid(account, r, 'kms.key', km[1]) : null
    }
    case 'states':
      return rest.startsWith('stateMachine:') ? resourceUid(account, r, 'sfn.state_machine', arn) : null
    case 'events':
      return rest.startsWith('rule/') ? resourceUid(account, r, 'eventbridge.rule', arn) : rest.startsWith('event-bus/') ? resourceUid(account, r, 'eventbridge.bus', arn) : null
    case 'iam': {
      const im = /^role\/(?:.*\/)?([^/]+)$/.exec(rest)
      return im ? resourceUid(account, 'global', 'iam.role', im[1]) : null
    }
    case 'ecs':
      if (rest.startsWith('cluster/')) return resourceUid(account, r, 'ecs.cluster', arn)
      if (rest.startsWith('service/')) return resourceUid(account, r, 'ecs.service', arn)
      return null
    case 'rds': {
      const dm = /^(db|cluster):(.+)$/.exec(rest)
      if (!dm) return null
      return resourceUid(account, r, dm[1] === 'db' ? 'rds.instance' : 'rds.cluster', dm[2])
    }
    case 'ec2': {
      const em = /^(instance|volume|vpc|subnet|security-group|natgateway)\/(.+)$/.exec(rest)
      if (!em) return null
      const type = { instance: 'ec2.instance', volume: 'ec2.volume', vpc: 'ec2.vpc', subnet: 'ec2.subnet', 'security-group': 'ec2.security_group', natgateway: 'ec2.nat_gateway' }[em[1]]!
      return resourceUid(account, r, type, em[2])
    }
    case 'elasticfilesystem': {
      const fm = /^file-system\/(.+)$/.exec(rest)
      return fm ? resourceUid(account, r, 'efs.file_system', fm[1]) : null
    }
    case 'acm':
      return resourceUid(account, r, 'acm.certificate', arn)
    default:
      return null
  }
}

/** Summarizes an IAM policy document (identity, resource or trust policy) without keeping unrelated detail. */
export interface PolicySummary {
  statements: number
  allowsAll: boolean
  wildcardActions: string[]
  publicPrincipal: boolean
  principalAccounts: string[]
  principalServices: string[]
  federated: string[]
  externalIdRequired: boolean
  conditions: boolean
}

export function parsePolicy(doc: string | undefined | null): unknown {
  if (!doc) return null
  try {
    return JSON.parse(doc.startsWith('%7B') || doc.startsWith('%7b') ? decodeURIComponent(doc) : doc)
  } catch {
    try {
      return JSON.parse(decodeURIComponent(doc))
    } catch {
      return null
    }
  }
}

const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v])

export function summarizePolicy(raw: unknown): PolicySummary {
  const s: PolicySummary = { statements: 0, allowsAll: false, wildcardActions: [], publicPrincipal: false, principalAccounts: [], principalServices: [], federated: [], externalIdRequired: false, conditions: false }
  const doc = raw as { Statement?: unknown } | null
  for (const st of asArray(doc?.Statement as Record<string, unknown> | Record<string, unknown>[])) {
    if (!st || typeof st !== 'object') continue
    s.statements++
    if (st.Effect !== 'Allow') continue
    const actions = asArray(st.Action as string | string[]).map(String)
    const resources = asArray(st.Resource as string | string[]).map(String)
    const hasCondition = Boolean(st.Condition && Object.keys(st.Condition as object).length)
    if (hasCondition) s.conditions = true
    if (actions.includes('*') && (resources.includes('*') || resources.length === 0) && !hasCondition) s.allowsAll = true
    for (const a of actions) if (a.endsWith(':*') || a === '*') s.wildcardActions.push(a)
    const p = st.Principal as string | Record<string, string | string[]> | undefined
    if (p === '*') s.publicPrincipal = !hasCondition || s.publicPrincipal
    else if (p && typeof p === 'object') {
      for (const a of asArray(p.AWS)) {
        if (a === '*') s.publicPrincipal = !hasCondition || s.publicPrincipal
        const acct = /^(\d{12})$|^arn:aws:iam::(\d{12}):/.exec(String(a))
        if (acct) s.principalAccounts.push(acct[1] ?? acct[2])
      }
      s.principalServices.push(...asArray(p.Service).map(String))
      s.federated.push(...asArray(p.Federated).map(String))
    }
    const cond = JSON.stringify(st.Condition ?? {})
    if (/sts:ExternalId/i.test(cond)) s.externalIdRequired = true
  }
  s.wildcardActions = [...new Set(s.wildcardActions)].slice(0, 30)
  s.principalAccounts = [...new Set(s.principalAccounts)]
  s.principalServices = [...new Set(s.principalServices)].slice(0, 20)
  s.federated = [...new Set(s.federated)].slice(0, 10)
  return s
}

export const policyJson = (s: PolicySummary): JsonObject => ({ ...s })

/** Takes at most `max` items and marks the output partial when anything was dropped, so caps are never silent. */
export function capped<T>(items: T[], max: number, out: CollectorOutput, label: string): T[] {
  if (items.length <= max) return items
  out.partial = true
  if (out.warnings.length < 20) out.warnings.push(`${label}:cap_${max}`)
  return items.slice(0, max)
}

export function emptyOutput(): CollectorOutput {
  return { resources: [], relationships: [], partial: false, warnings: [] }
}

/** Runs per-item sub-calls with bounded concurrency; failed items mark the output partial instead of failing the collector. */
export async function forEachLimited<T>(items: T[], limit: number, fn: (item: T) => Promise<void>, out: CollectorOutput, label: string) {
  let i = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++]
      try {
        await fn(item)
      } catch (err) {
        out.partial = true
        // The platform's subrequest limit surfaces as a plain Error; name it so the stage can explain it.
        const name = /subrequest/i.test(String((err as { message?: string })?.message ?? '')) ? 'SubrequestLimit' : ((err as { name?: string })?.name ?? 'Error')
        if (out.warnings.length < 20) out.warnings.push(`${label}:${name}`)
        if (!out.failedOperation) out.failedOperation = failedOperation(err)
      }
    }
  })
  await Promise.all(workers)
}
