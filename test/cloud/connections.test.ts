import { DescribeRegionsCommand, EC2Client } from '@aws-sdk/client-ec2'
import { mockClient } from 'aws-sdk-client-mock'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetCredentialCache } from '../../worker/cloud/aws.ts'
import { COLLECTORS } from '../../worker/cloud/collectors/registry.ts'
import { actionsFor, DATA_DENY_ACTIONS } from '../../worker/cloud/permissions.ts'
import { resetSessions } from '../../worker/cloud/scan.ts'
import { ACCOUNT, OTHER_ACCOUNT } from '../helpers/fixtures.ts'
import { BROKER_ARN, call, FAKE_SECRET, FAKE_SESSION_TOKEN, mockSts, testEnv, USER_A, USER_B } from '../helpers/env.ts'

const ROLE = `arn:aws:iam::${ACCOUNT}:role/SahabaCloudIntelligenceReadOnly`

let logs: string[] = []
beforeEach(() => {
  resetCredentialCache()
  resetSessions()
  logs = []
  for (const k of ['log', 'warn', 'error'] as const) vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(' ')))
  mockClient(EC2Client)
    .on(DescribeRegionsCommand)
    .resolves({ Regions: [{ RegionName: 'us-east-1' }, { RegionName: 'eu-west-1' }, { RegionName: 'xx-fake-9' }] })
})
afterEach(() => vi.restoreAllMocks())

async function created(env: Awaited<ReturnType<typeof testEnv>>, label = 'Prod') {
  const r = await call(env, USER_A, 'POST', '/api/cloud/connections', { label, profiles: ['basic', 'security'] })
  expect(r.status).toBe(201)
  return r.data.connection
}

describe('permission template', () => {
  it('is read-only, requires the ExternalId and trusts only the broker role', async () => {
    const env = await testEnv()
    const c = await created(env)
    const r = await call(env, USER_A, 'GET', `/api/cloud/connections/${c.id}/template`)
    expect(r.status).toBe(200)
    const tpl = r.data as any
    const role = tpl.Resources.SahabaReadOnlyRole.Properties
    const trust = role.AssumeRolePolicyDocument.Statement[0]
    expect(trust.Principal).toEqual({ AWS: BROKER_ARN })
    expect(trust.Condition.StringEquals['sts:ExternalId']).toBe(c.externalId)
    const statements = role.Policies[0].PolicyDocument.Statement as { Sid: string; Effect: string; Action: string | string[]; Resource: string | string[] }[]
    const allow = statements.find((x) => x.Sid === 'ReadConfiguration')!
    const deny = statements.find((x) => x.Sid === 'DenyDataAccess')!
    expect(deny.Effect).toBe('Deny')
    expect(deny.Action).toEqual(DATA_DENY_ACTIONS)
    for (const a of allow.Action as string[]) {
      expect(a).not.toContain('*')
      expect(a).toMatch(/^[a-z0-9-]+:(Describe|List|Get)/)
    }
    expect(allow.Action).not.toContain('s3:GetObject')
    expect(allow.Action).not.toContain('apigateway:GET')
    // Every Allow statement other than the scoped API Gateway one is limited to read actions.
    for (const st of statements.filter((x) => x.Effect === 'Allow')) for (const a of [st.Action].flat()) expect(a).toMatch(/^[a-z0-9-]+:(Describe|List|Get|GET)/)
  })

  it('covers every action a selected collector calls', () => {
    for (const c of COLLECTORS) for (const a of c.actions) expect(actionsFor([c.profile])).toContain(a)
    expect(actionsFor(['basic'])).not.toContain('iam:GetAccountAuthorizationDetails')
    expect(actionsFor(['cost'])).toContain('ce:GetCostAndUsage')
  })

  it('returns 503 when the platform identity is not configured', async () => {
    const env = await testEnv({ SAHABA_BROKER_ROLE_ARN: undefined })
    const c = await created(env)
    const r = await call(env, USER_A, 'GET', `/api/cloud/connections/${c.id}/template`)
    expect(r.status).toBe(503)
    expect(r.data.error).toBe('platform_not_configured')
  })
})

