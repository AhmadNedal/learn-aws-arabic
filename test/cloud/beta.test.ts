import { beforeEach, describe, expect, it } from 'vitest'
import { actionsFor } from '../../worker/cloud/permissions.ts'
import { call, mockSts, testEnv, USER_A, USER_B } from '../helpers/env.ts'

const ACCOUNT = '123456789012'

describe('beta feedback and data transparency', () => {
  beforeEach(() => {
    mockSts({ accountId: ACCOUNT })
  })

  it('stores feedback, shows the e-mail to the operator only when contact was allowed, and checks the connection owner', async () => {
    const env = await testEnv({ SAHABA_ADMIN_EMAILS: 'user-a@example.com' })
    const conn = (await call(env, USER_A, 'POST', '/api/cloud/connections', { label: 'Mine', profiles: ['basic'] })).data.connection
    const ok = await call(env, USER_A, 'POST', '/api/cloud/feedback', { category: 'wrong_finding', rating: 4, message: 'This finding is wrong\u202e for my bucket', page: `/cloud/${conn.id}/findings`, connectionId: conn.id, contactOk: true })
    expect(ok.status).toBe(201)
    expect((await call(env, USER_B, 'POST', '/api/cloud/feedback', { category: 'idea', message: 'Add Azure please', contactOk: false })).status).toBe(201)
    // Another user's connection id is refused, not silently attached.
    expect((await call(env, USER_B, 'POST', '/api/cloud/feedback', { category: 'bug', message: 'hello there', connectionId: conn.id })).status).toBe(404)
    // Invalid input.
    expect((await call(env, USER_A, 'POST', '/api/cloud/feedback', { category: 'spam', message: 'hello there' })).status).toBe(400)
    expect((await call(env, USER_A, 'POST', '/api/cloud/feedback', { category: 'bug', message: 'x' })).status).toBe(400)
    expect((await call(env, USER_A, 'POST', '/api/cloud/feedback', { category: 'bug', message: 'hello there', page: 'https://evil.example/' })).status).toBe(400)
    expect((await call(env, USER_A, 'POST', '/api/cloud/feedback', { category: 'bug', message: 'y'.repeat(2001) })).status).toBe(400)

    expect((await call(env, USER_B, 'GET', '/api/cloud/admin/feedback')).status).toBe(404)
    const list = await call(env, USER_A, 'GET', '/api/cloud/admin/feedback')
    expect(list.status).toBe(200)
    expect(list.data.counts).toEqual({ wrong_finding: 1, idea: 1 })
    expect(list.data.averageRating).toBe(4)
    const mine = list.data.items.find((f: { category: string }) => f.category === 'wrong_finding')
    expect(mine).toMatchObject({ email: 'user-a@example.com', rating: 4, page: `/cloud/${conn.id}/findings`, message: 'This finding is wrong for my bucket' })
    expect(list.data.items.find((f: { category: string }) => f.category === 'idea').email).toBeNull()
  })

  it('lists exactly the actions the role template grants, plus the explicit denies', async () => {
    const env = await testEnv()
    const r = await call(env, USER_A, 'GET', '/api/cloud/permissions')
    expect(r.status).toBe(200)
    for (const p of r.data.profiles as { profile: string; services: { actions: string[] }[] }[]) {
      const listed = new Set(p.services.flatMap((s) => s.actions))
      expect([...listed].sort()).toEqual(actionsFor([p.profile as never]))
    }
    expect(r.data.denied).toContain('secretsmanager:GetSecretValue')
    expect(r.data.denied).toContain('s3:GetObject')
    expect(r.data.deniedUnlessWorkload).toContain('lambda:ListFunctions')
    expect(r.data.profiles.every((p: { services: { actions: string[] }[] }) => p.services.every((s) => s.actions.every((a) => /^[a-z0-9-]+:(Describe|List|Get|Lookup|GET)/.test(a))))).toBe(true)
  })
})
