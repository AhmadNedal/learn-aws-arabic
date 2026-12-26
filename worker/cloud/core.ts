/**
 * Shared Worker-side primitives for Cloud Intelligence: environment, errors, redacting logger, audit log.
 */
import type { D1Database } from '../db.ts'

/** Cloudflare Workflow binding (subset used by Sahaba). */
export interface WorkflowBinding {
  create(options: { id?: string; params?: unknown }): Promise<{ id: string }>
  get(id: string): Promise<{ terminate(): Promise<void> }>
}

export interface CloudEnv {
  DB: D1Database
  /** Platform principal (option A): an IAM user whose only permission is sts:AssumeRole on the broker role. */
  SAHABA_AWS_ACCESS_KEY_ID?: string
  SAHABA_AWS_SECRET_ACCESS_KEY?: string
  /** Broker role trusted by every customer role. */
  SAHABA_BROKER_ROLE_ARN?: string
  /** Comma-separated e-mails of operators who may see aggregate platform metrics. Not a secret. */
  SAHABA_ADMIN_EMAILS?: string
  /** Platform-wide maximum of queued and running scans. */
  CLOUD_MAX_ACTIVE_SCANS?: string
  /** Local development only: route every AWS call to an emulator such as moto. */
  CLOUD_AWS_ENDPOINT?: string
  CLOUD_ALLOW_ENDPOINT_OVERRIDE?: string
  /** Emulator runs only (honored with the endpoint override): skip the ExternalId enforcement probe, which emulators cannot answer. */
  CLOUD_EMULATOR_SKIP_EXTERNAL_ID_PROBE?: string
  /** Local development only: run scans with waitUntil when no Workflow binding exists. */
  CLOUD_INLINE_SCANS?: string
  /** Maximum AWS HTTP requests per collector step (default 900). Must stay below the plan's subrequest limit. */
  CLOUD_REQUEST_BUDGET?: string
  /** Maximum stored resources per connection (default 5000, from measured memory use). */
  CLOUD_MAX_RESOURCES?: string
  /** Cancellation poll interval for running collectors in ms (default 5000). */
  CLOUD_CANCEL_POLL_MS?: string
  SCAN_WORKFLOW?: WorkflowBinding
  /** 'false' runs every collect stage inside the scan's own Workflow instance instead of one instance per stage. */
  CLOUD_FANOUT?: string
  ANTHROPIC_API_KEY?: string
  AI_MODEL?: string
}

/** Stable error codes returned to the browser. Raw AWS messages are never returned. */
export type CloudErrorCode =
  | 'invalid_input'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'platform_not_configured'
  | 'platform_credentials_invalid'
  | 'assume_role_denied'
  | 'account_mismatch'
  | 'external_id_not_enforced'
  | 'duplicate_account'
  | 'connection_not_active'
  | 'scan_in_progress'
  | 'platform_busy'
  | 'scans_unavailable'
  | 'region_disabled'
  | 'throttled'
  | 'access_denied'
  | 'aws_error'
  | 'ai_not_configured'
  | 'ai_failed'
  | 'sandbox_not_supported'
  | 'sandbox_not_found'
  | 'sandbox_must_be_stopped'
  | 'sandbox_must_be_running'
  | 'sandbox_limit'
  | 'sandbox_duplicate_name'
  | 'sandbox_default_group'
  | 'sandbox_in_use'
  | 'sandbox_duplicate_rule'
  | 'sandbox_already_encrypted'
  | 'sandbox_blocked_by_bpa'
  | 'sandbox_same_bucket'
  | 'sandbox_deletion_protected'
  | 'sandbox_busy'

export class CloudError extends Error {
  code: CloudErrorCode
  status: number
  constructor(code: CloudErrorCode, status = 400) {
    super(code)
    this.code = code
    this.status = status
  }
}

/* ------------------------------------------------------------------ logging */

const SECRET_KEY = /secret|token|password|credential|authorization|x-amz-security-token|accesskey|sessiontoken|externalid|environment|variables|userdata|customheaders/i

/** Recursively replaces values of secret-looking keys. Exported for tests. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = SECRET_KEY.test(k) ? '[redacted]' : redact(v, depth + 1)
  return out
}

export const log = {
  info(event: string, fields: Record<string, unknown> = {}) {
    console.log(JSON.stringify({ level: 'info', event, ...(redact(fields) as object) }))
  },
  warn(event: string, fields: Record<string, unknown> = {}) {
    console.warn(JSON.stringify({ level: 'warn', event, ...(redact(fields) as object) }))
  },
  error(event: string, fields: Record<string, unknown> = {}) {
    console.error(JSON.stringify({ level: 'error', event, ...(redact(fields) as object) }))
  },
}

/** Extracts the AWS error name without leaking messages. */
export function awsErrorName(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { name?: string; Code?: string; code?: string; $metadata?: { httpStatusCode?: number } }
    return e.name || e.Code || e.code || 'UnknownError'
  }
  return 'UnknownError'
}

const THROTTLE = new Set(['Throttling', 'ThrottlingException', 'RequestLimitExceeded', 'TooManyRequestsException', 'RequestThrottled', 'SlowDown', 'PriorRequestNotComplete'])
const DENIED = new Set(['AccessDenied', 'AccessDeniedException', 'UnauthorizedOperation', 'AuthorizationError', 'UnauthorizedException', 'AuthorizationErrorException', 'Forbidden'])
// Only an explicit opt-in error means the region is disabled; credential errors must surface as failures, not skips.
const OPT_IN = new Set(['OptInRequired'])

/** The API call (for example CloudTrail.DescribeTrails) that raised this error, when known. */
export function failedOperation(err: unknown): string | null {
  const op = (err as { sahabaOperation?: unknown } | null)?.sahabaOperation
  return typeof op === 'string' && /^[A-Za-z0-9]+\.[A-Za-z0-9]+$/.test(op) ? op : null
}

export function classifyAwsError(err: unknown): 'throttled' | 'access_denied' | 'region_disabled' | 'aws_error' {
  const name = awsErrorName(err)
  if (THROTTLE.has(name)) return 'throttled'
  if (DENIED.has(name)) return 'access_denied'
  if (OPT_IN.has(name)) return 'region_disabled'
  return 'aws_error'
}

/* ------------------------------------------------------------------ audit */

export type AuditAction =
  'connection_created' | 'connection_validated' | 'connection_validation_failed' | 'connection_updated' | 'connection_disconnected' | 'scan_started' | 'scan_cancelled' | 'report_exported' | 'advisor_question' | 'feedback_submitted'

export async function audit(db: D1Database, userId: string, action: AuditAction, outcome: 'success' | 'failure', connectionId: string | null = null, detail: string | null = null) {
  await db
    .prepare('INSERT INTO cloud_audit_log (user_id, connection_id, action, outcome, detail, at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(userId, connectionId, action, outcome, detail ? detail.slice(0, 200) : null, Date.now())
    .run()
}

export const nowMs = () => Date.now()
export const newId = () => crypto.randomUUID()