describe('connection lifecycle', () => {
  it('generates a unique ExternalId per connection and always includes the basic profile', async () => {
    const env = await testEnv()
    const a = await created(env, 'A')
    const b = (await call(env, USER_A, 'POST', '/api/cloud/connections', { label: 'B', profiles: ['cost'] })).data.connection
    expect(a.externalId).toMatch(/^sahaba-[0-9a-f-]{36}$/)
    expect(a.externalId).not.toBe(b.externalId)
    expect(b.profiles).toEqual(['basic', 'cost'])
    expect(a.status).toBe('pending')
  })

  it('validates a role, discovers enabled regions and activates the connection', async () => {
    const env = await testEnv()
    const c = await created(env)
    mockSts({ accountId: ACCOUNT, externalId: () => c.externalId })
    const r = await call(env, USER_A, 'POST', `/api/cloud/connections/${c.id}/validate`, { roleArn: ROLE })
    expect(r.status).toBe(200)
    expect(r.data.connection.status).toBe('active')
    expect(r.data.connection.awsAccountId).toBe(ACCOUNT)
    expect(r.data.connection.availableRegions).toEqual(['eu-west-1', 'us-east-1'])
    expect(r.data.connection.regions).toEqual(['us-east-1'])
    expect(r.text).not.toContain(FAKE_SECRET)
    expect(r.text).not.toContain(FAKE_SESSION_TOKEN)
  })

  it('rejects a wrong ExternalId without leaking the AWS error message', async () => {
    const env = await testEnv()
    const c = await created(env)
    mockSts({ accountId: ACCOUNT, externalId: () => 'sahaba-some-other-id' })
    const r = await call(env, USER_A, 'POST', `/api/cloud/connections/${c.id}/validate`, { roleArn: ROLE })
    expect(r.status).toBe(400)
    expect(r.data).toEqual({ error: 'assume_role_denied' })
    expect(r.text).not.toContain('not authorized')
    const after = await call(env, USER_A, 'GET', `/api/cloud/connections/${c.id}`)
    expect(after.data.connection.status).toBe('pending')
    expect(after.data.connection.lastError).toBe('assume_role_denied')
    expect(logs.join('\n')).not.toContain(FAKE_SECRET)
  })

  it('refuses a role whose trust policy does not enforce the ExternalId (confused deputy)', async () => {
    const env = await testEnv()
    const c = await created(env)
    // The role trusts the broker without the sts:ExternalId condition, so any ExternalId (including another user's) works.
    mockSts({ accountId: ACCOUNT, externalIdEnforced: false })
    const r = await call(env, USER_A, 'POST', `/api/cloud/connections/${c.id}/validate`, { roleArn: ROLE })
    expect(r.status).toBe(400)
    expect(r.data).toEqual({ error: 'external_id_not_enforced' })
    const after = await call(env, USER_A, 'GET', `/api/cloud/connections/${c.id}`)
    expect(after.data.connection.status).not.toBe('active')
    // Another user submitting the same role ARN is refused the same way.
    const other = (await call(env, USER_B, 'POST', '/api/cloud/connections', { label: 'Theirs', profiles: ['basic'] })).data.connection
    const v = await call(env, USER_B, 'POST', `/api/cloud/connections/${other.id}/validate`, { roleArn: ROLE })
    expect(v.data).toEqual({ error: 'external_id_not_enforced' })
  })

  it('rejects an identity from a different account than the ARN', async () => {
    const env = await testEnv()
    const c = await created(env)
    mockSts({ accountId: ACCOUNT, identityAccount: OTHER_ACCOUNT })
    const r = await call(env, USER_A, 'POST', `/api/cloud/connections/${c.id}/validate`, { roleArn: ROLE })
    expect(r.data.error).toBe('account_mismatch')
  })

  it.each(['not-an-arn', 'arn:aws:iam::12345:role/x', `arn:aws:iam::${ACCOUNT}:user/admin`, `arn:aws:iam::${ACCOUNT}:role/x' OR '1'='1`, ''])('rejects malformed role ARN %s', async (roleArn) => {
    const env = await testEnv()
    const c = await created(env)
    const r = await call(env, USER_A, 'POST', `/api/cloud/connections/${c.id}/validate`, { roleArn })
    expect(r.status).toBe(400)
    expect(r.data.error).toBe('invalid_input')
  })

  it('rejects connecting the same account twice for one user', async () => {
    const env = await testEnv()
    const a = await created(env, 'A')
    const b = await created(env, 'B')
    mockSts({ accountId: ACCOUNT })
    expect((await call(env, USER_A, 'POST', `/api/cloud/connections/${a.id}/validate`, { roleArn: ROLE })).status).toBe(200)
    const r = await call(env, USER_A, 'POST', `/api/cloud/connections/${b.id}/validate`, { roleArn: ROLE })
    expect(r.status).toBe(409)
    expect(r.data.error).toBe('duplicate_account')
  })

  it('stores hostile labels as plain text', async () => {
    const env = await testEnv()
    const label = "x'); DROP TABLE cloud_connections; --"
    const c = await created(env, label)
    expect(c.label).toBe(label)
    const list = await call(env, USER_A, 'GET', '/api/cloud/connections')
    expect(list.data.connections).toHaveLength(1)
  })

  it('updates regions only within the discovered set and disconnects with cascade', async () => {
    const env = await testEnv()
    const c = await created(env)
    mockSts({ accountId: ACCOUNT })
    await call(env, USER_A, 'POST', `/api/cloud/connections/${c.id}/validate`, { roleArn: ROLE })
    expect((await call(env, USER_A, 'PATCH', `/api/cloud/connections/${c.id}`, { regions: ['ap-south-1'] })).status).toBe(400)
    const ok = await call(env, USER_A, 'PATCH', `/api/cloud/connections/${c.id}`, { regions: ['eu-west-1', 'us-east-1'] })
    expect(ok.data.connection.regions).toEqual(['eu-west-1', 'us-east-1'])
    expect((await call(env, USER_A, 'PATCH', `/api/cloud/connections/${c.id}`, { costEnabled: true })).status).toBe(400)
    expect((await call(env, USER_A, 'DELETE', `/api/cloud/connections/${c.id}`)).status).toBe(200)
    expect((await call(env, USER_A, 'GET', `/api/cloud/connections/${c.id}`)).status).toBe(404)
    const audit = await env.DB.prepare('SELECT action FROM cloud_audit_log ORDER BY id').all<{ action: string }>()
    expect(audit.results.map((a) => a.action)).toEqual(['connection_created', 'connection_validated', 'connection_updated', 'connection_disconnected'])
  })
})

