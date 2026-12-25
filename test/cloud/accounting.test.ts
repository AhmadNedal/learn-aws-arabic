/**
 * Per-step AWS request accounting against a local HTTP server, with the real SDK v3 retry loop and middleware
 * (aws-sdk-client-mock would bypass both). Every case checks that the HTTP requests the server received equal the
 * HTTP attempts the application counted. Nothing here contacts AWS.
 */
import { DescribeVpcsCommand, EC2Client } from '@aws-sdk/client-ec2'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { assumeCustomerRole, classifyAttempt, makeClient, RequestBudget, resetCredentialCache } from '../../worker/cloud/aws.ts'
import type { CloudEnv } from '../../worker/cloud/core.ts'
import { ACCOUNT } from '../helpers/fixtures.ts'

type Reply = { status: number; body: string; delayMs?: number }
let server: Server
let endpoint = ''
let script: Reply[] = []
let seen: { op: string; body: string }[] = []

const ok = (op: string, extra = '') => `<${op}Response xmlns="http://ec2.amazonaws.com/doc/2016-11-15/"><requestId>r</requestId><vpcSet/>${extra}</${op}Response>`
const ec2Error = (code: string) => `<?xml version="1.0" encoding="UTF-8"?><Response><Errors><Error><Code>${code}</Code><Message>test</Message></Error></Errors><RequestID>r</RequestID></Response>`
const sts = (op: string) =>
  op === 'AssumeRole'
    ? `<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><AssumeRoleResult><Credentials><AccessKeyId>ASIATEST</AccessKeyId><SecretAccessKey>fake</SecretAccessKey><SessionToken>fake</SessionToken><Expiration>2099-01-01T00:00:00Z</Expiration></Credentials><AssumedRoleUser><Arn>arn:aws:sts::${ACCOUNT}:assumed-role/r/s</Arn><AssumedRoleId>id</AssumedRoleId></AssumedRoleUser></AssumeRoleResult><ResponseMetadata><RequestId>r</RequestId></ResponseMetadata></AssumeRoleResponse>`
    : `<GetCallerIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><GetCallerIdentityResult><Arn>arn:aws:sts::${ACCOUNT}:assumed-role/r/s</Arn><UserId>u</UserId><Account>${ACCOUNT}</Account></GetCallerIdentityResult><ResponseMetadata><RequestId>r</RequestId></ResponseMetadata></GetCallerIdentityResponse>`

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      const op = /Action=(\w+)/.exec(body)?.[1] ?? String(req.headers['x-amz-target'] ?? 'unknown')
      seen.push({ op, body })
      // The customer role enforces its ExternalId: the platform's random probe ExternalId is refused.
      if (op === 'AssumeRole' && /ExternalId=sahaba-probe-/.test(body)) {
        res.writeHead(403, { 'content-type': 'text/xml' })
        res.end('<ErrorResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><Error><Type>Sender</Type><Code>AccessDenied</Code><Message>denied</Message></Error><RequestId>r</RequestId></ErrorResponse>')
        return
      }
      if (op === 'AssumeRole' || op === 'GetCallerIdentity') {
        res.writeHead(200, { 'content-type': 'text/xml' })
        res.end(sts(op))
        return
      }
      const r = script.shift() ?? { status: 200, body: ok(op) }
      const send = () => {
        if (res.destroyed) return
        res.writeHead(r.status, { 'content-type': 'text/xml' })
        res.end(r.body)
      }
      if (r.delayMs) setTimeout(send, r.delayMs)
      else send()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))
