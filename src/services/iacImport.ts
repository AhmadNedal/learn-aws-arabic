/**
 * استيراد تصميم من كود Terraform أو CloudFormation.
 * نقرأ الكود كنص فقط (لا يُنفّذ أي شيء)، ونحوّل الموارد إلى خدمات،
 * ونستنتج الأسهم من المراجع بين الموارد (مثل aws_lb.web أو !Ref WebServer)، ثم نرتب المخطط تلقائياً.
 */
import type { ArchitectureGraph, ConfigValue, ServiceNode } from '@/types'
import { autoLayout, createEdge, createServiceNode } from '@/utils/graph'

export type IacSource = 'terraform' | 'cloudformation'

/** مورد بصيغة موحدة بين الصيغتين */
interface Res {
  id: string
  type: string
  name: string
  kind: string
  attrs: Record<string, ConfigValue | string>
  blocks: Set<string>
  refs: Set<string>
  /** المراجع مع اسم الخاصية التي وردت فيها */
  refPaths: { path: string; id: string }[]
}

export interface ImportResult {
  source: IacSource
  graph: ArchitectureGraph
  resources: number
  services: number
  ignored: { type: string; count: number }[]
  unknown: { type: string; count: number }[]
  name: string | null
}

export type ImportErrorCode = 'empty' | 'too_large' | 'parse' | 'no_resources'
export class ImportError extends Error {
  code: ImportErrorCode
  constructor(code: ImportErrorCode) {
    super(code)
    this.code = code
  }
}

/* --------------------------------------------------------------- Terraform */

/** يحذف التعليقات مع الحفاظ على النصوص والـ heredoc */
function stripHclComments(src: string): string {
  let out = ''
  let i = 0
  while (i < src.length) {
    const c = src[i]
    const n = src[i + 1]
    if (c === '"') {
      let j = i + 1
      while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1
      out += src.slice(i, j + 1)
      i = j + 1
    } else if (c === '<' && n === '<') {
      const m = /^<<-?([A-Za-z_]+)\r?\n/.exec(src.slice(i))
      if (m) {
        const end = new RegExp(`\\n\\s*${m[1]}\\s*(\\n|$)`).exec(src.slice(i + m[0].length))
        const stop = end ? i + m[0].length + end.index + end[0].length : src.length
        out += src.slice(i, stop)
        i = stop
      } else {
        out += c
        i++
      }
    } else if (c === '#' || (c === '/' && n === '/')) {
      while (i < src.length && src[i] !== '\n') i++
    } else if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2)
      i = end === -1 ? src.length : end + 2
    } else {
      out += c
      i++
    }
  }
  return out
}

/** يجد نهاية القوس المطابق مع تجاوز النصوص */
function matchBrace(src: string, open: number): number {
  let depth = 0
  for (let i = open; i < src.length; i++) {
    const c = src[i]
    if (c === '"') {
      i++
      while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1
    } else if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

const literal = (raw: string): ConfigValue | string => {
  const v = raw.trim().replace(/,$/, '')
  if (/^".*"$/s.test(v)) return v.slice(1, -1)
  if (v === 'true' || v === 'false') return v === 'true'
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v)
  return v
}

/** يسطّح الخصائص البسيطة ويجمع أسماء الكتل الداخلية */
function hclAttrs(body: string, prefix = '', attrs: Res['attrs'] = {}, blocks = new Set<string>()) {
  let i = 0
  const lineRe = /^\s*([A-Za-z_][A-Za-z0-9_-]*)\s*(=|\{|"[^"]*"\s*\{)/
  while (i < body.length) {
    const nl = body.indexOf('\n', i)
    const line = body.slice(i, nl === -1 ? body.length : nl)
    const m = lineRe.exec(line)
    if (!m) {
      i = nl === -1 ? body.length : nl + 1
      continue
    }
    const key = m[1]
    if (m[2] === '=') {
      const valStart = i + line.indexOf('=') + 1
      const rest = body.slice(valStart)
      // قيمة متعددة الأسطر: نتابع حتى تتوازن الأقواس
      let end = rest.indexOf('\n')
      const opener = rest.trimStart()[0]
      if (opener === '{' || opener === '[') {
        const start = valStart + rest.indexOf(opener)
        let depth = 0
        let j = start
        for (; j < body.length; j++) {
          const c = body[j]
          if (c === '"') {
            j++
            while (j < body.length && body[j] !== '"') j += body[j] === '\\' ? 2 : 1
          } else if (c === '{' || c === '[') depth++
          else if (c === '}' || c === ']') {
            depth--
            if (depth === 0) break
          }
        }
        attrs[prefix + key] = body.slice(start, j + 1)
        i = j + 1
        continue
      }
      if (end === -1) end = rest.length
      attrs[prefix + key] = literal(rest.slice(0, end))
      i = valStart + end + 1
    } else {
      const open = i + line.indexOf('{')
      const close = matchBrace(body, open)
      blocks.add(prefix + key)
      hclAttrs(body.slice(open + 1, close === -1 ? body.length : close), `${prefix}${key}.`, attrs, blocks)
      i = close === -1 ? body.length : close + 1
    }
  }
  return { attrs, blocks }
}

export function parseTerraform(src: string): Res[] {
  const text = stripHclComments(src)
  const out: Res[] = []
  const re = /\bresource\s+"([A-Za-z0-9_]+)"\s+"([A-Za-z0-9_-]+)"\s*\{/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const open = m.index + m[0].length - 1
    const close = matchBrace(text, open)
    const body = text.slice(open + 1, close === -1 ? text.length : close)
    const { attrs, blocks } = hclAttrs(body)
    const refs = new Set<string>()
    const refPaths: Res['refPaths'] = []
    for (const [path, v] of Object.entries(attrs)) {
      if (typeof v !== 'string') continue
      const rr = /(^|[^.\w])(aws_[a-z0-9_]+)\.([A-Za-z0-9_-]+)/g
      let r: RegExpExecArray | null
      while ((r = rr.exec(v))) {
        if (v.slice(Math.max(0, r.index - 4), r.index + r[1].length).endsWith('data.')) continue
        const id = `${r[2]}.${r[3]}`
        refs.add(id)
        refPaths.push({ path, id })
      }
    }
    out.push({ id: `${m[1]}.${m[2]}`, type: m[1], name: m[2], kind: TF_KIND[m[1]] ?? (m[1].startsWith('aws_') ? 'unknown' : 'ignore'), attrs, blocks, refs, refPaths })
    re.lastIndex = close === -1 ? text.length : close
  }
  return out
}

/* ---------------------------------------------------------- CloudFormation */

function flatten(v: unknown, prefix: string, attrs: Res['attrs'], blocks: Set<string>) {
  if (v === null || v === undefined) return
  if (Array.isArray(v)) {
    v.forEach((x) => flatten(x, prefix, attrs, blocks))
    return
  }
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    // دوال CloudFormation تُحفظ كنص يحتوي المرجع
    const fn = Object.keys(o).find((k) => k === 'Ref' || k.startsWith('Fn::'))
    if (fn && Object.keys(o).length === 1) {
      attrs[prefix.replace(/\.$/, '')] = JSON.stringify(o)
      return
    }
    for (const [k, x] of Object.entries(o)) {
      if (x && typeof x === 'object' && !Array.isArray(x)) blocks.add(prefix + k)
      flatten(x, `${prefix}${k}.`, attrs, blocks)
    }
    return
  }
  const key = prefix.replace(/\.$/, '')
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
    // قد تتكرر المفاتيح داخل القوائم: نحتفظ بالأول ونضيف الباقي كنص
    attrs[key] = key in attrs && typeof attrs[key] === 'string' ? `${attrs[key]} ${String(v)}` : v === 'true' ? true : v === 'false' ? false : v
  }
}

