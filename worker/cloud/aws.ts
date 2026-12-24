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
    budget?.use()
    // Attach the cancellation signal unless the caller passed its own options.
    const args = budget && a.length === 1 ? [a[0], { abortSignal: budget.controller.signal }] : a
    return Promise.resolve(send(...args)).then((out) => scrubResponse(out))
  }
  if (budget) {
    // Each HTTP attempt is a Worker subrequest. The first attempt is counted in send(); retries are counted per attempt here.
    c.middlewareStack.add(
      (next: (args: unknown) => Promise<unknown>, context: { sahabaAttempt?: number }) => async (args: unknown) => {
        context.sahabaAttempt = (context.sahabaAttempt ?? 0) + 1
        if (context.sahabaAttempt > 1) budget.use()
        return next(args)
      },
      { step: 'finalizeRequest', name: 'sahabaRequestBudget' },
    )
  }
  return client
}

/** Default number of AWS HTTP requests one collector step may make; keeps a step below the Worker subrequest limit. */
export const DEFAULT_REQUEST_BUDGET = 900

export class RequestBudget {
  used = 0
  limit: number
  cancelled = false
  /** Aborts in-flight AWS requests when the scan is cancelled. */
  readonly controller = new AbortController()
  constructor(limit: number) {
    this.limit = limit
  }
  use() {
    if (this.cancelled) throw Object.assign(new Error('scan cancelled'), { name: 'ScanCancelled' })
    if (++this.used > this.limit) throw Object.assign(new Error('request budget exceeded'), { name: 'RequestBudgetExceeded' })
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

async function brokerCredentials(env: CloudEnv): Promise<AwsCredentials> {
  if (!env.SAHABA_AWS_ACCESS_KEY_ID || !env.SAHABA_AWS_SECRET_ACCESS_KEY || !env.SAHABA_BROKER_ROLE_ARN) throw new CloudError('platform_not_configured', 503)
  if (brokerCache && brokerCache.until > Date.now()) return brokerCache.creds
  const sts = makeClient(STSClient, {
    region: STS_REGION,
    credentials: { accessKeyId: env.SAHABA_AWS_ACCESS_KEY_ID, secretAccessKey: env.SAHABA_AWS_SECRET_ACCESS_KEY },
    endpoint: endpointOverride(env),
  })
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

/** Assumes the customer role and verifies the resulting identity belongs to the account in the ARN. */
export async function assumeCustomerRole(env: CloudEnv, roleArn: string, externalId: string, sessionName: string): Promise<CustomerSession> {
  const expectedAccount = accountIdFromRoleArn(roleArn)
  if (!expectedAccount) throw new CloudError('invalid_input')
  const broker = await brokerCredentials(env)
  const endpoint = endpointOverride(env)
  const sts = makeClient(STSClient, { region: STS_REGION, credentials: broker, endpoint })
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
  const who = makeClient(STSClient, { region: STS_REGION, credentials: creds, endpoint })
  const id = await who.send(new GetCallerIdentityCommand({}))
  if (id.Account !== expectedAccount) throw new CloudError('account_mismatch', 400)
  return { credentials: creds, accountId: expectedAccount }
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
