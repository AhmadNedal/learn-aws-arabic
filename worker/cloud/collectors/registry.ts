/**
 * Collector registry. The order here is the execution order inside a region.
 */
import type { PermissionProfile } from '../../../src/cloud/model.ts'
import type { Collector } from './common.ts'
import { autoScalingCollector, ec2Collector, ecsCollector, ecsTaskDefinitionCollector, eksCollector, lambdaCollector } from './compute.ts'
import { dynamodbCollector, efsCollector, elasticacheCollector, rdsCollector, s3Collector } from './data.ts'
import { acmCollector, apiGatewayCollector, cloudfrontCollector, elbCollector, route53Collector } from './edge.ts'
import { backupCollector, cloudTrailCollector, cloudWatchCollector, configCollector, iamCollector, kmsCollector } from './governance.ts'
import { eventBridgeCollector, snsCollector, sqsCollector, stepFunctionsCollector } from './integration.ts'
import { networkCollector } from './network.ts'

export const COLLECTORS: Collector[] = [
  networkCollector,
  ec2Collector,
  autoScalingCollector,
  lambdaCollector,
  ecsCollector,
  ecsTaskDefinitionCollector,
  eksCollector,
  efsCollector,
  rdsCollector,
  dynamodbCollector,
  elasticacheCollector,
  elbCollector,
  apiGatewayCollector,
  acmCollector,
  sqsCollector,
  snsCollector,
  eventBridgeCollector,
  stepFunctionsCollector,
  kmsCollector,
  cloudTrailCollector,
  configCollector,
  cloudWatchCollector,
  backupCollector,
  s3Collector,
  cloudfrontCollector,
  route53Collector,
  iamCollector,
]

export const collectorById = (id: string) => COLLECTORS.find((c) => c.id === id)

export function collectorsFor(profiles: PermissionProfile[]): Collector[] {
  const set = new Set(profiles)
  return COLLECTORS.filter((c) => set.has(c.profile))
}

/** Default regions scanned when the user has not chosen any. */
export const DEFAULT_REGIONS = ['us-east-1']
export const HOME_REGION = 'us-east-1'

export const SUPPORTED_REGIONS = [
  'us-east-1',
  'us-east-2',
  'us-west-1',
  'us-west-2',
  'ca-central-1',
  'eu-west-1',
  'eu-west-2',
  'eu-west-3',
  'eu-central-1',
  'eu-central-2',
  'eu-north-1',
  'eu-south-1',
  'me-south-1',
  'me-central-1',
  'il-central-1',
  'af-south-1',
  'ap-south-1',
  'ap-southeast-1',
  'ap-southeast-2',
  'ap-northeast-1',
  'ap-northeast-2',
  'ap-northeast-3',
  'ap-east-1',
  'sa-east-1',
]