function cfnRefs(v: unknown, path: string, ids: Set<string>, out: Res['refPaths']) {
  if (v === null || v === undefined) return
  if (typeof v === 'string') return
  if (Array.isArray(v)) {
    v.forEach((x) => cfnRefs(x, path, ids, out))
    return
  }
  if (typeof v !== 'object') return
  const o = v as Record<string, unknown>
  const add = (id: string) => ids.has(id) && out.push({ path, id })
  if (typeof o.Ref === 'string') add(o.Ref)
  const ga = o['Fn::GetAtt']
  if (typeof ga === 'string') add(ga.split('.')[0])
  else if (Array.isArray(ga) && typeof ga[0] === 'string') add(ga[0])
  const sub = o['Fn::Sub']
  const subText = typeof sub === 'string' ? sub : Array.isArray(sub) && typeof sub[0] === 'string' ? sub[0] : ''
  for (const m of subText.matchAll(/\$\{([A-Za-z0-9]+)(\.[A-Za-z0-9.]+)?\}/g)) add(m[1])
  for (const [k, x] of Object.entries(o)) cfnRefs(x, path ? `${path}.${k}` : k, ids, out)
}

async function parseYamlOrJson(src: string): Promise<unknown> {
  const trimmed = src.trim()
  if (trimmed.startsWith('{')) return JSON.parse(trimmed)
  const { parse } = await import('yaml')
  const fns = ['Ref', 'GetAtt', 'Sub', 'Join', 'Select', 'Split', 'If', 'Equals', 'Not', 'And', 'Or', 'FindInMap', 'Base64', 'Cidr', 'GetAZs', 'ImportValue', 'Condition', 'Length', 'ToJsonString']
  const wrap = (name: string) => (name === 'Ref' || name === 'Condition' ? name : `Fn::${name}`)
  const customTags = fns.flatMap((name) => [
    { tag: `!${name}`, resolve: (str: string) => ({ [wrap(name)]: name === 'GetAtt' ? str.split('.') : str }) },
    { tag: `!${name}`, collection: 'seq' as const, resolve: (seq: { toJSON: () => unknown }) => ({ [wrap(name)]: seq.toJSON() }) },
    { tag: `!${name}`, collection: 'map' as const, resolve: (map: { toJSON: () => unknown }) => ({ [wrap(name)]: map.toJSON() }) },
  ])
  return parse(trimmed, { customTags: customTags as never, uniqueKeys: false, maxAliasCount: 200 })
}

export async function parseCloudFormation(src: string): Promise<{ resources: Res[]; description: string | null }> {
  const doc = (await parseYamlOrJson(src)) as { Resources?: Record<string, { Type?: string; Properties?: unknown }>; Description?: string }
  const resources = doc?.Resources
  if (!resources || typeof resources !== 'object') return { resources: [], description: null }
  const ids = new Set(Object.keys(resources))
  const out: Res[] = []
  for (const [id, r] of Object.entries(resources)) {
    const type = String(r?.Type ?? '')
    const attrs: Res['attrs'] = {}
    const blocks = new Set<string>()
    flatten(r?.Properties ?? {}, '', attrs, blocks)
    const refPaths: Res['refPaths'] = []
    cfnRefs(r?.Properties ?? {}, '', ids, refPaths)
    out.push({ id, type, name: id, kind: CFN_KIND[type] ?? (type.startsWith('AWS::') ? 'unknown' : 'ignore'), attrs, blocks, refs: new Set(refPaths.map((x) => x.id)), refPaths })
  }
  return { resources: out, description: typeof doc.Description === 'string' ? doc.Description : null }
}

/* ------------------------------------------------------- أنواع الموارد الموحدة */

