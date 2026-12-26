import { EC2Client } from '@aws-sdk/client-ec2'
import { STSClient } from '@aws-sdk/client-sts'
import { mockClient } from 'aws-sdk-client-mock'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyAction, costSummary, LIMITS, SandboxAction, SandboxError, seedState, settle, TRANSITION_MS, webServerMission, type SandboxActionInput, type SimState } from '../../src/cloud/sandbox.ts'
import { call, testEnv, USER_A, USER_B } from '../helpers/env.ts'
import type { CloudEnv } from '../../worker/cloud/core.ts'

const sts = mockClient(STSClient)
const ec2 = mockClient(EC2Client)

beforeEach(() => {
  sts.reset()
  ec2.reset()
  // Any real AWS call from the lab is a bug: both clients reject everything.
  sts.rejects(new Error('no AWS calls from the lab'))
  ec2.rejects(new Error('no AWS calls from the lab'))
})
afterEach(() => {
  expect(sts.calls()).toHaveLength(0)
  expect(ec2.calls()).toHaveLength(0)
})

const launch = (over: Partial<Extract<SandboxActionInput, { action: 'launch' }>> = {}): SandboxActionInput => ({
  action: 'launch',
  name: 'web-1',
  os: 'al2023',
  instanceType: 't3.micro',
  publicIp: true,
  newGroupRules: ['http', 'ssh_myip'],
  volumeType: 'gp3',
  volumeSizeGiB: 8,
  encrypted: true,
  deleteOnTermination: true,
  imdsv2: true,
  monitoring: false,
  ...over,
})

const ruleIds = async (env: CloudEnv, connectionId: string) =>
  (await env.DB.prepare("SELECT DISTINCT rule_id FROM cloud_findings WHERE connection_id = ? AND state = 'open' AND result = 'failed'").bind(connectionId).all<{ rule_id: string }>()).results.map((r) => r.rule_id).sort()

async function scan(env: CloudEnv, connectionId: string) {
  const r = await call(env, USER_A, 'POST', `/api/cloud/connections/${connectionId}/scans`)
  expect(r.status).toBe(202)
  return (await call(env, USER_A, 'GET', `/api/cloud/scans/${r.data.scanId}`)).data
}

describe('lab state', () => {
  it('runs the instance lifecycle and keeps billing a disk left behind', () => {
    let s: SimState = seedState(0)
    s = applyAction(s, launch({ deleteOnTermination: false }), 1000)
    const i = s.instances.find((x) => x.name === 'web-1')!
    expect(i.state).toBe('pending')
    settle(s, 1000 + TRANSITION_MS)
    expect(i.state).toBe('running')
    expect(i.publicIp).toMatch(/^198\.51\.100\./)
    // One real minute is one simulated hour.
    const atRun = costSummary(s, 1000 + TRANSITION_MS).instancesUsd
    const later = costSummary(s, 1000 + TRANSITION_MS + 60_000).instancesUsd
    expect(later - atRun).toBeCloseTo(0.0104, 4)
    s = applyAction(s, { action: 'terminate', instanceId: i.id }, 200_000)
    const root = s.volumes.find((v) => v.id === i.rootVolumeId)!
    expect(root.attachedTo).toBeNull()
    expect(costSummary(s, 200_000).perHourUsd).toBeGreaterThan(costSummary(applyAction(structuredClone(s), { action: 'volume_delete', volumeId: root.id }, 200_000), 200_000).perHourUsd)
  })

  it('refuses impossible actions and enforces limits', () => {
    const s = seedState(0)
    const legacy = s.instances[0]
    expect(() => applyAction(s, { action: 'stop', instanceId: legacy.id }, 10)).toThrow(SandboxError)
    expect(() => applyAction(s, { action: 'volume_delete', volumeId: legacy.rootVolumeId }, 10)).toThrow(/in_use/)
    expect(() => applyAction(s, { action: 'sg_delete', securityGroupId: s.securityGroups[0].id }, 10)).toThrow(/default_group/)
    for (let n = 1; n < LIMITS.instances; n++) applyAction(s, launch({ name: `w${n}`, securityGroupId: s.securityGroups[0].id, newGroupRules: undefined }), 10)
    expect(() => applyAction(s, launch({ name: 'one-too-many' }), 10)).toThrow(/limit/)
    expect(SandboxAction.safeParse({ ...launch(), name: '<script>' }).success).toBe(false)
    expect(SandboxAction.safeParse({ action: 'sg_add_rule', securityGroupId: s.securityGroups[0].id, direction: 'ingress', protocol: 'tcp', fromPort: 22, toPort: 22, source: '999.1.1.1/40' }).success).toBe(false)
  })

  it('checks the web server mission from the state', () => {
    const s = applyAction(seedState(0), launch(), 0)
    settle(s, TRANSITION_MS)
    expect(webServerMission(s).done).toBe(true)
    const g = s.securityGroups.find((x) => x.id === s.instances.find((i) => i.name === 'web-1')!.sgIds[0])!
    applyAction(s, { action: 'sg_add_rule', securityGroupId: g.id, direction: 'ingress', protocol: 'tcp', fromPort: 22, toPort: 22, source: '0.0.0.0/0' }, TRANSITION_MS)
    const m = webServerMission(s)
    expect(m.done).toBe(false)
    expect(m.steps.find((x) => x.id === 'ssh_closed')!.done).toBe(false)
  })
})