beforeEach(() => {
  script = []
  seen = []
  resetCredentialCache()
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

const client = (budget: RequestBudget) => makeClient(EC2Client, { region: 'us-east-1', credentials: { accessKeyId: 'AKIATEST', secretAccessKey: 'fake' }, endpoint }, budget)

describe('request accounting', () => {
  it('counts a throttled attempt and its retry as two HTTP requests of one logical operation', async () => {
    const budget = new RequestBudget(100)
    script = [{ status: 429, body: ec2Error('RequestLimitExceeded') }]
    await client(budget).send(new DescribeVpcsCommand({}))
    expect(budget.stats).toMatchObject({ operations: 1, httpAttempts: 2, retries: 1, throttled: 1, serverErrors: 0, byOperation: { 'EC2.DescribeVpcs': 2 } })
    expect(budget.used).toBe(2)
    expect(seen).toHaveLength(budget.stats.httpAttempts)
  })

  it('accounts for retry exhaustion on server errors', async () => {
    const budget = new RequestBudget(100)
    script = Array.from({ length: 4 }, () => ({ status: 503, body: ec2Error('Unavailable') }))
    await expect(client(budget).send(new DescribeVpcsCommand({}))).rejects.toBeDefined()
    expect(budget.stats).toMatchObject({ operations: 1, httpAttempts: 4, retries: 3, serverErrors: 4, throttled: 0 })
    expect(seen).toHaveLength(4)
  })

  it('does not retry access denied and classifies it as a client error', async () => {
    const budget = new RequestBudget(100)
    script = [{ status: 403, body: ec2Error('UnauthorizedOperation') }]
    await expect(client(budget).send(new DescribeVpcsCommand({}))).rejects.toMatchObject({ name: 'UnauthorizedOperation' })
    expect(budget.stats).toMatchObject({ operations: 1, httpAttempts: 1, retries: 0, clientErrors: 1 })
    expect(seen).toHaveLength(1)
  })

  it('marks follow-up pages of a paginated operation', async () => {
    const budget = new RequestBudget(100)
    const ec2 = client(budget)
    await ec2.send(new DescribeVpcsCommand({ MaxResults: 5 }))
    await ec2.send(new DescribeVpcsCommand({ MaxResults: 5, NextToken: 'page-2' }))
    expect(budget.stats).toMatchObject({ operations: 2, paginatedOperations: 1, httpAttempts: 2 })
    expect(seen).toHaveLength(2)
  })

  it('counts retries against the request budget and stops before exceeding it', async () => {
    const budget = new RequestBudget(2)
    script = Array.from({ length: 4 }, () => ({ status: 503, body: ec2Error('Unavailable') }))
    await expect(client(budget).send(new DescribeVpcsCommand({}))).rejects.toMatchObject({ name: 'RequestBudgetExceeded' })
    expect(budget.stats.httpAttempts).toBe(2)
    expect(seen).toHaveLength(2)
  })

  it('counts aborted in-flight requests and refused requests after cancellation', async () => {
    const budget = new RequestBudget(100)
    script = [{ status: 200, body: ok('DescribeVpcs'), delayMs: 3000 }]
    const ec2 = client(budget)
    const p = ec2.send(new DescribeVpcsCommand({}))
    setTimeout(() => budget.cancel(), 50)
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(() => ec2.send(new DescribeVpcsCommand({}))).toThrow(expect.objectContaining({ name: 'ScanCancelled' }))
    expect(budget.stats).toMatchObject({ operations: 1, httpAttempts: 1, cancelled: 2, networkErrors: 0 })
    expect(seen).toHaveLength(1)
  })

  it('counts STS separately: four requests on a cold cache, three when the broker session is cached (one is the ExternalId probe)', async () => {
    const env = {
      SAHABA_AWS_ACCESS_KEY_ID: 'AKIATEST',
      SAHABA_AWS_SECRET_ACCESS_KEY: 'fake',
      SAHABA_BROKER_ROLE_ARN: 'arn:aws:iam::999999999999:role/SahabaScanBroker',
      CLOUD_AWS_ENDPOINT: endpoint,
      CLOUD_ALLOW_ENDPOINT_OVERRIDE: 'true',
    } as CloudEnv
    const role = `arn:aws:iam::${ACCOUNT}:role/SahabaCloudIntelligenceReadOnly`
    const cold = new RequestBudget(100)
    await assumeCustomerRole(env, role, 'sahaba-x', 'sahaba-scan', cold)
    expect(cold.stats).toMatchObject({ operations: 4, stsOperations: 4, httpAttempts: 4, stsAttempts: 4, byOperation: { 'STS.AssumeRole': 3, 'STS.GetCallerIdentity': 1 } })
    const warm = new RequestBudget(100)
    await assumeCustomerRole(env, role, 'sahaba-x', 'sahaba-scan', warm)
    expect(warm.stats).toMatchObject({ stsOperations: 3, stsAttempts: 3 })
    expect(seen).toHaveLength(7)
    // Accounting records operation names and counts only: nothing from request bodies or credentials.
    expect(JSON.stringify([cold.stats, warm.stats])).not.toMatch(/AKIATEST|fake|ExternalId|sahaba-x/)
  })

  it('classifies attempt failures from error name and status only', () => {
    expect(classifyAttempt({ name: 'ThrottlingException', $metadata: { httpStatusCode: 400 } })).toBe('throttled')
    expect(classifyAttempt({ name: 'Unknown', $metadata: { httpStatusCode: 429 } })).toBe('throttled')
    expect(classifyAttempt({ name: 'SlowDown', $metadata: { httpStatusCode: 503 } })).toBe('throttled')
    expect(classifyAttempt({ name: 'InternalError', $metadata: { httpStatusCode: 500 } })).toBe('server_error')
    expect(classifyAttempt({ name: 'AccessDenied', $metadata: { httpStatusCode: 403 } })).toBe('client_error')
    expect(classifyAttempt({ name: 'TimeoutError' })).toBe('network_error')
    expect(classifyAttempt({ name: 'AbortError' })).toBe('cancelled')
  })
})
