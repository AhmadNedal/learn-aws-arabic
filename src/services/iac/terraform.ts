/** توليد ملف Terraform مبدئي من التصميم */
import type { IacModel, IacNode } from './common'
import { CF_CACHING_OPTIMIZED, LAMBDA_RUNTIME, NOTE_ONLY, RDS_ENGINE, VPC_BOUND, logRetention, num, on, queueVisibility, rdsClass, str } from './common'

const q = (s: string) => JSON.stringify(s)
const ind = (body: string, n = 2) =>
  body
    .split('\n')
    .map((l) => (l.trim() ? ' '.repeat(n) + l : l))
    .join('\n')

class Tf {
  m: IacModel
  out: string[] = []
  vars = new Map<string, string>()
  outputs: string[] = []
  done = new Set<string>()
  notes: string[] = []
  covered = 0
  /** وضع المشروع الكامل: كود الدوال في مجلد functions/ ويضغطه Terraform بنفسه */
  bundle = false
  archive = false
  constructor(m: IacModel) {
    this.m = m
  }
  block(head: string, body: string, comment?: string) {
    this.out.push(`${comment ? `# ${comment.replace(/[\r\n\u0085\u2028\u2029]+/g, ' ')}\n` : ''}${head} {\n${ind(body.trim())}\n}`)
  }
  res(type: string, name: string, body: string, comment?: string) {
    this.block(`resource ${q(type)} ${q(name)}`, body, comment)
  }
  data(type: string, name: string, body: string) {
    this.block(`data ${q(type)} ${q(name)}`, body)
  }
  variable(name: string, type: string, def?: string, desc?: string) {
    if (this.vars.has(name)) return
    this.vars.set(name, `variable ${q(name)} {\n  type = ${type}${desc ? `\n  description = ${q(desc)}` : ''}${def !== undefined ? `\n  default = ${def}` : ''}\n}`)
  }
  output(name: string, value: string) {
    this.outputs.push(`output ${q(name)} {\n  value = ${value}\n}`)
  }
  once(key: string, fn: () => void) {
    if (this.done.has(key)) return
    this.done.add(key)
    fn()
  }
  tags(name: string) {
    return `tags = {\n  Name = ${q(name)}\n}`
  }
}

/* ---------------------------------------------------------------- الشبكة */

function network(t: Tf) {
  t.once('network', () => {
    t.variable('vpc_cidr', 'string', q(t.m.cidr))
    t.variable('az_count', 'number', String(t.m.azs))
    t.data('aws_availability_zones', 'available', 'state = "available"')
    t.res('aws_vpc', 'main', `cidr_block           = var.vpc_cidr\nenable_dns_hostnames = true\nenable_dns_support   = true\n${t.tags('${var.project}-vpc')}`, 'الشبكة الخاصة (VPC) مع شبكات فرعية عامة وخاصة في كل منطقة توافر')
    t.res('aws_subnet', 'public', `count                   = var.az_count\nvpc_id                  = aws_vpc.main.id\ncidr_block              = cidrsubnet(var.vpc_cidr, 8, count.index)\navailability_zone       = data.aws_availability_zones.available.names[count.index]\nmap_public_ip_on_launch = true\n${t.tags('${var.project}-public-${count.index + 1}')}`)
    t.res('aws_subnet', 'private', `count             = var.az_count\nvpc_id            = aws_vpc.main.id\ncidr_block        = cidrsubnet(var.vpc_cidr, 8, count.index + 10)\navailability_zone = data.aws_availability_zones.available.names[count.index]\n${t.tags('${var.project}-private-${count.index + 1}')}`)
    t.res('aws_internet_gateway', 'main', 'vpc_id = aws_vpc.main.id')
    t.res('aws_route_table', 'public', 'vpc_id = aws_vpc.main.id\n\nroute {\n  cidr_block = "0.0.0.0/0"\n  gateway_id = aws_internet_gateway.main.id\n}')
    t.res('aws_route_table_association', 'public', 'count          = var.az_count\nsubnet_id      = aws_subnet.public[count.index].id\nroute_table_id = aws_route_table.public.id')

    const nat = t.m.of('natgateway')[0]
    if (nat) {
      t.covered++
      const perAz = on(nat.cfg.perAz)
      const count = perAz ? 'var.az_count' : '1'
      t.res('aws_eip', 'nat', `count  = ${count}\ndomain = "vpc"`, nat.name)
      t.res('aws_nat_gateway', 'main', `count         = ${count}\nallocation_id = aws_eip.nat[count.index].id\nsubnet_id     = aws_subnet.public[count.index].id\n${t.tags('${var.project}-nat-${count.index + 1}')}`)
      t.res('aws_route_table', 'private', `count  = var.az_count\nvpc_id = aws_vpc.main.id\n\nroute {\n  cidr_block     = "0.0.0.0/0"\n  nat_gateway_id = aws_nat_gateway.main[${perAz ? 'count.index' : '0'}].id\n}`)
      t.res('aws_route_table_association', 'private', 'count          = var.az_count\nsubnet_id      = aws_subnet.private[count.index].id\nroute_table_id = aws_route_table.private[count.index].id')
    }
    const vpc = t.m.of('vpc')[0]
    if (vpc) {
      t.covered++
      if (on(vpc.cfg.flowLogs)) {
        t.res('aws_s3_bucket', 'flow_logs', 'bucket_prefix = "${var.project}-flow-logs-"\nforce_destroy = true', 'VPC Flow Logs')
        t.res('aws_flow_log', 'main', 'vpc_id               = aws_vpc.main.id\ntraffic_type         = "ALL"\nlog_destination_type = "s3"\nlog_destination      = aws_s3_bucket.flow_logs.arn')
      }
    }
  })
}

function sg(t: Tf, kind: 'lb' | 'app' | 'db', port = 0) {
  network(t)
  if (kind === 'lb')
    t.once('sg-lb', () =>
      t.res('aws_security_group', 'lb', 'name_prefix = "${var.project}-lb-"\nvpc_id      = aws_vpc.main.id\n\ningress {\n  description = "HTTP"\n  from_port   = 80\n  to_port     = 80\n  protocol    = "tcp"\n  cidr_blocks = ["0.0.0.0/0"]\n}\n\ningress {\n  description = "HTTPS"\n  from_port   = 443\n  to_port     = 443\n  protocol    = "tcp"\n  cidr_blocks = ["0.0.0.0/0"]\n}\n\negress {\n  from_port   = 0\n  to_port     = 0\n  protocol    = "-1"\n  cidr_blocks = ["0.0.0.0/0"]\n}', 'Security Group لموازن الحمل: يستقبل HTTP و HTTPS من الإنترنت'),
    )
  if (kind === 'app')
    t.once('sg-app', () =>
      t.res('aws_security_group', 'app', 'name_prefix = "${var.project}-app-"\nvpc_id      = aws_vpc.main.id\n\ningress {\n  description = "From inside the VPC"\n  from_port   = 80\n  to_port     = 80\n  protocol    = "tcp"\n  cidr_blocks = [var.vpc_cidr]\n}\n\negress {\n  from_port   = 0\n  to_port     = 0\n  protocol    = "-1"\n  cidr_blocks = ["0.0.0.0/0"]\n}', 'Security Group للتطبيق: يقبل الطلبات من داخل الشبكة فقط'),
    )
  if (kind === 'db')
    t.once(`sg-db-${port}`, () =>
      t.res('aws_security_group', `db_${port}`, `name_prefix = "\${var.project}-db-${port}-"\nvpc_id      = aws_vpc.main.id\n\ningress {\n  description     = "From the application only"\n  from_port       = ${port}\n  to_port         = ${port}\n  protocol        = "tcp"\n  security_groups = [aws_security_group.app.id]\n}`, `Security Group لقاعدة البيانات: تقبل الاتصال من التطبيق فقط على المنفذ ${port}`),
    )
  if (kind === 'db') sg(t, 'app')
}

function dbSubnets(t: Tf) {
  network(t)
  t.once('db-subnets', () => t.res('aws_db_subnet_group', 'main', 'name_prefix = "${var.project}-"\nsubnet_ids  = aws_subnet.private[*].id'))
}

function ami(t: Tf) {
  t.once('ami', () => t.data('aws_ssm_parameter', 'al2023', 'name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"'))
}

function assumeRole(service: string) {
  return `assume_role_policy = jsonencode({\n  Version = "2012-10-17"\n  Statement = [{\n    Effect    = "Allow"\n    Principal = { Service = "${service}" }\n    Action    = "sts:AssumeRole"\n  }]\n})`
}

/* --------------------------------------------------------------- الموارد */

const lbRefs = (t: Tf, n: IacNode) => t.m.sources(n, ['elb']).map((l) => `aws_lb_target_group.${l.ref}.arn`)

const gen: Record<string, (t: Tf, n: IacNode) => void> = {
  ec2: (t, n) => {
    ami(t)
    sg(t, 'app')
    const count = Math.max(1, num(n.cfg.count, 1))
    const type = str(n.cfg.instanceType, 't3.medium')
    const subnets = on(n.cfg.publicIp) ? 'aws_subnet.public' : 'aws_subnet.private'
    const spot = str(n.cfg.pricing, 'on-demand') === 'spot'
    const tgs = lbRefs(t, n)
    if (on(n.cfg.autoScaling)) {
      t.res('aws_launch_template', n.ref, `name_prefix   = "\${var.project}-${n.ref}-"\nimage_id      = data.aws_ssm_parameter.al2023.value\ninstance_type = ${q(type)}\n\nvpc_security_group_ids = [aws_security_group.app.id]${spot ? '\n\ninstance_market_options {\n  market_type = "spot"\n}' : ''}\n\nmetadata_options {\n  http_tokens = "required"\n}`, `${n.name}: قالب الخوادم`)
      t.res('aws_autoscaling_group', n.ref, `name_prefix         = "\${var.project}-${n.ref}-"\nmin_size            = ${count}\ndesired_capacity    = ${count}\nmax_size            = ${Math.max(count, num(n.cfg.maxCount, 10))}\nvpc_zone_identifier = ${on(n.cfg.multiAz) ? `${subnets}[*].id` : `[${subnets}[0].id]`}${tgs.length ? `\ntarget_group_arns   = [${tgs.join(', ')}]\nhealth_check_type   = "ELB"` : ''}\n\nlaunch_template {\n  id      = aws_launch_template.${n.ref}.id\n  version = "$Latest"\n}`, `${n.name}: مجموعة Auto Scaling`)
      t.res('aws_autoscaling_policy', `${n.ref}_cpu`, `name                   = "cpu-target-60"\nautoscaling_group_name = aws_autoscaling_group.${n.ref}.name\npolicy_type            = "TargetTrackingScaling"\n\ntarget_tracking_configuration {\n  predefined_metric_specification {\n    predefined_metric_type = "ASGAverageCPUUtilization"\n  }\n  target_value = 60\n}`)
    } else {
      t.res('aws_instance', n.ref, `count                  = ${count}\nami                    = data.aws_ssm_parameter.al2023.value\ninstance_type          = ${q(type)}\nsubnet_id              = ${on(n.cfg.multiAz) ? `${subnets}[count.index % var.az_count].id` : `${subnets}[0].id`}\nvpc_security_group_ids = [aws_security_group.app.id]${spot ? '\n\ninstance_market_options {\n  market_type = "spot"\n}' : ''}\n\nmetadata_options {\n  http_tokens = "required"\n}\n\nroot_block_device {\n  volume_type = "gp3"\n  encrypted   = true\n}\n\n${t.tags(`\${var.project}-${n.ref}-\${count.index + 1}`)}`, n.name)
      for (const l of t.m.sources(n, ['elb'])) {
        t.res('aws_lb_target_group_attachment', `${l.ref}_${n.ref}`, `count            = ${count}\ntarget_group_arn = aws_lb_target_group.${l.ref}.arn\ntarget_id        = aws_instance.${n.ref}[count.index].id\nport             = 80`)
      }
    }
  },

  elb: (t, n) => {
    sg(t, 'lb')
    const type = str(n.cfg.type, 'alb')
    const internal = str(n.cfg.scheme, 'internet-facing') === 'internal'
    const lbType = type === 'nlb' ? 'network' : type === 'gwlb' ? 'gateway' : 'application'
    const subnets = internal ? 'aws_subnet.private' : 'aws_subnet.public'
    const ipTargets = t.m.targets(n, ['ecs', 'fargate', 'eks']).length > 0
    t.res('aws_lb', n.ref, `name_prefix        = "lb-"\ninternal           = ${internal}\nload_balancer_type = ${q(lbType)}\nsubnets            = ${on(n.cfg.multiAz) || lbType !== 'gateway' ? `${subnets}[*].id` : `[${subnets}[0].id]`}${lbType === 'application' ? '\nsecurity_groups    = [aws_security_group.lb.id]\ndrop_invalid_header_fields = true' : ''}`, n.name)
    const proto = lbType === 'application' ? 'HTTP' : lbType === 'network' ? 'TCP' : 'GENEVE'
    const port = lbType === 'gateway' ? 6081 : 80
    t.res('aws_lb_target_group', n.ref, `name_prefix = "tg-"\nport        = ${port}\nprotocol    = ${q(proto)}\nvpc_id      = aws_vpc.main.id\ntarget_type = ${q(ipTargets ? 'ip' : 'instance')}${lbType === 'application' ? '\n\nhealth_check {\n  path    = "/"\n  matcher = "200-399"\n}' : ''}`)
    if (lbType === 'gateway') {
      t.res('aws_lb_listener', n.ref, `load_balancer_arn = aws_lb.${n.ref}.arn\n\ndefault_action {\n  type             = "forward"\n  target_group_arn = aws_lb_target_group.${n.ref}.arn\n}`)
      return
    }
    const https = on(n.cfg.https) && lbType === 'application'
    if (https) {
      const acm = t.m.of('acm')[0]
      if (!acm) t.variable('certificate_arn', 'string', undefined, 'ARN شهادة ACM لمستمع HTTPS')
      const cert = acm ? `aws_acm_certificate.${acm.ref}.arn` : 'var.certificate_arn'
      t.res('aws_lb_listener', `${n.ref}_https`, `load_balancer_arn = aws_lb.${n.ref}.arn\nport              = 443\nprotocol          = "HTTPS"\nssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"\ncertificate_arn   = ${cert}\n\ndefault_action {\n  type             = "forward"\n  target_group_arn = aws_lb_target_group.${n.ref}.arn\n}`)
      t.res('aws_lb_listener', `${n.ref}_http`, `load_balancer_arn = aws_lb.${n.ref}.arn\nport              = 80\nprotocol          = "HTTP"\n\ndefault_action {\n  type = "redirect"\n\n  redirect {\n    port        = "443"\n    protocol    = "HTTPS"\n    status_code = "HTTP_301"\n  }\n}`)
    } else {
      t.res('aws_lb_listener', n.ref, `load_balancer_arn = aws_lb.${n.ref}.arn\nport              = 80\nprotocol          = ${q(proto)}\n\ndefault_action {\n  type             = "forward"\n  target_group_arn = aws_lb_target_group.${n.ref}.arn\n}`)
    }
    t.output(`${n.ref}_dns`, `aws_lb.${n.ref}.dns_name`)
  },

  rds: (t, n) => {
    const e = RDS_ENGINE[str(n.cfg.engine, 'postgres')] ?? RDS_ENGINE.postgres
    dbSubnets(t)
    sg(t, 'db', e.port)
    t.variable('db_username', 'string', '"dbadmin"')
    t.res('aws_db_instance', n.ref, `identifier_prefix       = "\${var.project}-${n.ref.replace(/_/g, '-')}-"\nengine                  = ${q(e.engine)}${e.license ? `\nlicense_model           = ${q(e.license)}` : ''}\ninstance_class          = ${q(rdsClass(str(n.cfg.engine, 'postgres'), str(n.cfg.instanceClass, 'db.t4g.medium')))}\nallocated_storage       = 20\nmax_allocated_storage   = 200\nstorage_type            = "gp3"\nstorage_encrypted       = ${on(n.cfg.encryption)}\nmulti_az                = ${on(n.cfg.multiAz)}\npublicly_accessible     = ${on(n.cfg.publiclyAccessible)}\nbackup_retention_period = ${num(n.cfg.backupRetention, 7)}\ndb_subnet_group_name    = aws_db_subnet_group.main.name\nvpc_security_group_ids  = [aws_security_group.db_${e.port}.id]\nusername                = var.db_username\n# كلمة المرور تُنشأ وتُحفظ تلقائياً في Secrets Manager\nmanage_master_user_password = true\n# للتجربة فقط: في الإنتاج اجعلها false واحتفظ بلقطة نهائية\nskip_final_snapshot     = true`, n.name)
    const replicas = num(n.cfg.readReplicas, 0)
    if (replicas > 0) t.res('aws_db_instance', `${n.ref}_replica`, `count               = ${replicas}\nidentifier_prefix   = "\${var.project}-${n.ref.replace(/_/g, '-')}-replica-"\nreplicate_source_db = aws_db_instance.${n.ref}.identifier\ninstance_class      = ${q(rdsClass(str(n.cfg.engine, 'postgres'), str(n.cfg.instanceClass, 'db.t4g.medium')))}\nstorage_encrypted   = ${on(n.cfg.encryption)}\nskip_final_snapshot = true`, `${n.name}: نسخ القراءة`)
    t.output(`${n.ref}_endpoint`, `aws_db_instance.${n.ref}.address`)
  },

  aurora: (t, n) => {
    const pg = str(n.cfg.engine, 'postgres') === 'postgres'
    const port = pg ? 5432 : 3306
    const serverless = str(n.cfg.mode, 'provisioned') === 'serverless'
    dbSubnets(t)
    sg(t, 'db', port)
    t.variable('db_username', 'string', '"dbadmin"')
    t.res('aws_rds_cluster', n.ref, `cluster_identifier_prefix   = "\${var.project}-${n.ref.replace(/_/g, '-')}-"\nengine                      = ${q(pg ? 'aurora-postgresql' : 'aurora-mysql')}\nmaster_username             = var.db_username\nmanage_master_user_password = true\nstorage_encrypted           = ${on(n.cfg.encryption)}\nbackup_retention_period     = ${num(n.cfg.backupRetention, 7)}\ndb_subnet_group_name        = aws_db_subnet_group.main.name\nvpc_security_group_ids      = [aws_security_group.db_${port}.id]\nskip_final_snapshot         = true${serverless ? '\n\nserverlessv2_scaling_configuration {\n  min_capacity = 0.5\n  max_capacity = 8\n}' : ''}`, n.name)
    const count = 1 + (on(n.cfg.multiAz) ? Math.max(1, num(n.cfg.replicas, 1)) : num(n.cfg.replicas, 0))
    t.res('aws_rds_cluster_instance', n.ref, `count               = ${count}\ncluster_identifier  = aws_rds_cluster.${n.ref}.id\ninstance_class      = ${q(serverless ? 'db.serverless' : 'db.r6g.large')}\nengine              = aws_rds_cluster.${n.ref}.engine\npublicly_accessible = ${on(n.cfg.publiclyAccessible)}`)
    if (on(n.cfg.globalDatabase)) t.notes.push(`${n.name}: Aurora Global Database يحتاج مزوداً ثانياً لمنطقة أخرى وعنقوداً ثانوياً؛ أضفه عند الحاجة.`)
    t.output(`${n.ref}_endpoint`, `aws_rds_cluster.${n.ref}.endpoint`)
  },

  dynamodb: (t, n) => {
    const prov = str(n.cfg.capacity, 'on-demand') === 'provisioned'
    t.res('aws_dynamodb_table', n.ref, `name         = "\${var.project}-${n.ref}"\nbilling_mode = ${q(prov ? 'PROVISIONED' : 'PAY_PER_REQUEST')}${prov ? '\nread_capacity  = 5\nwrite_capacity = 5' : ''}\nhash_key     = "pk"\nrange_key    = "sk"${on(n.cfg.streams) ? '\nstream_enabled   = true\nstream_view_type = "NEW_AND_OLD_IMAGES"' : ''}\n\nattribute {\n  name = "pk"\n  type = "S"\n}\n\nattribute {\n  name = "sk"\n  type = "S"\n}\n\npoint_in_time_recovery {\n  enabled = ${on(n.cfg.pitr)}\n}\n\nserver_side_encryption {\n  enabled = true\n}`, n.name)
    if (on(n.cfg.globalTables)) t.notes.push(`${n.name}: لتفعيل Global Tables أضف كتلة replica { region_name = "..." } للجدول.`)
    if (on(n.cfg.dax)) t.notes.push(`${n.name}: DAX يحتاج عنقوداً منفصلاً (aws_dax_cluster) داخل الشبكة.`)
  },

  s3: (t, n) => {
    t.res('aws_s3_bucket', n.ref, `bucket_prefix = "\${var.project}-${n.ref.replace(/_/g, '-')}-"`, n.name)
    if (on(n.cfg.blockPublicAccess) && !on(n.cfg.websiteHosting))
      t.res('aws_s3_bucket_public_access_block', n.ref, `bucket                  = aws_s3_bucket.${n.ref}.id\nblock_public_acls       = true\nblock_public_policy     = true\nignore_public_acls      = true\nrestrict_public_buckets = true`)
    if (on(n.cfg.versioning)) t.res('aws_s3_bucket_versioning', n.ref, `bucket = aws_s3_bucket.${n.ref}.id\n\nversioning_configuration {\n  status = "Enabled"\n}`)
    if (on(n.cfg.encryption)) t.res('aws_s3_bucket_server_side_encryption_configuration', n.ref, `bucket = aws_s3_bucket.${n.ref}.id\n\nrule {\n  apply_server_side_encryption_by_default {\n    sse_algorithm = "AES256"\n  }\n}`)
    if (on(n.cfg.websiteHosting)) t.res('aws_s3_bucket_website_configuration', n.ref, `bucket = aws_s3_bucket.${n.ref}.id\n\nindex_document {\n  suffix = "index.html"\n}`)
    const cls = str(n.cfg.storageClass, 'standard')
    if (on(n.cfg.lifecycle) || cls !== 'standard') {
      const sc = cls === 'ia' ? 'STANDARD_IA' : cls === 'one-zone' ? 'ONEZONE_IA' : cls === 'intelligent' ? 'INTELLIGENT_TIERING' : 'STANDARD_IA'
      t.res('aws_s3_bucket_lifecycle_configuration', n.ref, `bucket = aws_s3_bucket.${n.ref}.id\n\nrule {\n  id     = "tiering"\n  status = "Enabled"\n\n  filter {}\n\n  transition {\n    days          = 30\n    storage_class = ${q(sc)}\n  }${on(n.cfg.lifecycle) ? '\n\n  transition {\n    days          = 90\n    storage_class = "GLACIER"\n  }' : ''}\n}`)
    }
    t.output(`${n.ref}_bucket`, `aws_s3_bucket.${n.ref}.bucket`)
  },

  glacier: (t, n) => {
    const tier = str(n.cfg.tier, 'flexible')
    const sc = tier === 'deep' ? 'DEEP_ARCHIVE' : tier === 'instant' ? 'GLACIER_IR' : 'GLACIER'
    t.res('aws_s3_bucket', n.ref, `bucket_prefix = "\${var.project}-archive-"`, `${n.name}: حاوية أرشفة تنقل الملفات إلى Glacier`)
    t.res('aws_s3_bucket_lifecycle_configuration', n.ref, `bucket = aws_s3_bucket.${n.ref}.id\n\nrule {\n  id     = "archive"\n  status = "Enabled"\n\n  filter {}\n\n  transition {\n    days          = 0\n    storage_class = ${q(sc)}\n  }\n}`)
  },

  ebs: (t, n) => {
    network(t)
    t.res('aws_ebs_volume', n.ref, `availability_zone = data.aws_availability_zones.available.names[0]\nsize              = ${num(n.cfg.size, 100)}\ntype              = ${q(str(n.cfg.volumeType, 'gp3'))}\nencrypted         = ${on(n.cfg.encryption)}\n${t.tags(`\${var.project}-${n.ref}`)}`, n.name)
  },

  efs: (t, n) => {
    sg(t, 'app')
    t.res('aws_efs_file_system', n.ref, `encrypted        = ${on(n.cfg.encryption)}\nperformance_mode = ${q(str(n.cfg.mode, 'general') === 'maxio' ? 'maxIO' : 'generalPurpose')}\n${t.tags(`\${var.project}-${n.ref}`)}`, n.name)
    t.res('aws_efs_mount_target', n.ref, `count           = var.az_count\nfile_system_id  = aws_efs_file_system.${n.ref}.id\nsubnet_id       = aws_subnet.private[count.index].id\nsecurity_groups = [aws_security_group.app.id]`)
    if (on(n.cfg.backup)) t.res('aws_efs_backup_policy', n.ref, `file_system_id = aws_efs_file_system.${n.ref}.id\n\nbackup_policy {\n  status = "ENABLED"\n}`)
  },

  cloudfront: (t, n) => {
    const origins = t.m.targets(n, ['s3', 'elb', 'apigateway', 'ec2'])
    const blocks: string[] = []
    let defaultOrigin = 'default'
    origins.forEach((o, i) => {
      const id = `${o.ref}`
      if (i === 0) defaultOrigin = id
      if (o.sid === 's3') {
        if (on(n.cfg.oac)) t.once(`oac-${n.ref}`, () => t.res('aws_cloudfront_origin_access_control', n.ref, `name                              = "\${var.project}-${n.ref}"\norigin_access_control_origin_type = "s3"\nsigning_behavior                  = "always"\nsigning_protocol                  = "sigv4"`))
        blocks.push(`origin {\n  origin_id   = ${q(id)}\n  domain_name = aws_s3_bucket.${o.ref}.bucket_regional_domain_name${on(n.cfg.oac) ? `\n  origin_access_control_id = aws_cloudfront_origin_access_control.${n.ref}.id` : ''}\n}`)
      } else {
        const domain = o.sid === 'elb' ? `aws_lb.${o.ref}.dns_name` : o.sid === 'apigateway' ? `replace(aws_apigatewayv2_api.${o.ref}.api_endpoint, "https://", "")` : `aws_instance.${o.ref}[0].public_dns`
        blocks.push(`origin {\n  origin_id   = ${q(id)}\n  domain_name = ${domain}\n\n  custom_origin_config {\n    http_port              = 80\n    https_port             = 443\n    origin_protocol_policy = ${q(o.sid === 'apigateway' || (o.sid === 'elb' && on(o.cfg.https)) ? 'https-only' : 'http-only')}\n    origin_ssl_protocols   = ["TLSv1.2"]\n  }\n}`)
      }
    })
    if (blocks.length === 0) {
      t.variable('origin_domain', 'string', undefined, 'نطاق المصدر الذي يوزّع CloudFront محتواه')
      blocks.push(`# لم يتصل CloudFront بأي مصدر في التصميم، فحدد النطاق في المتغير origin_domain\norigin {\n  origin_id   = "default"\n  domain_name = var.origin_domain\n\n  custom_origin_config {\n    http_port              = 80\n    https_port             = 443\n    origin_protocol_policy = "https-only"\n    origin_ssl_protocols   = ["TLSv1.2"]\n  }\n}`)
    }
    const waf = t.m.sources(n, ['waf'])[0]
    const price = str(n.cfg.priceClass, 'all')
    const hasS3Root = origins[0]?.sid === 's3'
    t.res('aws_cloudfront_distribution', n.ref, `enabled             = true\nis_ipv6_enabled     = true\nprice_class         = ${q(price === '100' ? 'PriceClass_100' : price === '200' ? 'PriceClass_200' : 'PriceClass_All')}${hasS3Root ? '\ndefault_root_object = "index.html"' : ''}${waf ? `\nweb_acl_id          = aws_wafv2_web_acl.${waf.ref}.arn` : ''}\n\n${blocks.join('\n\n')}\n\ndefault_cache_behavior {\n  target_origin_id       = ${q(defaultOrigin)}\n  viewer_protocol_policy = ${q(on(n.cfg.https) ? 'redirect-to-https' : 'allow-all')}\n  allowed_methods        = ["GET", "HEAD", "OPTIONS"]\n  cached_methods         = ["GET", "HEAD"]\n  cache_policy_id        = ${q(CF_CACHING_OPTIMIZED)}\n  compress               = true\n}\n\nrestrictions {\n  geo_restriction {\n    restriction_type = "none"\n  }\n}\n\nviewer_certificate {\n  cloudfront_default_certificate = true\n}`, n.name)
    for (const o of origins.filter((x) => x.sid === 's3' && on(n.cfg.oac))) {
      t.data('aws_iam_policy_document', `${o.ref}_cf`, `statement {\n  actions   = ["s3:GetObject"]\n  resources = ["\${aws_s3_bucket.${o.ref}.arn}/*"]\n\n  principals {\n    type        = "Service"\n    identifiers = ["cloudfront.amazonaws.com"]\n  }\n\n  condition {\n    test     = "StringEquals"\n    variable = "AWS:SourceArn"\n    values   = [aws_cloudfront_distribution.${n.ref}.arn]\n  }\n}`)
      t.res('aws_s3_bucket_policy', `${o.ref}_cf`, `bucket = aws_s3_bucket.${o.ref}.id\npolicy = data.aws_iam_policy_document.${o.ref}_cf.json`, `يسمح لـ CloudFront فقط بقراءة ${o.name}`)
    }
    t.output(`${n.ref}_domain`, `aws_cloudfront_distribution.${n.ref}.domain_name`)
  },

  lambda: (t, n) => {
    const rt = LAMBDA_RUNTIME[str(n.cfg.runtime, 'nodejs')] ?? LAMBDA_RUNTIME.nodejs
    t.res('aws_iam_role', `${n.ref}`, `name_prefix = "\${var.project}-${n.ref}-"\n${assumeRole('lambda.amazonaws.com')}`, `${n.name}: صلاحيات الدالة`)
    t.res('aws_iam_role_policy_attachment', `${n.ref}_logs`, `role       = aws_iam_role.${n.ref}.name\npolicy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"`)
    if (on(n.cfg.vpcAccess)) {
      sg(t, 'app')
      t.res('aws_iam_role_policy_attachment', `${n.ref}_vpc`, `role       = aws_iam_role.${n.ref}.name\npolicy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole"`)
    }
    // صلاحيات بأقل قدر للخدمات المتصلة فقط
    const stmts: string[] = []
    const env: string[] = []
    for (const o of t.m.targets(n)) {
      if (o.sid === 'dynamodb') {
        stmts.push(`{\n  Effect   = "Allow"\n  Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query"]\n  Resource = [aws_dynamodb_table.${o.ref}.arn]\n}`)
        env.push(`${o.ref.toUpperCase()}_TABLE = aws_dynamodb_table.${o.ref}.name`)
      } else if (o.sid === 's3') {
        stmts.push(`{\n  Effect   = "Allow"\n  Action   = ["s3:GetObject", "s3:PutObject"]\n  Resource = ["\${aws_s3_bucket.${o.ref}.arn}/*"]\n}`)
        env.push(`${o.ref.toUpperCase()}_BUCKET = aws_s3_bucket.${o.ref}.bucket`)
      } else if (o.sid === 'sqs') {
        stmts.push(`{\n  Effect   = "Allow"\n  Action   = ["sqs:SendMessage"]\n  Resource = [aws_sqs_queue.${o.ref}.arn]\n}`)
        env.push(`${o.ref.toUpperCase()}_QUEUE_URL = aws_sqs_queue.${o.ref}.url`)
      } else if (o.sid === 'sns') {
        stmts.push(`{\n  Effect   = "Allow"\n  Action   = ["sns:Publish"]\n  Resource = [aws_sns_topic.${o.ref}.arn]\n}`)
        env.push(`${o.ref.toUpperCase()}_TOPIC_ARN = aws_sns_topic.${o.ref}.arn`)
      } else if (o.sid === 'eventbridge') {
        stmts.push(`{\n  Effect   = "Allow"\n  Action   = ["events:PutEvents"]\n  Resource = [aws_cloudwatch_event_bus.${o.ref}.arn]\n}`)
        env.push(`${o.ref.toUpperCase()}_BUS = aws_cloudwatch_event_bus.${o.ref}.name`)
      } else if (o.sid === 'rds') {
        env.push(`${o.ref.toUpperCase()}_HOST = aws_db_instance.${o.ref}.address`)
      } else if (o.sid === 'aurora') {
        env.push(`${o.ref.toUpperCase()}_HOST = aws_rds_cluster.${o.ref}.endpoint`)
      }
    }
    for (const src of t.m.sources(n, ['sqs'])) {
      stmts.push(`{\n  Effect   = "Allow"\n  Action   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"]\n  Resource = [aws_sqs_queue.${src.ref}.arn]\n}`)
    }
    if (on(n.cfg.dlq)) {
      t.res('aws_sqs_queue', `${n.ref}_dlq`, `name                    = "\${var.project}-${n.ref}-dlq"\nsqs_managed_sse_enabled = true`, `${n.name}: طابور للأحداث الفاشلة`)
      stmts.push(`{\n  Effect   = "Allow"\n  Action   = ["sqs:SendMessage"]\n  Resource = [aws_sqs_queue.${n.ref}_dlq.arn]\n}`)
    }
    if (stmts.length) t.res('aws_iam_role_policy', `${n.ref}_access`, `name = "access-connected-services"\nrole = aws_iam_role.${n.ref}.id\npolicy = jsonencode({\n  Version   = "2012-10-17"\n  Statement = [\n${ind(stmts.join(',\n'), 4)}\n  ]\n})`)
    // في المشروع الكامل: Terraform يضغط مجلد كود الدالة بنفسه ويعيد رفعه كل ما تغيّر
    const packaged = t.bundle && ['nodejs', 'python'].includes(str(n.cfg.runtime, 'nodejs'))
    if (packaged) {
      t.archive = true
      t.data('archive_file', n.ref, `type        = "zip"\nsource_dir  = "\${path.module}/functions/${n.ref}"\noutput_path = "\${path.module}/build/${n.ref}.zip"`)
    }
    const code = packaged
      ? `filename         = data.archive_file.${n.ref}.output_path\nsource_code_hash = data.archive_file.${n.ref}.output_base64sha256`
      : `# ضع كود الدالة مضغوطاً في هذا المسار قبل التشغيل\nfilename      = "\${path.module}/build/${n.ref}.zip"`
    t.res('aws_lambda_function', n.ref, `function_name = "\${var.project}-${n.ref}"\nrole          = aws_iam_role.${n.ref}.arn\nruntime       = ${q(rt.runtime)}\nhandler       = ${q(rt.handler)}\n${code}\nmemory_size   = ${num(n.cfg.memory, 512)}\ntimeout       = ${num(n.cfg.timeout, 30)}${env.length ? `\n\nenvironment {\n  variables = {\n${ind(env.join('\n'), 4)}\n  }\n}` : ''}${on(n.cfg.vpcAccess) ? '\n\nvpc_config {\n  subnet_ids         = aws_subnet.private[*].id\n  security_group_ids = [aws_security_group.app.id]\n}' : ''}${on(n.cfg.dlq) ? `\n\ndead_letter_config {\n  target_arn = aws_sqs_queue.${n.ref}_dlq.arn\n}` : ''}\n\ntracing_config {\n  mode = ${q(t.m.has('xray') ? 'Active' : 'PassThrough')}\n}`, n.name)
    t.res('aws_cloudwatch_log_group', `${n.ref}`, `name              = "/aws/lambda/\${var.project}-${n.ref}"\nretention_in_days = 30`)
    for (const src of t.m.sources(n, ['sqs'])) t.res('aws_lambda_event_source_mapping', `${src.ref}_${n.ref}`, `event_source_arn = aws_sqs_queue.${src.ref}.arn\nfunction_name    = aws_lambda_function.${n.ref}.arn\nbatch_size       = 10`, `${src.name} يشغّل ${n.name}`)
  },

  apigateway: (t, n) => {
    const type = str(n.cfg.type, 'http')
    const fns = t.m.targets(n, ['lambda'])
    if (type === 'rest') {
      t.res('aws_api_gateway_rest_api', n.ref, `name = "\${var.project}-${n.ref}"\n\nendpoint_configuration {\n  types = ["REGIONAL"]\n}`, n.name)
      const fn = fns[0]
      if (fn) {
        t.res('aws_api_gateway_resource', `${n.ref}_proxy`, `rest_api_id = aws_api_gateway_rest_api.${n.ref}.id\nparent_id   = aws_api_gateway_rest_api.${n.ref}.root_resource_id\npath_part   = "{proxy+}"`)
        const auth = str(n.cfg.auth, 'none') === 'iam' ? 'AWS_IAM' : 'NONE'
        t.res('aws_api_gateway_method', `${n.ref}_proxy`, `rest_api_id   = aws_api_gateway_rest_api.${n.ref}.id\nresource_id   = aws_api_gateway_resource.${n.ref}_proxy.id\nhttp_method   = "ANY"\nauthorization = ${q(auth)}`)
        t.res('aws_api_gateway_integration', `${n.ref}_proxy`, `rest_api_id             = aws_api_gateway_rest_api.${n.ref}.id\nresource_id             = aws_api_gateway_resource.${n.ref}_proxy.id\nhttp_method             = aws_api_gateway_method.${n.ref}_proxy.http_method\nintegration_http_method = "POST"\ntype                    = "AWS_PROXY"\nuri                     = aws_lambda_function.${fn.ref}.invoke_arn`)
        t.res('aws_api_gateway_deployment', n.ref, `rest_api_id = aws_api_gateway_rest_api.${n.ref}.id\ndepends_on  = [aws_api_gateway_integration.${n.ref}_proxy]\n\nlifecycle {\n  create_before_destroy = true\n}`)
        t.res('aws_api_gateway_stage', n.ref, `rest_api_id   = aws_api_gateway_rest_api.${n.ref}.id\ndeployment_id = aws_api_gateway_deployment.${n.ref}.id\nstage_name    = "prod"`)
        t.output(`${n.ref}_url`, `aws_api_gateway_stage.${n.ref}.invoke_url`)
        t.res('aws_lambda_permission', `${n.ref}_${fn.ref}`, `statement_id  = "AllowApiGateway"\naction        = "lambda:InvokeFunction"\nfunction_name = aws_lambda_function.${fn.ref}.function_name\nprincipal     = "apigateway.amazonaws.com"\nsource_arn    = "\${aws_api_gateway_rest_api.${n.ref}.execution_arn}/*/*"`)
      }
      return
    }
    t.res('aws_apigatewayv2_api', n.ref, `name          = "\${var.project}-${n.ref}"\nprotocol_type = ${q(type === 'websocket' ? 'WEBSOCKET' : 'HTTP')}${type === 'websocket' ? '\nroute_selection_expression = "$request.body.action"' : ''}`, n.name)
    t.res('aws_apigatewayv2_stage', n.ref, `api_id      = aws_apigatewayv2_api.${n.ref}.id\nname        = "$default"\nauto_deploy = true${on(n.cfg.throttling) ? '\n\ndefault_route_settings {\n  throttling_burst_limit = 500\n  throttling_rate_limit  = 1000\n}' : ''}`)
    fns.forEach((fn, i) => {
      t.res('aws_apigatewayv2_integration', `${n.ref}_${fn.ref}`, `api_id                 = aws_apigatewayv2_api.${n.ref}.id\nintegration_type       = "AWS_PROXY"\nintegration_uri        = aws_lambda_function.${fn.ref}.invoke_arn${type === 'websocket' ? '' : '\npayload_format_version = "2.0"'}`)
      const key = type === 'websocket' ? (i === 0 ? '$default' : `action${i}`) : i === 0 ? '$default' : `ANY /${fn.ref}/{proxy+}`
      t.res('aws_apigatewayv2_route', `${n.ref}_${fn.ref}`, `api_id    = aws_apigatewayv2_api.${n.ref}.id\nroute_key = ${q(key)}\ntarget    = "integrations/\${aws_apigatewayv2_integration.${n.ref}_${fn.ref}.id}"`)
      t.res('aws_lambda_permission', `${n.ref}_${fn.ref}`, `statement_id  = "AllowApiGateway"\naction        = "lambda:InvokeFunction"\nfunction_name = aws_lambda_function.${fn.ref}.function_name\nprincipal     = "apigateway.amazonaws.com"\nsource_arn    = "\${aws_apigatewayv2_api.${n.ref}.execution_arn}/*"`)
    })
    t.output(`${n.ref}_url`, `aws_apigatewayv2_api.${n.ref}.api_endpoint`)
  },

  sqs: (t, n) => {
    const fifo = str(n.cfg.type, 'standard') === 'fifo'
    if (on(n.cfg.dlq)) t.res('aws_sqs_queue', `${n.ref}_dlq`, `name                    = "\${var.project}-${n.ref}-dlq${fifo ? '.fifo' : ''}"${fifo ? '\nfifo_queue              = true' : ''}\nsqs_managed_sse_enabled = ${on(n.cfg.encryption)}`, `${n.name}: طابور الرسائل الفاشلة`)
    t.res('aws_sqs_queue', n.ref, `name                       = "\${var.project}-${n.ref}${fifo ? '.fifo' : ''}"${fifo ? '\nfifo_queue                 = true' : ''}\nvisibility_timeout_seconds = ${queueVisibility(t.m, n)}\nsqs_managed_sse_enabled    = ${on(n.cfg.encryption)}${on(n.cfg.dlq) ? `\nredrive_policy = jsonencode({\n  deadLetterTargetArn = aws_sqs_queue.${n.ref}_dlq.arn\n  maxReceiveCount     = 5\n})` : ''}`, n.name)
  },

  sns: (t, n) => {
    const fifo = str(n.cfg.type, 'standard') === 'fifo'
    t.res('aws_sns_topic', n.ref, `name = "\${var.project}-${n.ref}${fifo ? '.fifo' : ''}"${fifo ? '\nfifo_topic = true' : ''}${on(n.cfg.encryption) ? '\nkms_master_key_id = "alias/aws/sns"' : ''}`, n.name)
    for (const o of t.m.targets(n, ['sqs'])) {
      t.res('aws_sns_topic_subscription', `${n.ref}_${o.ref}`, `topic_arn = aws_sns_topic.${n.ref}.arn\nprotocol  = "sqs"\nendpoint  = aws_sqs_queue.${o.ref}.arn`, `${n.name} ينشر إلى ${o.name}`)
      t.res('aws_sqs_queue_policy', `${n.ref}_${o.ref}`, `queue_url = aws_sqs_queue.${o.ref}.id\npolicy = jsonencode({\n  Version = "2012-10-17"\n  Statement = [{\n    Effect    = "Allow"\n    Principal = { Service = "sns.amazonaws.com" }\n    Action    = "sqs:SendMessage"\n    Resource  = aws_sqs_queue.${o.ref}.arn\n    Condition = { ArnEquals = { "aws:SourceArn" = aws_sns_topic.${n.ref}.arn } }\n  }]\n})`)
    }
    for (const o of t.m.targets(n, ['lambda'])) {
      t.res('aws_sns_topic_subscription', `${n.ref}_${o.ref}`, `topic_arn = aws_sns_topic.${n.ref}.arn\nprotocol  = "lambda"\nendpoint  = aws_lambda_function.${o.ref}.arn`, `${n.name} يشغّل ${o.name}`)
      t.res('aws_lambda_permission', `${n.ref}_${o.ref}`, `statement_id  = "AllowSns"\naction        = "lambda:InvokeFunction"\nfunction_name = aws_lambda_function.${o.ref}.function_name\nprincipal     = "sns.amazonaws.com"\nsource_arn    = aws_sns_topic.${n.ref}.arn`)
    }
  },

  eventbridge: (t, n) => {
    t.res('aws_cloudwatch_event_bus', n.ref, `name = "\${var.project}-${n.ref}"`, n.name)
    const targets = t.m.targets(n, ['lambda', 'sqs', 'sns', 'stepfunctions'])
    if (!targets.length) return
    t.res('aws_cloudwatch_event_rule', n.ref, `name           = "\${var.project}-${n.ref}-rule"\nevent_bus_name = aws_cloudwatch_event_bus.${n.ref}.name\n# عدّل النمط ليطابق الأحداث التي تريدها\nevent_pattern = jsonencode({\n  source = ["${t.m.project}.app"]\n})`)
    for (const o of targets) {
      const arn = o.sid === 'lambda' ? `aws_lambda_function.${o.ref}.arn` : o.sid === 'sqs' ? `aws_sqs_queue.${o.ref}.arn` : o.sid === 'sns' ? `aws_sns_topic.${o.ref}.arn` : `aws_sfn_state_machine.${o.ref}.arn`
      t.res('aws_cloudwatch_event_target', `${n.ref}_${o.ref}`, `rule           = aws_cloudwatch_event_rule.${n.ref}.name\nevent_bus_name = aws_cloudwatch_event_bus.${n.ref}.name\narn            = ${arn}${o.sid === 'stepfunctions' ? `\nrole_arn       = aws_iam_role.${o.ref}.arn` : ''}`)
      if (o.sid === 'lambda') t.res('aws_lambda_permission', `${n.ref}_${o.ref}`, `statement_id  = "AllowEventBridge"\naction        = "lambda:InvokeFunction"\nfunction_name = aws_lambda_function.${o.ref}.function_name\nprincipal     = "events.amazonaws.com"\nsource_arn    = aws_cloudwatch_event_rule.${n.ref}.arn`)
    }
  },

  stepfunctions: (t, n) => {
    t.res('aws_iam_role', n.ref, `name_prefix = "\${var.project}-${n.ref}-"\n${assumeRole('states.amazonaws.com')}`, `${n.name}: صلاحيات سير العمل`)
    t.res('aws_sfn_state_machine', n.ref, `name     = "\${var.project}-${n.ref}"\nrole_arn = aws_iam_role.${n.ref}.arn\ntype     = ${q(str(n.cfg.type, 'standard') === 'express' ? 'EXPRESS' : 'STANDARD')}\n# تعريف مبدئي بخطوة واحدة؛ أضف خطواتك هنا\ndefinition = jsonencode({\n  StartAt = "Start"\n  States = {\n    Start = { Type = "Pass", End = true }\n  }\n})`, n.name)
  },

  kinesis: (t, n) => {
    const prov = str(n.cfg.mode, 'on-demand') === 'provisioned'
    t.res('aws_kinesis_stream', n.ref, `name             = "\${var.project}-${n.ref}"\nretention_period = ${num(n.cfg.retention, 24)}${prov ? '\nshard_count      = 2' : ''}\nencryption_type  = "KMS"\nkms_key_id       = "alias/aws/kinesis"\n\nstream_mode_details {\n  stream_mode = ${q(prov ? 'PROVISIONED' : 'ON_DEMAND')}\n}`, n.name)
  },

  elasticache: (t, n) => {
    sg(t, 'db', 6379)
    const engine = str(n.cfg.engine, 'valkey')
    t.once('cache-subnets', () => t.res('aws_elasticache_subnet_group', 'main', 'name       = "${var.project}-cache"\nsubnet_ids = aws_subnet.private[*].id'))
    if (on(n.cfg.serverless)) {
      t.res('aws_elasticache_serverless_cache', n.ref, `name               = "\${var.project}-${n.ref.replace(/_/g, '-')}"\nengine             = ${q(engine === 'memcached' ? 'memcached' : engine)}\nsubnet_ids         = aws_subnet.private[*].id\nsecurity_group_ids = [aws_security_group.db_6379.id]`, n.name)
      return
    }
    if (engine === 'memcached') {
      t.res('aws_elasticache_cluster', n.ref, `cluster_id         = "\${var.project}-${n.ref.replace(/_/g, '-')}"\nengine             = "memcached"\nnode_type          = "cache.t4g.small"\nnum_cache_nodes    = ${on(n.cfg.multiAz) ? 2 : 1}\nsubnet_group_name  = aws_elasticache_subnet_group.main.name\nsecurity_group_ids = [aws_security_group.db_6379.id]${on(n.cfg.multiAz) ? '\naz_mode            = "cross-az"' : ''}`, n.name)
      return
    }
    const multi = on(n.cfg.multiAz)
    t.res('aws_elasticache_replication_group', n.ref, `replication_group_id       = "\${var.project}-${n.ref.replace(/_/g, '-')}"\ndescription                = ${q(n.name)}\nengine                     = ${q(engine)}\nnode_type                  = "cache.t4g.small"\nnum_cache_clusters         = ${multi ? 2 : 1}\nautomatic_failover_enabled = ${multi}\nmulti_az_enabled           = ${multi}\nat_rest_encryption_enabled = true\ntransit_encryption_enabled = true\nsubnet_group_name          = aws_elasticache_subnet_group.main.name\nsecurity_group_ids         = [aws_security_group.db_6379.id]`, n.name)
  },

  route53: (t, n) => {
    t.variable('domain_name', 'string', '"example.com"', 'اسم النطاق')
    t.res('aws_route53_zone', n.ref, 'name = var.domain_name', n.name)
    for (const o of t.m.targets(n, ['cloudfront', 'elb'])) {
      const alias = o.sid === 'cloudfront' ? `name                   = aws_cloudfront_distribution.${o.ref}.domain_name\n  zone_id                = aws_cloudfront_distribution.${o.ref}.hosted_zone_id` : `name                   = aws_lb.${o.ref}.dns_name\n  zone_id                = aws_lb.${o.ref}.zone_id`
      t.res('aws_route53_record', `${n.ref}_${o.ref}`, `zone_id = aws_route53_zone.${n.ref}.zone_id\nname    = var.domain_name\ntype    = "A"\n\nalias {\n  ${alias}\n  evaluate_target_health = ${on(n.cfg.healthChecks)}\n}`, `سجل Alias يوجّه النطاق إلى ${o.name}`)
    }
  },

  cognito: (t, n) => {
    t.res('aws_cognito_user_pool', n.ref, `name                     = "\${var.project}-${n.ref}"\nauto_verified_attributes = ["email"]\nusername_attributes      = ["email"]\nmfa_configuration        = ${q(on(n.cfg.mfa) ? 'OPTIONAL' : 'OFF')}${on(n.cfg.mfa) ? '\n\nsoftware_token_mfa_configuration {\n  enabled = true\n}' : ''}\n\npassword_policy {\n  minimum_length    = 10\n  require_lowercase = true\n  require_numbers   = true\n  require_symbols   = false\n  require_uppercase = true\n}`, n.name)
    t.res('aws_cognito_user_pool_client', n.ref, `name         = "web"\nuser_pool_id = aws_cognito_user_pool.${n.ref}.id\nexplicit_auth_flows = ["ALLOW_USER_SRP_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]`)
  },

  kms: (t, n) => {
    t.res('aws_kms_key', n.ref, `description             = ${q(`${t.m.project} key`)}\nenable_key_rotation     = ${on(n.cfg.rotation)}\ndeletion_window_in_days = 30`, n.name)
    t.res('aws_kms_alias', n.ref, `name          = "alias/\${var.project}-${n.ref}"\ntarget_key_id = aws_kms_key.${n.ref}.key_id`)
  },

  secretsmanager: (t, n) => {
    t.res('aws_secretsmanager_secret', n.ref, `name_prefix = "\${var.project}/${n.ref}-"\ndescription = "Application secret"`, `${n.name}${on(n.cfg.rotation) ? ': التدوير التلقائي يحتاج دالة Lambda للتدوير' : ''}`)
  },

  waf: (t, n) => {
    const cf = t.m.targets(n, ['cloudfront']).length > 0
    const rules: string[] = []
    let p = 1
    if (on(n.cfg.managedRules))
      rules.push(`rule {\n  name     = "aws-common"\n  priority = ${p++}\n\n  override_action {\n    none {}\n  }\n\n  statement {\n    managed_rule_group_statement {\n      name        = "AWSManagedRulesCommonRuleSet"\n      vendor_name = "AWS"\n    }\n  }\n\n  visibility_config {\n    cloudwatch_metrics_enabled = true\n    metric_name                = "aws-common"\n    sampled_requests_enabled   = true\n  }\n}`)
    if (on(n.cfg.rateLimit))
      rules.push(`rule {\n  name     = "rate-limit"\n  priority = ${p++}\n\n  action {\n    block {}\n  }\n\n  statement {\n    rate_based_statement {\n      limit              = 2000\n      aggregate_key_type = "IP"\n    }\n  }\n\n  visibility_config {\n    cloudwatch_metrics_enabled = true\n    metric_name                = "rate-limit"\n    sampled_requests_enabled   = true\n  }\n}`)
    t.res('aws_wafv2_web_acl', n.ref, `name  = "\${var.project}-${n.ref}"\n# الحماية لـ CloudFront يجب إنشاؤها في us-east-1\nscope = ${q(cf ? 'CLOUDFRONT' : 'REGIONAL')}\n\ndefault_action {\n  allow {}\n}\n\n${rules.join('\n\n')}${rules.length ? '\n\n' : ''}visibility_config {\n  cloudwatch_metrics_enabled = true\n  metric_name                = "${t.m.project}-${n.ref}"\n  sampled_requests_enabled   = true\n}`, n.name)
    for (const o of t.m.targets(n, ['elb'])) t.res('aws_wafv2_web_acl_association', `${n.ref}_${o.ref}`, `resource_arn = aws_lb.${o.ref}.arn\nweb_acl_arn  = aws_wafv2_web_acl.${n.ref}.arn`)
    for (const o of t.m.targets(n, ['apigateway'])) {
      if (str(o.cfg.type, 'http') === 'rest') t.res('aws_wafv2_web_acl_association', `${n.ref}_${o.ref}`, `resource_arn = aws_api_gateway_stage.${o.ref}.arn\nweb_acl_arn  = aws_wafv2_web_acl.${n.ref}.arn`)
      else t.notes.push(`${o.name}: WAF لا يرتبط مباشرة بـ HTTP API؛ ضع CloudFront أمامه أو استخدم REST API.`)
    }
  },

  guardduty: (t, n) => {
    t.res('aws_guardduty_detector', n.ref, 'enable = true', n.name)
    if (on(n.cfg.s3Protection)) t.res('aws_guardduty_detector_feature', `${n.ref}_s3`, `detector_id = aws_guardduty_detector.${n.ref}.id\nname        = "S3_DATA_EVENTS"\nstatus      = "ENABLED"`)
    if (on(n.cfg.malwareProtection)) t.res('aws_guardduty_detector_feature', `${n.ref}_malware`, `detector_id = aws_guardduty_detector.${n.ref}.id\nname        = "EBS_MALWARE_PROTECTION"\nstatus      = "ENABLED"`)
  },

  securityhub: (t, n) => {
    t.res('aws_securityhub_account', n.ref, 'enable_default_standards = false', n.name)
    if (on(n.cfg.fsbp)) {
      t.once('region-data', () => t.data('aws_region', 'current', ''))
      t.res('aws_securityhub_standards_subscription', `${n.ref}_fsbp`, `standards_arn = "arn:aws:securityhub:\${data.aws_region.current.region}::standards/aws-foundational-security-best-practices/v/1.0.0"\ndepends_on    = [aws_securityhub_account.${n.ref}]`)
    }
  },

  acm: (t, n) => {
    t.variable('domain_name', 'string', '"example.com"', 'اسم النطاق')
    t.res('aws_acm_certificate', n.ref, `domain_name               = var.domain_name\nsubject_alternative_names = ["*.\${var.domain_name}"]\nvalidation_method         = ${q(str(n.cfg.validation, 'dns') === 'email' ? 'EMAIL' : 'DNS')}\n\nlifecycle {\n  create_before_destroy = true\n}`, n.name)
  },

  networkfirewall: (t, n) => {
    network(t)
    const stateful = str(n.cfg.mode, 'both') !== 'stateless'
    if (on(n.cfg.domainFiltering) && stateful)
      t.res('aws_networkfirewall_rule_group', `${n.ref}_domains`, `name     = "\${var.project}-allowed-domains"\ntype     = "STATEFUL"\ncapacity = 100\n\nrule_group {\n  rules_source {\n    rules_source_list {\n      generated_rules_type = "ALLOWLIST"\n      target_types         = ["TLS_SNI", "HTTP_HOST"]\n      targets              = [".amazonaws.com"]\n    }\n  }\n}`, `${n.name}: السماح بالخروج إلى نطاقات محددة فقط`)
    t.res('aws_networkfirewall_firewall_policy', n.ref, `name = "\${var.project}-policy"\n\nfirewall_policy {\n  stateless_default_actions          = ["aws:forward_to_sfe"]\n  stateless_fragment_default_actions = ["aws:forward_to_sfe"]${on(n.cfg.domainFiltering) && stateful ? `\n\n  stateful_rule_group_reference {\n    resource_arn = aws_networkfirewall_rule_group.${n.ref}_domains.arn\n  }` : ''}\n}`)
    t.res('aws_networkfirewall_firewall', n.ref, `name                = "\${var.project}-firewall"\nfirewall_policy_arn = aws_networkfirewall_firewall_policy.${n.ref}.arn\nvpc_id              = aws_vpc.main.id\n\n# الأفضل وضعه في شبكات فرعية مخصصة وتوجيه حركة المرور إليه عبر جداول التوجيه\ndynamic "subnet_mapping" {\n  for_each = aws_subnet.public[*].id\n  content {\n    subnet_id = subnet_mapping.value\n  }\n}`, n.name)
  },

  nacl: (t, n) => {
    network(t)
    t.res('aws_network_acl', n.ref, `vpc_id     = aws_vpc.main.id\nsubnet_ids = aws_subnet.private[*].id${on(n.cfg.denyRules) ? '\n\n# مثال: منع نطاق عناوين معروف بالهجمات (عدّله)\ningress {\n  rule_no    = 50\n  protocol   = "-1"\n  action     = "deny"\n  cidr_block = "203.0.113.0/24"\n  from_port  = 0\n  to_port    = 0\n}' : ''}\n\ningress {\n  rule_no    = 100\n  protocol   = "-1"\n  action     = "allow"\n  cidr_block = var.vpc_cidr\n  from_port  = 0\n  to_port    = 0\n}\n\ningress {\n  rule_no    = 110\n  protocol   = "tcp"\n  action     = "allow"\n  cidr_block = "0.0.0.0/0"\n  from_port  = 1024\n  to_port    = 65535\n}\n\negress {\n  rule_no    = 100\n  protocol   = "-1"\n  action     = "allow"\n  cidr_block = "0.0.0.0/0"\n  from_port  = 0\n  to_port    = 0\n}`, `${n.name}: جدار على مستوى الشبكات الفرعية الخاصة`)
  },

  transitgateway: (t, n) => {
    network(t)
    t.res('aws_ec2_transit_gateway', n.ref, `description = ${q(n.name)}`, n.name)
    t.res('aws_ec2_transit_gateway_vpc_attachment', n.ref, `transit_gateway_id = aws_ec2_transit_gateway.${n.ref}.id\nvpc_id             = aws_vpc.main.id\nsubnet_ids         = aws_subnet.private[*].id`)
  },

  cloudwatch: (t, n) => {
    t.res('aws_cloudwatch_log_group', n.ref, `name              = "/\${var.project}/app"\nretention_in_days = ${logRetention(num(n.cfg.logRetention, 30))}`, n.name)
    if (!on(n.cfg.alarms)) return
    t.res('aws_sns_topic', `${n.ref}_alarms`, 'name = "${var.project}-alarms"', 'التنبيهات تُرسل إلى هذا الموضوع؛ اشترك فيه ببريدك')
    const alb = t.m.of('elb').find((l) => str(l.cfg.type, 'alb') === 'alb')
    const fn = t.m.of('lambda')[0]
    const asg = t.m.of('ec2').find((e) => on(e.cfg.autoScaling))
    if (alb)
      t.res('aws_cloudwatch_metric_alarm', `${n.ref}_5xx`, `alarm_name          = "\${var.project}-alb-5xx"\nnamespace           = "AWS/ApplicationELB"\nmetric_name         = "HTTPCode_Target_5XX_Count"\nstatistic           = "Sum"\nperiod              = 300\nevaluation_periods  = 1\nthreshold           = 10\ncomparison_operator = "GreaterThanThreshold"\ntreat_missing_data  = "notBreaching"\nalarm_actions       = [aws_sns_topic.${n.ref}_alarms.arn]\ndimensions = {\n  LoadBalancer = aws_lb.${alb.ref}.arn_suffix\n}`, 'تنبيه عند كثرة أخطاء الخادم')
    if (fn)
      t.res('aws_cloudwatch_metric_alarm', `${n.ref}_lambda_errors`, `alarm_name          = "\${var.project}-${fn.ref}-errors"\nnamespace           = "AWS/Lambda"\nmetric_name         = "Errors"\nstatistic           = "Sum"\nperiod              = 300\nevaluation_periods  = 1\nthreshold           = 5\ncomparison_operator = "GreaterThanThreshold"\ntreat_missing_data  = "notBreaching"\nalarm_actions       = [aws_sns_topic.${n.ref}_alarms.arn]\ndimensions = {\n  FunctionName = aws_lambda_function.${fn.ref}.function_name\n}`, 'تنبيه عند أخطاء الدالة')
    if (asg)
      t.res('aws_cloudwatch_metric_alarm', `${n.ref}_cpu`, `alarm_name          = "\${var.project}-${asg.ref}-cpu"\nnamespace           = "AWS/EC2"\nmetric_name         = "CPUUtilization"\nstatistic           = "Average"\nperiod              = 300\nevaluation_periods  = 2\nthreshold           = 85\ncomparison_operator = "GreaterThanThreshold"\nalarm_actions       = [aws_sns_topic.${n.ref}_alarms.arn]\ndimensions = {\n  AutoScalingGroupName = aws_autoscaling_group.${asg.ref}.name\n}`, 'تنبيه عند ارتفاع استهلاك المعالج')
  },

  cloudtrail: (t, n) => {
    t.once('caller', () => t.data('aws_caller_identity', 'current', ''))
    t.res('aws_s3_bucket', `${n.ref}_logs`, 'bucket_prefix = "${var.project}-trail-"\nforce_destroy = true', `${n.name}: حاوية السجلات`)
    t.res('aws_s3_bucket_policy', `${n.ref}_logs`, `bucket = aws_s3_bucket.${n.ref}_logs.id\npolicy = jsonencode({\n  Version = "2012-10-17"\n  Statement = [\n    {\n      Effect    = "Allow"\n      Principal = { Service = "cloudtrail.amazonaws.com" }\n      Action    = "s3:GetBucketAcl"\n      Resource  = aws_s3_bucket.${n.ref}_logs.arn\n    },\n    {\n      Effect    = "Allow"\n      Principal = { Service = "cloudtrail.amazonaws.com" }\n      Action    = "s3:PutObject"\n      Resource  = "\${aws_s3_bucket.${n.ref}_logs.arn}/AWSLogs/\${data.aws_caller_identity.current.account_id}/*"\n      Condition = { StringEquals = { "s3:x-amz-acl" = "bucket-owner-full-control" } }\n    }\n  ]\n})`)
    t.res('aws_cloudtrail', n.ref, `name                          = "\${var.project}-trail"\ns3_bucket_name                = aws_s3_bucket.${n.ref}_logs.id\nis_multi_region_trail         = ${on(n.cfg.multiRegion)}\nenable_log_file_validation    = ${on(n.cfg.logValidation)}\ninclude_global_service_events = true\ndepends_on                    = [aws_s3_bucket_policy.${n.ref}_logs]`, n.name)
  },

  xray: (t, n) => {
    t.res('aws_xray_sampling_rule', n.ref, `rule_name      = "${t.m.project.slice(0, 20)}-default"\npriority       = 100\nfixed_rate     = ${(num(n.cfg.sampling, 5) / 100).toFixed(2)}\nreservoir_size = 1\nservice_name   = "*"\nservice_type   = "*"\nhost           = "*"\nhttp_method    = "*"\nurl_path       = "*"\nresource_arn   = "*"\nversion        = 1`, n.name)
  },

  ecr: (t, n) => {
    t.res('aws_ecr_repository', n.ref, `name                 = "\${var.project}/${n.ref}"\nimage_tag_mutability = ${q(on(n.cfg.immutableTags) ? 'IMMUTABLE' : 'MUTABLE')}\n\nimage_scanning_configuration {\n  scan_on_push = ${on(n.cfg.scanOnPush)}\n}`, n.name)
  },

  ecs: (t, n) => {
    network(t)
    sg(t, 'app')
    const fargate = str(n.cfg.launchType, 'fargate') === 'fargate'
    t.res('aws_ecs_cluster', n.ref, `name = "\${var.project}-${n.ref}"\n\nsetting {\n  name  = "containerInsights"\n  value = "enabled"\n}`, n.name)
    if (!fargate) {
      t.notes.push(`${n.name}: التشغيل على EC2 يحتاج Capacity Provider ومجموعة Auto Scaling للخوادم؛ الملف يستخدم Fargate كبداية أسهل.`)
    }
    const repo = [...t.m.sources(n, ['ecr']), ...t.m.targets(n, ['ecr'])][0]
    t.res('aws_iam_role', `${n.ref}_exec`, `name_prefix = "\${var.project}-${n.ref}-exec-"\n${assumeRole('ecs-tasks.amazonaws.com')}`)
    t.res('aws_iam_role_policy_attachment', `${n.ref}_exec`, `role       = aws_iam_role.${n.ref}_exec.name\npolicy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"`)
    t.res('aws_cloudwatch_log_group', `${n.ref}_tasks`, `name              = "/ecs/\${var.project}-${n.ref}"\nretention_in_days = 30`)
    t.once('region-data', () => t.data('aws_region', 'current', ''))
    t.res('aws_ecs_task_definition', n.ref, `family                   = "\${var.project}-${n.ref}"\nrequires_compatibilities = ["FARGATE"]\nnetwork_mode             = "awsvpc"\ncpu                      = "512"\nmemory                   = "1024"\nexecution_role_arn       = aws_iam_role.${n.ref}_exec.arn\n\ncontainer_definitions = jsonencode([{\n  name         = "app"\n  image        = ${repo ? `"\${aws_ecr_repository.${repo.ref}.repository_url}:latest"` : '"public.ecr.aws/nginx/nginx:latest"'}\n  essential    = true\n  portMappings = [{ containerPort = 80, protocol = "tcp" }]\n  logConfiguration = {\n    logDriver = "awslogs"\n    options = {\n      awslogs-group         = aws_cloudwatch_log_group.${n.ref}_tasks.name\n      awslogs-region        = data.aws_region.current.region\n      awslogs-stream-prefix = "app"\n    }\n  }\n}])`)
    const lbs = t.m.sources(n, ['elb'])
    t.res('aws_ecs_service', n.ref, `name            = "\${var.project}-${n.ref}"\ncluster         = aws_ecs_cluster.${n.ref}.id\ntask_definition = aws_ecs_task_definition.${n.ref}.arn\ndesired_count   = ${Math.max(1, num(n.cfg.tasks, 2))}\nlaunch_type     = "FARGATE"\n\nnetwork_configuration {\n  subnets         = ${on(n.cfg.multiAz) ? 'aws_subnet.private[*].id' : '[aws_subnet.private[0].id]'}\n  security_groups = [aws_security_group.app.id]\n}${lbs.map((l) => `\n\nload_balancer {\n  target_group_arn = aws_lb_target_group.${l.ref}.arn\n  container_name   = "app"\n  container_port   = 80\n}`).join('')}`)
    if (on(n.cfg.autoScaling)) {
      t.res('aws_appautoscaling_target', n.ref, `service_namespace  = "ecs"\nresource_id        = "service/\${aws_ecs_cluster.${n.ref}.name}/\${aws_ecs_service.${n.ref}.name}"\nscalable_dimension = "ecs:service:DesiredCount"\nmin_capacity       = ${Math.max(1, num(n.cfg.tasks, 2))}\nmax_capacity       = ${Math.max(Math.max(1, num(n.cfg.tasks, 2)), num(n.cfg.maxTasks, 20))}`)
      t.res('aws_appautoscaling_policy', n.ref, `name               = "cpu-target-60"\npolicy_type        = "TargetTrackingScaling"\nservice_namespace  = aws_appautoscaling_target.${n.ref}.service_namespace\nresource_id        = aws_appautoscaling_target.${n.ref}.resource_id\nscalable_dimension = aws_appautoscaling_target.${n.ref}.scalable_dimension\n\ntarget_tracking_scaling_policy_configuration {\n  target_value = 60\n  predefined_metric_specification {\n    predefined_metric_type = "ECSServiceAverageCPUUtilization"\n  }\n}`)
    }
  },

  eks: (t, n) => {
    network(t)
    t.res('aws_iam_role', `${n.ref}_cluster`, `name_prefix = "\${var.project}-${n.ref}-"\n${assumeRole('eks.amazonaws.com')}`, `${n.name}: صلاحيات العنقود`)
    t.res('aws_iam_role_policy_attachment', `${n.ref}_cluster`, `role       = aws_iam_role.${n.ref}_cluster.name\npolicy_arn = "arn:aws:iam::aws:policy/AmazonEKSClusterPolicy"`)
    t.res('aws_eks_cluster', n.ref, `name     = "\${var.project}-${n.ref}"\nrole_arn = aws_iam_role.${n.ref}_cluster.arn\n\nvpc_config {\n  subnet_ids = concat(aws_subnet.private[*].id, aws_subnet.public[*].id)\n}\n\ndepends_on = [aws_iam_role_policy_attachment.${n.ref}_cluster]`, n.name)
    const type = str(n.cfg.nodeType, 'managed')
    if (type === 'fargate') {
      t.res('aws_iam_role', `${n.ref}_pods`, `name_prefix = "\${var.project}-${n.ref}-pods-"\n${assumeRole('eks-fargate-pods.amazonaws.com')}`)
      t.res('aws_iam_role_policy_attachment', `${n.ref}_pods`, `role       = aws_iam_role.${n.ref}_pods.name\npolicy_arn = "arn:aws:iam::aws:policy/AmazonEKSFargatePodExecutionRolePolicy"`)
      t.res('aws_eks_fargate_profile', n.ref, `cluster_name           = aws_eks_cluster.${n.ref}.name\nfargate_profile_name   = "default"\npod_execution_role_arn = aws_iam_role.${n.ref}_pods.arn\nsubnet_ids             = aws_subnet.private[*].id\n\nselector {\n  namespace = "default"\n}`)
      return
    }
    if (type === 'karpenter') t.notes.push(`${n.name}: Karpenter يُثبّت داخل العنقود عبر Helm؛ الملف يضيف مجموعة عقد مبدئية فقط.`)
    t.res('aws_iam_role', `${n.ref}_nodes`, `name_prefix = "\${var.project}-${n.ref}-nodes-"\n${assumeRole('ec2.amazonaws.com')}`)
    for (const [k, p] of [['worker', 'AmazonEKSWorkerNodePolicy'], ['cni', 'AmazonEKS_CNI_Policy'], ['ecr', 'AmazonEC2ContainerRegistryReadOnly']])
      t.res('aws_iam_role_policy_attachment', `${n.ref}_${k}`, `role       = aws_iam_role.${n.ref}_nodes.name\npolicy_arn = "arn:aws:iam::aws:policy/${p}"`)
    const nodes = Math.max(1, num(n.cfg.nodes, 3))
    t.res('aws_eks_node_group', n.ref, `cluster_name    = aws_eks_cluster.${n.ref}.name\nnode_group_name = "default"\nnode_role_arn   = aws_iam_role.${n.ref}_nodes.arn\nsubnet_ids      = ${on(n.cfg.multiAz) ? 'aws_subnet.private[*].id' : '[aws_subnet.private[0].id]'}\ninstance_types  = ["m6i.large"]\n\nscaling_config {\n  desired_size = ${nodes}\n  min_size     = ${on(n.cfg.autoScaling) ? Math.max(1, Math.floor(nodes / 2)) : nodes}\n  max_size     = ${on(n.cfg.autoScaling) ? Math.max(nodes, num(n.cfg.maxNodes, 15)) : nodes}\n}\n\ndepends_on = [aws_iam_role_policy_attachment.${n.ref}_worker, aws_iam_role_policy_attachment.${n.ref}_cni, aws_iam_role_policy_attachment.${n.ref}_ecr]`)
  },

  beanstalk: (t, n) => {
    network(t)
    const platform = str(n.cfg.platform, 'node')
    const regex = { node: '^64bit Amazon Linux 2023 (.*) running Node.js 22(.*)$', python: '^64bit Amazon Linux 2023 (.*) running Python 3.13(.*)$', java: '^64bit Amazon Linux 2023 (.*) running Corretto 21(.*)$', php: '^64bit Amazon Linux 2023 (.*) running PHP 8.4(.*)$', docker: '^64bit Amazon Linux 2023 (.*) running Docker(.*)$' }[platform] ?? '^64bit Amazon Linux 2023 (.*) running Node.js 22(.*)$'
    t.data('aws_elastic_beanstalk_solution_stack', n.ref, `most_recent = true\nname_regex  = ${q(regex)}`)
    t.res('aws_elastic_beanstalk_application', n.ref, `name = "\${var.project}-${n.ref}"`, n.name)
    t.res('aws_iam_role', `${n.ref}_ec2`, `name_prefix = "\${var.project}-${n.ref}-"\n${assumeRole('ec2.amazonaws.com')}`)
    t.res('aws_iam_role_policy_attachment', `${n.ref}_ec2`, `role       = aws_iam_role.${n.ref}_ec2.name\npolicy_arn = "arn:aws:iam::aws:policy/AWSElasticBeanstalkWebTier"`)
    t.res('aws_iam_instance_profile', n.ref, `name_prefix = "\${var.project}-${n.ref}-"\nrole        = aws_iam_role.${n.ref}_ec2.name`)
    const lb = str(n.cfg.envType, 'lb') === 'lb'
    t.res('aws_elastic_beanstalk_environment', n.ref, `name                = "\${var.project}-${n.ref.replace(/_/g, '-')}-env"\napplication         = aws_elastic_beanstalk_application.${n.ref}.name\nsolution_stack_name = data.aws_elastic_beanstalk_solution_stack.${n.ref}.name\n\nsetting {\n  namespace = "aws:elasticbeanstalk:environment"\n  name      = "EnvironmentType"\n  value     = ${q(lb ? 'LoadBalanced' : 'SingleInstance')}\n}\n\nsetting {\n  namespace = "aws:autoscaling:launchconfiguration"\n  name      = "IamInstanceProfile"\n  value     = aws_iam_instance_profile.${n.ref}.name\n}\n\nsetting {\n  namespace = "aws:ec2:vpc"\n  name      = "VPCId"\n  value     = aws_vpc.main.id\n}\n\nsetting {\n  namespace = "aws:ec2:vpc"\n  name      = "Subnets"\n  value     = join(",", aws_subnet.public[*].id)\n}`)
  },

  lightsail: (t, n) => {
    const plan = str(n.cfg.plan, 'small')
    t.once('azs-data', () => t.data('aws_availability_zones', 'available', 'state = "available"'))
    t.res('aws_lightsail_instance', n.ref, `name              = "\${var.project}-${n.ref}"\navailability_zone = data.aws_availability_zones.available.names[0]\nblueprint_id      = "amazon_linux_2023"\nbundle_id         = ${q(plan === 'large' ? 'medium_3_0' : plan === 'medium' ? 'small_3_0' : 'nano_3_0')}`, n.name)
  },

  fsx: (t, n) => {
    network(t)
    const flavor = str(n.cfg.flavor, 'windows')
    if (flavor === 'lustre') {
      t.res('aws_fsx_lustre_file_system', n.ref, `storage_capacity = 1200\nsubnet_ids       = [aws_subnet.private[0].id]\ndeployment_type  = "SCRATCH_2"`, n.name)
    } else if (flavor === 'openzfs') {
      t.res('aws_fsx_openzfs_file_system', n.ref, `storage_capacity    = 64\nsubnet_ids          = [aws_subnet.private[0].id]\ndeployment_type     = "SINGLE_AZ_HA_2"\nthroughput_capacity = 160`, n.name)
    } else if (flavor === 'ontap') {
      t.res('aws_fsx_ontap_file_system', n.ref, `storage_capacity    = 1024\nsubnet_ids          = [aws_subnet.private[0].id, aws_subnet.private[1].id]\npreferred_subnet_id = aws_subnet.private[0].id\ndeployment_type     = "MULTI_AZ_1"\nthroughput_capacity = 128`, n.name)
    } else {
      t.variable('ad_directory_id', 'string', undefined, 'معرّف AWS Managed Microsoft AD المطلوب لـ FSx for Windows')
      t.res('aws_fsx_windows_file_system', n.ref, `storage_capacity    = 32\nsubnet_ids          = [aws_subnet.private[0].id]\nthroughput_capacity = 32\nactive_directory_id = var.ad_directory_id\nskip_final_backup   = true`, n.name)
    }
  },

  redshift: (t, n) => {
    network(t)
    sg(t, 'db', 5439)
    if (str(n.cfg.mode, 'serverless') === 'serverless') {
      t.res('aws_redshiftserverless_namespace', n.ref, `namespace_name        = "\${var.project}-${n.ref.replace(/_/g, '-')}"\nmanage_admin_password = true\nadmin_username        = "admin"`, n.name)
      t.res('aws_redshiftserverless_workgroup', n.ref, `namespace_name     = aws_redshiftserverless_namespace.${n.ref}.namespace_name\nworkgroup_name     = "\${var.project}-${n.ref.replace(/_/g, '-')}"\nbase_capacity      = 8\nsubnet_ids         = aws_subnet.private[*].id\nsecurity_group_ids = [aws_security_group.db_5439.id]`)
      return
    }
    t.res('aws_redshift_subnet_group', n.ref, `name       = "\${var.project}-${n.ref.replace(/_/g, '-')}"\nsubnet_ids = aws_subnet.private[*].id`)
    t.res('aws_redshift_cluster', n.ref, `cluster_identifier     = "\${var.project}-${n.ref.replace(/_/g, '-')}"\nnode_type              = "ra3.xlplus"\nnumber_of_nodes        = 2\nmaster_username        = "admin"\nmanage_master_password = true\nencrypted              = ${on(n.cfg.encryption)}\ncluster_subnet_group_name = aws_redshift_subnet_group.${n.ref}.name\nvpc_security_group_ids = [aws_security_group.db_5439.id]\nskip_final_snapshot    = true`, n.name)
  },

  documentdb: (t, n) => {
    network(t)
    sg(t, 'db', 27017)
    t.res('aws_docdb_subnet_group', n.ref, `name_prefix = "\${var.project}-"\nsubnet_ids  = aws_subnet.private[*].id`)
    t.res('aws_docdb_cluster', n.ref, `cluster_identifier_prefix   = "\${var.project}-"\nmaster_username             = "dbadmin"\nmanage_master_user_password = true\nstorage_encrypted           = ${on(n.cfg.encryption)}\nbackup_retention_period     = ${num(n.cfg.backupRetention, 7)}\ndb_subnet_group_name        = aws_docdb_subnet_group.${n.ref}.name\nvpc_security_group_ids      = [aws_security_group.db_27017.id]\nskip_final_snapshot         = true`, n.name)
    t.res('aws_docdb_cluster_instance', n.ref, `count              = ${Math.max(1, num(n.cfg.instances, 3))}\ncluster_identifier = aws_docdb_cluster.${n.ref}.id\ninstance_class     = "db.r6g.large"`)
  },

  neptune: (t, n) => {
    network(t)
    sg(t, 'db', 8182)
    t.res('aws_neptune_subnet_group', n.ref, `name_prefix = "\${var.project}-"\nsubnet_ids  = aws_subnet.private[*].id`)
    t.res('aws_neptune_cluster', n.ref, `cluster_identifier_prefix = "\${var.project}-"\nengine                    = "neptune"\nstorage_encrypted         = ${on(n.cfg.encryption)}\nneptune_subnet_group_name = aws_neptune_subnet_group.${n.ref}.name\nvpc_security_group_ids    = [aws_security_group.db_8182.id]\nskip_final_snapshot       = true`, n.name)
    t.res('aws_neptune_cluster_instance', n.ref, `cluster_identifier = aws_neptune_cluster.${n.ref}.id\ninstance_class     = "db.r6g.large"`)
  },

  athena: (t, n) => {
    t.res('aws_s3_bucket', `${n.ref}_results`, 'bucket_prefix = "${var.project}-athena-results-"\nforce_destroy = true', `${n.name}: حاوية نتائج الاستعلامات`)
    t.res('aws_athena_workgroup', n.ref, `name = "\${var.project}-${n.ref}"\n\nconfiguration {\n  enforce_workgroup_configuration = true\n\n  result_configuration {\n    output_location = "s3://\${aws_s3_bucket.${n.ref}_results.bucket}/results/"${on(n.cfg.resultEncryption) ? '\n\n    encryption_configuration {\n      encryption_option = "SSE_S3"\n    }' : ''}\n  }\n}`, n.name)
  },

  glue: (t, n) => {
    t.res('aws_glue_catalog_database', n.ref, `name = "${t.m.project.replace(/-/g, '_')}_${n.ref}"`, n.name)
    if (!on(n.cfg.crawler)) return
    const src = t.m.sources(n, ['s3'])[0] ?? t.m.targets(n, ['s3'])[0]
    t.res('aws_iam_role', `${n.ref}_crawler`, `name_prefix = "\${var.project}-${n.ref}-"\n${assumeRole('glue.amazonaws.com')}`)
    t.res('aws_iam_role_policy_attachment', `${n.ref}_crawler`, `role       = aws_iam_role.${n.ref}_crawler.name\npolicy_arn = "arn:aws:iam::aws:policy/service-role/AWSGlueServiceRole"`)
    if (!src) t.variable('glue_s3_path', 'string', undefined, 'مسار البيانات في S3 الذي يفحصه Crawler')
    t.res('aws_glue_crawler', n.ref, `name          = "\${var.project}-${n.ref}"\ndatabase_name = aws_glue_catalog_database.${n.ref}.name\nrole          = aws_iam_role.${n.ref}_crawler.arn\n\ns3_target {\n  path = ${src ? `"s3://\${aws_s3_bucket.${src.ref}.bucket}/"` : 'var.glue_s3_path'}\n}`)
  },

  codebuild: (t, n) => {
    const size = str(n.cfg.compute, 'small')
    t.res('aws_iam_role', n.ref, `name_prefix = "\${var.project}-${n.ref}-"\n${assumeRole('codebuild.amazonaws.com')}`, `${n.name}: صلاحيات البناء`)
    t.res('aws_iam_role_policy_attachment', `${n.ref}_logs`, `role       = aws_iam_role.${n.ref}.name\npolicy_arn = "arn:aws:iam::aws:policy/CloudWatchLogsFullAccess"`)
    t.res('aws_codebuild_project', n.ref, `name         = "\${var.project}-${n.ref}"\nservice_role = aws_iam_role.${n.ref}.arn\n\nartifacts {\n  type = "NO_ARTIFACTS"\n}\n\nenvironment {\n  compute_type = ${q(size === 'large' ? 'BUILD_GENERAL1_LARGE' : size === 'medium' ? 'BUILD_GENERAL1_MEDIUM' : 'BUILD_GENERAL1_SMALL')}\n  image        = "aws/codebuild/amazonlinux-x86_64-standard:5.0"\n  type         = "LINUX_CONTAINER"\n}\n\n# اربط المشروع بمستودعك (GitHub أو CodeCommit) بدلاً من NO_SOURCE\nsource {\n  type      = "NO_SOURCE"\n  buildspec = <<-EOT\n    version: 0.2\n    phases:\n      build:\n        commands:\n          - echo "Build started"\n  EOT\n}`, n.name)
  },

  codedeploy: (t, n) => {
    t.res('aws_codedeploy_app', n.ref, `name             = "\${var.project}-${n.ref}"\ncompute_platform = ${q(t.m.has('lambda') && !t.m.has('ec2') ? 'Lambda' : t.m.has('ecs') ? 'ECS' : 'Server')}`, `${n.name}: أضف مجموعة نشر (Deployment Group) تحدد الأهداف`)
  },
}

/* ---------------------------------------------------------------- التجميع */

export interface TfOutput {
  code: string
  covered: number
  noted: string[]
}

export function generateTerraform(m: IacModel, designName: string, opts: { bundle?: boolean } = {}): TfOutput {
  const t = new Tf(m)
  t.bundle = !!opts.bundle
  if (m.nodes.some((n) => VPC_BOUND.has(n.sid) || (n.sid === 'lambda' && on(n.cfg.vpcAccess)) || (n.sid === 'vpc'))) network(t)
  const noted: string[] = []
  const order = ['vpc', 'natgateway', 'acm', 'kms', 's3', 'glacier', 'ecr', 'dynamodb', 'sqs', 'sns', 'lambda', 'stepfunctions', 'eventbridge']
  const sorted = [...m.nodes].sort((a, b) => {
    const ia = order.indexOf(a.sid)
    const ib = order.indexOf(b.sid)
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
  })
  for (const n of sorted) {
    if (n.sid === 'vpc' || n.sid === 'natgateway') continue
    const g = gen[n.sid]
    if (g) {
      g(t, n)
      t.covered++
      continue
    }
    const note = NOTE_ONLY[n.sid]
    if (note === '') continue
    if (note) noted.push(`${n.name}: ${note}`)
    else noted.push(`${n.name}: أداة خارج AWS أو خدمة بدون مورد مباشر، تُضاف يدوياً.`)
  }

  const header = [
    `# ${designName}`,
    '# ملف Terraform مبدئي تم توليده من التصميم للتعلم والانطلاق.',
    '# راجعه وعدّله قبل التشغيل: تشغيل terraform apply ينشئ موارد حقيقية بتكلفة حقيقية.',
    '',
    'terraform {',
    '  required_version = ">= 1.6"',
    '  required_providers {',
    '    aws = {',
    '      source  = "hashicorp/aws"',
    '      version = "~> 6.0"',
    '    }',
    ...(t.archive ? ['    archive = {', '      source  = "hashicorp/archive"', '      version = "~> 2.4"', '    }'] : []),
    '  }',
    '}',
    '',
    'provider "aws" {',
    '  region = var.region',
    '',
    '  default_tags {',
    '    tags = {',
    '      Project   = var.project',
    '      ManagedBy = "terraform"',
    '    }',
    '  }',
    '}',
    '',
    `variable "region" {\n  type    = string\n  default = "us-east-1"\n}`,
    '',
    `variable "project" {\n  type    = string\n  default = ${q(m.project)}\n}`,
  ].join('\n')
  const notes = [...noted, ...t.notes]
  const notesBlock = notes.length ? `\n\n# ملاحظات:\n${notes.map((x) => `# - ${x}`).join('\n')}` : ''
  const code = [header, ...t.vars.values(), ...t.out, ...t.outputs].join('\n\n') + notesBlock + '\n'
  return { code, covered: t.covered, noted: notes }
}
