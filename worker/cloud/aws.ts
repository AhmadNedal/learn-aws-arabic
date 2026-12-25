/**
 * Temporary credentials and AWS client construction.
 *
 * Credential chain (option A in SYSTEM_ARCHITECTURE.md 3.1):
 *   platform principal (Worker secret, sts:AssumeRole only)
 *     -> SahabaScanBroker role in the platform account
 *       -> customer read-only role, with a per-connection ExternalId
 * Customer credentials live in memory for one scan step and are never stored or returned to the browser.
 */
import { AssumeRoleCommand, GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts'
import { accountIdFromRoleArn } from '../../src/cloud/model.ts'
import type { AwsCredentials, ClientCtor, CollectorContext } from './collectors/common.ts'
import { awsErrorName, CloudError, type CloudEnv, log } from './core.ts'
import { SESSION_SECONDS } from './permissions.ts'
import { scrubResponse } from './sensitive.ts'

const STS_REGION = 'us-east-1'

export interface ClientOptions {
  region: string
  credentials: AwsCredentials
  endpoint?: string
}

/** Endpoint override for local emulators. Only honored when explicitly allowed, never in production. */
export function endpointOverride(env: Pick<CloudEnv, 'CLOUD_AWS_ENDPOINT' | 'CLOUD_ALLOW_ENDPOINT_OVERRIDE'>): string | undefined {
  return env.CLOUD_ALLOW_ENDPOINT_OVERRIDE === 'true' && env.CLOUD_AWS_ENDPOINT ? env.CLOUD_AWS_ENDPOINT : undefined
}

/** Request inputs that carry a continuation token mark a follow-up page of a paginated operation. */
const PAGE_TOKENS = [
  'NextToken',
  'nextToken',
  'Marker',
  'NextMarker',
  'ContinuationToken',
  'PaginationToken',
  'Position',
  'position',
  'StartingToken',
  'ExclusiveStartTableName',
  'KeyMarker',
  'NextPageToken',
  'nextPageToken',
]

const THROTTLING = new Set([
  'Throttling',
  'ThrottlingException',
  'ThrottledException',
  'RequestThrottledException',
  'TooManyRequestsException',
  'ProvisionedThroughputExceededException',
  'RequestLimitExceeded',
  'BandwidthLimitExceeded',
  'RequestThrottled',
  'SlowDown',
  'PriorRequestNotComplete',
  'EC2ThrottledException',
])

export type AttemptOutcome = 'throttled' | 'server_error' | 'client_error' | 'network_error' | 'cancelled'

/** Classifies a failed HTTP attempt from the error the SDK raised for it. Only the error name and status are read. */
export function classifyAttempt(err: unknown): AttemptOutcome {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number }; $retryable?: { throttling?: boolean } }
  if (e?.name === 'AbortError') return 'cancelled'
  const status = e?.$metadata?.httpStatusCode
  if (status === 429 || THROTTLING.has(e?.name ?? '') || e?.$retryable?.throttling) return 'throttled'
  if (typeof status === 'number' && status >= 500) return 'server_error'
  if (typeof status === 'number' && status >= 400) return 'client_error'
  return 'network_error'
}

const opName = (client: string | undefined, command: string | undefined) => `${(client ?? 'Unknown').replace(/Client$/, '')}.${(command ?? 'Unknown').replace(/Command$/, '')}`

/** Records which API call failed on the error, so a failed stage can say which permission or call it was. */
function tagOperation(err: unknown, operation: string) {
  if (err && typeof err === 'object' && !Object.isFrozen(err) && !('sahabaOperation' in err)) Object.defineProperty(err, 'sahabaOperation', { value: operation, enumerable: false })
}

export function makeClient<C>(Ctor: ClientCtor<C>, o: ClientOptions, budget?: RequestBudget): C {
  const client = new Ctor({
    region: o.region,
    credentials: o.credentials,
    maxAttempts: 4,
    retryMode: 'adaptive',
    ...(o.endpoint ? { endpoint: o.endpoint, forcePathStyle: true, disableHostPrefix: true } : {}),
  })
  const c = client as unknown as { send: (...a: unknown[]) => Promise<unknown>; middlewareStack: { add: (mw: unknown, opts: unknown) => void } }
  const send = c.send.bind(client)
  // Every parsed response is scrubbed before any caller can read it (see sensitive.ts).
  c.send = (...a: unknown[]) => {
    if (budget) {
      const cmd = a[0] as { constructor?: { name?: string }; input?: Record<string, unknown> } | undefined
      budget.begin(
        opName(Ctor.name, cmd?.constructor?.name),
        PAGE_TOKENS.some((k) => Boolean(cmd?.input?.[k])),
      )
    }
    // Attach the cancellation signal unless the caller passed its own options.
    const args = budget && a.length === 1 ? [a[0], { abortSignal: budget.controller.signal }] : a
    const operation = opName(Ctor.name, (a[0] as { constructor?: { name?: string } } | undefined)?.constructor?.name)
    return Promise.resolve(send(...args)).then(
      (out) => scrubResponse(out),
      (err) => {
        tagOperation(err, operation)
        // In-flight requests aborted by cancellation; requests refused before sending are counted in use().
        if (budget && (err as { name?: string })?.name === 'AbortError') budget.stats.cancelled++
        throw err
      },
    )
  }
  if (budget) {
    // Runs once per HTTP attempt (inside the SDK retry loop). Retries consume budget like first attempts, because every
    // attempt is a Worker subrequest; the outcome of each failed attempt is classified from its error name and status.
    c.middlewareStack.add(
      (next: (args: unknown) => Promise<unknown>, context: { sahabaAttempt?: number; clientName?: string; commandName?: string }) => async (args: unknown) => {
        context.sahabaAttempt = (context.sahabaAttempt ?? 0) + 1
        if (context.sahabaAttempt > 1) budget.retry()
        budget.attempt(opName(context.clientName ?? Ctor.name, context.commandName))
        try {
          return await next(args)
        } catch (err) {
          budget.failed(classifyAttempt(err))
          throw err
        }
      },
      { step: 'finalizeRequest', name: 'sahabaRequestBudget' },
    )
  }
  return client
}

