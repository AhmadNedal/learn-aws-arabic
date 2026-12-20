/** توليد قالب CloudFormation (YAML) مبدئي من التصميم */
import type { IacModel, IacNode } from './common'
import { CF_CACHING_OPTIMIZED, LAMBDA_RUNTIME, NOTE_ONLY, RDS_ENGINE, VPC_BOUND, logRetention, num, on, queueVisibility, rdsClass, str } from './common'
import { Block, Commented, GetAtt, GetAZs, Ref, Select, Sub, toYaml } from './yaml'

type Res = { Type: string; Properties?: Record<string, unknown>; DependsOn?: string | string[]; DeletionPolicy?: string; UpdateReplacePolicy?: string }

class Cfn {
  m: IacModel
  resources: Record<string, unknown> = {}
  params: Record<string, unknown> = {}
  outputs: Record<string, unknown> = {}
  done = new Set<string>()
  notes: string[] = []
  covered = 0
  constructor(m: IacModel) {
    this.m = m
  }
  add(id: string, r: Res, comment?: string) {
    this.resources[id] = comment ? new Commented(comment, r) : r
  }
  once(key: string, fn: () => void) {
    if (this.done.has(key)) return
    this.done.add(key)
    fn()
  }
  param(name: string, def: unknown, desc: string, type = 'String') {
    if (!this.params[name]) this.params[name] = def === undefined ? { Type: type, Description: desc } : { Type: type, Default: def, Description: desc }
  }
  out(name: string, value: unknown) {
    this.outputs[name] = { Value: value }
  }
  azs() {
    return Array.from({ length: this.m.azs }, (_, i) => i)
  }
  publicSubnets() {
    return this.azs().map((i) => Ref(`PublicSubnet${i + 1}`))
  }
  privateSubnets() {
    return this.azs().map((i) => Ref(`PrivateSubnet${i + 1}`))
  }
}

const name = (suffix: string) => Sub(`\${AWS::StackName}-${suffix}`)
const tags = (n: string) => [{ Key: 'Name', Value: name(n) }]
const assume = (service: string) => ({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: service }, Action: 'sts:AssumeRole' }] })

/* ---------------------------------------------------------------- الشبكة */

function network(c: Cfn) {
  c.once('network', () => {
    c.param('VpcCidr', c.m.cidr, 'نطاق عناوين الشبكة')
    c.add('Vpc', { Type: 'AWS::EC2::VPC', Properties: { CidrBlock: Ref('VpcCidr'), EnableDnsHostnames: true, EnableDnsSupport: true, Tags: tags('vpc') } }, 'الشبكة الخاصة (VPC) مع شبكة فرعية عامة وخاصة في كل منطقة توافر')
    c.add('InternetGateway', { Type: 'AWS::EC2::InternetGateway' })
    c.add('GatewayAttachment', { Type: 'AWS::EC2::VPCGatewayAttachment', Properties: { VpcId: Ref('Vpc'), InternetGatewayId: Ref('InternetGateway') } })
    c.add('PublicRouteTable', { Type: 'AWS::EC2::RouteTable', Properties: { VpcId: Ref('Vpc') } })
    c.add('PublicRoute', { Type: 'AWS::EC2::Route', DependsOn: 'GatewayAttachment', Properties: { RouteTableId: Ref('PublicRouteTable'), DestinationCidrBlock: '0.0.0.0/0', GatewayId: Ref('InternetGateway') } })
    for (const i of c.azs()) {
      const az = Select(i, GetAZs())
      // نقسم نطاق الشبكة إلى 6 شبكات فرعية /24: الثلاث الأولى عامة والباقي خاصة
      c.add(`PublicSubnet${i + 1}`, { Type: 'AWS::EC2::Subnet', Properties: { VpcId: Ref('Vpc'), AvailabilityZone: az, CidrBlock: Select(i, { 'Fn::Cidr': [Ref('VpcCidr'), 6, 8] }), MapPublicIpOnLaunch: true, Tags: tags(`public-${i + 1}`) } })
      c.add(`PrivateSubnet${i + 1}`, { Type: 'AWS::EC2::Subnet', Properties: { VpcId: Ref('Vpc'), AvailabilityZone: az, CidrBlock: Select(i + 3, { 'Fn::Cidr': [Ref('VpcCidr'), 6, 8] }), Tags: tags(`private-${i + 1}`) } })
      c.add(`PublicSubnet${i + 1}RouteAssoc`, { Type: 'AWS::EC2::SubnetRouteTableAssociation', Properties: { SubnetId: Ref(`PublicSubnet${i + 1}`), RouteTableId: Ref('PublicRouteTable') } })
    }
    const nat = c.m.of('natgateway')[0]
    if (nat) {
      c.covered++
      const perAz = on(nat.cfg.perAz)
      const gws = perAz ? c.azs() : [0]
      for (const i of gws) {
        c.add(`NatEip${i + 1}`, { Type: 'AWS::EC2::EIP', DependsOn: 'GatewayAttachment', Properties: { Domain: 'vpc' } }, i === 0 ? nat.name : undefined)
        c.add(`NatGateway${i + 1}`, { Type: 'AWS::EC2::NatGateway', Properties: { AllocationId: GetAtt(`NatEip${i + 1}`, 'AllocationId'), SubnetId: Ref(`PublicSubnet${i + 1}`) } })
      }
      for (const i of c.azs()) {
        c.add(`PrivateRouteTable${i + 1}`, { Type: 'AWS::EC2::RouteTable', Properties: { VpcId: Ref('Vpc') } })
        c.add(`PrivateRoute${i + 1}`, { Type: 'AWS::EC2::Route', Properties: { RouteTableId: Ref(`PrivateRouteTable${i + 1}`), DestinationCidrBlock: '0.0.0.0/0', NatGatewayId: Ref(`NatGateway${perAz ? i + 1 : 1}`) } })
        c.add(`PrivateSubnet${i + 1}RouteAssoc`, { Type: 'AWS::EC2::SubnetRouteTableAssociation', Properties: { SubnetId: Ref(`PrivateSubnet${i + 1}`), RouteTableId: Ref(`PrivateRouteTable${i + 1}`) } })
      }
    }
    const vpc = c.m.of('vpc')[0]
    if (vpc) {
      c.covered++
      if (on(vpc.cfg.flowLogs)) {
        c.add('FlowLogsBucket', { Type: 'AWS::S3::Bucket' }, 'VPC Flow Logs')
        c.add('FlowLog', { Type: 'AWS::EC2::FlowLog', Properties: { ResourceId: Ref('Vpc'), ResourceType: 'VPC', TrafficType: 'ALL', LogDestinationType: 's3', LogDestination: GetAtt('FlowLogsBucket', 'Arn') } })
      }
    }
  })
}

function sg(c: Cfn, kind: 'lb' | 'app' | 'db', port = 0) {
  network(c)
  if (kind === 'lb')
    c.once('sg-lb', () =>
      c.add('LbSecurityGroup', { Type: 'AWS::EC2::SecurityGroup', Properties: { GroupDescription: 'Load balancer: HTTP and HTTPS from the internet', VpcId: Ref('Vpc'), SecurityGroupIngress: [{ IpProtocol: 'tcp', FromPort: 80, ToPort: 80, CidrIp: '0.0.0.0/0' }, { IpProtocol: 'tcp', FromPort: 443, ToPort: 443, CidrIp: '0.0.0.0/0' }] } }, 'Security Group لموازن الحمل'),
    )
  if (kind === 'app')
    c.once('sg-app', () =>
      c.add('AppSecurityGroup', { Type: 'AWS::EC2::SecurityGroup', Properties: { GroupDescription: 'Application: traffic from inside the VPC only', VpcId: Ref('Vpc'), SecurityGroupIngress: [{ IpProtocol: 'tcp', FromPort: 80, ToPort: 80, CidrIp: Ref('VpcCidr') }] } }, 'Security Group للتطبيق: يقبل الطلبات من داخل الشبكة فقط'),
    )
  if (kind === 'db') {
    sg(c, 'app')
    c.once(`sg-db-${port}`, () =>
      c.add(`DbSecurityGroup${port}`, { Type: 'AWS::EC2::SecurityGroup', Properties: { GroupDescription: `Database: port ${port} from the application only`, VpcId: Ref('Vpc'), SecurityGroupIngress: [{ IpProtocol: 'tcp', FromPort: port, ToPort: port, SourceSecurityGroupId: Ref('AppSecurityGroup') }] } }, `Security Group لقاعدة البيانات على المنفذ ${port}`),
    )
  }
}

