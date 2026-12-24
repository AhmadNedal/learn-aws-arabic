/**
 * Sensitive AWS metadata handling.
 *
 * Defense in depth, from the outside in:
 *   1. IAM: APIs that return application secrets (Lambda environment variables, ECS task definition environment,
 *      Step Functions definitions) are only granted by the opt-in `workload` profile and explicitly denied otherwise.
 *   2. Response scrubbing: every AWS client used by Sahaba passes each parsed response through `scrubResponse`
 *      before any collector code can read it, keeping only counts where they are useful.
 *   3. Persistence guard: `stripForbiddenKeys` runs on every normalized config before it is written to D1.
 *   4. Logging: only error names are logged; the logger redacts secret-looking keys.
 */

/** Keys whose values may hold application secrets or personal data, in AWS SDK response shapes. */
export const DROP_KEYS: ReadonlySet<string> = new Set([
  // Lambda: Environment.Variables; ECS container definitions
  'Environment',
  'environment',
  'environmentFiles',
  'secrets',
  'repositoryCredentials',
  // API Gateway stage variables (REST and HTTP APIs)
  'variables',
  'StageVariables',
  // CloudFront origin custom headers are commonly used as shared secrets
  'CustomHeaders',
  // EventBridge targets: literal payloads and HTTP header / query parameter values
  'Input',
  'InputTransformer',
  'HttpParameters',
  // EC2 launch data
  'UserData',
  // Step Functions definitions can embed literal parameters
  'definition',
])

const ARN_IN_TEXT = /arn:aws:[a-z0-9-]+:[a-z0-9-]*:\d{12}:[A-Za-z0-9_:/.-]+/g

/**
 * Removes sensitive values from a parsed AWS response in place and returns it.
 * Counts are kept under new keys (`EnvironmentVariableCount`, `environmentCount`, `secretsCount`, `CustomHeaderCount`)
 * and Step Functions definitions are reduced to the resource ARNs they reference (`DefinitionResourceArns`).
 */
export function scrubResponse<T>(value: T, depth = 0): T {
  if (depth > 20 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    for (const v of value) scrubResponse(v, depth + 1)
    return value
  }
  const o = value as Record<string, unknown>
  for (const key of Object.keys(o)) {
    if (!DROP_KEYS.has(key)) {
      scrubResponse(o[key], depth + 1)
      continue
    }
    const v = o[key]
    if (key === 'Environment' && v && typeof v === 'object') o.EnvironmentVariableCount = Object.keys((v as { Variables?: object }).Variables ?? {}).length
    else if (key === 'environment' && Array.isArray(v)) o.environmentCount = v.length
    else if (key === 'secrets' && Array.isArray(v)) o.secretsCount = v.length
    else if (key === 'CustomHeaders' && v && typeof v === 'object') o.CustomHeaderCount = Number((v as { Quantity?: number }).Quantity ?? 0)
    else if (key === 'definition' && typeof v === 'string') o.DefinitionResourceArns = [...new Set(v.match(ARN_IN_TEXT) ?? [])].slice(0, 50)
    delete o[key]
  }
  // SNS subscriptions: only SQS and Lambda endpoints (ARNs) are needed; e-mail, SMS and HTTP endpoints are personal or secret.
  if (typeof o.Protocol === 'string' && typeof o.Endpoint === 'string' && o.Protocol !== 'sqs' && o.Protocol !== 'lambda') delete o.Endpoint
  return value
}

/** Key names that must never appear in a stored resource config. Compared case-insensitively. */
const FORBIDDEN = new Set([
  'environment',
  'environmentvariables',
  'variables',
  'stagevariables',
  'secrets',
  'customheaders',
  'userdata',
  'definition',
  'password',
  'secretaccesskey',
  'sessiontoken',
  'input',
  'httpparameters',
])

/** Persistence guard: removes forbidden keys anywhere in a config. Returns how many were removed. */
export function stripForbiddenKeys(value: unknown, depth = 0): number {
  if (depth > 20 || value === null || typeof value !== 'object') return 0
  if (Array.isArray(value)) return value.reduce((n: number, v) => n + stripForbiddenKeys(v, depth + 1), 0)
  let removed = 0
  const o = value as Record<string, unknown>
  for (const key of Object.keys(o)) {
    if (FORBIDDEN.has(key.toLowerCase())) {
      delete o[key]
      removed++
    } else removed += stripForbiddenKeys(o[key], depth + 1)
  }
  return removed
}