describe('cross-user isolation', () => {
  it('returns 404 for every route on another user connection', async () => {
    const env = await testEnv()
    const c = await created(env)
    const routes: [string, string, unknown?][] = [
      ['GET', `/api/cloud/connections/${c.id}`],
      ['PATCH', `/api/cloud/connections/${c.id}`, { label: 'stolen' }],
      ['DELETE', `/api/cloud/connections/${c.id}`],
      ['GET', `/api/cloud/connections/${c.id}/template`],
      ['POST', `/api/cloud/connections/${c.id}/validate`, { roleArn: ROLE }],
      ['POST', `/api/cloud/connections/${c.id}/scans`],
      ['GET', `/api/cloud/connections/${c.id}/scans`],
      ['GET', `/api/cloud/connections/${c.id}/overview`],
      ['GET', `/api/cloud/connections/${c.id}/resources`],
      ['GET', `/api/cloud/connections/${c.id}/findings`],
      ['GET', `/api/cloud/connections/${c.id}/costs`],
      ['GET', `/api/cloud/connections/${c.id}/architecture`],
      ['GET', `/api/cloud/connections/${c.id}/changes`],
      ['GET', `/api/cloud/connections/${c.id}/report`],
      ['POST', `/api/cloud/connections/${c.id}/advisor`, { question: 'what is wrong?' }],
    ]
    for (const [m, p, b] of routes) {
      const r = await call(env, USER_B, m, p, b)
      expect(r.status, `${m} ${p}`).toBe(404)
      expect(r.text).not.toContain(c.externalId)
    }
    expect((await call(env, USER_B, 'GET', '/api/cloud/connections')).data.connections).toEqual([])
    expect((await call(env, USER_A, 'GET', `/api/cloud/connections/${c.id}`)).data.connection.label).toBe('Prod')
  })

  it('rejects non-UUID identifiers before touching the database', async () => {
    const env = await testEnv()
    for (const p of ["/api/cloud/connections/1' OR '1'='1", '/api/cloud/scans/../../etc/passwd', '/api/cloud/connections/%27']) {
      expect((await call(env, USER_A, 'GET', p)).status).toBe(404)
    }
  })

  it('rejects invalid JSON bodies', async () => {
    const env = await testEnv()
    expect((await call(env, USER_A, 'POST', '/api/cloud/connections', '{not json')).status).toBe(400)
    expect((await call(env, USER_A, 'POST', '/api/cloud/connections', { label: '' })).status).toBe(400)
  })
})
