/**
 * AWS permission and security audit, kept exact by tests:
 *   - every SDK command the Worker constructs is in the API inventory, and every inventory entry is used;
 *   - collector actions equal the inventory, so the generated template grants exactly what the code calls;
 *   - the generated policy, evaluated with IAM's allow / explicit-deny rules, allows each API only for the profiles that
 *     need it, explicitly denies secret-bearing and data-plane APIs, and scopes apigateway:GET by resource path;
 *   - secret-bearing responses name the keys scrubResponse removes, and removal is checked with a canary;
 *   - a scan without the workload profile never sends a workload API call.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DescribeRegionsCommand } from '@aws-sdk/client-ec2'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PERMISSION_PROFILES, type PermissionProfile } from '../../src/cloud/model.ts'
import { AWS_API_INVENTORY, DEFAULT_PROFILES, NON_COLLECTOR_PROFILE, type ApiEntry } from '../../worker/cloud/api-inventory.ts'
import { resetCredentialCache } from '../../worker/cloud/aws.ts'
import { COLLECTORS } from '../../worker/cloud/collectors/registry.ts'
import { actionsFor, buildTemplate, DATA_DENY_ACTIONS, SENSITIVE_METADATA_ACTIONS } from '../../worker/cloud/permissions.ts'
import { resetSessions } from '../../worker/cloud/scan.ts'
import { DROP_KEYS, scrubResponse } from '../../worker/cloud/sensitive.ts'
import { renderInventory } from '../../scripts/generate-api-inventory.ts'
import { mockAllClients } from '../helpers/aws-mocks.ts'
import { BROKER_ARN, call, mockSts, testEnv, USER_A } from '../helpers/env.ts'
import { ACCOUNT } from '../helpers/fixtures.ts'

const ROOT = join(import.meta.dirname, '../..')
const key = (client: string, command: string) => `${client}.${command}`

/** Every `new XCommand(` in a file, resolved through its @aws-sdk/client-* imports (aliases included). */
function commandsIn(file: string): string[] {
  const src = readFileSync(file, 'utf8')
  const alias = new Map<string, string>()
  for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'@aws-sdk\/client-([a-z0-9-]+)'/g)) {
    for (const part of m[1].split(',')) {
      const mm = /^(?:type\s+)?(\w+)(?:\s+as\s+(\w+))?$/.exec(part.trim())
      if (mm) alias.set(mm[2] ?? mm[1], key(m[2], mm[1].replace(/Command$/, '')))
    }
  }
  return [...src.matchAll(/new\s+(\w+Command)\(/g)].map((m) => alias.get(m[1])).filter((x): x is string => Boolean(x))
}

const SOURCES = [...readdirSync(join(ROOT, 'worker/cloud/collectors')).map((f) => `worker/cloud/collectors/${f}`), 'worker/cloud/telemetry.ts', 'worker/cloud/connections.ts', 'worker/cloud/aws.ts']

/* ------------------------------------------------------------------ a minimal IAM evaluator (identity policy only) */