const TF_KIND: Record<string, string> = {
  aws_lb: 'lb',
  aws_alb: 'lb',
  aws_elb: 'lb',
  aws_lb_listener: 'lb_listener',
  aws_alb_listener: 'lb_listener',
  aws_lb_listener_rule: 'lb_listener',
  aws_lb_target_group: 'tg',
  aws_alb_target_group: 'tg',
  aws_lb_target_group_attachment: 'tg_attach',
  aws_instance: 'instance',
  aws_autoscaling_group: 'asg',
  aws_launch_template: 'launch_template',
  aws_launch_configuration: 'launch_template',
  aws_autoscaling_policy: 'asg_aux',
  aws_db_instance: 'db_instance',
  aws_rds_cluster: 'rds_cluster',
  aws_rds_cluster_instance: 'rds_cluster_instance',
  aws_rds_global_cluster: 'rds_global',
  aws_dynamodb_table: 'dynamodb',
  aws_s3_bucket: 's3',
  aws_s3_bucket_versioning: 's3_aux',
  aws_s3_bucket_public_access_block: 's3_aux',
  aws_s3_bucket_lifecycle_configuration: 's3_aux',
  aws_s3_bucket_server_side_encryption_configuration: 's3_aux',
  aws_s3_bucket_policy: 's3_aux',
  aws_s3_bucket_website_configuration: 's3_aux',
  aws_s3_bucket_notification: 's3_notification',
  aws_s3_bucket_replication_configuration: 's3_aux',
  aws_cloudfront_distribution: 'cloudfront',
  aws_cloudfront_origin_access_control: 'cf_aux',
  aws_cloudfront_origin_access_identity: 'cf_aux',
  aws_lambda_function: 'lambda',
  aws_lambda_permission: 'lambda_permission',
  aws_lambda_event_source_mapping: 'event_mapping',
  aws_lambda_function_url: 'lambda_aux',
  aws_api_gateway_rest_api: 'apigw',
  aws_apigatewayv2_api: 'apigw',
  aws_api_gateway_resource: 'apigw_aux',
  aws_api_gateway_method: 'apigw_aux',
  aws_api_gateway_integration: 'apigw_aux',
  aws_api_gateway_deployment: 'apigw_aux',
  aws_api_gateway_stage: 'apigw_aux',
  aws_api_gateway_authorizer: 'apigw_aux',
  aws_apigatewayv2_integration: 'apigw_aux',
  aws_apigatewayv2_route: 'apigw_aux',
  aws_apigatewayv2_stage: 'apigw_aux',
  aws_apigatewayv2_authorizer: 'apigw_aux',
  aws_sqs_queue: 'sqs',
  aws_sqs_queue_policy: 'sqs_aux',
  aws_sqs_queue_redrive_policy: 'sqs_aux',
  aws_sns_topic: 'sns',
  aws_sns_topic_subscription: 'sns_sub',
  aws_sns_topic_policy: 'sns_aux',
  aws_cloudwatch_event_bus: 'eventbridge',
  aws_cloudwatch_event_rule: 'eventbridge',
  aws_cloudwatch_event_target: 'eb_target',
  aws_ecs_cluster: 'ecs',
  aws_ecs_service: 'ecs_service',
  aws_ecs_task_definition: 'ecs_aux',
  aws_appautoscaling_target: 'app_scaling',
  aws_appautoscaling_policy: 'app_scaling_aux',
  aws_eks_cluster: 'eks',
  aws_eks_node_group: 'eks_aux',
  aws_eks_fargate_profile: 'eks_aux',
  aws_elasticache_cluster: 'elasticache',
  aws_elasticache_replication_group: 'elasticache',
  aws_elasticache_serverless_cache: 'elasticache',
  aws_elasticache_subnet_group: 'ignore',
  aws_route53_zone: 'route53',
  aws_route53_record: 'route53',
  aws_route53_health_check: 'route53',
  aws_wafv2_web_acl: 'waf',
  aws_wafv2_web_acl_association: 'waf_assoc',
  aws_waf_web_acl: 'waf',
  aws_acm_certificate: 'acm',
  aws_acm_certificate_validation: 'acm_aux',
  aws_kms_key: 'kms',
  aws_kms_alias: 'kms_aux',
  aws_secretsmanager_secret: 'secretsmanager',
  aws_secretsmanager_secret_version: 'secret_aux',
  aws_cognito_user_pool: 'cognito',
  aws_cognito_user_pool_client: 'cognito_aux',
  aws_cognito_identity_pool: 'cognito',
  aws_cloudtrail: 'cloudtrail',
  aws_guardduty_detector: 'guardduty',
  aws_guardduty_detector_feature: 'guardduty_aux',
  aws_securityhub_account: 'securityhub',
  aws_securityhub_standards_subscription: 'securityhub_aux',
  aws_xray_sampling_rule: 'xray',
  aws_cloudwatch_log_group: 'cloudwatch',
  aws_cloudwatch_metric_alarm: 'cloudwatch',
  aws_cloudwatch_dashboard: 'cloudwatch',
  aws_nat_gateway: 'natgateway',
  aws_eip: 'eip',
  aws_kinesis_stream: 'kinesis',
  aws_kinesis_firehose_delivery_stream: 'kinesis',
  aws_sfn_state_machine: 'stepfunctions',
  aws_efs_file_system: 'efs',
  aws_efs_mount_target: 'efs_aux',
  aws_efs_backup_policy: 'efs_aux',
  aws_ebs_volume: 'ebs',
  aws_ecr_repository: 'ecr',
  aws_codebuild_project: 'codebuild',
  aws_codedeploy_app: 'codedeploy',
  aws_codepipeline: 'codepipeline',
  aws_glue_catalog_database: 'glue',
  aws_glue_crawler: 'glue',
  aws_glue_job: 'glue',
  aws_athena_workgroup: 'athena',
  aws_redshift_cluster: 'redshift',
  aws_redshiftserverless_namespace: 'redshift',
  aws_redshiftserverless_workgroup: 'redshift_aux',
  aws_docdb_cluster: 'documentdb',
  aws_docdb_cluster_instance: 'docdb_aux',
  aws_neptune_cluster: 'neptune',
  aws_neptune_cluster_instance: 'neptune_aux',
  aws_lightsail_instance: 'lightsail',
  aws_elastic_beanstalk_application: 'beanstalk',
  aws_elastic_beanstalk_environment: 'beanstalk_env',
  aws_fsx_lustre_file_system: 'fsx',
  aws_fsx_windows_file_system: 'fsx',
  aws_fsx_ontap_file_system: 'fsx',
  aws_fsx_openzfs_file_system: 'fsx',
  aws_networkfirewall_firewall: 'networkfirewall',
  aws_networkfirewall_firewall_policy: 'nfw_aux',
  aws_networkfirewall_rule_group: 'nfw_aux',
  aws_backup_plan: 'backup',
  aws_backup_vault: 'backup_aux',
  aws_backup_selection: 'backup_aux',
  aws_iam_role: 'iam',
  aws_iam_instance_profile: 'iam_aux',
  aws_iam_role_policy: 'iam_aux',
  aws_iam_role_policy_attachment: 'iam_aux',
  aws_iam_policy: 'iam_aux',
  aws_security_group: 'sg',
  aws_security_group_rule: 'sg_rule',
  aws_vpc_security_group_ingress_rule: 'sg_rule',
  aws_vpc: 'vpc',
  aws_subnet: 'net',
  aws_internet_gateway: 'net',
  aws_route_table: 'net',
  aws_route_table_association: 'net',
  aws_route: 'net',
  aws_network_acl: 'net',
  aws_flow_log: 'net',
  aws_db_subnet_group: 'net',
  aws_docdb_subnet_group: 'net',
  aws_neptune_subnet_group: 'net',
  aws_redshift_subnet_group: 'net',
  aws_vpc_endpoint: 'net',
}