function dbSubnets(c: Cfn) {
  network(c)
  c.once('db-subnets', () => c.add('DbSubnetGroup', { Type: 'AWS::RDS::DBSubnetGroup', Properties: { DBSubnetGroupDescription: 'Private subnets', SubnetIds: c.privateSubnets() } }))
}

/* --------------------------------------------------------------- الموارد */

const lbTgs = (c: Cfn, n: IacNode) => c.m.sources(n, ['elb']).map((l) => Ref(`${l.logical}TargetGroup`))

const gen: Record<string, (c: Cfn, n: IacNode) => void> = {
  ec2: (c, n) => {
    sg(c, 'app')
    c.param('LatestAmi', '/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64', 'أحدث صورة Amazon Linux 2023', 'AWS::SSM::Parameter::Value<AWS::EC2::Image::Id>')
    const type = str(n.cfg.instanceType, 't3.medium')
    const count = Math.max(1, num(n.cfg.count, 1))
    const subnets = on(n.cfg.publicIp) ? c.publicSubnets() : c.privateSubnets()
    const spot = str(n.cfg.pricing, 'on-demand') === 'spot'
    if (on(n.cfg.autoScaling)) {
      c.add(`${n.logical}LaunchTemplate`, { Type: 'AWS::EC2::LaunchTemplate', Properties: { LaunchTemplateData: { ImageId: Ref('LatestAmi'), InstanceType: type, SecurityGroupIds: [Ref('AppSecurityGroup')], MetadataOptions: { HttpTokens: 'required' }, ...(spot ? { InstanceMarketOptions: { MarketType: 'spot' } } : {}) } } }, `${n.name}: قالب الخوادم`)
      const tgs = lbTgs(c, n)
      c.add(`${n.logical}Asg`, { Type: 'AWS::AutoScaling::AutoScalingGroup', Properties: { MinSize: String(count), DesiredCapacity: String(count), MaxSize: String(Math.max(count, num(n.cfg.maxCount, 10))), VPCZoneIdentifier: on(n.cfg.multiAz) ? subnets : [subnets[0]], LaunchTemplate: { LaunchTemplateId: Ref(`${n.logical}LaunchTemplate`), Version: GetAtt(`${n.logical}LaunchTemplate`, 'LatestVersionNumber') }, ...(tgs.length ? { TargetGroupARNs: tgs, HealthCheckType: 'ELB' } : {}) } }, `${n.name}: مجموعة Auto Scaling`)
      c.add(`${n.logical}CpuPolicy`, { Type: 'AWS::AutoScaling::ScalingPolicy', Properties: { AutoScalingGroupName: Ref(`${n.logical}Asg`), PolicyType: 'TargetTrackingScaling', TargetTrackingConfiguration: { PredefinedMetricSpecification: { PredefinedMetricType: 'ASGAverageCPUUtilization' }, TargetValue: 60 } } })
      return
    }
    for (let i = 0; i < count; i++) {
      c.add(`${n.logical}Instance${i + 1}`, { Type: 'AWS::EC2::Instance', Properties: { ImageId: Ref('LatestAmi'), InstanceType: type, SubnetId: on(n.cfg.multiAz) ? subnets[i % subnets.length] : subnets[0], SecurityGroupIds: [Ref('AppSecurityGroup')], MetadataOptions: { HttpTokens: 'required' }, Tags: tags(`${n.ref}-${i + 1}`) } }, i === 0 ? n.name : undefined)
    }
  },

  elb: (c, n) => {
    sg(c, 'lb')
    const type = str(n.cfg.type, 'alb')
    const internal = str(n.cfg.scheme, 'internet-facing') === 'internal'
    const lbType = type === 'nlb' ? 'network' : type === 'gwlb' ? 'gateway' : 'application'
    const ip = c.m.targets(n, ['ecs', 'fargate', 'eks']).length > 0
    c.add(n.logical, { Type: 'AWS::ElasticLoadBalancingV2::LoadBalancer', Properties: { Type: lbType, Scheme: internal ? 'internal' : 'internet-facing', Subnets: internal ? c.privateSubnets() : c.publicSubnets(), ...(lbType === 'application' ? { SecurityGroups: [Ref('LbSecurityGroup')] } : {}) } }, n.name)
    const proto = lbType === 'application' ? 'HTTP' : lbType === 'network' ? 'TCP' : 'GENEVE'
    const instances = c.m.targets(n, ['ec2']).filter((e) => !on(e.cfg.autoScaling))
    c.add(`${n.logical}TargetGroup`, {
      Type: 'AWS::ElasticLoadBalancingV2::TargetGroup',
      Properties: {
        VpcId: Ref('Vpc'),
        Port: lbType === 'gateway' ? 6081 : 80,
        Protocol: proto,
        TargetType: ip ? 'ip' : 'instance',
        ...(instances.length && !ip ? { Targets: instances.flatMap((e) => Array.from({ length: Math.max(1, num(e.cfg.count, 1)) }, (_, i) => ({ Id: Ref(`${e.logical}Instance${i + 1}`) }))) } : {}),
      },
    })
    const https = on(n.cfg.https) && lbType === 'application'
    if (https) {
      const acm = c.m.of('acm')[0]
      if (!acm) c.param('CertificateArn', undefined, 'ARN شهادة ACM لمستمع HTTPS')
      c.add(`${n.logical}HttpsListener`, { Type: 'AWS::ElasticLoadBalancingV2::Listener', Properties: { LoadBalancerArn: Ref(n.logical), Port: 443, Protocol: 'HTTPS', SslPolicy: 'ELBSecurityPolicy-TLS13-1-2-2021-06', Certificates: [{ CertificateArn: acm ? Ref(acm.logical) : Ref('CertificateArn') }], DefaultActions: [{ Type: 'forward', TargetGroupArn: Ref(`${n.logical}TargetGroup`) }] } })
      c.add(`${n.logical}HttpListener`, { Type: 'AWS::ElasticLoadBalancingV2::Listener', Properties: { LoadBalancerArn: Ref(n.logical), Port: 80, Protocol: 'HTTP', DefaultActions: [{ Type: 'redirect', RedirectConfig: { Protocol: 'HTTPS', Port: '443', StatusCode: 'HTTP_301' } }] } })
    } else {
      c.add(`${n.logical}Listener`, { Type: 'AWS::ElasticLoadBalancingV2::Listener', Properties: { LoadBalancerArn: Ref(n.logical), ...(lbType === 'gateway' ? {} : { Port: 80, Protocol: proto }), DefaultActions: [{ Type: 'forward', TargetGroupArn: Ref(`${n.logical}TargetGroup`) }] } })
    }
    c.out(`${n.logical}Dns`, GetAtt(n.logical, 'DNSName'))
  },

  rds: (c, n) => {
    const e = RDS_ENGINE[str(n.cfg.engine, 'postgres')] ?? RDS_ENGINE.postgres
    dbSubnets(c)
    sg(c, 'db', e.port)
    c.add(n.logical, {
      Type: 'AWS::RDS::DBInstance',
      DeletionPolicy: 'Snapshot',
      UpdateReplacePolicy: 'Snapshot',
      Properties: {
        Engine: e.engine,
        ...(e.license ? { LicenseModel: e.license } : {}),
        DBInstanceClass: rdsClass(str(n.cfg.engine, 'postgres'), str(n.cfg.instanceClass, 'db.t4g.medium')),
        AllocatedStorage: '20',
        StorageType: 'gp3',
        StorageEncrypted: on(n.cfg.encryption),
        MultiAZ: on(n.cfg.multiAz),
        PubliclyAccessible: on(n.cfg.publiclyAccessible),
        BackupRetentionPeriod: num(n.cfg.backupRetention, 7),
        DBSubnetGroupName: Ref('DbSubnetGroup'),
        VPCSecurityGroups: [Ref(`DbSecurityGroup${e.port}`)],
        MasterUsername: 'dbadmin',
        ManageMasterUserPassword: true,
      },
    }, `${n.name}: كلمة المرور تُنشأ وتُحفظ تلقائياً في Secrets Manager`)
    for (let i = 0; i < num(n.cfg.readReplicas, 0); i++)
      c.add(`${n.logical}Replica${i + 1}`, { Type: 'AWS::RDS::DBInstance', Properties: { SourceDBInstanceIdentifier: Ref(n.logical), DBInstanceClass: rdsClass(str(n.cfg.engine, 'postgres'), str(n.cfg.instanceClass, 'db.t4g.medium')) } })
    c.out(`${n.logical}Endpoint`, GetAtt(n.logical, 'Endpoint.Address'))
  },

  aurora: (c, n) => {
    const pg = str(n.cfg.engine, 'postgres') === 'postgres'
    const port = pg ? 5432 : 3306
    const serverless = str(n.cfg.mode, 'provisioned') === 'serverless'
    dbSubnets(c)
    sg(c, 'db', port)
    c.add(n.logical, {
      Type: 'AWS::RDS::DBCluster',
      DeletionPolicy: 'Snapshot',
      UpdateReplacePolicy: 'Snapshot',
      Properties: {
        Engine: pg ? 'aurora-postgresql' : 'aurora-mysql',
        MasterUsername: 'dbadmin',
        ManageMasterUserPassword: true,
        StorageEncrypted: on(n.cfg.encryption),
        BackupRetentionPeriod: num(n.cfg.backupRetention, 7),
        DBSubnetGroupName: Ref('DbSubnetGroup'),
        VpcSecurityGroupIds: [Ref(`DbSecurityGroup${port}`)],
        ...(serverless ? { ServerlessV2ScalingConfiguration: { MinCapacity: 0.5, MaxCapacity: 8 } } : {}),
      },
    }, n.name)
    const count = 1 + (on(n.cfg.multiAz) ? Math.max(1, num(n.cfg.replicas, 1)) : num(n.cfg.replicas, 0))
    for (let i = 0; i < count; i++)
      c.add(`${n.logical}Instance${i + 1}`, { Type: 'AWS::RDS::DBInstance', Properties: { DBClusterIdentifier: Ref(n.logical), Engine: pg ? 'aurora-postgresql' : 'aurora-mysql', DBInstanceClass: serverless ? 'db.serverless' : 'db.r6g.large', PubliclyAccessible: on(n.cfg.publiclyAccessible) } })
    c.out(`${n.logical}Endpoint`, GetAtt(n.logical, 'Endpoint.Address'))
  },

  dynamodb: (c, n) => {
    const prov = str(n.cfg.capacity, 'on-demand') === 'provisioned'
    c.add(n.logical, {
      Type: 'AWS::DynamoDB::Table',
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
      Properties: {
        BillingMode: prov ? 'PROVISIONED' : 'PAY_PER_REQUEST',
        ...(prov ? { ProvisionedThroughput: { ReadCapacityUnits: 5, WriteCapacityUnits: 5 } } : {}),
        AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }, { AttributeName: 'sk', AttributeType: 'S' }],
        KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }],
        PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: on(n.cfg.pitr) },
        SSESpecification: { SSEEnabled: true },
        ...(on(n.cfg.streams) ? { StreamSpecification: { StreamViewType: 'NEW_AND_OLD_IMAGES' } } : {}),
      },
    }, n.name)
    if (on(n.cfg.globalTables)) c.notes.push(`${n.name}: لتفعيل Global Tables استخدم المورد AWS::DynamoDB::GlobalTable بدلاً من Table.`)
  },

  s3: (c, n) => {
    const cls = str(n.cfg.storageClass, 'standard')
    const rules: unknown[] = []
    if (cls !== 'standard' || on(n.cfg.lifecycle)) {
      const sc = cls === 'one-zone' ? 'ONEZONE_IA' : cls === 'intelligent' ? 'INTELLIGENT_TIERING' : 'STANDARD_IA'
      rules.push({ Id: 'tiering', Status: 'Enabled', Transitions: [{ TransitionInDays: 30, StorageClass: sc }, ...(on(n.cfg.lifecycle) ? [{ TransitionInDays: 90, StorageClass: 'GLACIER' }] : [])] })
    }
    c.add(n.logical, {
      Type: 'AWS::S3::Bucket',
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
      Properties: {
        ...(on(n.cfg.blockPublicAccess) && !on(n.cfg.websiteHosting) ? { PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true } } : {}),
        ...(on(n.cfg.versioning) ? { VersioningConfiguration: { Status: 'Enabled' } } : {}),
        ...(on(n.cfg.encryption) ? { BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }] } } : {}),
        ...(on(n.cfg.websiteHosting) ? { WebsiteConfiguration: { IndexDocument: 'index.html' } } : {}),
        ...(rules.length ? { LifecycleConfiguration: { Rules: rules } } : {}),
      },
    }, n.name)
    c.out(`${n.logical}Name`, Ref(n.logical))
  },

  glacier: (c, n) => {
    const tier = str(n.cfg.tier, 'flexible')
    c.add(n.logical, { Type: 'AWS::S3::Bucket', Properties: { LifecycleConfiguration: { Rules: [{ Id: 'archive', Status: 'Enabled', Transitions: [{ TransitionInDays: 0, StorageClass: tier === 'deep' ? 'DEEP_ARCHIVE' : tier === 'instant' ? 'GLACIER_IR' : 'GLACIER' }] }] } } }, `${n.name}: حاوية أرشفة تنقل الملفات إلى Glacier`)
  },

  ebs: (c, n) => {
    c.add(n.logical, { Type: 'AWS::EC2::Volume', Properties: { AvailabilityZone: Select(0, GetAZs()), Size: num(n.cfg.size, 100), VolumeType: str(n.cfg.volumeType, 'gp3'), Encrypted: on(n.cfg.encryption) } }, n.name)
  },

  efs: (c, n) => {
    sg(c, 'app')
    c.add(n.logical, { Type: 'AWS::EFS::FileSystem', Properties: { Encrypted: on(n.cfg.encryption), PerformanceMode: str(n.cfg.mode, 'general') === 'maxio' ? 'maxIO' : 'generalPurpose', BackupPolicy: { Status: on(n.cfg.backup) ? 'ENABLED' : 'DISABLED' } } }, n.name)
    for (const i of c.azs()) c.add(`${n.logical}MountTarget${i + 1}`, { Type: 'AWS::EFS::MountTarget', Properties: { FileSystemId: Ref(n.logical), SubnetId: Ref(`PrivateSubnet${i + 1}`), SecurityGroups: [Ref('AppSecurityGroup')] } })
  },

  cloudfront: (c, n) => {
    const origins = c.m.targets(n, ['s3', 'elb', 'apigateway'])
    const list = origins.map((o) => {
      if (o.sid === 's3') {
        if (on(n.cfg.oac)) c.once(`oac-${n.logical}`, () => c.add(`${n.logical}Oac`, { Type: 'AWS::CloudFront::OriginAccessControl', Properties: { OriginAccessControlConfig: { Name: name(`${n.ref}-oac`), OriginAccessControlOriginType: 's3', SigningBehavior: 'always', SigningProtocol: 'sigv4' } } }))
        return { Id: o.ref, DomainName: GetAtt(o.logical, 'RegionalDomainName'), S3OriginConfig: { OriginAccessIdentity: '' }, ...(on(n.cfg.oac) ? { OriginAccessControlId: GetAtt(`${n.logical}Oac`, 'Id') } : {}) }
      }
      const domain = o.sid === 'elb' ? GetAtt(o.logical, 'DNSName') : Sub(`\${${o.logical}}.execute-api.\${AWS::Region}.amazonaws.com`)
      return { Id: o.ref, DomainName: domain, CustomOriginConfig: { OriginProtocolPolicy: o.sid === 'apigateway' || (o.sid === 'elb' && on(o.cfg.https)) ? 'https-only' : 'http-only', OriginSSLProtocols: ['TLSv1.2'] } }
    })
    if (!list.length) {
      c.param('OriginDomain', undefined, 'نطاق المصدر الذي يوزّع CloudFront محتواه')
      list.push({ Id: 'default', DomainName: Ref('OriginDomain'), CustomOriginConfig: { OriginProtocolPolicy: 'https-only', OriginSSLProtocols: ['TLSv1.2'] } })
    }
    const waf = c.m.sources(n, ['waf'])[0]
    const price = str(n.cfg.priceClass, 'all')
    c.add(n.logical, {
      Type: 'AWS::CloudFront::Distribution',
      Properties: {
        DistributionConfig: {
          Enabled: true,
          IPV6Enabled: true,
          PriceClass: price === '100' ? 'PriceClass_100' : price === '200' ? 'PriceClass_200' : 'PriceClass_All',
          ...(origins[0]?.sid === 's3' ? { DefaultRootObject: 'index.html' } : {}),
          ...(waf ? { WebACLId: GetAtt(waf.logical, 'Arn') } : {}),
          Origins: list,
          DefaultCacheBehavior: { TargetOriginId: list[0].Id, ViewerProtocolPolicy: on(n.cfg.https) ? 'redirect-to-https' : 'allow-all', CachePolicyId: CF_CACHING_OPTIMIZED, Compress: true },
        },
      },
    }, n.name)
    for (const o of origins.filter((x) => x.sid === 's3' && on(n.cfg.oac)))
      c.add(`${o.logical}CloudFrontPolicy`, { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: Ref(o.logical), PolicyDocument: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'cloudfront.amazonaws.com' }, Action: 's3:GetObject', Resource: Sub(`\${${o.logical}.Arn}/*`), Condition: { StringEquals: { 'AWS:SourceArn': Sub(`arn:aws:cloudfront::\${AWS::AccountId}:distribution/\${${n.logical}}`) } } }] } } }, `يسمح لـ CloudFront فقط بقراءة ${o.name}`)
    c.out(`${n.logical}Domain`, GetAtt(n.logical, 'DomainName'))
  },

  lambda: (c, n) => {
    const rtKey = str(n.cfg.runtime, 'nodejs')
    const rt = LAMBDA_RUNTIME[rtKey] ?? LAMBDA_RUNTIME.nodejs
    const statements: unknown[] = []
    const env: Record<string, unknown> = {}
    for (const o of c.m.targets(n)) {
      const key = o.ref.toUpperCase()
      if (o.sid === 'dynamodb') {
        statements.push({ Effect: 'Allow', Action: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:Query'], Resource: GetAtt(o.logical, 'Arn') })
        env[`${key}_TABLE`] = Ref(o.logical)
      } else if (o.sid === 's3') {
        statements.push({ Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject'], Resource: Sub(`\${${o.logical}.Arn}/*`) })
        env[`${key}_BUCKET`] = Ref(o.logical)
      } else if (o.sid === 'sqs') {
        statements.push({ Effect: 'Allow', Action: 'sqs:SendMessage', Resource: GetAtt(o.logical, 'Arn') })
        env[`${key}_QUEUE_URL`] = Ref(o.logical)
      } else if (o.sid === 'sns') {
        statements.push({ Effect: 'Allow', Action: 'sns:Publish', Resource: Ref(o.logical) })
        env[`${key}_TOPIC_ARN`] = Ref(o.logical)
      } else if (o.sid === 'eventbridge') {
        statements.push({ Effect: 'Allow', Action: 'events:PutEvents', Resource: GetAtt(o.logical, 'Arn') })
        env[`${key}_BUS`] = Ref(o.logical)
      }
    }
    for (const s of c.m.sources(n, ['sqs'])) statements.push({ Effect: 'Allow', Action: ['sqs:ReceiveMessage', 'sqs:DeleteMessage', 'sqs:GetQueueAttributes'], Resource: GetAtt(s.logical, 'Arn') })
    if (on(n.cfg.dlq)) {
      c.add(`${n.logical}Dlq`, { Type: 'AWS::SQS::Queue', Properties: { SqsManagedSseEnabled: true } }, `${n.name}: طابور للأحداث الفاشلة`)
      statements.push({ Effect: 'Allow', Action: 'sqs:SendMessage', Resource: GetAtt(`${n.logical}Dlq`, 'Arn') })
    }
    const managed = ['arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole']
    if (on(n.cfg.vpcAccess)) {
      sg(c, 'app')
      managed.push('arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole')
    }
    c.add(`${n.logical}Role`, { Type: 'AWS::IAM::Role', Properties: { AssumeRolePolicyDocument: assume('lambda.amazonaws.com'), ManagedPolicyArns: managed, ...(statements.length ? { Policies: [{ PolicyName: 'access-connected-services', PolicyDocument: { Version: '2012-10-17', Statement: statements } }] } : {}) } }, `${n.name}: صلاحيات الدالة للخدمات المتصلة بها فقط`)
    const inline = rtKey === 'nodejs' ? 'exports.handler = async (event) => {\n  return { statusCode: 200, body: JSON.stringify({ ok: true }) }\n}\n' : rtKey === 'python' ? 'def handler(event, context):\n    return {"statusCode": 200, "body": "ok"}\n' : null
    if (!inline) c.param('LambdaCodeBucket', undefined, 'حاوية S3 فيها كود الدوال المضغوط')
    c.add(n.logical, {
      Type: 'AWS::Lambda::Function',
      Properties: {
        Runtime: rt.runtime,
        Handler: inline && rtKey === 'python' ? 'index.handler' : rt.handler,
        Role: GetAtt(`${n.logical}Role`, 'Arn'),
        MemorySize: num(n.cfg.memory, 512),
        Timeout: num(n.cfg.timeout, 30),
        Code: inline ? { ZipFile: new Block(inline) } : { S3Bucket: Ref('LambdaCodeBucket'), S3Key: `${n.ref}.zip` },
        ...(Object.keys(env).length ? { Environment: { Variables: env } } : {}),
        ...(on(n.cfg.vpcAccess) ? { VpcConfig: { SubnetIds: c.privateSubnets(), SecurityGroupIds: [Ref('AppSecurityGroup')] } } : {}),
        ...(on(n.cfg.dlq) ? { DeadLetterConfig: { TargetArn: GetAtt(`${n.logical}Dlq`, 'Arn') } } : {}),
        TracingConfig: { Mode: c.m.has('xray') ? 'Active' : 'PassThrough' },
      },
    }, `${n.name}: كود مبدئي، استبدله بكودك`)
    for (const s of c.m.sources(n, ['sqs'])) c.add(`${s.logical}To${n.logical}`, { Type: 'AWS::Lambda::EventSourceMapping', Properties: { EventSourceArn: GetAtt(s.logical, 'Arn'), FunctionName: Ref(n.logical), BatchSize: 10 } }, `${s.name} يشغّل ${n.name}`)
  },

  apigateway: (c, n) => {
    const type = str(n.cfg.type, 'http')
    const fn = c.m.targets(n, ['lambda'])[0]
    if (type === 'rest') {
      c.add(n.logical, { Type: 'AWS::ApiGateway::RestApi', Properties: { Name: name(n.ref), EndpointConfiguration: { Types: ['REGIONAL'] } } }, `${n.name}: أضف الموارد والطرق (Methods) حسب واجهتك`)
      return
    }
    c.add(n.logical, { Type: 'AWS::ApiGatewayV2::Api', Properties: { Name: name(n.ref), ProtocolType: type === 'websocket' ? 'WEBSOCKET' : 'HTTP', ...(type === 'websocket' ? { RouteSelectionExpression: '$request.body.action' } : fn ? { Target: GetAtt(fn.logical, 'Arn') } : {}) } }, fn && type !== 'websocket' ? `${n.name}: الربط السريع ينشئ التكامل والمسار والمرحلة تلقائياً` : n.name)
    if (fn) c.add(`${n.logical}Invoke${fn.logical}`, { Type: 'AWS::Lambda::Permission', Properties: { Action: 'lambda:InvokeFunction', FunctionName: Ref(fn.logical), Principal: 'apigateway.amazonaws.com', SourceArn: Sub(`arn:aws:execute-api:\${AWS::Region}:\${AWS::AccountId}:\${${n.logical}}/*`) } })
    c.out(`${n.logical}Url`, GetAtt(n.logical, 'ApiEndpoint'))
  },

  sqs: (c, n) => {
    const fifo = str(n.cfg.type, 'standard') === 'fifo'
    if (on(n.cfg.dlq)) c.add(`${n.logical}Dlq`, { Type: 'AWS::SQS::Queue', Properties: { ...(fifo ? { FifoQueue: true } : {}), SqsManagedSseEnabled: on(n.cfg.encryption) } }, `${n.name}: طابور الرسائل الفاشلة`)
    c.add(n.logical, { Type: 'AWS::SQS::Queue', Properties: { ...(fifo ? { FifoQueue: true } : {}), VisibilityTimeout: queueVisibility(c.m, n), SqsManagedSseEnabled: on(n.cfg.encryption), ...(on(n.cfg.dlq) ? { RedrivePolicy: { deadLetterTargetArn: GetAtt(`${n.logical}Dlq`, 'Arn'), maxReceiveCount: 5 } } : {}) } }, n.name)
  },

  sns: (c, n) => {
    const fifo = str(n.cfg.type, 'standard') === 'fifo'
    c.add(n.logical, { Type: 'AWS::SNS::Topic', Properties: { ...(fifo ? { FifoTopic: true } : {}), ...(on(n.cfg.encryption) ? { KmsMasterKeyId: 'alias/aws/sns' } : {}) } }, n.name)
    // الاشتراكات موارد منفصلة حتى لا يحدث اعتماد دائري إذا كانت الدالة تنشر إلى نفس الموضوع
    for (const o of c.m.targets(n, ['sqs'])) c.add(`${n.logical}Sub${o.logical}`, { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: Ref(n.logical), Protocol: 'sqs', Endpoint: GetAtt(o.logical, 'Arn') } }, `${n.name} ينشر إلى ${o.name}`)
    for (const o of c.m.targets(n, ['lambda'])) c.add(`${n.logical}Sub${o.logical}`, { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: Ref(n.logical), Protocol: 'lambda', Endpoint: GetAtt(o.logical, 'Arn') } }, `${n.name} يشغّل ${o.name}`)
    for (const o of c.m.targets(n, ['sqs'])) c.add(`${n.logical}To${o.logical}Policy`, { Type: 'AWS::SQS::QueuePolicy', Properties: { Queues: [Ref(o.logical)], PolicyDocument: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'sns.amazonaws.com' }, Action: 'sqs:SendMessage', Resource: GetAtt(o.logical, 'Arn'), Condition: { ArnEquals: { 'aws:SourceArn': Ref(n.logical) } } }] } } })
    for (const o of c.m.targets(n, ['lambda'])) c.add(`${n.logical}Invoke${o.logical}`, { Type: 'AWS::Lambda::Permission', Properties: { Action: 'lambda:InvokeFunction', FunctionName: Ref(o.logical), Principal: 'sns.amazonaws.com', SourceArn: Ref(n.logical) } })
  },

  eventbridge: (c, n) => {
    c.add(n.logical, { Type: 'AWS::Events::EventBus', Properties: { Name: name(n.ref) } }, n.name)
    const targets = c.m.targets(n, ['lambda', 'sqs', 'sns'])
    if (!targets.length) return
    c.add(`${n.logical}Rule`, { Type: 'AWS::Events::Rule', Properties: { EventBusName: Ref(n.logical), EventPattern: { source: [`${c.m.project}.app`] }, Targets: targets.map((o) => ({ Id: o.ref, Arn: o.sid === 'sns' ? Ref(o.logical) : GetAtt(o.logical, 'Arn') })) } }, 'عدّل النمط ليطابق الأحداث التي تريدها')
    for (const o of targets.filter((x) => x.sid === 'lambda')) c.add(`${n.logical}Invoke${o.logical}`, { Type: 'AWS::Lambda::Permission', Properties: { Action: 'lambda:InvokeFunction', FunctionName: Ref(o.logical), Principal: 'events.amazonaws.com', SourceArn: GetAtt(`${n.logical}Rule`, 'Arn') } })
  },

  stepfunctions: (c, n) => {
    c.add(`${n.logical}Role`, { Type: 'AWS::IAM::Role', Properties: { AssumeRolePolicyDocument: assume('states.amazonaws.com') } }, `${n.name}: صلاحيات سير العمل`)
    c.add(n.logical, { Type: 'AWS::StepFunctions::StateMachine', Properties: { StateMachineType: str(n.cfg.type, 'standard') === 'express' ? 'EXPRESS' : 'STANDARD', RoleArn: GetAtt(`${n.logical}Role`, 'Arn'), Definition: { StartAt: 'Start', States: { Start: { Type: 'Pass', End: true } } } } }, `${n.name}: تعريف مبدئي بخطوة واحدة`)
  },

  kinesis: (c, n) => {
    const prov = str(n.cfg.mode, 'on-demand') === 'provisioned'
    c.add(n.logical, { Type: 'AWS::Kinesis::Stream', Properties: { RetentionPeriodHours: num(n.cfg.retention, 24), StreamModeDetails: { StreamMode: prov ? 'PROVISIONED' : 'ON_DEMAND' }, ...(prov ? { ShardCount: 2 } : {}), StreamEncryption: { EncryptionType: 'KMS', KeyId: 'alias/aws/kinesis' } } }, n.name)
  },

  elasticache: (c, n) => {
    sg(c, 'db', 6379)
    const engine = str(n.cfg.engine, 'valkey')
    if (on(n.cfg.serverless)) {
      c.add(n.logical, { Type: 'AWS::ElastiCache::ServerlessCache', Properties: { ServerlessCacheName: Sub(`\${AWS::StackName}-${n.ref.replace(/_/g, '-')}`), Engine: engine, SubnetIds: c.privateSubnets(), SecurityGroupIds: [Ref('DbSecurityGroup6379')] } }, n.name)
      return
    }
    c.once('cache-subnets', () => c.add('CacheSubnetGroup', { Type: 'AWS::ElastiCache::SubnetGroup', Properties: { Description: 'Private subnets', SubnetIds: c.privateSubnets() } }))
    if (engine === 'memcached') {
      c.add(n.logical, { Type: 'AWS::ElastiCache::CacheCluster', Properties: { Engine: 'memcached', CacheNodeType: 'cache.t4g.small', NumCacheNodes: on(n.cfg.multiAz) ? 2 : 1, CacheSubnetGroupName: Ref('CacheSubnetGroup'), VpcSecurityGroupIds: [Ref('DbSecurityGroup6379')] } }, n.name)
      return
    }
    const multi = on(n.cfg.multiAz)
    c.add(n.logical, { Type: 'AWS::ElastiCache::ReplicationGroup', Properties: { ReplicationGroupDescription: n.ref, Engine: engine, CacheNodeType: 'cache.t4g.small', NumCacheClusters: multi ? 2 : 1, AutomaticFailoverEnabled: multi, MultiAZEnabled: multi, AtRestEncryptionEnabled: true, TransitEncryptionEnabled: true, CacheSubnetGroupName: Ref('CacheSubnetGroup'), SecurityGroupIds: [Ref('DbSecurityGroup6379')] } }, n.name)
  },

  route53: (c, n) => {
    c.param('DomainName', 'example.com', 'اسم النطاق')
    c.add(n.logical, { Type: 'AWS::Route53::HostedZone', Properties: { Name: Ref('DomainName') } }, n.name)
    for (const o of c.m.targets(n, ['cloudfront', 'elb'])) {
      const alias = o.sid === 'cloudfront' ? { DNSName: GetAtt(o.logical, 'DomainName'), HostedZoneId: 'Z2FDTNDATAQYW2', EvaluateTargetHealth: false } : { DNSName: GetAtt(o.logical, 'DNSName'), HostedZoneId: GetAtt(o.logical, 'CanonicalHostedZoneID'), EvaluateTargetHealth: on(n.cfg.healthChecks) }
      c.add(`${n.logical}To${o.logical}`, { Type: 'AWS::Route53::RecordSet', Properties: { HostedZoneId: Ref(n.logical), Name: Ref('DomainName'), Type: 'A', AliasTarget: alias } }, `سجل Alias يوجّه النطاق إلى ${o.name}`)
    }
  },

  cognito: (c, n) => {
    c.add(n.logical, { Type: 'AWS::Cognito::UserPool', Properties: { UsernameAttributes: ['email'], AutoVerifiedAttributes: ['email'], MfaConfiguration: on(n.cfg.mfa) ? 'OPTIONAL' : 'OFF', ...(on(n.cfg.mfa) ? { EnabledMfas: ['SOFTWARE_TOKEN_MFA'] } : {}), Policies: { PasswordPolicy: { MinimumLength: 10, RequireLowercase: true, RequireNumbers: true, RequireUppercase: true, RequireSymbols: false } } } }, n.name)
    c.add(`${n.logical}Client`, { Type: 'AWS::Cognito::UserPoolClient', Properties: { UserPoolId: Ref(n.logical), ExplicitAuthFlows: ['ALLOW_USER_SRP_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH'] } })
  },

  kms: (c, n) => {
    c.add(n.logical, { Type: 'AWS::KMS::Key', Properties: { EnableKeyRotation: on(n.cfg.rotation), KeyPolicy: { Version: '2012-10-17', Statement: [{ Sid: 'AccountAdmin', Effect: 'Allow', Principal: { AWS: Sub('arn:aws:iam::${AWS::AccountId}:root') }, Action: 'kms:*', Resource: '*' }] } } }, n.name)
    c.add(`${n.logical}Alias`, { Type: 'AWS::KMS::Alias', Properties: { AliasName: Sub(`alias/\${AWS::StackName}-${n.ref}`), TargetKeyId: Ref(n.logical) } })
  },

  secretsmanager: (c, n) => {
    c.add(n.logical, { Type: 'AWS::SecretsManager::Secret', Properties: { Description: 'Application secret', GenerateSecretString: { PasswordLength: 32, ExcludePunctuation: true } } }, n.name)
  },

  waf: (c, n) => {
    const cf = c.m.targets(n, ['cloudfront']).length > 0
    const rules: unknown[] = []
    let p = 1
    if (on(n.cfg.managedRules)) rules.push({ Name: 'aws-common', Priority: p++, OverrideAction: { None: {} }, Statement: { ManagedRuleGroupStatement: { VendorName: 'AWS', Name: 'AWSManagedRulesCommonRuleSet' } }, VisibilityConfig: { SampledRequestsEnabled: true, CloudWatchMetricsEnabled: true, MetricName: 'aws-common' } })
    if (on(n.cfg.rateLimit)) rules.push({ Name: 'rate-limit', Priority: p++, Action: { Block: {} }, Statement: { RateBasedStatement: { Limit: 2000, AggregateKeyType: 'IP' } }, VisibilityConfig: { SampledRequestsEnabled: true, CloudWatchMetricsEnabled: true, MetricName: 'rate-limit' } })
    c.add(n.logical, { Type: 'AWS::WAFv2::WebACL', Properties: { Scope: cf ? 'CLOUDFRONT' : 'REGIONAL', DefaultAction: { Allow: {} }, Rules: rules, VisibilityConfig: { SampledRequestsEnabled: true, CloudWatchMetricsEnabled: true, MetricName: `${c.m.project}-${n.ref}` } } }, cf ? `${n.name}: الحماية لـ CloudFront يجب نشرها في us-east-1` : n.name)
    for (const o of c.m.targets(n, ['elb'])) c.add(`${n.logical}To${o.logical}`, { Type: 'AWS::WAFv2::WebACLAssociation', Properties: { ResourceArn: Ref(o.logical), WebACLArn: GetAtt(n.logical, 'Arn') } })
  },

  guardduty: (c, n) => {
    const features = [...(on(n.cfg.s3Protection) ? [{ Name: 'S3_DATA_EVENTS', Status: 'ENABLED' }] : []), ...(on(n.cfg.malwareProtection) ? [{ Name: 'EBS_MALWARE_PROTECTION', Status: 'ENABLED' }] : [])]
    c.add(n.logical, { Type: 'AWS::GuardDuty::Detector', Properties: { Enable: true, ...(features.length ? { Features: features } : {}) } }, n.name)
  },

  securityhub: (c, n) => {
    c.add(n.logical, { Type: 'AWS::SecurityHub::Hub', Properties: { EnableDefaultStandards: on(n.cfg.fsbp) } }, n.name)
  },

  acm: (c, n) => {
    c.param('DomainName', 'example.com', 'اسم النطاق')
    c.add(n.logical, { Type: 'AWS::CertificateManager::Certificate', Properties: { DomainName: Ref('DomainName'), SubjectAlternativeNames: [Sub('*.${DomainName}')], ValidationMethod: str(n.cfg.validation, 'dns') === 'email' ? 'EMAIL' : 'DNS' } }, n.name)
  },

  nacl: (c, n) => {
    network(c)
    c.add(n.logical, { Type: 'AWS::EC2::NetworkAcl', Properties: { VpcId: Ref('Vpc') } }, `${n.name}: جدار على مستوى الشبكات الفرعية الخاصة`)
    const entries: [string, number, boolean, string, unknown, number?, number?][] = [
      ['InVpc', 100, false, 'allow', Ref('VpcCidr')],
      ['InEphemeral', 110, false, 'allow', '0.0.0.0/0', 1024, 65535],
      ['OutAll', 100, true, 'allow', '0.0.0.0/0'],
    ]
    if (on(n.cfg.denyRules)) entries.unshift(['InDenyExample', 50, false, 'deny', '203.0.113.0/24'])
    for (const [k, rule, egress, action, cidr, from, to] of entries)
      c.add(`${n.logical}${k}`, { Type: 'AWS::EC2::NetworkAclEntry', Properties: { NetworkAclId: Ref(n.logical), RuleNumber: rule, Egress: egress, RuleAction: action, CidrBlock: cidr, Protocol: from ? 6 : -1, ...(from ? { PortRange: { From: from, To: to } } : {}) } })
    for (const i of c.azs()) c.add(`${n.logical}Assoc${i + 1}`, { Type: 'AWS::EC2::SubnetNetworkAclAssociation', Properties: { SubnetId: Ref(`PrivateSubnet${i + 1}`), NetworkAclId: Ref(n.logical) } })
  },

  transitgateway: (c, n) => {
    network(c)
    c.add(n.logical, { Type: 'AWS::EC2::TransitGateway', Properties: { Description: n.ref } }, n.name)
    c.add(`${n.logical}Attachment`, { Type: 'AWS::EC2::TransitGatewayAttachment', Properties: { TransitGatewayId: Ref(n.logical), VpcId: Ref('Vpc'), SubnetIds: c.privateSubnets() } })
  },

  cloudwatch: (c, n) => {
    c.add(n.logical, { Type: 'AWS::Logs::LogGroup', Properties: { LogGroupName: Sub('/${AWS::StackName}/app'), RetentionInDays: logRetention(num(n.cfg.logRetention, 30)) } }, n.name)
    if (!on(n.cfg.alarms)) return
    c.add(`${n.logical}AlarmTopic`, { Type: 'AWS::SNS::Topic' }, 'التنبيهات تُرسل إلى هذا الموضوع؛ اشترك فيه ببريدك')
    const fn = c.m.of('lambda')[0]
    const alb = c.m.of('elb').find((l) => str(l.cfg.type, 'alb') === 'alb')
    if (alb) c.add(`${n.logical}Alb5xx`, { Type: 'AWS::CloudWatch::Alarm', Properties: { Namespace: 'AWS/ApplicationELB', MetricName: 'HTTPCode_Target_5XX_Count', Statistic: 'Sum', Period: 300, EvaluationPeriods: 1, Threshold: 10, ComparisonOperator: 'GreaterThanThreshold', TreatMissingData: 'notBreaching', AlarmActions: [Ref(`${n.logical}AlarmTopic`)], Dimensions: [{ Name: 'LoadBalancer', Value: GetAtt(alb.logical, 'LoadBalancerFullName') }] } }, 'تنبيه عند كثرة أخطاء الخادم')
    if (fn) c.add(`${n.logical}LambdaErrors`, { Type: 'AWS::CloudWatch::Alarm', Properties: { Namespace: 'AWS/Lambda', MetricName: 'Errors', Statistic: 'Sum', Period: 300, EvaluationPeriods: 1, Threshold: 5, ComparisonOperator: 'GreaterThanThreshold', TreatMissingData: 'notBreaching', AlarmActions: [Ref(`${n.logical}AlarmTopic`)], Dimensions: [{ Name: 'FunctionName', Value: Ref(fn.logical) }] } }, 'تنبيه عند أخطاء الدالة')
  },

  cloudtrail: (c, n) => {
    c.add(`${n.logical}Bucket`, { Type: 'AWS::S3::Bucket' }, `${n.name}: حاوية السجلات`)
    c.add(`${n.logical}BucketPolicy`, { Type: 'AWS::S3::BucketPolicy', Properties: { Bucket: Ref(`${n.logical}Bucket`), PolicyDocument: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'cloudtrail.amazonaws.com' }, Action: 's3:GetBucketAcl', Resource: GetAtt(`${n.logical}Bucket`, 'Arn') }, { Effect: 'Allow', Principal: { Service: 'cloudtrail.amazonaws.com' }, Action: 's3:PutObject', Resource: Sub(`\${${n.logical}Bucket.Arn}/AWSLogs/\${AWS::AccountId}/*`), Condition: { StringEquals: { 's3:x-amz-acl': 'bucket-owner-full-control' } } }] } } })
    c.add(n.logical, { Type: 'AWS::CloudTrail::Trail', DependsOn: `${n.logical}BucketPolicy`, Properties: { IsLogging: true, S3BucketName: Ref(`${n.logical}Bucket`), IsMultiRegionTrail: on(n.cfg.multiRegion), EnableLogFileValidation: on(n.cfg.logValidation), IncludeGlobalServiceEvents: true } }, n.name)
  },

  xray: (c, n) => {
    c.add(n.logical, { Type: 'AWS::XRay::SamplingRule', Properties: { SamplingRule: { RuleName: `${c.m.project.slice(0, 20)}-default`, Priority: 100, FixedRate: num(n.cfg.sampling, 5) / 100, ReservoirSize: 1, ServiceName: '*', ServiceType: '*', Host: '*', HTTPMethod: '*', URLPath: '*', ResourceARN: '*', Version: 1 } } }, n.name)
  },

  ecr: (c, n) => {
    c.add(n.logical, { Type: 'AWS::ECR::Repository', Properties: { ImageTagMutability: on(n.cfg.immutableTags) ? 'IMMUTABLE' : 'MUTABLE', ImageScanningConfiguration: { ScanOnPush: on(n.cfg.scanOnPush) } } }, n.name)
  },

  ecs: (c, n) => {
    sg(c, 'app')
    if (str(n.cfg.launchType, 'fargate') !== 'fargate') c.notes.push(`${n.name}: التشغيل على EC2 يحتاج Capacity Provider؛ القالب يستخدم Fargate كبداية أسهل.`)
    const repo = [...c.m.sources(n, ['ecr']), ...c.m.targets(n, ['ecr'])][0]
    c.add(n.logical, { Type: 'AWS::ECS::Cluster', Properties: { ClusterSettings: [{ Name: 'containerInsights', Value: 'enabled' }] } }, n.name)
    c.add(`${n.logical}ExecRole`, { Type: 'AWS::IAM::Role', Properties: { AssumeRolePolicyDocument: assume('ecs-tasks.amazonaws.com'), ManagedPolicyArns: ['arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy'] } })
    c.add(`${n.logical}Logs`, { Type: 'AWS::Logs::LogGroup', Properties: { RetentionInDays: 30 } })
    c.add(`${n.logical}TaskDef`, { Type: 'AWS::ECS::TaskDefinition', Properties: { RequiresCompatibilities: ['FARGATE'], NetworkMode: 'awsvpc', Cpu: '512', Memory: '1024', ExecutionRoleArn: GetAtt(`${n.logical}ExecRole`, 'Arn'), ContainerDefinitions: [{ Name: 'app', Image: repo ? Sub(`\${${repo.logical}.RepositoryUri}:latest`) : 'public.ecr.aws/nginx/nginx:latest', Essential: true, PortMappings: [{ ContainerPort: 80 }], LogConfiguration: { LogDriver: 'awslogs', Options: { 'awslogs-group': Ref(`${n.logical}Logs`), 'awslogs-region': Ref('AWS::Region'), 'awslogs-stream-prefix': 'app' } } }] } })
    const lbs = c.m.sources(n, ['elb'])
    c.add(`${n.logical}Service`, {
      Type: 'AWS::ECS::Service',
      ...(lbs.length ? { DependsOn: lbs.map((l) => (on(l.cfg.https) && str(l.cfg.type, 'alb') === 'alb' ? `${l.logical}HttpsListener` : `${l.logical}Listener`)) } : {}),
      Properties: {
        Cluster: Ref(n.logical),
        TaskDefinition: Ref(`${n.logical}TaskDef`),
        DesiredCount: Math.max(1, num(n.cfg.tasks, 2)),
        LaunchType: 'FARGATE',
        NetworkConfiguration: { AwsvpcConfiguration: { Subnets: on(n.cfg.multiAz) ? c.privateSubnets() : [c.privateSubnets()[0]], SecurityGroups: [Ref('AppSecurityGroup')] } },
        ...(lbs.length ? { LoadBalancers: lbs.map((l) => ({ TargetGroupArn: Ref(`${l.logical}TargetGroup`), ContainerName: 'app', ContainerPort: 80 })) } : {}),
      },
    })
  },

  eks: (c, n) => {
    network(c)
    c.add(`${n.logical}ClusterRole`, { Type: 'AWS::IAM::Role', Properties: { AssumeRolePolicyDocument: assume('eks.amazonaws.com'), ManagedPolicyArns: ['arn:aws:iam::aws:policy/AmazonEKSClusterPolicy'] } }, `${n.name}: صلاحيات العنقود`)
    c.add(n.logical, { Type: 'AWS::EKS::Cluster', Properties: { RoleArn: GetAtt(`${n.logical}ClusterRole`, 'Arn'), ResourcesVpcConfig: { SubnetIds: [...c.privateSubnets(), ...c.publicSubnets()] } } }, n.name)
    if (str(n.cfg.nodeType, 'managed') === 'fargate') {
      c.add(`${n.logical}PodRole`, { Type: 'AWS::IAM::Role', Properties: { AssumeRolePolicyDocument: assume('eks-fargate-pods.amazonaws.com'), ManagedPolicyArns: ['arn:aws:iam::aws:policy/AmazonEKSFargatePodExecutionRolePolicy'] } })
      c.add(`${n.logical}FargateProfile`, { Type: 'AWS::EKS::FargateProfile', Properties: { ClusterName: Ref(n.logical), PodExecutionRoleArn: GetAtt(`${n.logical}PodRole`, 'Arn'), Subnets: c.privateSubnets(), Selectors: [{ Namespace: 'default' }] } })
      return
    }
    const nodes = Math.max(1, num(n.cfg.nodes, 3))
    c.add(`${n.logical}NodeRole`, { Type: 'AWS::IAM::Role', Properties: { AssumeRolePolicyDocument: assume('ec2.amazonaws.com'), ManagedPolicyArns: ['arn:aws:iam::aws:policy/AmazonEKSWorkerNodePolicy', 'arn:aws:iam::aws:policy/AmazonEKS_CNI_Policy', 'arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly'] } })
    c.add(`${n.logical}NodeGroup`, { Type: 'AWS::EKS::Nodegroup', Properties: { ClusterName: Ref(n.logical), NodeRole: GetAtt(`${n.logical}NodeRole`, 'Arn'), Subnets: on(n.cfg.multiAz) ? c.privateSubnets() : [c.privateSubnets()[0]], InstanceTypes: ['m6i.large'], ScalingConfig: { DesiredSize: nodes, MinSize: on(n.cfg.autoScaling) ? Math.max(1, Math.floor(nodes / 2)) : nodes, MaxSize: on(n.cfg.autoScaling) ? Math.max(nodes, num(n.cfg.maxNodes, 15)) : nodes } } })
  },

  documentdb: (c, n) => {
    sg(c, 'db', 27017)
    c.add(`${n.logical}SubnetGroup`, { Type: 'AWS::DocDB::DBSubnetGroup', Properties: { DBSubnetGroupDescription: 'Private subnets', SubnetIds: c.privateSubnets() } })
    c.add(n.logical, { Type: 'AWS::DocDB::DBCluster', DeletionPolicy: 'Snapshot', UpdateReplacePolicy: 'Snapshot', Properties: { MasterUsername: 'dbadmin', ManageMasterUserPassword: true, StorageEncrypted: on(n.cfg.encryption), BackupRetentionPeriod: num(n.cfg.backupRetention, 7), DBSubnetGroupName: Ref(`${n.logical}SubnetGroup`), VpcSecurityGroupIds: [Ref('DbSecurityGroup27017')] } }, n.name)
    for (let i = 0; i < Math.max(1, num(n.cfg.instances, 3)); i++) c.add(`${n.logical}Instance${i + 1}`, { Type: 'AWS::DocDB::DBInstance', Properties: { DBClusterIdentifier: Ref(n.logical), DBInstanceClass: 'db.r6g.large' } })
  },

  neptune: (c, n) => {
    sg(c, 'db', 8182)
    c.add(`${n.logical}SubnetGroup`, { Type: 'AWS::Neptune::DBSubnetGroup', Properties: { DBSubnetGroupDescription: 'Private subnets', SubnetIds: c.privateSubnets() } })
    c.add(n.logical, { Type: 'AWS::Neptune::DBCluster', DeletionPolicy: 'Snapshot', UpdateReplacePolicy: 'Snapshot', Properties: { StorageEncrypted: on(n.cfg.encryption), DBSubnetGroupName: Ref(`${n.logical}SubnetGroup`), VpcSecurityGroupIds: [Ref('DbSecurityGroup8182')] } }, n.name)
    c.add(`${n.logical}Instance`, { Type: 'AWS::Neptune::DBInstance', Properties: { DBClusterIdentifier: Ref(n.logical), DBInstanceClass: 'db.r6g.large' } })
  },

  redshift: (c, n) => {
    sg(c, 'db', 5439)
    if (str(n.cfg.mode, 'serverless') === 'serverless') {
      c.add(`${n.logical}Namespace`, { Type: 'AWS::RedshiftServerless::Namespace', Properties: { NamespaceName: Sub(`\${AWS::StackName}-${n.ref.replace(/_/g, '-')}`), AdminUsername: 'admin', ManageAdminPassword: true } }, n.name)
      c.add(`${n.logical}Workgroup`, { Type: 'AWS::RedshiftServerless::Workgroup', Properties: { WorkgroupName: Sub(`\${AWS::StackName}-${n.ref.replace(/_/g, '-')}`), NamespaceName: Ref(`${n.logical}Namespace`), BaseCapacity: 8, SubnetIds: c.privateSubnets(), SecurityGroupIds: [Ref('DbSecurityGroup5439')] } })
      return
    }
    c.add(`${n.logical}SubnetGroup`, { Type: 'AWS::Redshift::ClusterSubnetGroup', Properties: { Description: 'Private subnets', SubnetIds: c.privateSubnets() } })
    c.add(n.logical, { Type: 'AWS::Redshift::Cluster', Properties: { ClusterType: 'multi-node', NodeType: 'ra3.xlplus', NumberOfNodes: 2, DBName: 'analytics', MasterUsername: 'admin', ManageMasterPassword: true, Encrypted: on(n.cfg.encryption), ClusterSubnetGroupName: Ref(`${n.logical}SubnetGroup`), VpcSecurityGroupIds: [Ref('DbSecurityGroup5439')] } }, n.name)
  },

  athena: (c, n) => {
    c.add(`${n.logical}Results`, { Type: 'AWS::S3::Bucket' }, `${n.name}: حاوية نتائج الاستعلامات`)
    c.add(n.logical, { Type: 'AWS::Athena::WorkGroup', Properties: { Name: Sub(`\${AWS::StackName}-${n.ref}`), WorkGroupConfiguration: { EnforceWorkGroupConfiguration: true, ResultConfiguration: { OutputLocation: Sub(`s3://\${${n.logical}Results}/results/`), ...(on(n.cfg.resultEncryption) ? { EncryptionConfiguration: { EncryptionOption: 'SSE_S3' } } : {}) } } } }, n.name)
  },

  glue: (c, n) => {
    c.add(n.logical, { Type: 'AWS::Glue::Database', Properties: { CatalogId: Ref('AWS::AccountId'), DatabaseInput: { Name: `${c.m.project.replace(/-/g, '_')}_${n.ref}` } } }, n.name)
    if (on(n.cfg.crawler)) c.notes.push(`${n.name}: أضف Crawler (AWS::Glue::Crawler) مع دور IAM ومسار البيانات في S3.`)
  },

  codebuild: (c, n) => {
    const size = str(n.cfg.compute, 'small')
    c.add(`${n.logical}Role`, { Type: 'AWS::IAM::Role', Properties: { AssumeRolePolicyDocument: assume('codebuild.amazonaws.com'), ManagedPolicyArns: ['arn:aws:iam::aws:policy/CloudWatchLogsFullAccess'] } }, `${n.name}: صلاحيات البناء`)
    c.add(n.logical, { Type: 'AWS::CodeBuild::Project', Properties: { ServiceRole: GetAtt(`${n.logical}Role`, 'Arn'), Artifacts: { Type: 'NO_ARTIFACTS' }, Environment: { Type: 'LINUX_CONTAINER', ComputeType: size === 'large' ? 'BUILD_GENERAL1_LARGE' : size === 'medium' ? 'BUILD_GENERAL1_MEDIUM' : 'BUILD_GENERAL1_SMALL', Image: 'aws/codebuild/amazonlinux-x86_64-standard:5.0' }, Source: { Type: 'NO_SOURCE', BuildSpec: new Block('version: 0.2\nphases:\n  build:\n    commands:\n      - echo "Build started"\n') } } }, `${n.name}: اربطه بمستودعك بدلاً من NO_SOURCE`)
  },

  codedeploy: (c, n) => {
    c.add(n.logical, { Type: 'AWS::CodeDeploy::Application', Properties: { ComputePlatform: c.m.has('lambda') && !c.m.has('ec2') ? 'Lambda' : c.m.has('ecs') ? 'ECS' : 'Server' } }, `${n.name}: أضف مجموعة نشر تحدد الأهداف`)
  },

  lightsail: (c, n) => {
    const plan = str(n.cfg.plan, 'small')
    c.add(n.logical, { Type: 'AWS::Lightsail::Instance', Properties: { InstanceName: Sub(`\${AWS::StackName}-${n.ref}`), BlueprintId: 'amazon_linux_2023', BundleId: plan === 'large' ? 'medium_3_0' : plan === 'medium' ? 'small_3_0' : 'nano_3_0' } }, n.name)
  },

  beanstalk: (c, n) => {
    c.add(n.logical, { Type: 'AWS::ElasticBeanstalk::Application', Properties: { ApplicationName: Sub(`\${AWS::StackName}-${n.ref}`) } }, n.name)
    c.notes.push(`${n.name}: أضف بيئة (AWS::ElasticBeanstalk::Environment) باسم منصة حالي من قائمة Solution Stacks.`)
  },
}

