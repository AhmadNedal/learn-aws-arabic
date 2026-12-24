/**
 * Inventory of every AWS API Sahaba calls, with its IAM action and what its response can contain.
 *
 * Tests keep this list exact: every SDK command constructed in the Worker must appear here (static check of the source),
 * every entry's action must be granted by the template only for the profiles that need it, and every API whose response
 * can hold secrets must name the response keys that scrubResponse removes. docs/cloud-intelligence/AWS_API_INVENTORY.md
 * is generated from this file (scripts/generate-api-inventory.ts).
 */
import type { PermissionProfile } from '../../src/cloud/model.ts'

/**
 * - config: configuration metadata (names, IDs, settings, tags chosen by the customer).
 * - personal: can contain personal data such as people's names, e-mail addresses or phone numbers.
 * - secrets: can contain application secrets (environment variables, header values, literal payloads).
 * - financial: billing data.
 * - credentials: temporary AWS credentials (platform STS calls only).
 */
export type Sensitivity = 'config' | 'personal' | 'secrets' | 'financial' | 'credentials'

export interface ApiEntry {
  /** Collector id, or `metrics`, `costs`, `connections` or `platform` for calls outside collectors. */
  usedBy: string
  /** SDK client package suffix, as in @aws-sdk/client-<client>. */
  client: string
  /** SDK command name without the Command suffix. */
  command: string
  /** IAM action that authorizes the call. */
  action: string
  sensitivity: Sensitivity
  /** Response keys removed by scrubResponse before any Sahaba code reads the response (required for `secrets`). */
  scrubbed?: string[]
  note?: string
}

const e = (usedBy: string, client: string, command: string, action: string, sensitivity: Sensitivity = 'config', more: Partial<ApiEntry> = {}): ApiEntry => ({ usedBy, client, command, action, sensitivity, ...more })