const CFN_KIND: Record<string, string> = {
  'AWS::ElasticLoadBalancingV2::LoadBalancer': 'lb',
  'AWS::ElasticLoadBalancing::LoadBalancer': 'lb',
  'AWS::ElasticLoadBalancingV2::Listener': 'lb_listener',
  'AWS::ElasticLoadBalancingV2::ListenerRule': 'lb_listener',
  'AWS::ElasticLoadBalancingV2::TargetGroup': 'tg',
  'AWS::EC2::Instance': 'instance',
  'AWS::AutoScaling::AutoScalingGroup': 'asg',
  'AWS::EC2::LaunchTemplate': 'launch_template',
  'AWS::AutoScaling::LaunchConfiguration': 'launch_template',
  'AWS::AutoScaling::ScalingPolicy': 'asg_aux',
  'AWS::RDS::DBInstance': 'db_instance',
  'AWS::RDS::DBCluster': 'rds_cluster',
  'AWS::RDS::GlobalCluster': 'rds_global',
  'AWS::DynamoDB::Table': 'dynamodb',
  'AWS::DynamoDB::GlobalTable': 'dynamodb',
  'AWS::S3::Bucket': 's3',
  'AWS::S3::BucketPolicy': 's3_aux',
  'AWS::CloudFront::Distribution': 'cloudfront',
  'AWS::CloudFront::OriginAccessControl': 'cf_aux',
  'AWS::CloudFront::CloudFrontOriginAccessIdentity': 'cf_aux',
  'AWS::Lambda::Function': 'lambda',
  'AWS::Serverless::Function': 'lambda',
  'AWS::Lambda::Permission': 'lambda_permission',
  'AWS::Lambda::EventSourceMapping': 'event_mapping',
  'AWS::ApiGateway::RestApi': 'apigw',
  'AWS::ApiGatewayV2::Api': 'apigw',
  'AWS::Serverless::Api': 'apigw',
  'AWS::Serverless::HttpApi': 'apigw',
  'AWS::ApiGateway::Resource': 'apigw_aux',
  'AWS::ApiGateway::Method': 'apigw_aux',
  'AWS::ApiGateway::Deployment': 'apigw_aux',
  'AWS::ApiGateway::Stage': 'apigw_aux',
  'AWS::ApiGateway::Authorizer': 'apigw_aux',
  'AWS::ApiGatewayV2::Integration': 'apigw_aux',
  'AWS::ApiGatewayV2::Route': 'apigw_aux',
  'AWS::ApiGatewayV2::Stage': 'apigw_aux',
  'AWS::SQS::Queue': 'sqs',
  'AWS::SQS::QueuePolicy': 'sqs_aux',
  'AWS::SNS::Topic': 'sns',
  'AWS::SNS::Subscription': 'sns_sub',
  'AWS::Events::EventBus': 'eventbridge',
  'AWS::Events::Rule': 'eb_rule',
  'AWS::ECS::Cluster': 'ecs',
  'AWS::ECS::Service': 'ecs_service',
  'AWS::ECS::TaskDefinition': 'ecs_aux',
  'AWS::ApplicationAutoScaling::ScalableTarget': 'app_scaling',
  'AWS::ApplicationAutoScaling::ScalingPolicy': 'app_scaling_aux',
  'AWS::EKS::Cluster': 'eks',
  'AWS::EKS::Nodegroup': 'eks_aux',
  'AWS::EKS::FargateProfile': 'eks_aux',
  'AWS::ElastiCache::CacheCluster': 'elasticache',
  'AWS::ElastiCache::ReplicationGroup': 'elasticache',
  'AWS::ElastiCache::ServerlessCache': 'elasticache',
  'AWS::ElastiCache::SubnetGroup': 'net',
  'AWS::Route53::HostedZone': 'route53',
  'AWS::Route53::RecordSet': 'route53',
  'AWS::Route53::RecordSetGroup': 'route53',
  'AWS::Route53::HealthCheck': 'route53',
  'AWS::WAFv2::WebACL': 'waf',
  'AWS::WAFv2::WebACLAssociation': 'waf_assoc',
  'AWS::CertificateManager::Certificate': 'acm',
  'AWS::KMS::Key': 'kms',
  'AWS::KMS::Alias': 'kms_aux',
  'AWS::SecretsManager::Secret': 'secretsmanager',
  'AWS::Cognito::UserPool': 'cognito',
  'AWS::Cognito::UserPoolClient': 'cognito_aux',
  'AWS::CloudTrail::Trail': 'cloudtrail',
  'AWS::GuardDuty::Detector': 'guardduty',
  'AWS::SecurityHub::Hub': 'securityhub',
  'AWS::XRay::SamplingRule': 'xray',
  'AWS::Logs::LogGroup': 'cloudwatch',
  'AWS::CloudWatch::Alarm': 'cloudwatch',
  'AWS::CloudWatch::Dashboard': 'cloudwatch',
  'AWS::EC2::NatGateway': 'natgateway',
  'AWS::EC2::EIP': 'eip',
  'AWS::Kinesis::Stream': 'kinesis',
  'AWS::KinesisFirehose::DeliveryStream': 'kinesis',
  'AWS::StepFunctions::StateMachine': 'stepfunctions',
  'AWS::EFS::FileSystem': 'efs',
  'AWS::EFS::MountTarget': 'efs_aux',
  'AWS::EC2::Volume': 'ebs',
  'AWS::ECR::Repository': 'ecr',
  'AWS::CodeBuild::Project': 'codebuild',
  'AWS::CodeDeploy::Application': 'codedeploy',
  'AWS::CodePipeline::Pipeline': 'codepipeline',
  'AWS::Glue::Database': 'glue',
  'AWS::Glue::Crawler': 'glue',
  'AWS::Glue::Job': 'glue',
  'AWS::Athena::WorkGroup': 'athena',
  'AWS::Redshift::Cluster': 'redshift',
  'AWS::RedshiftServerless::Namespace': 'redshift',
  'AWS::RedshiftServerless::Workgroup': 'redshift_aux',
  'AWS::DocDB::DBCluster': 'documentdb',
  'AWS::DocDB::DBInstance': 'docdb_aux',
  'AWS::Neptune::DBCluster': 'neptune',
  'AWS::Neptune::DBInstance': 'neptune_aux',
  'AWS::Lightsail::Instance': 'lightsail',
  'AWS::ElasticBeanstalk::Application': 'beanstalk',
  'AWS::ElasticBeanstalk::Environment': 'beanstalk_env',
  'AWS::FSx::FileSystem': 'fsx',
  'AWS::NetworkFirewall::Firewall': 'networkfirewall',
  'AWS::NetworkFirewall::FirewallPolicy': 'nfw_aux',
  'AWS::NetworkFirewall::RuleGroup': 'nfw_aux',
  'AWS::Backup::BackupPlan': 'backup',
  'AWS::Backup::BackupVault': 'backup_aux',
  'AWS::Backup::BackupSelection': 'backup_aux',
  'AWS::IAM::Role': 'iam',
  'AWS::IAM::InstanceProfile': 'iam_aux',
  'AWS::IAM::Policy': 'iam_aux',
  'AWS::IAM::ManagedPolicy': 'iam_aux',
  'AWS::EC2::SecurityGroup': 'sg',
  'AWS::EC2::SecurityGroupIngress': 'sg_rule',
  'AWS::EC2::VPC': 'vpc',
  'AWS::EC2::Subnet': 'net',
  'AWS::EC2::InternetGateway': 'net',
  'AWS::EC2::VPCGatewayAttachment': 'net',
  'AWS::EC2::RouteTable': 'net',
  'AWS::EC2::Route': 'net',
  'AWS::EC2::SubnetRouteTableAssociation': 'net',
  'AWS::EC2::NetworkAcl': 'net',
  'AWS::EC2::NetworkAclEntry': 'net',
  'AWS::EC2::SubnetNetworkAclAssociation': 'net',
  'AWS::EC2::FlowLog': 'net',
  'AWS::EC2::VPCEndpoint': 'net',
  'AWS::RDS::DBSubnetGroup': 'net',
  'AWS::DocDB::DBSubnetGroup': 'net',
  'AWS::Neptune::DBSubnetGroup': 'net',
  'AWS::Redshift::ClusterSubnetGroup': 'net',
  'AWS::EC2::TransitGateway': 'net',
  'AWS::EC2::TransitGatewayAttachment': 'net',
}