const CFN_NOTE: Record<string, string> = {
  networkfirewall: 'Network Firewall يحتاج شبكات فرعية مخصصة وجداول توجيه خاصة؛ أضفه بعد ضبط الشبكة',
  fsx: 'FSx يحتاج إعدادات خاصة بكل نوع (مثل Active Directory لنسخة Windows)',
}

export interface CfnOutput {
  code: string
  covered: number
  noted: string[]
}

export function generateCloudFormation(m: IacModel, designName: string): CfnOutput {
  const c = new Cfn(m)
  if (m.nodes.some((n) => VPC_BOUND.has(n.sid) || (n.sid === 'lambda' && on(n.cfg.vpcAccess)) || n.sid === 'vpc')) network(c)
  const noted: string[] = []
  for (const n of m.nodes) {
    if (n.sid === 'vpc' || n.sid === 'natgateway') continue
    const g = gen[n.sid]
    if (g) {
      g(c, n)
      c.covered++
      continue
    }
    const note = NOTE_ONLY[n.sid] ?? CFN_NOTE[n.sid]
    if (note === '') continue
    noted.push(`${n.name}: ${note ?? 'أداة خارج AWS أو خدمة بدون مورد مباشر، تُضاف يدوياً.'}`)
  }
  const notes = [...noted, ...c.notes]
  const doc: Record<string, unknown> = {
    AWSTemplateFormatVersion: '2010-09-09',
    Description: `${designName.replace(/[^\x20-\x7E]/g, '').trim() || m.project} - starter template generated from the design`,
  }
  if (Object.keys(c.params).length) doc.Parameters = c.params
  doc.Resources = c.resources
  if (Object.keys(c.outputs).length) doc.Outputs = c.outputs
  const header = [
    `# ${designName}`,
    '# قالب CloudFormation مبدئي تم توليده من التصميم للتعلم والانطلاق.',
    '# راجعه وعدّله قبل النشر: إنشاء الـ Stack ينشئ موارد حقيقية بتكلفة حقيقية.',
    ...(notes.length ? ['#', '# ملاحظات:', ...notes.map((x) => `# - ${x}`)] : []),
    '',
  ].join('\n')
  return { code: header + toYaml(doc), covered: c.covered, noted: notes }
}

