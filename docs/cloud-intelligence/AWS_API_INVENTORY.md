# AWS API inventory

Generated from `worker/cloud/api-inventory.ts` by `scripts/generate-api-inventory.ts`. Do not edit by hand: `test/cloud/permissions-audit.test.ts`
fails when this file and the code disagree, when the code constructs an SDK command that is not listed, or when the generated IAM policy
grants an API to a profile that does not use it.

96 APIs: 83 configuration only, 3 that can return personal data, 7 that can return
application secrets, 2 billing, 1 credential (platform STS).

Columns:

- **Profile**: the permission profile whose collector calls the API. The template grants the action only when that profile is selected.
- **Default**: whether the profile is pre-selected in the connection wizard (basic, security, reliability).
- **Workload**: whether the API is only available with the opt-in `workload` profile. Without it the template explicitly denies
  `lambda:ListFunctions`, `ecs:DescribeTaskDefinition`, `states:DescribeStateMachine`.
- **Response may contain**: the most sensitive class of data the AWS response can carry (see the type `Sensitivity`).
- **Sanitized before processing**: every SDK client is built by `makeClient`, whose `send()` runs `scrubResponse` on the parsed
  response before any collector code receives it (collectors cannot construct clients themselves; tested). The column names the keys
  that are removed for that API. A persistence guard (`stripForbiddenKeys`) runs again on every normalized config before it is stored.