type Statement = { Sid: string; Effect: 'Allow' | 'Deny'; Action: string | string[]; Resource: string | string[] }
const glob = (pattern: string, value: string, caseless: boolean) =>
  new RegExp(
    `^${pattern
      .split('*')
      .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
    caseless ? 'i' : '',
  ).test(value)

function evaluate(statements: Statement[], action: string, resource = '*'): 'allow' | 'explicit_deny' | 'implicit_deny' {
  const hit = (s: Statement) => [s.Action].flat().some((a) => glob(a, action, true)) && [s.Resource].flat().some((r) => glob(r, resource, false))
  if (statements.some((s) => s.Effect === 'Deny' && hit(s))) return 'explicit_deny'
  return statements.some((s) => s.Effect === 'Allow' && hit(s)) ? 'allow' : 'implicit_deny'
}

const policy = (profiles: PermissionProfile[]) => {
  const t = buildTemplate({ brokerRoleArn: BROKER_ARN, externalId: 'sahaba-test', profiles }) as any
  return { role: t.Resources.SahabaReadOnlyRole.Properties, statements: t.Resources.SahabaReadOnlyRole.Properties.Policies[0].PolicyDocument.Statement as Statement[] }
}

const APIGW_RESOURCE: Record<string, string> = {
  'api-gateway.GetRestApis': 'arn:aws:apigateway:us-east-1::/restapis',
  'api-gateway.GetStages': 'arn:aws:apigateway:us-east-1::/restapis/a1b2c3/stages',
  'apigatewayv2.GetApis': 'arn:aws:apigateway:us-east-1::/apis',
  'apigatewayv2.GetStages': 'arn:aws:apigateway:us-east-1::/apis/a1b2c3/stages',
}
const resourceOf = (e: ApiEntry) => APIGW_RESOURCE[key(e.client, e.command)] ?? '*'
const profileOf = (e: ApiEntry) => COLLECTORS.find((c) => c.id === e.usedBy)?.profile ?? NON_COLLECTOR_PROFILE[e.usedBy]

const PROFILE_SETS: PermissionProfile[][] = [['basic'], DEFAULT_PROFILES, PERMISSION_PROFILES.filter((p) => p !== 'workload'), [...PERMISSION_PROFILES]]

describe('AWS API inventory', () => {
  it('lists exactly the SDK commands the Worker constructs', () => {
    const used = new Set(SOURCES.flatMap((f) => commandsIn(join(ROOT, f))))
    const listed = new Set(AWS_API_INVENTORY.map((e) => key(e.client, e.command)))
    expect(
      [...used].filter((u) => !listed.has(u)),
      'commands missing from the inventory',
    ).toEqual([])
    expect(
      [...listed].filter((l) => !used.has(l)),
      'inventory entries no code uses',
    ).toEqual([])
  })

  it('matches every collector declaration, so the template grants exactly what collectors call', () => {
    for (const c of COLLECTORS) {
      const fromInventory = new Set(AWS_API_INVENTORY.filter((e) => e.usedBy === c.id || (c.id === 'ecs-task-definitions' && e.usedBy === 'ecs' && c.actions.includes(e.action))).map((e) => e.action))
      expect([...new Set(c.actions)].sort(), c.id).toEqual([...fromInventory].sort())
    }
    for (const e of AWS_API_INVENTORY.filter((x) => !COLLECTORS.some((c) => c.id === x.usedBy))) {
      expect(Object.keys(NON_COLLECTOR_PROFILE), e.usedBy).toContain(e.usedBy)
      const p = NON_COLLECTOR_PROFILE[e.usedBy]
      if (p) expect(actionsFor([p]), e.action).toContain(e.action)
    }
  })

  it('names the scrubbed keys of every secret-bearing response, and scrubbing removes them', () => {
    const CANARY = 'CANARY-INVENTORY-51c0'
    for (const e of AWS_API_INVENTORY.filter((x) => x.sensitivity === 'secrets' || x.scrubbed)) {
      expect(e.scrubbed?.length, `${e.command} must name scrubbed keys`).toBeGreaterThan(0)
      for (const k of e.scrubbed!) {
        if (k === 'Endpoint') {
          expect(
            JSON.stringify(
              scrubResponse({
                Subscriptions: [
                  { Protocol: 'email', Endpoint: CANARY },
                  { Protocol: 'sms', Endpoint: CANARY },
                  { Protocol: 'https', Endpoint: CANARY },
                ],
              }),
            ),
          ).not.toContain(CANARY)
          continue
        }
        expect(DROP_KEYS.has(k), `${e.command}: ${k}`).toBe(true)
        const response = { Items: [{ Id: 'x', nested: { [k]: { value: CANARY, list: [CANARY] } }, [k]: CANARY }] }
        expect(JSON.stringify(scrubResponse(response)), `${e.command}: ${k}`).not.toContain(CANARY)
      }
    }
  })

  it('keeps collectors from constructing SDK clients themselves, so every response passes through scrubbing', () => {
    for (const f of readdirSync(join(ROOT, 'worker/cloud/collectors'))) expect(readFileSync(join(ROOT, 'worker/cloud/collectors', f), 'utf8'), f).not.toMatch(/new\s+\w+Client\(/)
  })

  it('is published in AWS_API_INVENTORY.md, generated from the code', () => {
    expect(readFileSync(join(ROOT, 'docs/cloud-intelligence/AWS_API_INVENTORY.md'), 'utf8')).toBe(renderInventory())
  })
})

describe('generated IAM policy', () => {
  it('allows each API only for profiles that need it', () => {
    for (const profiles of PROFILE_SETS) {
      const { statements } = policy(profiles)
      for (const e of AWS_API_INVENTORY.filter((x) => x.usedBy !== 'platform')) {
        const needed = AWS_API_INVENTORY.some((x) => x.action === e.action && profiles.includes(profileOf(x)!))
        const verdict = evaluate(statements, e.action, resourceOf(e))
        if (needed) expect(verdict, `${profiles.join('+')}: ${e.action}`).toBe('allow')
        else expect(verdict, `${profiles.join('+')}: ${e.action}`).not.toBe('allow')
      }
    }
  })

  it('explicitly denies secret-bearing workload APIs without the workload profile, and data-plane reads always', () => {
    for (const profiles of PROFILE_SETS) {
      const { statements } = policy(profiles)
      for (const a of SENSITIVE_METADATA_ACTIONS) expect(evaluate(statements, a), `${profiles.join('+')}: ${a}`).toBe(profiles.includes('workload') ? 'allow' : 'explicit_deny')
      for (const a of DATA_DENY_ACTIONS) expect(evaluate(statements, a), a).toBe('explicit_deny')
      for (const a of ['s3:PutObject', 'ec2:TerminateInstances', 'iam:CreateAccessKey', 'iam:PassRole', 'kms:Decrypt', 'secretsmanager:GetSecretValue', 'sts:AssumeRole', 'lambda:InvokeFunction'])
        expect(evaluate(statements, a), a).not.toBe('allow')
    }
  })

  it('scopes apigateway:GET to API and stage listings', () => {
    const { statements } = policy([...PERMISSION_PROFILES])
    const at = (path: string) => evaluate(statements, 'apigateway:GET', `arn:aws:apigateway:eu-west-1::${path}`)
    expect(at('/restapis')).toBe('allow')
    expect(at('/apis/x/stages')).toBe('allow')
    for (const p of ['/apikeys', '/apikeys/k1', '/restapis/x/stages/prod/exports/swagger', '/apis/x/exports/OAS30', '/domainnames/example.com']) expect(at(p), p).toBe('explicit_deny')
    for (const p of ['/usageplans', '/restapis/x/resources', '/restapis/x/deployments', '/clientcertificates']) expect(at(p), p).toBe('implicit_deny')
  })

  it('grants read verbs only, without wildcards, through a role only the broker can assume with the ExternalId', () => {
    const { role, statements } = policy([...PERMISSION_PROFILES])
    for (const s of statements.filter((x) => x.Effect === 'Allow'))
      for (const a of [s.Action].flat()) {
        expect(a, a).not.toContain('*')
        expect(a.split(':')[1], a).toMatch(/^(Describe|Get|List|GET$)/)
      }
    expect(role.ManagedPolicyArns).toBeUndefined()
    expect(role.MaxSessionDuration).toBe(3600)
    expect(role.AssumeRolePolicyDocument.Statement).toEqual([{ Effect: 'Allow', Principal: { AWS: BROKER_ARN }, Action: 'sts:AssumeRole', Condition: { StringEquals: { 'sts:ExternalId': 'sahaba-test' } } }])
  })
})

describe('workload profile', () => {
  beforeEach(() => {
    resetCredentialCache()
    resetSessions()
    for (const k of ['log', 'warn', 'error'] as const) vi.spyOn(console, k).mockImplementation(() => undefined)
    mockSts({ accountId: ACCOUNT })
  })
  afterEach(() => vi.restoreAllMocks())

  it('never sends a workload API call in scans of every profile set without it', async () => {
    const workloadOnly = new Set(AWS_API_INVENTORY.filter((e) => profileOf(e) === 'workload' && !AWS_API_INVENTORY.some((x) => x.action === e.action && profileOf(x) !== 'workload')).map((e) => key(e.client, e.command)))
    expect(workloadOnly).toEqual(new Set(['lambda.ListFunctions', 'lambda.ListEventSourceMappings', 'lambda.GetFunctionConcurrency', 'ecs.DescribeTaskDefinition', 'sfn.ListStateMachines', 'sfn.DescribeStateMachine']))
    const clientOf: Record<string, string> = { LambdaClient: 'lambda', ECSClient: 'ecs', SFNClient: 'sfn' }
    for (const profiles of PROFILE_SETS.filter((p) => !p.includes('workload'))) {
      const env = await testEnv()
      const mocks = mockAllClients()
      mocks.EC2Client.on(DescribeRegionsCommand).resolves({ Regions: [{ RegionName: 'us-east-1' }] })
      const c = (await call(env, USER_A, 'POST', '/api/cloud/connections', { label: 'W', profiles })).data.connection
      await call(env, USER_A, 'POST', `/api/cloud/connections/${c.id}/validate`, { roleArn: `arn:aws:iam::${ACCOUNT}:role/SahabaCloudIntelligenceReadOnly` })
      expect((await call(env, USER_A, 'POST', `/api/cloud/connections/${c.id}/scans`)).status).toBe(202)
      const sent = Object.entries(mocks).flatMap(([name, m]) => m.calls().map((x) => key(clientOf[name] ?? name, (x.args[0] as { constructor: { name: string } }).constructor.name.replace(/Command$/, ''))))
      expect(sent.length).toBeGreaterThan(20)
      expect(
        sent.filter((s) => workloadOnly.has(s)),
        profiles.join('+'),
      ).toEqual([])
    }
  })
})
