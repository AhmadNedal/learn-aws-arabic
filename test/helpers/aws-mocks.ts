/**
 * Mocks every AWS client used by the collectors. By default every command returns an empty response,
 * which models an empty account; tests override the commands they care about.
 */
import { ACMClient } from '@aws-sdk/client-acm'
import { APIGatewayClient } from '@aws-sdk/client-api-gateway'
import { ApiGatewayV2Client } from '@aws-sdk/client-apigatewayv2'
import { AutoScalingClient } from '@aws-sdk/client-auto-scaling'
import { BackupClient } from '@aws-sdk/client-backup'
import { CloudFrontClient } from '@aws-sdk/client-cloudfront'
import { CloudTrailClient } from '@aws-sdk/client-cloudtrail'
import { CloudWatchClient } from '@aws-sdk/client-cloudwatch'
import { CloudWatchLogsClient } from '@aws-sdk/client-cloudwatch-logs'
import { ConfigServiceClient } from '@aws-sdk/client-config-service'
import { CostExplorerClient } from '@aws-sdk/client-cost-explorer'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { EC2Client } from '@aws-sdk/client-ec2'
import { ECSClient } from '@aws-sdk/client-ecs'
import { EFSClient } from '@aws-sdk/client-efs'
import { EKSClient } from '@aws-sdk/client-eks'
import { ElastiCacheClient } from '@aws-sdk/client-elasticache'
import { ElasticLoadBalancingV2Client } from '@aws-sdk/client-elastic-load-balancing-v2'
import { EventBridgeClient } from '@aws-sdk/client-eventbridge'
import { IAMClient } from '@aws-sdk/client-iam'
import { KMSClient } from '@aws-sdk/client-kms'
import { LambdaClient } from '@aws-sdk/client-lambda'
import { RDSClient } from '@aws-sdk/client-rds'
import { Route53Client } from '@aws-sdk/client-route-53'
import { S3Client } from '@aws-sdk/client-s3'
import { S3ControlClient } from '@aws-sdk/client-s3-control'
import { SFNClient } from '@aws-sdk/client-sfn'
import { SNSClient } from '@aws-sdk/client-sns'
import { SQSClient } from '@aws-sdk/client-sqs'
import { mockClient } from 'aws-sdk-client-mock'

export function mockAllClients() {
  const ctors = {
    ACMClient,
    APIGatewayClient,
    ApiGatewayV2Client,
    AutoScalingClient,
    BackupClient,
    CloudFrontClient,
    CloudTrailClient,
    CloudWatchClient,
    CloudWatchLogsClient,
    ConfigServiceClient,
    CostExplorerClient,
    DynamoDBClient,
    EC2Client,
    ECSClient,
    EFSClient,
    EKSClient,
    ElastiCacheClient,
    ElasticLoadBalancingV2Client,
    EventBridgeClient,
    IAMClient,
    KMSClient,
    LambdaClient,
    RDSClient,
    Route53Client,
    S3Client,
    S3ControlClient,
    SFNClient,
    SNSClient,
    SQSClient,
  }
  const mocks = Object.fromEntries(Object.entries(ctors).map(([k, C]) => [k, mockClient(C as never)])) as Record<keyof typeof ctors, ReturnType<typeof mockClient>>
  for (const m of Object.values(mocks)) m.onAnyCommand().resolves({})
  return mocks
}