| API | IAM action | Used by | Profile | Default | Workload | Response may contain | Sanitized before processing | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sts:AssumeRole | `sts:AssumeRole` | platform | - | platform | no | credentials | yes; nothing to remove | Broker and customer role sessions. Credentials stay in Worker memory for one step and are never stored or logged. |
| sts:GetCallerIdentity | `sts:GetCallerIdentity` | platform | - | platform | no | config | yes; nothing to remove | Verifies the assumed identity belongs to the expected account. Needs no permission. |
| ec2:DescribeRegions | `ec2:DescribeRegions` | connections | basic | yes | no | config | yes; nothing to remove |  |
| ec2:DescribeVpcs | `ec2:DescribeVpcs` | ec2-network | basic | yes | no | config | yes; nothing to remove |  |
| ec2:DescribeSubnets | `ec2:DescribeSubnets` | ec2-network | basic | yes | no | config | yes; nothing to remove |  |
| ec2:DescribeRouteTables | `ec2:DescribeRouteTables` | ec2-network | basic | yes | no | config | yes; nothing to remove |  |
| ec2:DescribeInternetGateways | `ec2:DescribeInternetGateways` | ec2-network | basic | yes | no | config | yes; nothing to remove |  |
| ec2:DescribeNatGateways | `ec2:DescribeNatGateways` | ec2-network | basic | yes | no | config | yes; nothing to remove |  |
| ec2:DescribeSecurityGroups | `ec2:DescribeSecurityGroups` | ec2-network | basic | yes | no | config | yes; nothing to remove | Rule descriptions are free text and are not stored; protocols, ports, CIDRs and referenced groups are. |
| ec2:DescribeNetworkAcls | `ec2:DescribeNetworkAcls` | ec2-network | basic | yes | no | config | yes; nothing to remove |  |
| ec2:DescribeAddresses | `ec2:DescribeAddresses` | ec2-network | basic | yes | no | config | yes; nothing to remove |  |
| ec2:DescribeFlowLogs | `ec2:DescribeFlowLogs` | ec2-network | basic | yes | no | config | yes; nothing to remove |  |
| ec2:DescribeVpcEndpoints | `ec2:DescribeVpcEndpoints` | ec2-network | basic | yes | no | config | yes; nothing to remove | Endpoint policy documents are returned but not stored. |
| ec2:DescribeInstances | `ec2:DescribeInstances` | ec2-compute | basic | yes | no | config | yes; nothing to remove | Does not return user data; ec2:DescribeInstanceAttribute is explicitly denied. |
| ec2:DescribeVolumes | `ec2:DescribeVolumes` | ec2-compute | basic | yes | no | config | yes; nothing to remove |  |
| ec2:DescribeSnapshots | `ec2:DescribeSnapshots` | ec2-compute | basic | yes | no | config | yes; nothing to remove |  |
| ec2:GetEbsEncryptionByDefault | `ec2:GetEbsEncryptionByDefault` | ec2-compute | basic | yes | no | config | yes; nothing to remove |  |
| auto-scaling:DescribeAutoScalingGroups | `autoscaling:DescribeAutoScalingGroups` | autoscaling | basic | yes | no | config | yes; nothing to remove | Launch template references only; launch template data is explicitly denied. |
| lambda:ListFunctions | `lambda:ListFunctions` | lambda | workload | no (opt-in) | yes | secrets | yes; removes `Environment` | Returns environment variables. Opt-in workload profile only; only the variable count is kept. |
| lambda:ListEventSourceMappings | `lambda:ListEventSourceMappings` | lambda | workload | no (opt-in) | yes | config | yes; nothing to remove |  |
| lambda:GetFunctionConcurrency | `lambda:GetFunctionConcurrency` | lambda | workload | no (opt-in) | yes | config | yes; nothing to remove |  |
| ecs:ListClusters | `ecs:ListClusters` | ecs | basic | yes | no | config | yes; nothing to remove |  |
| ecs:DescribeClusters | `ecs:DescribeClusters` | ecs | basic | yes | no | config | yes; nothing to remove |  |
| ecs:ListServices | `ecs:ListServices` | ecs | basic | yes | no | config | yes; nothing to remove |  |
| ecs:DescribeServices | `ecs:DescribeServices` | ecs | basic | yes | no | config | yes; nothing to remove | Service definitions reference the task definition by ARN; container environments are not part of this response. |
| ecs:DescribeTaskDefinition | `ecs:DescribeTaskDefinition` | ecs-task-definitions | workload | no (opt-in) | yes | secrets | yes; removes `environment`, `environmentFiles`, `secrets`, `repositoryCredentials` | Returns container environment variables and secret references. Opt-in workload profile only; only counts are kept. |
| eks:ListClusters | `eks:ListClusters` | eks | basic | yes | no | config | yes; nothing to remove |  |
| eks:DescribeCluster | `eks:DescribeCluster` | eks | basic | yes | no | config | yes; nothing to remove | Includes the cluster CA certificate, which is public; it is not stored. |
| eks:ListNodegroups | `eks:ListNodegroups` | eks | basic | yes | no | config | yes; nothing to remove |  |
| eks:DescribeNodegroup | `eks:DescribeNodegroup` | eks | basic | yes | no | config | yes; nothing to remove |  |
| efs:DescribeFileSystems | `elasticfilesystem:DescribeFileSystems` | efs | basic | yes | no | config | yes; nothing to remove |  |
| efs:DescribeMountTargets | `elasticfilesystem:DescribeMountTargets` | efs | basic | yes | no | config | yes; nothing to remove |  |
| rds:DescribeDBInstances | `rds:DescribeDBInstances` | rds | basic | yes | no | config | yes; nothing to remove | Returns the master user name (never a password); it is not stored. |
| rds:DescribeDBClusters | `rds:DescribeDBClusters` | rds | basic | yes | no | config | yes; nothing to remove | Returns the master user name (never a password); it is not stored. |
| dynamodb:ListTables | `dynamodb:ListTables` | dynamodb | basic | yes | no | config | yes; nothing to remove |  |
| dynamodb:DescribeTable | `dynamodb:DescribeTable` | dynamodb | basic | yes | no | config | yes; nothing to remove | Schema and settings only; item reads are explicitly denied. |
| dynamodb:DescribeContinuousBackups | `dynamodb:DescribeContinuousBackups` | dynamodb | basic | yes | no | config | yes; nothing to remove |  |
| elasticache:DescribeCacheClusters | `elasticache:DescribeCacheClusters` | elasticache | basic | yes | no | config | yes; nothing to remove | Reports whether an auth token is enabled, never the token. |
| elasticache:DescribeReplicationGroups | `elasticache:DescribeReplicationGroups` | elasticache | basic | yes | no | config | yes; nothing to remove |  |
| elastic-load-balancing-v2:DescribeLoadBalancers | `elasticloadbalancing:DescribeLoadBalancers` | elbv2 | basic | yes | no | config | yes; nothing to remove |  |
| elastic-load-balancing-v2:DescribeLoadBalancerAttributes | `elasticloadbalancing:DescribeLoadBalancerAttributes` | elbv2 | basic | yes | no | config | yes; nothing to remove |  |
| elastic-load-balancing-v2:DescribeListeners | `elasticloadbalancing:DescribeListeners` | elbv2 | basic | yes | no | config | yes; nothing to remove |  |
| elastic-load-balancing-v2:DescribeTargetGroups | `elasticloadbalancing:DescribeTargetGroups` | elbv2 | basic | yes | no | config | yes; nothing to remove |  |
| elastic-load-balancing-v2:DescribeTargetHealth | `elasticloadbalancing:DescribeTargetHealth` | elbv2 | basic | yes | no | config | yes; nothing to remove |  |
| api-gateway:GetRestApis | `apigateway:GET` | apigateway | basic | yes | no | config | yes; nothing to remove | Resource-scoped to /restapis; API keys, exports and domain names are explicitly denied. |
| api-gateway:GetStages | `apigateway:GET` | apigateway | basic | yes | no | secrets | yes; removes `variables` | Stage variables can hold secrets. Enabled by default; removed on receipt. |
| apigatewayv2:GetApis | `apigateway:GET` | apigateway | basic | yes | no | config | yes; nothing to remove |  |
| apigatewayv2:GetStages | `apigateway:GET` | apigateway | basic | yes | no | secrets | yes; removes `StageVariables` | Stage variables can hold secrets. Enabled by default; removed on receipt. |
| acm:ListCertificates | `acm:ListCertificates` | acm | basic | yes | no | config | yes; nothing to remove |  |
| acm:DescribeCertificate | `acm:DescribeCertificate` | acm | basic | yes | no | config | yes; nothing to remove | Certificate metadata and domain names; private keys are never returned by this API. |
| sqs:ListQueues | `sqs:ListQueues` | sqs | basic | yes | no | config | yes; nothing to remove |  |
| sqs:GetQueueAttributes | `sqs:GetQueueAttributes` | sqs | basic | yes | no | config | yes; nothing to remove | Queue settings and policy; message reads are explicitly denied. |
| sns:ListTopics | `sns:ListTopics` | sns | basic | yes | no | config | yes; nothing to remove |  |
| sns:GetTopicAttributes | `sns:GetTopicAttributes` | sns | basic | yes | no | config | yes; nothing to remove |  |
| sns:ListSubscriptions | `sns:ListSubscriptions` | sns | basic | yes | no | personal | yes; removes `Endpoint` | E-mail, SMS and HTTP endpoints are removed on receipt; only SQS and Lambda endpoint ARNs are kept. |
| eventbridge:ListEventBuses | `events:ListEventBuses` | eventbridge | basic | yes | no | config | yes; nothing to remove |  |
| eventbridge:ListRules | `events:ListRules` | eventbridge | basic | yes | no | config | yes; nothing to remove |  |
| eventbridge:ListTargetsByRule | `events:ListTargetsByRule` | eventbridge | basic | yes | no | secrets | yes; removes `Input`, `InputTransformer`, `HttpParameters` | Literal payloads and HTTP header or query values can hold secrets. Enabled by default; removed on receipt. |
| sfn:ListStateMachines | `states:ListStateMachines` | stepfunctions | workload | no (opt-in) | yes | config | yes; nothing to remove |  |
| sfn:DescribeStateMachine | `states:DescribeStateMachine` | stepfunctions | workload | no (opt-in) | yes | secrets | yes; removes `definition` | Definitions can embed literal parameters. Opt-in workload profile only; reduced to referenced ARNs. |
| kms:ListKeys | `kms:ListKeys` | kms | security | yes | no | config | yes; nothing to remove |  |
| kms:DescribeKey | `kms:DescribeKey` | kms | security | yes | no | config | yes; nothing to remove |  |
| kms:GetKeyRotationStatus | `kms:GetKeyRotationStatus` | kms | security | yes | no | config | yes; nothing to remove |  |
| cloudtrail:DescribeTrails | `cloudtrail:DescribeTrails` | cloudtrail | security | yes | no | config | yes; nothing to remove |  |
| cloudtrail:GetTrailStatus | `cloudtrail:GetTrailStatus` | cloudtrail | security | yes | no | config | yes; nothing to remove |  |
| cloudtrail:GetEventSelectors | `cloudtrail:GetEventSelectors` | cloudtrail | security | yes | no | config | yes; nothing to remove |  |
| config-service:DescribeConfigurationRecorders | `config:DescribeConfigurationRecorders` | config | security | yes | no | config | yes; nothing to remove |  |
| config-service:DescribeConfigurationRecorderStatus | `config:DescribeConfigurationRecorderStatus` | config | security | yes | no | config | yes; nothing to remove |  |
| cloudwatch:DescribeAlarms | `cloudwatch:DescribeAlarms` | cloudwatch | basic | yes | no | config | yes; nothing to remove |  |
| cloudwatch-logs:DescribeLogGroups | `logs:DescribeLogGroups` | cloudwatch | basic | yes | no | config | yes; nothing to remove | Log group names and settings; log events are never read. |
| backup:ListBackupPlans | `backup:ListBackupPlans` | backup | reliability | yes | no | config | yes; nothing to remove |  |
| backup:ListBackupVaults | `backup:ListBackupVaults` | backup | reliability | yes | no | config | yes; nothing to remove |  |
| backup:ListProtectedResources | `backup:ListProtectedResources` | backup | reliability | yes | no | config | yes; nothing to remove |  |
| s3:ListBuckets | `s3:ListAllMyBuckets` | s3 | basic | yes | no | config | yes; nothing to remove |  |
| s3:GetBucketLocation | `s3:GetBucketLocation` | s3 | basic | yes | no | config | yes; nothing to remove |  |
| s3:GetBucketEncryption | `s3:GetEncryptionConfiguration` | s3 | basic | yes | no | config | yes; nothing to remove |  |
| s3:GetPublicAccessBlock | `s3:GetBucketPublicAccessBlock` | s3 | basic | yes | no | config | yes; nothing to remove |  |
| s3:GetBucketPolicyStatus | `s3:GetBucketPolicyStatus` | s3 | basic | yes | no | config | yes; nothing to remove |  |
| s3:GetBucketPolicy | `s3:GetBucketPolicy` | s3 | basic | yes | no | config | yes; nothing to remove | Policy documents are stored as a summary (summarizePolicy), not verbatim. Object reads are explicitly denied. |
| s3:GetBucketVersioning | `s3:GetBucketVersioning` | s3 | basic | yes | no | config | yes; nothing to remove |  |
| s3:GetBucketLogging | `s3:GetBucketLogging` | s3 | basic | yes | no | config | yes; nothing to remove |  |
| s3:GetBucketLifecycleConfiguration | `s3:GetLifecycleConfiguration` | s3 | basic | yes | no | config | yes; nothing to remove |  |
| s3:GetBucketReplication | `s3:GetReplicationConfiguration` | s3 | basic | yes | no | config | yes; nothing to remove |  |
| s3:GetBucketTagging | `s3:GetBucketTagging` | s3 | basic | yes | no | config | yes; nothing to remove |  |
| s3-control:GetPublicAccessBlock | `s3:GetAccountPublicAccessBlock` | s3 | basic | yes | no | config | yes; nothing to remove |  |
| cloudfront:ListDistributions | `cloudfront:ListDistributions` | cloudfront | basic | yes | no | secrets | yes; removes `CustomHeaders` | Origin custom headers are often shared secrets. Enabled by default; removed on receipt, the count is kept. |
| route-53:ListHostedZones | `route53:ListHostedZones` | route53 | basic | yes | no | config | yes; nothing to remove |  |
| route-53:ListHealthChecks | `route53:ListHealthChecks` | route53 | basic | yes | no | config | yes; nothing to remove |  |
| iam:GetAccountAuthorizationDetails | `iam:GetAccountAuthorizationDetails` | iam | security | yes | no | personal | yes; nothing to remove | IAM user and role names and policy documents. Names are stored as resource names; policies are stored as summaries (summarizePolicy). |
| iam:GetAccountSummary | `iam:GetAccountSummary` | iam | security | yes | no | config | yes; nothing to remove |  |
| iam:GetAccountPasswordPolicy | `iam:GetAccountPasswordPolicy` | iam | security | yes | no | config | yes; nothing to remove |  |
| iam:ListAccessKeys | `iam:ListAccessKeys` | iam | security | yes | no | personal | yes; nothing to remove | User names and access key IDs (identifiers, not secret keys; secret keys are never returned by IAM after creation). |
| iam:GetAccessKeyLastUsed | `iam:GetAccessKeyLastUsed` | iam | security | yes | no | config | yes; nothing to remove |  |
| cloudwatch:GetMetricData | `cloudwatch:GetMetricData` | metrics | performance | no (opt-in) | no | config | yes; nothing to remove | Utilization statistics for collected resources; only summaries are stored. |
| cost-explorer:GetCostAndUsage | `ce:GetCostAndUsage` | costs | cost | no (opt-in) | no | financial | yes; nothing to remove | Billed by AWS per request (USD 0.01). Daily cost per service. |
| cost-explorer:GetCostForecast | `ce:GetCostForecast` | costs | cost | no (opt-in) | no | financial | yes; nothing to remove | Billed by AWS per request (USD 0.01). |