describe('lab account through the API', () => {
  it('is created per user, isolated, refuses AWS-only routes, and is scanned by the real rules', async () => {
    const env = await testEnv()
    const view = await call(env, USER_A, 'GET', '/api/cloud/sandbox')
    expect(view.status).toBe(200)
    const id = view.data.connectionId as string
    expect((await call(env, USER_A, 'GET', '/api/cloud/sandbox')).data.connectionId).toBe(id)
    expect((await call(env, USER_B, 'GET', '/api/cloud/sandbox')).data.connectionId).not.toBe(id)
    expect((await call(env, USER_B, 'GET', `/api/cloud/connections/${id}/overview`)).status).toBe(404)
    const list = await call(env, USER_A, 'GET', '/api/cloud/connections')
    expect(list.data.connections.find((c: { id: string }) => c.id === id).kind).toBe('sandbox')
    expect((await call(env, USER_A, 'GET', `/api/cloud/connections/${id}/template`)).status).toBe(400)
    expect((await call(env, USER_A, 'POST', `/api/cloud/connections/${id}/validate`, { roleArn: 'arn:aws:iam::123456789012:role/SahabaReadOnly' })).status).toBe(400)
    expect((await call(env, USER_A, 'PATCH', `/api/cloud/connections/${id}`, { regions: ['eu-west-1'] })).status).toBe(400)
    expect((await call(env, USER_A, 'POST', '/api/cloud/sandbox/actions', { action: 'explode' })).status).toBe(400)

    const first = await scan(env, id)
    expect(first.scan.status).toBe('succeeded')
    expect(first.verification).toBeNull()
    const found = await ruleIds(env, id)
    for (const r of ['sec.ebs.default_encryption_off', 'sec.ebs.unencrypted', 'sec.ec2.imdsv1', 'sec.sg.default_has_rules', 'cost.ebs.unattached', 'cost.ebs.gp2_to_gp3', 'sec.vpc.flow_logs', 'sec.sg.ssh_open']) expect(found).toContain(r)

    // Clean the account: remove the legacy server, the old disk, the open SSH group and the default rules; turn on default encryption.
    let state = (await call(env, USER_A, 'GET', '/api/cloud/sandbox')).data.state as SimState
    const act = async (a: SandboxActionInput) => {
      const r = await call(env, USER_A, 'POST', '/api/cloud/sandbox/actions', a)
      expect(r.status, JSON.stringify(r.data)).toBe(200)
      state = r.data.state
      return r.data
    }
    await act({ action: 'terminate', instanceId: state.instances[0].id })
    for (const v of state.volumes) await act({ action: 'volume_delete', volumeId: v.id })
    await act({ action: 'sg_delete', securityGroupId: state.securityGroups.find((g) => g.name === 'launch-wizard-1')!.id })
    const def = state.securityGroups.find((g) => g.isDefault)!
    await act({ action: 'sg_remove_rule', securityGroupId: def.id, direction: 'ingress', index: 0 })
    await act({ action: 'sg_remove_rule', securityGroupId: def.id, direction: 'egress', index: 0 })
    await act({ action: 'set_flow_logs', enabled: true })
    const done = await act({ action: 'set_ebs_default_encryption', enabled: true })
    expect(done.missions.cleanup.done).toBe(false)
    const second = await scan(env, id)
    expect(second.scan.status).toBe('succeeded')
    const left = (await ruleIds(env, id)).filter((r) => r.startsWith('sec.') || r.startsWith('cost.'))
    const after = (await call(env, USER_A, 'GET', '/api/cloud/sandbox')).data
    expect(left, JSON.stringify(left)).toEqual([])
    expect(after.missions.cleanup.done).toBe(true)
    // Another user cannot act on this lab.
    expect((await call(env, USER_B, 'POST', '/api/cloud/sandbox/actions', { action: 'terminate', instanceId: state.instances[0]?.id ?? 'i-00000000000000000' })).status).toBe(409)
  })

  it('does not count towards the real connection limit and leaves the one-scan-per-account check to real accounts', async () => {
    const env = await testEnv()
    const a = (await call(env, USER_A, 'GET', '/api/cloud/sandbox')).data.connectionId
    const b = (await call(env, USER_B, 'GET', '/api/cloud/sandbox')).data.connectionId
    expect((await scan(env, a)).scan.status).toBe('succeeded')
    const r = await call(env, USER_B, 'POST', `/api/cloud/connections/${b}/scans`)
    expect(r.status).toBe(202)
  })
})