/** Default number of AWS HTTP requests one collector step may make; keeps a step below the Worker subrequest limit. */
export const DEFAULT_REQUEST_BUDGET = 900

/**
 * Per-step request accounting. Logical operations are SDK send() calls; HTTP attempts are what actually left the Worker
 * (first attempts and retries). STS calls are counted separately. No payloads, headers or credentials are recorded,
 * only operation names (for example EC2.DescribeInstances) and counts.
 */
export interface RequestStats {
  operations: number
  paginatedOperations: number
  stsOperations: number
  httpAttempts: number
  stsAttempts: number
  retries: number
  throttled: number
  serverErrors: number
  clientErrors: number
  networkErrors: number
  cancelled: number
  byOperation: Record<string, number>
}

const isSts = (op: string) => op.startsWith('STS.')

export class RequestBudget {
  used = 0
  limit: number
  cancelled = false
  readonly stats: RequestStats = {
    operations: 0,
    paginatedOperations: 0,
    stsOperations: 0,
    httpAttempts: 0,
    stsAttempts: 0,
    retries: 0,
    throttled: 0,
    serverErrors: 0,
    clientErrors: 0,
    networkErrors: 0,
    cancelled: 0,
    byOperation: {},
  }
  /** Aborts in-flight AWS requests when the scan is cancelled. */
  readonly controller = new AbortController()
  constructor(limit: number) {
    this.limit = limit
  }
  /** Reserves budget for a request. Throws ScanCancelled or RequestBudgetExceeded instead of sending. */
  use() {
    if (this.cancelled) {
      this.stats.cancelled++
      throw Object.assign(new Error('scan cancelled'), { name: 'ScanCancelled' })
    }
    if (++this.used > this.limit) throw Object.assign(new Error('request budget exceeded'), { name: 'RequestBudgetExceeded' })
  }
  /** A logical operation (one send() call) is starting. */
  begin(op: string, paginated: boolean) {
    this.use()
    this.stats.operations++
    if (paginated) this.stats.paginatedOperations++
    if (isSts(op)) this.stats.stsOperations++
  }
  retry() {
    this.use()
    this.stats.retries++
  }
  /** An HTTP attempt is about to be sent. */
  attempt(op: string) {
    this.stats.httpAttempts++
    if (isSts(op)) this.stats.stsAttempts++
    this.stats.byOperation[op] = (this.stats.byOperation[op] ?? 0) + 1
  }
  failed(outcome: AttemptOutcome) {
    if (outcome === 'throttled') this.stats.throttled++
    else if (outcome === 'server_error') this.stats.serverErrors++
    else if (outcome === 'client_error') this.stats.clientErrors++
    else if (outcome === 'network_error') this.stats.networkErrors++
  }
  cancel() {
    this.cancelled = true
    this.controller.abort()
  }
}

export function requestBudgetFor(env: Pick<CloudEnv, 'CLOUD_REQUEST_BUDGET'>) {
  const n = Number(env.CLOUD_REQUEST_BUDGET)
  return new RequestBudget(Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_REQUEST_BUDGET)
}

let brokerCache: { creds: AwsCredentials; until: number } | null = null

/** Test hook. */
export function resetCredentialCache() {
  brokerCache = null
}

