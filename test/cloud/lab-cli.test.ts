import { describe, expect, it } from 'vitest'
import { runCli, tokenize } from '../../src/cloud/labCli.ts'
import { applyAction, SandboxAction, seedState, settle, TRANSITION_MS } from '../../src/cloud/sandbox.ts'

/** Runs a command and, for write commands, validates and applies the action exactly as the server does. */
function exec(line: string, s = seedState(0), now = 10) {
  const r = runCli(line, s, now)
  if (r.kind !== 'action') return { r, s }
  const parsed = SandboxAction.safeParse(r.action)
  expect(parsed.success, JSON.stringify(r.action)).toBe(true)
  applyAction(s, parsed.data!, now)
  return { r, s, after: r.after?.(s) }
}

describe('lab terminal', () => {
  it('tokenizes quoted words', () => {
    expect(tokenize(`aws ec2 run-instances --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=web 2}]'`)).toEqual(['aws', 'ec2', 'run-instances', '--tag-specifications', 'ResourceType=instance,Tags=[{Key=Name,Value=web 2}]'])
  })

  it('answers read commands in AWS CLI shape', () => {
    const s = seedState(0)
    const r = runCli('aws ec2 describe-instances', s)
    expect(r.kind).toBe('output')
    const data = JSON.parse((r as { text: string }).text)
    expect(data.Reservations[0].Instances[0].Tags[0].Value).toBe('legacy-app')
    expect((runCli('aws s3 ls', s) as { text: string }).text.split('\n')).toHaveLength(2)
    expect(JSON.parse((runCli('aws sts get-caller-identity', s) as { text: string }).text).Account).toBe('000000000000')
    expect(JSON.parse((runCli('aws iam list-access-keys --user-name deploy-bot', s) as { text: string }).text).AccessKeyMetadata).toHaveLength(1)
  })

  it('turns write commands into validated lab actions', () => {
    const s = seedState(0)
    const sg = s.securityGroups.find((g) => g.name === 'launch-wizard-1')!
    exec(`aws ec2 revoke-security-group-ingress --group-id ${sg.id} --protocol tcp --port 22 --cidr 0.0.0.0/0`, s)
    expect(sg.ingress).toHaveLength(0)
    exec(`aws ec2 authorize-security-group-ingress --group-id ${sg.id} --protocol tcp --port 443 --cidr 0.0.0.0/0`, s)
    expect(sg.ingress[0]).toMatchObject({ fromPort: 443, toPort: 443 })
    const { after } = exec(`aws ec2 run-instances --image-id al2023 --instance-type t4g.micro --security-group-ids ${sg.id} --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=api}]'`, s)
    const api = s.instances.find((i) => i.name === 'api')!
    expect(api).toMatchObject({ type: 't4g.micro', imdsv2: true, state: 'pending' })
    expect(JSON.parse(after!).Instances[0].InstanceId).toBe(api.id)
    settle(s, 10 + TRANSITION_MS)
    exec(`aws ec2 stop-instances --instance-ids ${api.id}`, s, 20 + TRANSITION_MS)
    expect(api.state).toBe('stopping')
    exec('aws rds modify-db-instance --db-instance-identifier app-db --no-publicly-accessible --backup-retention-period 7 --apply-immediately', s)
    expect(s.databases![0]).toMatchObject({ public: false, backupDays: 7 })
    exec('aws s3 mb s3://my-lab-bucket-1', s)
    expect(s.buckets!.find((b) => b.name === 'my-lab-bucket-1')).toMatchObject({ blockPublic: true })
    const site = s.buckets![0]
    exec(`aws s3api delete-bucket-policy --bucket ${site.name}`, s)
    exec(`aws s3api put-public-access-block --bucket ${site.name} --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true`, s)
    expect(site).toMatchObject({ publicRead: false, blockPublic: true })
    const created = exec('aws iam create-access-key --user-name old-intern', s)
    expect(JSON.parse(created.after!).AccessKey.SecretAccessKey).toMatch(/simulated/)
    exec('aws iam update-account-password-policy --minimum-password-length 14 --require-symbols --require-numbers', s)
    expect(s.iam!.passwordPolicy).toBe('strong')
  })

  it('reports usage errors without throwing', () => {
    const s = seedState(0)
    expect(runCli('ls -la', s)).toMatchObject({ kind: 'error', code: 'not_aws' })
    expect(runCli('aws ec2 reboot-everything', s)).toMatchObject({ kind: 'error', code: 'unknown_command' })
    expect(runCli('aws ec2 stop-instances', s)).toMatchObject({ kind: 'error', code: 'missing_arg', detail: '--instance-ids' })
    expect(runCli('aws ec2 stop-instances --instance-ids i-0aaaaaaaaaaaaaaaa i-0bbbbbbbbbbbbbbbb', s)).toMatchObject({ kind: 'error', code: 'one_at_a_time' })
    expect(runCli('aws ec2 run-instances --image-id windows --security-group-ids sg-1', s)).toMatchObject({ kind: 'error', code: 'bad_value' })
    expect(runCli('help', s).kind).toBe('help')
  })
})