## Explicit denies in every template

`s3:GetObject`, `s3:GetObjectVersion`, `dynamodb:GetItem`, `dynamodb:BatchGetItem`, `dynamodb:Query`, `dynamodb:Scan`, `secretsmanager:GetSecretValue`, `ssm:GetParameter`, `ssm:GetParameters`, `ssm:GetParametersByPath`, `kms:Decrypt`, `lambda:GetFunction`, `sqs:ReceiveMessage`, `rds-data:ExecuteStatement`, `athena:GetQueryResults`, `ec2:DescribeInstanceAttribute`, `ec2:GetLaunchTemplateData`, `ec2:DescribeLaunchTemplateVersions`, `lambda:GetFunctionConfiguration`, `lambda:ListVersionsByFunction`, `cloudformation:GetTemplate`, `ssm:GetParameterHistory`, `secretsmanager:BatchGetSecretValue`, `dynamodb:PartiQLSelect`, `logs:GetLogEvents`, `logs:FilterLogEvents`, `logs:StartQuery`, `logs:GetQueryResults`, `ec2:GetPasswordData`, `ec2:GetConsoleOutput`, `ec2:GetConsoleScreenshot`, `autoscaling:DescribeLaunchConfigurations`, `ecs:DescribeTasks`, `states:GetExecutionHistory`, `states:DescribeExecution`, `kinesis:GetRecords`, `glue:GetConnection`, `glue:GetConnections`, `codebuild:BatchGetProjects`, and `apigateway:GET` on API keys, exports and domain names.

## Secret-bearing APIs that are enabled by default

- api-gateway:GetStages (`apigateway:GET`): Stage variables can hold secrets. Enabled by default; removed on receipt.
- apigatewayv2:GetStages (`apigateway:GET`): Stage variables can hold secrets. Enabled by default; removed on receipt.
- eventbridge:ListTargetsByRule (`events:ListTargetsByRule`): Literal payloads and HTTP header or query values can hold secrets. Enabled by default; removed on receipt.
- cloudfront:ListDistributions (`cloudfront:ListDistributions`): Origin custom headers are often shared secrets. Enabled by default; removed on receipt, the count is kept.

IAM cannot filter response fields, so for these APIs the values reach Worker memory and are removed on receipt. Moving them behind the
opt-in `workload` profile would remove that exposure at the cost of the related default inventory; that is an owner decision recorded
in PRODUCTION_READINESS_AUDIT.md.