/** الأنواع الأساسية التي تصبح خدمة، والخدمة المقابلة لها */
const PRIMARY: Record<string, string> = {
  lb: 'elb',
  instance: 'ec2',
  asg: 'ec2',
  db_instance: 'rds',
  rds_cluster: 'aurora',
  dynamodb: 'dynamodb',
  s3: 's3',
  cloudfront: 'cloudfront',
  lambda: 'lambda',
  apigw: 'apigateway',
  sqs: 'sqs',
  sns: 'sns',
  eventbridge: 'eventbridge',
  eb_rule: 'eventbridge',
  ecs: 'ecs',
  eks: 'eks',
  elasticache: 'elasticache',
  route53: 'route53',
  waf: 'waf',
  acm: 'acm',
  kms: 'kms',
  secretsmanager: 'secretsmanager',
  cognito: 'cognito',
  cloudtrail: 'cloudtrail',
  guardduty: 'guardduty',
  securityhub: 'securityhub',
  xray: 'xray',
  cloudwatch: 'cloudwatch',
  natgateway: 'natgateway',
  kinesis: 'kinesis',
  stepfunctions: 'stepfunctions',
  efs: 'efs',
  ebs: 'ebs',
  ecr: 'ecr',
  codebuild: 'codebuild',
  codedeploy: 'codedeploy',
  glue: 'glue',
  athena: 'athena',
  redshift: 'redshift',
  documentdb: 'documentdb',
  neptune: 'neptune',
  lightsail: 'lightsail',
  beanstalk: 'beanstalk',
  fsx: 'fsx',
  networkfirewall: 'networkfirewall',
  backup: 'backup',
  iam: 'iam',
}

/** خدمات نضعها مرة واحدة مهما تعدد مواردها (سجلات DNS، المراقبة، الصلاحيات…) */
const SINGLE = new Set(['route53', 'cloudwatch', 'iam', 'eventbridge', 'guardduty', 'securityhub', 'cloudtrail', 'xray', 'glue', 'athena', 'beanstalk'])

/** ترتيب الخدمة في مسار الطلب: السهم يذهب من الأصغر للأكبر */
const RANK: Record<string, number> = {
  users: 0,
  route53: 1,
  waf: 2,
  cloudfront: 2,
  acm: 1,
  cognito: 3,
  apigateway: 3,
  elb: 3,
  ec2: 4,
  ecs: 4,
  eks: 4,
  lambda: 4,
  beanstalk: 4,
  lightsail: 4,
  stepfunctions: 4,
  sns: 5,
  sqs: 5,
  eventbridge: 5,
  kinesis: 5,
  elasticache: 6,
  rds: 7,
  aurora: 7,
  dynamodb: 7,
  documentdb: 7,
  neptune: 7,
  redshift: 7,
  s3: 7,
  efs: 7,
  ebs: 7,
  fsx: 7,
  glue: 8,
  athena: 9,
  ecr: 3,
  codebuild: 2,
  codedeploy: 3,
}
/** خدمات مساندة: السهم منها للخدمة (iam → lambda) أو إليها (lambda → cloudwatch) */
/** موارد تمثل علاقة بين خدمتين، فتتحول إلى سهم */
const RELATION_KINDS = new Set(['tg_attach', 'event_mapping', 'lambda_permission', 'sns_sub', 'eb_target', 'waf_assoc', 's3_notification', 'sg_rule'])

/** الخدمات التي تستخدم أدوار IAM */
const IAM_USERS = new Set(['ec2', 'ecs', 'eks', 'lambda', 'fargate', 'beanstalk', 'stepfunctions', 'glue', 'codebuild', 'codedeploy', 'apigateway', 'eventbridge', 'backup', 'redshift'])
const FROM_SUPPORT = new Set(['iam', 'kms', 'acm', 'backup', 'ecr'])
const TO_SUPPORT = new Set(['cloudwatch', 'secretsmanager', 'xray', 'natgateway', 'cloudtrail'])

const truthy = (v: unknown) => v === true || v === 'true' || v === 'True' || v === 'enabled' || v === 'Enabled'
const str = (v: unknown) => (v === undefined || v === null ? '' : String(v))
const num = (v: unknown) => (typeof v === 'number' ? v : /^\d+$/.test(str(v)) ? Number(v) : undefined)
const pick = (a: Res['attrs'], ...keys: string[]) => {
  for (const k of keys) if (a[k] !== undefined) return a[k]
  return undefined
}

