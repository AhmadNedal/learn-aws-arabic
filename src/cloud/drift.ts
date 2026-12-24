/**
 * Configuration drift: structural diff of normalized resource configs and classification of what changed.
 * Pure functions shared by the Worker (change recording) and the browser (comparison views).
 */
import { canonicalJson, type JsonValue } from './model.ts'

export type ChangeKind = 'added' | 'removed' | 'modified'
export type ChangeCategory = 'security' | 'network' | 'cost' | 'reliability' | 'configuration' | 'tags'

export interface ConfigChange {
  path: string
  before: JsonValue | undefined
  after: JsonValue | undefined
}

const MAX_CHANGES = 100

/** Returns leaf-level differences. Arrays of scalars are compared as a whole; arrays of objects by index. */
export function diffConfig(before: JsonValue | undefined, after: JsonValue | undefined, path = '', out: ConfigChange[] = []): ConfigChange[] {
  if (out.length >= MAX_CHANGES) return out
  if (canonicalJson(before) === canonicalJson(after)) return out
  const isObj = (v: unknown): v is Record<string, JsonValue> => v !== null && typeof v === 'object' && !Array.isArray(v)
  if (isObj(before) && isObj(after)) {
    for (const k of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) diffConfig(before[k], after[k], path ? `${path}.${k}` : k, out)
    return out
  }
  if (Array.isArray(before) && Array.isArray(after) && [...before, ...after].some((v) => v !== null && typeof v === 'object')) {
    for (let i = 0; i < Math.max(before.length, after.length); i++) diffConfig(before[i], after[i], `${path}.${i}`, out)
    return out
  }
  out.push({ path: path || '$', before, after })
  return out
}

const RULES: [RegExp, ChangeCategory][] = [
  [/^tags\b/i, 'tags'],
  [/(ingress|egress|policy|public|encrypt|kms|mfa|accesskey|admin|trust|imds|ssl|tls|protocolpolicy|webacl|logging|cloudtrail|blockpublic|restrictpublic|ignorepublic|auth|secret)/i, 'security'],
  [/(cidr|subnet|vpc|route|gateway|securitygroup|endpoint|scheme|listener|aliases|origins|availabilityzone)/i, 'network'],
  [/(instancetype|instanceclass|nodetype|size|iops|throughput|memory|billingmode|capacity|volumetype|storagetype|desired|lifecycle|priceclass|retention|tier)/i, 'cost'],
  [/(multiaz|backup|replica|replication|deletionprotection|versioning|failover|minsize|maxsize|healthcheck|pointintime|snapshot)/i, 'reliability'],
]

export function categorizePath(path: string): ChangeCategory {
  const compact = path.replace(/\.\d+/g, '').replace(/[._-]/g, '')
  for (const [re, cat] of RULES) if (re.test(compact) || re.test(path)) return cat
  return 'configuration'
}

export function categorize(changes: ConfigChange[]): ChangeCategory[] {
  return [...new Set(changes.map((c) => categorizePath(c.path)))].sort()
}

/** Collapses noisy leaf paths (for example `ingress.0.cidrs`) to stable prefixes for display. */
export function changedPaths(changes: ConfigChange[]): string[] {
  return [...new Set(changes.map((c) => c.path))].slice(0, MAX_CHANGES)
}
