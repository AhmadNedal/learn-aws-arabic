/**
 * Permission profiles and the CloudFormation template customers deploy to create the read-only role.
 * Actions come from the collector registry, so the template and the code cannot drift apart (tested).
 */
import { PERMISSION_PROFILES, type PermissionProfile } from '../../src/cloud/model.ts'
import { COLLECTORS } from './collectors/registry.ts'

export const TEMPLATE_VERSION = 1
export const ROLE_NAME = 'SahabaCloudIntelligenceReadOnly'
/** Role chaining caps the session at one hour; Sahaba requests 15 minutes. */
export const SESSION_SECONDS = 900

/** Actions that do not belong to a collector. */
const EXTRA_ACTIONS: Record<PermissionProfile, string[]> = {
  basic: ['ec2:DescribeRegions'],
  security: [],
  cost: ['ce:GetCostAndUsage', 'ce:GetCostForecast'],
  performance: ['cloudwatch:GetMetricData'],
  reliability: [],
  workload: [],
}

/** Explicit deny for data-plane reads. Defense in depth: none of these are granted, and the deny keeps it so if the role is edited. */
export const DATA_DENY_ACTIONS = [
  's3:GetObject',
  's3:GetObjectVersion',
  'dynamodb:GetItem',
  'dynamodb:BatchGetItem',
  'dynamodb:Query',
  'dynamodb:Scan',
  'secretsmanager:GetSecretValue',
  'ssm:GetParameter',
  'ssm:GetParameters',
  'ssm:GetParametersByPath',
  'kms:Decrypt',
  'lambda:GetFunction',
  'sqs:ReceiveMessage',
  'rds-data:ExecuteStatement',
  'athena:GetQueryResults',
  'ec2:DescribeInstanceAttribute',
  'ec2:GetLaunchTemplateData',
  'ec2:DescribeLaunchTemplateVersions',
  'lambda:GetFunctionConfiguration',
  'lambda:ListVersionsByFunction',
  'cloudformation:GetTemplate',
  // Reads that return secret values, logs, user data or payloads if a broader policy is ever attached to this role.
  'ssm:GetParameterHistory',
  'secretsmanager:BatchGetSecretValue',
  'dynamodb:PartiQLSelect',
  'logs:GetLogEvents',
  'logs:FilterLogEvents',
  'logs:StartQuery',
  'logs:GetQueryResults',
  'ec2:GetPasswordData',
  'ec2:GetConsoleOutput',
  'ec2:GetConsoleScreenshot',
  'autoscaling:DescribeLaunchConfigurations',
  'ecs:DescribeTasks',
  'states:GetExecutionHistory',
  'states:DescribeExecution',
  'kinesis:GetRecords',
  'glue:GetConnection',
  'glue:GetConnections',
  'codebuild:BatchGetProjects',
]

/** APIs that return application environment variables or definitions. Granted only with the `workload` profile, denied otherwise. */
export const SENSITIVE_METADATA_ACTIONS = ['lambda:ListFunctions', 'ecs:DescribeTaskDefinition', 'states:DescribeStateMachine']

/** API Gateway uses one IAM action for every read, so access is scoped by resource path to the APIs and stages Sahaba lists. */
export const APIGATEWAY_READ_RESOURCES = ['arn:aws:apigateway:*::/restapis', 'arn:aws:apigateway:*::/restapis/*/stages', 'arn:aws:apigateway:*::/apis', 'arn:aws:apigateway:*::/apis/*/stages']
export const APIGATEWAY_DENY_RESOURCES = [
  'arn:aws:apigateway:*::/apikeys',
  'arn:aws:apigateway:*::/apikeys/*',
  'arn:aws:apigateway:*::/restapis/*/stages/*/exports/*',
  'arn:aws:apigateway:*::/apis/*/exports/*',
  'arn:aws:apigateway:*::/domainnames/*',
]