/** الإعدادات التي نفهمها من خصائص المورد */
function configFor(serviceId: string, group: Res[]): Record<string, ConfigValue> {
  const a: Res['attrs'] = Object.assign({}, ...group.map((r) => r.attrs))
  const blocks = new Set(group.flatMap((r) => [...r.blocks]))
  const types = new Set(group.map((r) => r.kind))
  const c: Record<string, ConfigValue> = {}
  const it = str(pick(a, 'instance_type', 'InstanceType', 'LaunchTemplateData.InstanceType'))
  switch (serviceId) {
    case 'ec2': {
      if (['t3.micro', 't3.medium', 'm6i.large', 'c6i.xlarge', 'r6i.2xlarge'].includes(it)) c.instanceType = it
      if (types.has('asg')) {
        c.autoScaling = true
        const min = num(pick(a, 'desired_capacity', 'DesiredCapacity', 'min_size', 'MinSize'))
        const max = num(pick(a, 'max_size', 'MaxSize'))
        if (min) c.count = Math.min(20, min)
        if (max) c.maxCount = Math.min(100, max)
        const zones = str(pick(a, 'vpc_zone_identifier', 'VPCZoneIdentifier', 'availability_zones', 'AvailabilityZones'))
        c.multiAz = /\*|,|\s\S/.test(zones.trim())
      } else {
        const count = num(pick(a, 'count'))
        if (count) c.count = Math.min(20, count)
        if (truthy(pick(a, 'associate_public_ip_address', 'NetworkInterfaces.AssociatePublicIpAddress'))) c.publicIp = true
      }
      break
    }
    case 'rds': {
      const cls = str(pick(a, 'instance_class', 'DBInstanceClass'))
      if (['db.t4g.micro', 'db.t4g.medium', 'db.r6g.large', 'db.r6g.2xlarge'].includes(cls)) c.instanceClass = cls
      const eng = str(pick(a, 'engine', 'Engine'))
      if (/postgres/.test(eng)) c.engine = 'postgres'
      else if (/mysql/.test(eng)) c.engine = 'mysql'
      else if (/mariadb/.test(eng)) c.engine = 'mariadb'
      c.multiAz = truthy(pick(a, 'multi_az', 'MultiAZ'))
      c.publiclyAccessible = truthy(pick(a, 'publicly_accessible', 'PubliclyAccessible'))
      c.encryption = truthy(pick(a, 'storage_encrypted', 'StorageEncrypted'))
      const br = num(pick(a, 'backup_retention_period', 'BackupRetentionPeriod'))
      if (br !== undefined) c.backupRetention = br
      break
    }
    case 'aurora': {
      c.engine = /mysql/.test(str(pick(a, 'engine', 'Engine'))) ? 'mysql' : 'postgres'
      c.mode = blocks.has('serverlessv2_scaling_configuration') || blocks.has('ServerlessV2ScalingConfiguration') || /serverless/.test(str(pick(a, 'engine_mode', 'EngineMode'))) ? 'serverless' : 'provisioned'
      c.encryption = truthy(pick(a, 'storage_encrypted', 'StorageEncrypted'))
      c.globalDatabase = pick(a, 'global_cluster_identifier', 'GlobalClusterIdentifier') !== undefined
      const br = num(pick(a, 'backup_retention_period', 'BackupRetentionPeriod'))
      if (br !== undefined) c.backupRetention = br
      break
    }
    case 'dynamodb': {
      const mode = str(pick(a, 'billing_mode', 'BillingMode'))
      c.capacity = mode === 'PROVISIONED' || (!mode && pick(a, 'read_capacity', 'ProvisionedThroughput.ReadCapacityUnits') !== undefined) ? 'provisioned' : 'on-demand'
      c.pitr = truthy(pick(a, 'point_in_time_recovery.enabled', 'PointInTimeRecoverySpecification.PointInTimeRecoveryEnabled'))
      c.streams = truthy(pick(a, 'stream_enabled')) || pick(a, 'StreamSpecification.StreamViewType') !== undefined
      c.globalTables = blocks.has('replica') || group.some((r) => r.type === 'AWS::DynamoDB::GlobalTable')
      break
    }
    case 's3': {
      const block = pick(a, 'block_public_acls', 'PublicAccessBlockConfiguration.BlockPublicAcls')
      if (block !== undefined) c.blockPublicAccess = truthy(block)
      const ver = pick(a, 'versioning_configuration.status', 'versioning.enabled', 'VersioningConfiguration.Status')
      if (ver !== undefined) c.versioning = truthy(ver)
      c.lifecycle = group.some((r) => r.type === 'aws_s3_bucket_lifecycle_configuration') || blocks.has('lifecycle_rule') || blocks.has('LifecycleConfiguration')
      c.websiteHosting = group.some((r) => r.type === 'aws_s3_bucket_website_configuration') || blocks.has('website') || blocks.has('WebsiteConfiguration')
      break
    }
    case 'cloudfront': {
      const vpp = str(pick(a, 'default_cache_behavior.viewer_protocol_policy', 'DistributionConfig.DefaultCacheBehavior.ViewerProtocolPolicy'))
      if (vpp) c.https = vpp !== 'allow-all'
      c.oac = types.has('cf_aux') || pick(a, 'origin.origin_access_control_id', 'DistributionConfig.Origins.OriginAccessControlId') !== undefined
      break
    }
    case 'lambda': {
      const mem = num(pick(a, 'memory_size', 'MemorySize'))
      const to = num(pick(a, 'timeout', 'Timeout'))
      if (mem) c.memory = mem
      if (to) c.timeout = to
      const rt = str(pick(a, 'runtime', 'Runtime'))
      if (/node/.test(rt)) c.runtime = 'nodejs'
      else if (/python/.test(rt)) c.runtime = 'python'
      else if (/java/.test(rt)) c.runtime = 'java'
      c.dlq = blocks.has('dead_letter_config') || blocks.has('DeadLetterConfig')
      break
    }
    case 'apigateway': {
      const auth = str(pick(a, 'authorization', 'AuthorizationType', 'authorization_type'))
      if (group.some((r) => /authorizer/i.test(r.type))) c.auth = 'cognito'
      else if (auth === 'NONE') c.auth = 'none'
      else if (auth === 'AWS_IAM') c.auth = 'iam'
      if (group.some((r) => r.type === 'aws_apigatewayv2_api' || r.type === 'AWS::ApiGatewayV2::Api')) c.type = /WEBSOCKET/.test(str(pick(a, 'protocol_type', 'ProtocolType'))) ? 'websocket' : 'http'
      else c.type = 'rest'
      break
    }
    case 'sqs':
      c.type = truthy(pick(a, 'fifo_queue', 'FifoQueue')) ? 'fifo' : 'standard'
      c.dlq = pick(a, 'redrive_policy', 'RedrivePolicy.deadLetterTargetArn') !== undefined || group.some((r) => r.type === 'aws_sqs_queue_redrive_policy')
      break
    case 'ecs': {
      const desired = num(pick(a, 'desired_count', 'DesiredCount'))
      if (desired) c.tasks = desired
      if (types.has('app_scaling')) {
        c.autoScaling = true
        const max = num(pick(a, 'max_capacity', 'MaxCapacity'))
        if (max) c.maxTasks = max
      }
      break
    }
    case 'eks': {
      const desired = num(pick(a, 'scaling_config.desired_size', 'ScalingConfig.DesiredSize'))
      const max = num(pick(a, 'scaling_config.max_size', 'ScalingConfig.MaxSize'))
      if (desired) c.nodes = desired
      if (max) {
        c.maxNodes = max
        c.autoScaling = max > (desired ?? 0)
      }
      break
    }
    case 'elasticache':
      c.multiAz = truthy(pick(a, 'multi_az_enabled', 'MultiAZEnabled', 'automatic_failover_enabled', 'AutomaticFailoverEnabled'))
      c.serverless = group.some((r) => /serverless/i.test(r.type))
      break
    case 'route53':
      if (blocks.has('failover_routing_policy') || pick(a, 'Failover') !== undefined) c.routing = 'failover'
      else if (blocks.has('latency_routing_policy') || pick(a, 'Region') !== undefined) c.routing = 'latency'
      else if (blocks.has('weighted_routing_policy') || pick(a, 'Weight') !== undefined) c.routing = 'weighted'
      c.healthChecks = group.some((r) => /health_check|HealthCheck/.test(r.type)) || pick(a, 'health_check_id', 'HealthCheckId') !== undefined
      break
    case 'elb': {
      const type = str(pick(a, 'load_balancer_type', 'Type'))
      c.type = type === 'network' ? 'nlb' : type === 'gateway' ? 'gwlb' : 'alb'
      c.scheme = truthy(pick(a, 'internal')) || str(pick(a, 'Scheme')) === 'internal' ? 'internal' : 'internet-facing'
      c.https = /HTTPS|TLS/.test(str(pick(a, 'protocol', 'Protocol'))) || group.some((r) => r.kind === 'lb_listener' && /HTTPS|TLS/.test(str(r.attrs.protocol ?? r.attrs.Protocol)))
      break
    }
    case 'backup':
      c.crossRegionCopy = blocks.has('rule.copy_action') || blocks.has('BackupPlan.BackupPlanRule.CopyActions') || /CopyActions/.test(Object.keys(a).join(' '))
      break
  }
  return c
}