export const AWS_API_INVENTORY: ApiEntry[] = [
  e('platform', 'sts', 'AssumeRole', 'sts:AssumeRole', 'credentials', { note: 'Broker and customer role sessions. Credentials stay in Worker memory for one step and are never stored or logged.' }),
  e('platform', 'sts', 'GetCallerIdentity', 'sts:GetCallerIdentity', 'config', { note: 'Verifies the assumed identity belongs to the expected account. Needs no permission.' }),
  e('connections', 'ec2', 'DescribeRegions', 'ec2:DescribeRegions'),

  e('ec2-network', 'ec2', 'DescribeVpcs', 'ec2:DescribeVpcs'),
  e('ec2-network', 'ec2', 'DescribeSubnets', 'ec2:DescribeSubnets'),
  e('ec2-network', 'ec2', 'DescribeRouteTables', 'ec2:DescribeRouteTables'),
  e('ec2-network', 'ec2', 'DescribeInternetGateways', 'ec2:DescribeInternetGateways'),
  e('ec2-network', 'ec2', 'DescribeNatGateways', 'ec2:DescribeNatGateways'),
  e('ec2-network', 'ec2', 'DescribeSecurityGroups', 'ec2:DescribeSecurityGroups', 'config', { note: 'Rule descriptions are free text and are not stored; protocols, ports, CIDRs and referenced groups are.' }),
  e('ec2-network', 'ec2', 'DescribeNetworkAcls', 'ec2:DescribeNetworkAcls'),
  e('ec2-network', 'ec2', 'DescribeAddresses', 'ec2:DescribeAddresses'),
  e('ec2-network', 'ec2', 'DescribeFlowLogs', 'ec2:DescribeFlowLogs'),
  e('ec2-network', 'ec2', 'DescribeVpcEndpoints', 'ec2:DescribeVpcEndpoints', 'config', { note: 'Endpoint policy documents are returned but not stored.' }),
  e('ec2-compute', 'ec2', 'DescribeInstances', 'ec2:DescribeInstances', 'config', { note: 'Does not return user data; ec2:DescribeInstanceAttribute is explicitly denied.' }),
  e('ec2-compute', 'ec2', 'DescribeVolumes', 'ec2:DescribeVolumes'),
  e('ec2-compute', 'ec2', 'DescribeSnapshots', 'ec2:DescribeSnapshots'),
  e('ec2-compute', 'ec2', 'GetEbsEncryptionByDefault', 'ec2:GetEbsEncryptionByDefault'),
  e('autoscaling', 'auto-scaling', 'DescribeAutoScalingGroups', 'autoscaling:DescribeAutoScalingGroups', 'config', { note: 'Launch template references only; launch template data is explicitly denied.' }),

  e('lambda', 'lambda', 'ListFunctions', 'lambda:ListFunctions', 'secrets', { scrubbed: ['Environment'], note: 'Returns environment variables. Opt-in workload profile only; only the variable count is kept.' }),
  e('lambda', 'lambda', 'ListEventSourceMappings', 'lambda:ListEventSourceMappings'),
  e('lambda', 'lambda', 'GetFunctionConcurrency', 'lambda:GetFunctionConcurrency'),
  e('ecs', 'ecs', 'ListClusters', 'ecs:ListClusters'),
  e('ecs', 'ecs', 'DescribeClusters', 'ecs:DescribeClusters'),
  e('ecs', 'ecs', 'ListServices', 'ecs:ListServices'),
  e('ecs', 'ecs', 'DescribeServices', 'ecs:DescribeServices', 'config', { note: 'Service definitions reference the task definition by ARN; container environments are not part of this response.' }),
  e('ecs-task-definitions', 'ecs', 'DescribeTaskDefinition', 'ecs:DescribeTaskDefinition', 'secrets', {
    scrubbed: ['environment', 'environmentFiles', 'secrets', 'repositoryCredentials'],
    note: 'Returns container environment variables and secret references. Opt-in workload profile only; only counts are kept.',
  }),
  e('eks', 'eks', 'ListClusters', 'eks:ListClusters'),
  e('eks', 'eks', 'DescribeCluster', 'eks:DescribeCluster', 'config', { note: 'Includes the cluster CA certificate, which is public; it is not stored.' }),
  e('eks', 'eks', 'ListNodegroups', 'eks:ListNodegroups'),
  e('eks', 'eks', 'DescribeNodegroup', 'eks:DescribeNodegroup'),
  e('efs', 'efs', 'DescribeFileSystems', 'elasticfilesystem:DescribeFileSystems'),
  e('efs', 'efs', 'DescribeMountTargets', 'elasticfilesystem:DescribeMountTargets'),
  e('rds', 'rds', 'DescribeDBInstances', 'rds:DescribeDBInstances', 'config', { note: 'Returns the master user name (never a password); it is not stored.' }),
  e('rds', 'rds', 'DescribeDBClusters', 'rds:DescribeDBClusters', 'config', { note: 'Returns the master user name (never a password); it is not stored.' }),
  e('dynamodb', 'dynamodb', 'ListTables', 'dynamodb:ListTables'),
  e('dynamodb', 'dynamodb', 'DescribeTable', 'dynamodb:DescribeTable', 'config', { note: 'Schema and settings only; item reads are explicitly denied.' }),
  e('dynamodb', 'dynamodb', 'DescribeContinuousBackups', 'dynamodb:DescribeContinuousBackups'),
  e('elasticache', 'elasticache', 'DescribeCacheClusters', 'elasticache:DescribeCacheClusters', 'config', { note: 'Reports whether an auth token is enabled, never the token.' }),
  e('elasticache', 'elasticache', 'DescribeReplicationGroups', 'elasticache:DescribeReplicationGroups'),
  e('elbv2', 'elastic-load-balancing-v2', 'DescribeLoadBalancers', 'elasticloadbalancing:DescribeLoadBalancers'),
  e('elbv2', 'elastic-load-balancing-v2', 'DescribeLoadBalancerAttributes', 'elasticloadbalancing:DescribeLoadBalancerAttributes'),
  e('elbv2', 'elastic-load-balancing-v2', 'DescribeListeners', 'elasticloadbalancing:DescribeListeners'),
  e('elbv2', 'elastic-load-balancing-v2', 'DescribeTargetGroups', 'elasticloadbalancing:DescribeTargetGroups'),
  e('elbv2', 'elastic-load-balancing-v2', 'DescribeTargetHealth', 'elasticloadbalancing:DescribeTargetHealth'),
  e('apigateway', 'api-gateway', 'GetRestApis', 'apigateway:GET', 'config', { note: 'Resource-scoped to /restapis; API keys, exports and domain names are explicitly denied.' }),
  e('apigateway', 'api-gateway', 'GetStages', 'apigateway:GET', 'secrets', { scrubbed: ['variables'], note: 'Stage variables can hold secrets. Enabled by default; removed on receipt.' }),
  e('apigateway', 'apigatewayv2', 'GetApis', 'apigateway:GET'),
  e('apigateway', 'apigatewayv2', 'GetStages', 'apigateway:GET', 'secrets', { scrubbed: ['StageVariables'], note: 'Stage variables can hold secrets. Enabled by default; removed on receipt.' }),
  e('acm', 'acm', 'ListCertificates', 'acm:ListCertificates'),
  e('acm', 'acm', 'DescribeCertificate', 'acm:DescribeCertificate', 'config', { note: 'Certificate metadata and domain names; private keys are never returned by this API.' }),
  e('sqs', 'sqs', 'ListQueues', 'sqs:ListQueues'),
  e('sqs', 'sqs', 'GetQueueAttributes', 'sqs:GetQueueAttributes', 'config', { note: 'Queue settings and policy; message reads are explicitly denied.' }),
  e('sns', 'sns', 'ListTopics', 'sns:ListTopics'),
  e('sns', 'sns', 'GetTopicAttributes', 'sns:GetTopicAttributes'),
  e('sns', 'sns', 'ListSubscriptions', 'sns:ListSubscriptions', 'personal', { scrubbed: ['Endpoint'], note: 'E-mail, SMS and HTTP endpoints are removed on receipt; only SQS and Lambda endpoint ARNs are kept.' }),
  e('eventbridge', 'eventbridge', 'ListEventBuses', 'events:ListEventBuses'),
  e('eventbridge', 'eventbridge', 'ListRules', 'events:ListRules'),
  e('eventbridge', 'eventbridge', 'ListTargetsByRule', 'events:ListTargetsByRule', 'secrets', {
    scrubbed: ['Input', 'InputTransformer', 'HttpParameters'],
    note: 'Literal payloads and HTTP header or query values can hold secrets. Enabled by default; removed on receipt.',
  }),
  e('stepfunctions', 'sfn', 'ListStateMachines', 'states:ListStateMachines'),
  e('stepfunctions', 'sfn', 'DescribeStateMachine', 'states:DescribeStateMachine', 'secrets', {
    scrubbed: ['definition'],
    note: 'Definitions can embed literal parameters. Opt-in workload profile only; reduced to referenced ARNs.',
  }),
  e('kms', 'kms', 'ListKeys', 'kms:ListKeys'),
  e('kms', 'kms', 'DescribeKey', 'kms:DescribeKey'),
  e('kms', 'kms', 'GetKeyRotationStatus', 'kms:GetKeyRotationStatus'),
  e('cloudtrail', 'cloudtrail', 'DescribeTrails', 'cloudtrail:DescribeTrails'),
  e('cloudtrail', 'cloudtrail', 'GetTrailStatus', 'cloudtrail:GetTrailStatus'),
  e('cloudtrail', 'cloudtrail', 'GetEventSelectors', 'cloudtrail:GetEventSelectors'),
  e('config', 'config-service', 'DescribeConfigurationRecorders', 'config:DescribeConfigurationRecorders'),
  e('config', 'config-service', 'DescribeConfigurationRecorderStatus', 'config:DescribeConfigurationRecorderStatus'),
  e('cloudwatch', 'cloudwatch', 'DescribeAlarms', 'cloudwatch:DescribeAlarms'),
  e('cloudwatch', 'cloudwatch-logs', 'DescribeLogGroups', 'logs:DescribeLogGroups', 'config', { note: 'Log group names and settings; log events are never read.' }),
  e('backup', 'backup', 'ListBackupPlans', 'backup:ListBackupPlans'),
  e('backup', 'backup', 'ListBackupVaults', 'backup:ListBackupVaults'),
  e('backup', 'backup', 'ListProtectedResources', 'backup:ListProtectedResources'),
  e('s3', 's3', 'ListBuckets', 's3:ListAllMyBuckets'),
  e('s3', 's3', 'GetBucketLocation', 's3:GetBucketLocation'),
  e('s3', 's3', 'GetBucketEncryption', 's3:GetEncryptionConfiguration'),
  e('s3', 's3', 'GetPublicAccessBlock', 's3:GetBucketPublicAccessBlock'),
  e('s3', 's3', 'GetBucketPolicyStatus', 's3:GetBucketPolicyStatus'),
  e('s3', 's3', 'GetBucketPolicy', 's3:GetBucketPolicy', 'config', { note: 'Policy documents are stored as a summary (summarizePolicy), not verbatim. Object reads are explicitly denied.' }),
  e('s3', 's3', 'GetBucketVersioning', 's3:GetBucketVersioning'),
  e('s3', 's3', 'GetBucketLogging', 's3:GetBucketLogging'),
  e('s3', 's3', 'GetBucketLifecycleConfiguration', 's3:GetLifecycleConfiguration'),
  e('s3', 's3', 'GetBucketReplication', 's3:GetReplicationConfiguration'),
  e('s3', 's3', 'GetBucketTagging', 's3:GetBucketTagging'),
  e('s3', 's3-control', 'GetPublicAccessBlock', 's3:GetAccountPublicAccessBlock'),
  e('cloudfront', 'cloudfront', 'ListDistributions', 'cloudfront:ListDistributions', 'secrets', {
    scrubbed: ['CustomHeaders'],
    note: 'Origin custom headers are often shared secrets. Enabled by default; removed on receipt, the count is kept.',
  }),
  e('route53', 'route-53', 'ListHostedZones', 'route53:ListHostedZones'),
  e('route53', 'route-53', 'ListHealthChecks', 'route53:ListHealthChecks'),
  e('iam', 'iam', 'GetAccountAuthorizationDetails', 'iam:GetAccountAuthorizationDetails', 'personal', {
    note: 'IAM user and role names and policy documents. Names are stored as resource names; policies are stored as summaries (summarizePolicy).',
  }),
  e('iam', 'iam', 'GetAccountSummary', 'iam:GetAccountSummary'),
  e('iam', 'iam', 'GetAccountPasswordPolicy', 'iam:GetAccountPasswordPolicy'),
  e('iam', 'iam', 'ListAccessKeys', 'iam:ListAccessKeys', 'personal', { note: 'User names and access key IDs (identifiers, not secret keys; secret keys are never returned by IAM after creation).' }),
  e('iam', 'iam', 'GetAccessKeyLastUsed', 'iam:GetAccessKeyLastUsed'),
  e('metrics', 'cloudwatch', 'GetMetricData', 'cloudwatch:GetMetricData', 'config', { note: 'Utilization statistics for collected resources; only summaries are stored.' }),
  e('costs', 'cost-explorer', 'GetCostAndUsage', 'ce:GetCostAndUsage', 'financial', { note: 'Billed by AWS per request (USD 0.01). Daily cost per service.' }),
  e('costs', 'cost-explorer', 'GetCostForecast', 'ce:GetCostForecast', 'financial', { note: 'Billed by AWS per request (USD 0.01).' }),
]

/** Profile that enables calls outside collectors. */
export const NON_COLLECTOR_PROFILE: Record<string, PermissionProfile | null> = { platform: null, connections: 'basic', metrics: 'performance', costs: 'cost' }

/** Profiles pre-selected in the connection wizard. */
export const DEFAULT_PROFILES: PermissionProfile[] = ['basic', 'security', 'reliability']