export const PROFILE_DESCRIPTIONS: Record<PermissionProfile, string> = {
  basic: 'Inventory of compute, network, storage, databases and integration services (configuration only).',
  security: 'IAM principals and policies, KMS, CloudTrail and AWS Config status.',
  cost: 'Cost Explorer daily cost and forecast. Each Cost Explorer request is billed by AWS at USD 0.01.',
  performance: 'CloudWatch metric statistics for utilization analysis.',
  reliability: 'AWS Backup plans, vaults and protected resources.',
  workload: 'Lambda functions, ECS task definitions and Step Functions. These AWS APIs return application environment variables and definitions; Sahaba discards the values on receipt and never stores them.',
}

export function actionsFor(profiles: PermissionProfile[]): string[] {
  const set = new Set<string>()
  for (const p of profiles) {
    for (const c of COLLECTORS) if (c.profile === p) for (const a of c.actions) set.add(a)
    for (const a of EXTRA_ACTIONS[p]) set.add(a)
  }
  return [...set].sort()
}

export function normalizeProfiles(input: readonly string[]): PermissionProfile[] {
  const set = new Set(input.filter((p): p is PermissionProfile => (PERMISSION_PROFILES as readonly string[]).includes(p)))
  set.add('basic')
  return PERMISSION_PROFILES.filter((p) => set.has(p))
}

export interface TemplateInput {
  brokerRoleArn: string
  externalId: string
  profiles: PermissionProfile[]
}

/** Builds the CloudFormation template (JSON) for one connection. */
export function buildTemplate({ brokerRoleArn, externalId, profiles }: TemplateInput) {
  const actions = actionsFor(profiles)
  return {
    AWSTemplateFormatVersion: '2010-09-09',
    Description: `Sahaba Cloud Intelligence read-only role (template v${TEMPLATE_VERSION}). Grants read access to resource configuration (no data, secrets or logs are readable). Delete this stack to revoke access.`,
    Metadata: { SahabaTemplateVersion: TEMPLATE_VERSION, Profiles: profiles },
    Resources: {
      SahabaReadOnlyRole: {
        Type: 'AWS::IAM::Role',
        Properties: {
          RoleName: ROLE_NAME,
          Description: 'Read-only access for Sahaba Cloud Intelligence',
          MaxSessionDuration: 3600,
          AssumeRolePolicyDocument: {
            Version: '2012-10-17',
            Statement: [{ Effect: 'Allow', Principal: { AWS: brokerRoleArn }, Action: 'sts:AssumeRole', Condition: { StringEquals: { 'sts:ExternalId': externalId } } }],
          },
          Policies: [
            {
              PolicyName: 'SahabaReadOnly',
              PolicyDocument: {
                Version: '2012-10-17',
                Statement: [
                  { Sid: 'ReadConfiguration', Effect: 'Allow', Action: actions.filter((a) => a !== 'apigateway:GET'), Resource: '*' },
                  ...(actions.includes('apigateway:GET') ? [{ Sid: 'ReadApiGatewayConfiguration', Effect: 'Allow', Action: 'apigateway:GET', Resource: APIGATEWAY_READ_RESOURCES }] : []),
                  { Sid: 'DenyDataAccess', Effect: 'Deny', Action: DATA_DENY_ACTIONS, Resource: '*' },
                  ...(profiles.includes('workload') ? [] : [{ Sid: 'DenyWorkloadSecrets', Effect: 'Deny', Action: SENSITIVE_METADATA_ACTIONS, Resource: '*' }]),
                  // apigateway:GET on '*' would also return API key values and exported definitions.
                  { Sid: 'DenyApiGatewaySecrets', Effect: 'Deny', Action: 'apigateway:GET', Resource: APIGATEWAY_DENY_RESOURCES },
                ],
              },
            },
          ],
          Tags: [{ Key: 'ManagedBy', Value: 'Sahaba' }],
        },
      },
    },
    Outputs: { RoleArn: { Description: 'Paste this ARN into Sahaba', Value: { 'Fn::GetAtt': ['SahabaReadOnlyRole', 'Arn'] } } },
  }
}

/** Account ID of the platform, taken from the broker role ARN. */
export function platformAccountId(brokerRoleArn: string | undefined): string | null {
  const m = /^arn:aws:iam::(\d{12}):role\//.exec(brokerRoleArn ?? '')
  return m ? m[1] : null
}
