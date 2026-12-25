/**
 * Test environment: migrated database, platform secrets with obviously fake values, and HTTP helpers for the cloud router.
 */
import { AssumeRoleCommand, GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts'
import { mockClient } from 'aws-sdk-client-mock'
import type { User } from '../../worker/auth.ts'
import type { CloudEnv } from '../../worker/cloud/core.ts'
import { handleCloud } from '../../worker/cloud/router.ts'
import { migratedDb } from './fixtures.ts'

export const BROKER_ARN = 'arn:aws:iam::999999999999:role/SahabaScanBroker'
export const FAKE_SECRET = 'TEST-SECRET-DO-NOT-LEAK-0123456789'
export const FAKE_SESSION_TOKEN = 'TEST-SESSION-TOKEN-DO-NOT-LEAK'

export const USER_A: User = { id: 'user-a', email: 'user-a@example.com', name: '', created_at: 0 }
export const USER_B: User = { id: 'user-b', email: 'user-b@example.com', name: '', created_at: 0 }

export async function testEnv(extra: Partial<CloudEnv> = {}): Promise<CloudEnv> {
  return {
    DB: await migratedDb(),
    SAHABA_AWS_ACCESS_KEY_ID: 'AKIATESTPLATFORM',
    SAHABA_AWS_SECRET_ACCESS_KEY: FAKE_SECRET,
    SAHABA_BROKER_ROLE_ARN: BROKER_ARN,
    CLOUD_INLINE_SCANS: 'true',
    ...extra,
  }
}

export async function call(env: CloudEnv, user: User, method: string, path: string, body?: unknown) {
  const req = new Request(`https://aws.example.test${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
  const res = await handleCloud(path.split('?')[0], req, env, user, null)
  const text = await res.text()
  let data: unknown = null
  try {
    data = JSON.parse(text)
  } catch {
    data = text
  }
  return { status: res.status, data: data as Record<string, any>, text }
}

/** Mocks STS: the broker hop always succeeds; the customer hop succeeds only with the expected ExternalId. */
/** By default the customer role enforces an ExternalId, so the platform's random probe ExternalId is refused. */
export function mockSts(opts: { accountId: string; externalId?: () => string | undefined; identityAccount?: string; externalIdEnforced?: boolean }) {
  const sts = mockClient(STSClient)
  const creds = (tag: string) => ({ Credentials: { AccessKeyId: `ASIA${tag}`, SecretAccessKey: FAKE_SECRET, SessionToken: FAKE_SESSION_TOKEN, Expiration: new Date(Date.now() + 900_000) } })
  sts.on(AssumeRoleCommand).callsFake((input: { RoleArn: string; ExternalId?: string }) => {
    if (input.RoleArn === BROKER_ARN) return creds('BROKER')
    const expected = opts.externalId?.()
    const probeRefused = opts.externalIdEnforced !== false && Boolean(input.ExternalId?.startsWith('sahaba-probe-'))
    if (!input.RoleArn.includes(`::${opts.accountId}:`) || (expected && input.ExternalId !== expected) || probeRefused) {
      throw Object.assign(new Error('User is not authorized to perform: sts:AssumeRole ' + FAKE_SECRET), { name: 'AccessDenied' })
    }
    return creds('CUSTOMER')
  })
  sts.on(GetCallerIdentityCommand).resolves({ Account: opts.identityAccount ?? opts.accountId, Arn: 'arn:aws:sts::x:assumed-role/x/x', UserId: 'x' })
  return sts
}