async function brokerCredentials(env: CloudEnv, budget?: RequestBudget): Promise<AwsCredentials> {
  if (!env.SAHABA_AWS_ACCESS_KEY_ID || !env.SAHABA_AWS_SECRET_ACCESS_KEY || !env.SAHABA_BROKER_ROLE_ARN) throw new CloudError('platform_not_configured', 503)
  if (brokerCache && brokerCache.until > Date.now()) return brokerCache.creds
  const sts = makeClient(
    STSClient,
    {
      region: STS_REGION,
      credentials: { accessKeyId: env.SAHABA_AWS_ACCESS_KEY_ID, secretAccessKey: env.SAHABA_AWS_SECRET_ACCESS_KEY },
      endpoint: endpointOverride(env),
    },
    budget,
  )
  try {
    const r = await sts.send(new AssumeRoleCommand({ RoleArn: env.SAHABA_BROKER_ROLE_ARN, RoleSessionName: 'sahaba-broker', DurationSeconds: 3600 }))
    const c = r.Credentials
    if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken) throw new CloudError('platform_credentials_invalid', 503)
    const creds = { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken, expiration: c.Expiration }
    // Refresh ten minutes before expiry.
    brokerCache = { creds, until: (c.Expiration ? new Date(c.Expiration).getTime() : Date.now() + 3_600_000) - 600_000 }
    return creds
  } catch (err) {
    if (err instanceof CloudError) throw err
    log.error('broker_assume_failed', { error: awsErrorName(err) })
    throw new CloudError('platform_credentials_invalid', 503)
  }
}

export interface CustomerSession {
  credentials: AwsCredentials
  accountId: string
}

/**
 * Assumes the customer role and verifies the resulting identity belongs to the account in the ARN.
 * With a budget, the STS calls (broker AssumeRole when not cached, customer AssumeRole, GetCallerIdentity) are counted in
 * the step's request accounting like any other AWS request.
 */
export async function assumeCustomerRole(env: CloudEnv, roleArn: string, externalId: string, sessionName: string, budget?: RequestBudget): Promise<CustomerSession> {
  const expectedAccount = accountIdFromRoleArn(roleArn)
  if (!expectedAccount) throw new CloudError('invalid_input')
  const broker = await brokerCredentials(env, budget)
  const endpoint = endpointOverride(env)
  const sts = makeClient(STSClient, { region: STS_REGION, credentials: broker, endpoint }, budget)
  let creds: AwsCredentials
  try {
    const r = await sts.send(new AssumeRoleCommand({ RoleArn: roleArn, RoleSessionName: sessionName.replace(/[^\w+=,.@-]/g, '-').slice(0, 64), ExternalId: externalId, DurationSeconds: SESSION_SECONDS }))
    const c = r.Credentials
    if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken) throw new CloudError('assume_role_denied', 400)
    creds = { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken, expiration: c.Expiration }
  } catch (err) {
    if (err instanceof CloudError) throw err
    const name = awsErrorName(err)
    log.warn('customer_assume_failed', { error: name })
    if (name === 'ExpiredTokenException' || name === 'InvalidClientTokenId') {
      brokerCache = null
      throw new CloudError('platform_credentials_invalid', 503)
    }
    throw new CloudError('assume_role_denied', 400)
  }
  const who = makeClient(STSClient, { region: STS_REGION, credentials: creds, endpoint }, budget)
  const id = await who.send(new GetCallerIdentityCommand({}))
  if (id.Account !== expectedAccount) throw new CloudError('account_mismatch', 400)
  // Emulators such as moto do not evaluate trust policies, so local runs against one may skip the probe explicitly.
  if (!(endpoint && env.CLOUD_EMULATOR_SKIP_EXTERNAL_ID_PROBE === 'true')) await requireExternalIdEnforced(sts, roleArn, sessionName)
  return { credentials: creds, accountId: expectedAccount }
}

/**
 * Confused-deputy check: the role must refuse an ExternalId that is not this connection's. If a random ExternalId is
 * accepted, the trust policy does not enforce it and any other Sahaba user could connect the same role.
 */
async function requireExternalIdEnforced(sts: STSClient, roleArn: string, sessionName: string) {
  try {
    await sts.send(new AssumeRoleCommand({ RoleArn: roleArn, RoleSessionName: `${sessionName}-probe`.replace(/[^\w+=,.@-]/g, '-').slice(0, 64), ExternalId: `sahaba-probe-${crypto.randomUUID()}`, DurationSeconds: 900 }))
  } catch (err) {
    const name = awsErrorName(err)
    if (name === 'AccessDenied' || name === 'AccessDeniedException') return
    log.warn('external_id_probe_failed', { error: name })
    throw new CloudError('aws_error', 502)
  }
  log.warn('external_id_not_enforced', {})
  throw new CloudError('external_id_not_enforced', 400)
}

export function collectorContext(env: CloudEnv, session: CustomerSession, region: string, budget: RequestBudget = requestBudgetFor(env)): CollectorContext {
  const endpoint = endpointOverride(env)
  const cache = new Map<unknown, unknown>()
  return {
    accountId: session.accountId,
    region,
    client<C>(ctor: ClientCtor<C>, r?: string): C {
      const reg = r ?? region
      const key = `${ctor.name}:${reg}`
      if (!cache.has(key)) cache.set(key, makeClient(ctor, { region: reg, credentials: session.credentials, endpoint }, budget))
      return cache.get(key) as C
    },
  }
}