/** يحدد المورد الأساسي الذي يتبع له كل مورد مساعد */
function assignOwners(res: Res[]) {
  const byId = new Map(res.map((r) => [r.id, r]))
  const owner = new Map<string, string>()
  const primary = (r: Res) => r.kind in PRIMARY
  for (const r of res) if (primary(r)) owner.set(r.id, r.id)
  const firstRef = (r: Res, kinds: string[]) => [...r.refs].map((id) => byId.get(id)).find((x) => x && kinds.includes(x.kind))

  // مجموعة الأهداف تتبع موازن الحمل الذي يحوّل إليها
  for (const l of res.filter((r) => r.kind === 'lb_listener')) {
    const lb = firstRef(l, ['lb'])
    if (!lb) continue
    owner.set(l.id, lb.id)
    for (const id of l.refs) if (byId.get(id)?.kind === 'tg' && !owner.has(id)) owner.set(id, lb.id)
  }
  // قوالب التشغيل تتبع مجموعة Auto Scaling أو الخادم
  for (const r of res.filter((x) => x.kind === 'asg' || x.kind === 'instance')) for (const id of r.refs) if (byId.get(id)?.kind === 'launch_template') owner.set(id, r.id)
  // نسخ القراءة في RDS تتبع القاعدة الأصلية
  for (const r of res.filter((x) => x.kind === 'db_instance')) {
    const src = r.refPaths.find((p) => /replicate_source_db|SourceDBInstanceIdentifier/.test(p.path))
    if (src && byId.get(src.id)?.kind === 'db_instance') owner.set(r.id, src.id)
  }
  // طابور الرسائل الفاشلة يتبع الطابور الأصلي
  for (const r of res.filter((x) => x.kind === 'sqs')) {
    for (const p of r.refPaths) if (/redrive|RedrivePolicy|deadLetter/i.test(p.path) && byId.get(p.id)?.kind === 'sqs') owner.set(p.id, r.id)
  }
  const AUX_OF: Record<string, string[]> = {
    s3_aux: ['s3'],
    s3_notification: ['s3'],
    cf_aux: ['cloudfront'],
    lambda_aux: ['lambda'],
    apigw_aux: ['apigw'],
    sqs_aux: ['sqs'],
    sns_aux: ['sns'],
    ecs_service: ['ecs'],
    ecs_aux: ['ecs'],
    eks_aux: ['eks'],
    rds_cluster_instance: ['rds_cluster'],
    docdb_aux: ['documentdb'],
    neptune_aux: ['neptune'],
    redshift_aux: ['redshift'],
    acm_aux: ['acm'],
    kms_aux: ['kms'],
    secret_aux: ['secretsmanager'],
    cognito_aux: ['cognito'],
    guardduty_aux: ['guardduty'],
    securityhub_aux: ['securityhub'],
    efs_aux: ['efs'],
    nfw_aux: ['networkfirewall'],
    backup_aux: ['backup'],
    beanstalk_env: ['beanstalk'],
    eip: ['natgateway'],
    asg_aux: ['asg'],
    iam_aux: ['iam'],
  }
  // نكرر حتى تستقر السلاسل (مثل method → resource → rest api)
  for (let pass = 0; pass < 4; pass++) {
    for (const r of res) {
      if (owner.has(r.id)) continue
      const kinds = AUX_OF[r.kind]
      if (!kinds) continue
      const direct = firstRef(r, kinds)
      if (direct) {
        owner.set(r.id, owner.get(direct.id) ?? direct.id)
        continue
      }
      const via = [...r.refs].map((id) => owner.get(id)).find((o) => o && kinds.includes(byId.get(o)!.kind))
      if (via) owner.set(r.id, via)
      // مورد مساعد بلا مرجع: نلحقه بأول مورد أساسي من نوعه (شائع في الملفات الصغيرة)
      else if (pass === 3) {
        const any = res.find((x) => kinds.includes(x.kind))
        if (any) owner.set(r.id, owner.get(any.id) ?? any.id)
      }
    }
  }
  // نطاق التوسع في ECS يتبع الخدمة (وبالتالي العنقود)
  for (const r of res.filter((x) => x.kind === 'app_scaling' || x.kind === 'app_scaling_aux')) {
    const o = [...r.refs].map((id) => owner.get(id)).find((x) => x && byId.get(x)?.kind === 'ecs')
    const text = Object.values(r.attrs).join(' ')
    const ecs = o ?? (/ecs:service|service\//.test(text) ? res.find((x) => x.kind === 'ecs')?.id : undefined)
    if (ecs) owner.set(r.id, ecs)
  }
  return owner
}

export async function importIac(src: string, hint?: IacSource): Promise<ImportResult> {
  const text = src.trim()
  if (!text) throw new ImportError('empty')
  if (text.length > 800_000) throw new ImportError('too_large')
  const source: IacSource = hint ?? (/\bresource\s+"aws_/.test(text) ? 'terraform' : 'cloudformation')
  let res: Res[]
  let description: string | null = null
  try {
    if (source === 'terraform') res = parseTerraform(text)
    else {
      const r = await parseCloudFormation(text)
      res = r.resources
      description = r.description
    }
  } catch {
    throw new ImportError('parse')
  }
  if (!res.length) throw new ImportError('no_resources')

  const byId = new Map(res.map((r) => [r.id, r]))
  const owner = assignOwners(res)

  // مجموعات: كل خدمة مع مواردها المساعدة، والخدمات المفردة تُدمج في عقدة واحدة
  const groupKey = new Map<string, string>()
  for (const r of res) {
    const o = owner.get(r.id)
    if (!o) continue
    const sid = PRIMARY[byId.get(o)!.kind]
    groupKey.set(r.id, SINGLE.has(sid) ? `single:${sid}` : o)
  }
  const groups = new Map<string, Res[]>()
  for (const r of res) {
    const k = groupKey.get(r.id)
    if (k) groups.set(k, [...(groups.get(k) ?? []), r])
  }

  const nodes: ServiceNode[] = []
  const nodeOf = new Map<string, string>()
  for (const [k, list] of groups) {
    const main = list.find((r) => r.kind in PRIMARY && (k.startsWith('single:') || r.id === k)) ?? list[0]
    const sid = PRIMARY[main.kind]
    const config = configFor(sid, list)
    if (sid === 'rds') config.readReplicas = list.filter((r) => r.kind === 'db_instance' && r.id !== main.id).length
    if (sid === 'aurora') {
      const inst = list.filter((r) => r.kind === 'rds_cluster_instance').length
      config.replicas = Math.max(0, inst - 1)
      if (inst > 1) config.multiAz = true
    }
    const label = SINGLE.has(sid) ? undefined : main.name.replace(/[_-]+/g, ' ').slice(0, 40)
    const n = createServiceNode(sid, { x: 0, y: 0 }, { label, config })
    nodes.push(n)
    for (const r of list) nodeOf.set(r.id, n.id)
  }

  /* ------------------------------------------------------------ الأسهم */
  const edges = new Map<string, { s: string; t: string; label?: string }>()
  const sidOf = (nodeId: string) => nodes.find((n) => n.id === nodeId)!.data.serviceId
  const add = (s: string | undefined, t: string | undefined, label?: string) => {
    if (!s || !t || s === t) return
    // سياسات الصلاحيات تذكر كل مورد يحق للدور الوصول إليه: نرسم فقط ربط الدور بمن يستخدمه
    if (sidOf(s) === 'iam' && !IAM_USERS.has(sidOf(t))) return
    if (sidOf(t) === 'iam') return
    const key = `${s}>${t}`
    if (!edges.has(key) && !edges.has(`${t}>${s}`)) edges.set(key, { s, t, label })
  }
  const ordered = (a: string, b: string) => {
    const sa = sidOf(a)
    const sb = sidOf(b)
    // التنبيهات ترسل إشعاراتها إلى SNS
    if (sa === 'cloudwatch' && sb === 'sns') return [a, b]
    if (sb === 'cloudwatch' && sa === 'sns') return [b, a]
    if (FROM_SUPPORT.has(sa)) return [a, b]
    if (FROM_SUPPORT.has(sb)) return [b, a]
    if (TO_SUPPORT.has(sb)) return [a, b]
    if (TO_SUPPORT.has(sa)) return [b, a]
    return (RANK[sa] ?? 5) <= (RANK[sb] ?? 5) ? [a, b] : [b, a]
  }
  const tgOwner = (id: string) => (byId.get(id)?.kind === 'tg' ? nodeOf.get(id) : undefined)

  // علاقات صريحة: مصدر ← هدف
  for (const r of res) {
    const refsOf = (kinds: string[]) => [...r.refs].filter((id) => kinds.includes(byId.get(id)?.kind ?? ''))
    switch (r.kind) {
      case 'tg_attach': {
        const tg = refsOf(['tg'])[0]
        for (const tId of refsOf(['instance', 'lambda'])) add(tgOwner(tg) ?? nodeOf.get(tg), nodeOf.get(tId), 'توزيع الطلبات')
        continue
      }
      case 'event_mapping': {
        const from = refsOf(['sqs', 'kinesis', 'dynamodb'])[0]
        const to = refsOf(['lambda'])[0]
        add(nodeOf.get(from), nodeOf.get(to))
        continue
      }
      case 'lambda_permission': {
        const fn = refsOf(['lambda'])[0]
        const from = [...r.refs].map((id) => nodeOf.get(id)).find((n) => n && n !== nodeOf.get(fn))
        add(from, nodeOf.get(fn))
        continue
      }
      case 'sns_sub': {
        const topic = refsOf(['sns'])[0]
        for (const id of refsOf(['sqs', 'lambda'])) add(nodeOf.get(topic), nodeOf.get(id), 'اشتراك')
        continue
      }
      case 'eb_target':
      case 'eb_rule': {
        const bus = nodeOf.get(r.id) ?? nodes.find((n) => n.data.serviceId === 'eventbridge')?.id
        for (const id of refsOf(['lambda', 'sqs', 'sns', 'stepfunctions', 'kinesis', 'ecs'])) add(bus, nodeOf.get(id), 'قاعدة توجيه')
        continue
      }
      case 's3_notification': {
        const bucket = nodeOf.get(r.id)
        for (const id of refsOf(['lambda', 'sqs', 'sns'])) add(bucket, nodeOf.get(id), 'إشعار حدث')
        continue
      }
      case 'waf_assoc': {
        const acl = refsOf(['waf'])[0]
        for (const id of refsOf(['lb', 'apigw', 'cloudfront'])) add(nodeOf.get(acl), nodeOf.get(id), 'حماية')
        continue
      }
    }
  }

  // مجموعات الحماية: قاعدة تسمح لمجموعة A بالوصول إلى مجموعة B = سهم من مالك A إلى مالك B
  const sgOwners = new Map<string, string[]>()
  for (const r of res) {
    const n = nodeOf.get(r.id)
    if (!n) continue
    for (const id of r.refs) if (byId.get(id)?.kind === 'sg') sgOwners.set(id, [...(sgOwners.get(id) ?? []), n])
  }
  for (const r of res.filter((x) => x.kind === 'sg' || x.kind === 'sg_rule')) {
    const groupsRef = [...r.refs].filter((id) => byId.get(id)?.kind === 'sg')
    if (r.kind === 'sg') {
      // قاعدة دخول داخل المجموعة نفسها تذكر مجموعة أخرى
      for (const other of groupsRef) for (const a of sgOwners.get(other) ?? []) for (const b of sgOwners.get(r.id) ?? []) add(...(ordered(a, b) as [string, string]))
    } else if (groupsRef.length >= 2) {
      const [target, from] = groupsRef
      for (const a of sgOwners.get(from) ?? []) for (const b of sgOwners.get(target) ?? []) add(...(ordered(a, b) as [string, string]))
    }
  }

  // باقي المراجع بين الخدمات: الاتجاه حسب مسار الطلب
  const skipKinds = new Set(['tg_attach', 'event_mapping', 'lambda_permission', 'sns_sub', 'eb_target', 'eb_rule', 's3_notification', 'waf_assoc', 'sg', 'sg_rule', 'net', 'vpc', 'iam_aux'])
  for (const r of res) {
    if (skipKinds.has(r.kind)) continue
    const from = nodeOf.get(r.id)
    if (!from) continue
    for (const id of r.refs) {
      const ref = byId.get(id)
      if (!ref) continue
      const to = ref.kind === 'tg' ? tgOwner(id) : ref.kind === 'iam_aux' ? nodeOf.get([...ref.refs].find((x) => byId.get(x)?.kind === 'iam') ?? '') : nodeOf.get(id)
      if (!to || to === from) continue
      // مرجع لمجموعة أهداف من ASG أو ECS يعني أن الموازن يرسل إليها
      if (ref.kind === 'tg') {
        add(to, from, 'توزيع الطلبات')
        continue
      }
      // إشعارات S3 تذهب من الـ Bucket إلى الطابور أو الدالة
      if (r.kind === 's3' && r.refPaths.some((p) => p.id === id && /Notification/i.test(p.path))) {
        add(from, to, 'إشعار حدث')
        continue
      }
      add(...(ordered(from, to) as [string, string]))
    }
  }

  // ECS على Fargate
  for (const n of nodes.filter((x) => x.data.serviceId === 'ecs')) {
    const list = res.filter((r) => nodeOf.get(r.id) === n.id)
    const text = list.flatMap((r) => Object.values(r.attrs).map(String)).join(' ')
    if (/FARGATE/.test(text)) {
      const f = createServiceNode('fargate', { x: 0, y: 0 })
      nodes.push(f)
      add(n.id, f.id, 'تشغيل المهام')
    }
  }

  // المستخدمون أمام أول نقطة دخول عامة
  const entryOrder = ['route53', 'cloudfront', 'apigateway', 'elb']
  const hasIncoming = new Set([...edges.values()].map((e) => e.t))
  const entry = entryOrder.map((s) => nodes.find((n) => n.data.serviceId === s && !hasIncoming.has(n.id) && (s !== 'elb' || n.data.config?.scheme !== 'internal'))).find(Boolean)
  if (entry) {
    const users = createServiceNode('users', { x: 0, y: 0 })
    nodes.unshift(users)
    add(users.id, entry.id)
  }

  const graph = autoLayout({ nodes, edges: [...edges.values()].map((e) => createEdge(e.s, e.t, e.label)) })
  const count = (kind: (r: Res) => boolean) => {
    const m = new Map<string, number>()
    for (const r of res.filter(kind)) m.set(r.type, (m.get(r.type) ?? 0) + 1)
    return [...m.entries()].map(([type, n]) => ({ type, count: n })).sort((a, b) => b.count - a.count)
  }
  return {
    source,
    graph,
    resources: res.length,
    services: nodes.filter((n) => n.data.serviceId !== 'users').length,
    ignored: count((r) => !nodeOf.has(r.id) && r.kind !== 'unknown' && !RELATION_KINDS.has(r.kind)),
    unknown: count((r) => r.kind === 'unknown'),
    name: description,
  }
}
