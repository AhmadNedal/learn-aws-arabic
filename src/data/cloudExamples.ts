import type { ArchitectureTemplate } from '@/types'

/**
 * Before/after examples for Cloud Intelligence: each weak design lists the real scan rules it would trigger, and the
 * improved design shows the fix. Both open in the builder as templates. Coordinates follow the RTL layout of templates.ts
 * (users on the right, data on the left). Page text lives in src/localization/ar.ts under cloud.examples.
 */
export interface CloudExample {
  id: 'exposed-web' | 'unwatched-account' | 'public-files' | 'open-api'
  weak: string
  improved: string
  /** Scan rules (ids from src/cloud/rules) that the weak design would trigger, in the order the page explains them. */
  rules: string[]
}

export const cloudExampleTemplates: ArchitectureTemplate[] = [
  {
    id: 'ci-exposed-web-weak',
    name: 'مثال ذكاء السحابة: تطبيق ويب مكشوف (قبل)',
    description: 'خادم واحد بعنوان عام ومنفذ SSH مفتوح، وقاعدة بيانات متاحة من الإنترنت وغير مشفرة وفي منطقة توافر واحدة.',
    difficulty: 'beginner',
    goals: ['اكتشاف ما يجعل الخادم وقاعدة البيانات مكشوفين.', 'فهم أثر منطقة التوافر الواحدة.'],
    tags: ['security', 'real-architectures'],
    nodes: [
      { id: 'users', serviceId: 'users', x: 1080, y: 160 },
      { id: 'web', serviceId: 'ec2', x: 760, y: 160, label: 'خادم الويب', config: { count: 1, publicIp: true, multiAz: false, autoScaling: false } },
      { id: 'db', serviceId: 'rds', x: 420, y: 160, label: 'قاعدة البيانات', config: { publiclyAccessible: true, encryption: false, multiAz: false, backupRetention: 1 } },
    ],
    edges: [
      { source: 'users', target: 'web', label: 'HTTP' },
      { source: 'users', target: 'db', label: 'اتصال مباشر' },
      { source: 'web', target: 'db', label: 'SQL' },
    ],
    notes: [{ id: 'n1', text: 'مجموعة الأمان تسمح بالمنفذ 22 من 0.0.0.0/0 ليدخل المطوّر من أي مكان.', x: 700, y: 330 }],
  },
  {
    id: 'ci-exposed-web-improved',
    name: 'مثال ذكاء السحابة: تطبيق ويب محمي (بعد)',
    description: 'موازن أحمال في شبكة عامة، وخوادم خاصة بلا عناوين عامة ضمن Auto Scaling على منطقتين، وقاعدة بيانات خاصة مشفرة Multi-AZ. الإدارة عبر Session Manager بلا منفذ SSH.',
    difficulty: 'intermediate',
    goals: ['فصل الطبقات في شبكات عامة وخاصة.', 'إغلاق SSH واستبداله بـ Session Manager.', 'قاعدة بيانات خاصة مشفرة على منطقتي توافر.'],
    tags: ['security', 'real-architectures', 'networking'],
    zones: [
      { id: 'z-vpc', kind: 'vpc', label: 'VPC', x: 320, y: 20, w: 720, h: 300 },
      { id: 'z-pub', kind: 'public-subnet', label: 'شبكة فرعية عامة', x: 770, y: 70, w: 250, h: 220 },
      { id: 'z-priv', kind: 'private-subnet', label: 'شبكات فرعية خاصة', x: 340, y: 70, w: 410, h: 220 },
    ],
    nodes: [
      { id: 'users', serviceId: 'users', x: 1200, y: 140 },
      { id: 'alb', serviceId: 'elb', x: 790, y: 140, config: { type: 'alb', https: true, multiAz: true } },
      { id: 'web', serviceId: 'ec2', x: 515, y: 90, label: 'خوادم الويب', config: { count: 2, publicIp: false, multiAz: true, autoScaling: true } },
      { id: 'db', serviceId: 'rds', x: 355, y: 200, label: 'قاعدة البيانات', config: { publiclyAccessible: false, encryption: true, multiAz: true, backupRetention: 7 } },
    ],
    edges: [
      { source: 'users', target: 'alb', label: 'HTTPS' },
      { source: 'alb', target: 'web', label: 'توزيع الطلبات' },
      { source: 'web', target: 'db', label: 'SQL من مجموعة أمان التطبيق فقط' },
    ],
    notes: [{ id: 'n1', text: 'لا يوجد منفذ 22: الدخول للخوادم عبر Systems Manager Session Manager.', x: 360, y: 350 }],
  },
  {
    id: 'ci-unwatched-account-weak',
    name: 'مثال ذكاء السحابة: حساب بدون رقابة (قبل)',
    description: 'مستخدم IAM واحد بصلاحيات مدير كاملة يستخدمه الفريق كله، وحساب الجذر بلا MFA، ولا يوجد CloudTrail ولا AWS Config.',
    difficulty: 'beginner',
    goals: ['فهم خطورة الصلاحيات الكاملة المشتركة.', 'معرفة لماذا نحتاج سجل تدقيق.'],
    tags: ['security', 'fundamentals'],
    nodes: [
      { id: 'team', serviceId: 'users', x: 1000, y: 160, label: 'فريق التطوير' },
      { id: 'iam', serviceId: 'iam', x: 700, y: 160, label: 'مستخدم admin مشترك', config: { leastPrivilege: false, mfa: false } },
      { id: 'app', serviceId: 'ec2', x: 400, y: 80, label: 'الخوادم' },
      { id: 'data', serviceId: 's3', x: 400, y: 250, label: 'البيانات' },
    ],
    edges: [
      { source: 'team', target: 'iam', label: 'مفتاح وصول واحد للجميع' },
      { source: 'iam', target: 'app', label: 'AdministratorAccess' },
      { source: 'iam', target: 'data', label: 'AdministratorAccess' },
    ],
    notes: [{ id: 'n1', text: 'لا يوجد سجل يقول من غيّر ماذا ومتى.', x: 640, y: 330 }],
  },
  {
    id: 'ci-unwatched-account-improved',
    name: 'مثال ذكاء السحابة: حساب تحت المراقبة (بعد)',
    description: 'صلاحيات أقل لكل دور مع MFA، وCloudTrail على كل المناطق مع التحقق من سلامة السجلات، وAWS Config يسجل التغييرات، وGuardDuty يراقب السلوك المشبوه.',
    difficulty: 'intermediate',
    goals: ['تطبيق مبدأ أقل الصلاحيات.', 'تفعيل سجل تدقيق على كل المناطق.', 'تسجيل تغييرات الإعدادات.'],
    tags: ['security', 'devops'],
    nodes: [
      { id: 'team', serviceId: 'users', x: 1100, y: 160, label: 'فريق التطوير' },
      { id: 'iam', serviceId: 'iam', x: 820, y: 160, label: 'أدوار بصلاحيات محددة', config: { leastPrivilege: true, mfa: true } },
      { id: 'app', serviceId: 'ec2', x: 540, y: 80, label: 'الخوادم' },
      { id: 'data', serviceId: 's3', x: 540, y: 250, label: 'البيانات' },
      { id: 'trail', serviceId: 'cloudtrail', x: 260, y: 40, config: { multiRegion: true, logValidation: true } },
      { id: 'config', serviceId: 'config', x: 260, y: 180 },
      { id: 'gd', serviceId: 'guardduty', x: 260, y: 320 },
      { id: 'logs', serviceId: 's3', x: -20, y: 40, label: 'سجلات التدقيق', config: { blockPublicAccess: true, versioning: true, encryption: true } },
    ],
    edges: [
      { source: 'team', target: 'iam', label: 'دخول مع MFA' },
      { source: 'iam', target: 'app', label: 'صلاحيات محددة' },
      { source: 'iam', target: 'data', label: 'صلاحيات محددة' },
      { source: 'trail', target: 'logs', label: 'كل استدعاءات API' },
    ],
  },
  {
    id: 'ci-public-files-weak',
    name: 'مثال ذكاء السحابة: ملفات عامة وفاتورة منسية (قبل)',
    description: 'حاوية S3 مفتوحة للعامة بلا إصدارات ولا دورة حياة، وقرص EBS من نوع gp2 لم يعد مرتبطاً بأي خادم، وسجلات CloudWatch بلا مدة احتفاظ.',
    difficulty: 'beginner',
    goals: ['اكتشاف الملفات المكشوفة.', 'اكتشاف موارد تُدفع ولا تُستخدم.'],
    tags: ['security', 'fundamentals'],
    nodes: [
      { id: 'users', serviceId: 'users', x: 1000, y: 120 },
      { id: 'files', serviceId: 's3', x: 680, y: 120, label: 'ملفات العملاء', config: { blockPublicAccess: false, versioning: false, lifecycle: false } },
      { id: 'vol', serviceId: 'ebs', x: 680, y: 300, label: 'قرص قديم غير مرتبط', config: { volumeType: 'gp2', size: 500 } },
      { id: 'cw', serviceId: 'cloudwatch', x: 360, y: 300, label: 'سجلات التطبيق', config: { logRetention: 3653 } },
    ],
    edges: [{ source: 'users', target: 'files', label: 'تحميل مباشر من S3' }],
    notes: [{ id: 'n1', text: 'السجلات محفوظة إلى الأبد، والقرص يُحاسب كل شهر.', x: 320, y: 120 }],
  },
  {
    id: 'ci-public-files-improved',
    name: 'مثال ذكاء السحابة: ملفات محمية وتكلفة مضبوطة (بعد)',
    description: 'الملفات تُوزّع عبر CloudFront مع Origin Access Control والحاوية خاصة بإصدارات ودورة حياة، والقرص غير المستخدم حُذف بعد أخذ لقطة، والسجلات تُحفظ 30 يوماً.',
    difficulty: 'beginner',
    goals: ['إبقاء S3 خاصاً خلف CloudFront.', 'حذف الموارد غير المستخدمة.', 'ضبط مدة الاحتفاظ بالسجلات.'],
    tags: ['security', 'real-architectures'],
    nodes: [
      { id: 'users', serviceId: 'users', x: 1080, y: 120 },
      { id: 'cf', serviceId: 'cloudfront', x: 800, y: 120, config: { oac: true, https: true, priceClass: '100' } },
      { id: 'files', serviceId: 's3', x: 520, y: 120, label: 'ملفات العملاء', config: { blockPublicAccess: true, versioning: true, lifecycle: true } },
      { id: 'cw', serviceId: 'cloudwatch', x: 520, y: 300, label: 'سجلات التطبيق', config: { logRetention: 30 } },
    ],
    edges: [
      { source: 'users', target: 'cf', label: 'HTTPS' },
      { source: 'cf', target: 'files', label: 'OAC' },
    ],
    notes: [{ id: 'n1', text: 'القرص غير المرتبط حُذف بعد أخذ لقطة منه.', x: 860, y: 300 }],
  },
  {
    id: 'ci-open-api-weak',
    name: 'مثال ذكاء السحابة: واجهة API بلا حماية (قبل)',
    description: 'API Gateway مفتوحة بلا WAF ولا مصادقة، وLambda بلا تتبع X-Ray على معالجات x86، وجدول DynamoDB بلا استعادة لنقطة زمنية ولا حماية من الحذف.',
    difficulty: 'intermediate',
    goals: ['حماية الواجهة من الطلبات الضارة.', 'حماية البيانات من الحذف الخاطئ.'],
    tags: ['serverless', 'security'],
    nodes: [
      { id: 'users', serviceId: 'users', x: 1080, y: 120 },
      { id: 'api', serviceId: 'apigateway', x: 800, y: 120, config: { type: 'rest', auth: 'none', throttling: false } },
      { id: 'fn', serviceId: 'lambda', x: 520, y: 120, label: 'منطق الطلبات' },
      { id: 'db', serviceId: 'dynamodb', x: 240, y: 120, config: { pitr: false } },
    ],
    edges: [
      { source: 'users', target: 'api', label: 'HTTPS' },
      { source: 'api', target: 'fn', label: 'استدعاء' },
      { source: 'fn', target: 'db', label: 'قراءة وكتابة' },
    ],
  },
  {
    id: 'ci-open-api-improved',
    name: 'مثال ذكاء السحابة: واجهة API محمية (بعد)',
    description: 'AWS WAF بقواعد مُدارة وتحديد معدل أمام الواجهة، ومصادقة Cognito، وLambda على arm64 مع تتبع X-Ray، وDynamoDB مع استعادة لنقطة زمنية وحماية من الحذف.',
    difficulty: 'intermediate',
    goals: ['وضع WAF أمام الواجهة.', 'تفعيل الاستعادة لنقطة زمنية.', 'مراقبة الطلبات بالتتبع.'],
    tags: ['serverless', 'security', 'real-architectures'],
    nodes: [
      { id: 'users', serviceId: 'users', x: 1360, y: 120 },
      { id: 'waf', serviceId: 'waf', x: 1080, y: 120, config: { managedRules: true, rateLimit: true } },
      { id: 'api', serviceId: 'apigateway', x: 800, y: 120, config: { type: 'rest', auth: 'cognito', throttling: true } },
      { id: 'fn', serviceId: 'lambda', x: 520, y: 120, label: 'منطق الطلبات' },
      { id: 'db', serviceId: 'dynamodb', x: 240, y: 120, config: { pitr: true } },
      { id: 'cw', serviceId: 'cloudwatch', x: 520, y: 300, label: 'تتبع X-Ray ومقاييس' },
    ],
    edges: [
      { source: 'users', target: 'waf', label: 'HTTPS' },
      { source: 'waf', target: 'api', label: 'طلبات مسموحة' },
      { source: 'api', target: 'fn', label: 'استدعاء' },
      { source: 'fn', target: 'db', label: 'قراءة وكتابة' },
      { source: 'fn', target: 'cw', label: 'تتبع' },
    ],
  },
]

export const cloudExamples: CloudExample[] = [
  { id: 'exposed-web', weak: 'ci-exposed-web-weak', improved: 'ci-exposed-web-improved', rules: ['sec.sg.ssh_open', 'sec.ec2.public_instance', 'sec.rds.public', 'sec.rds.unencrypted', 'rel.rds.multi_az'] },
  { id: 'unwatched-account', weak: 'ci-unwatched-account-weak', improved: 'ci-unwatched-account-improved', rules: ['sec.iam.root_mfa', 'sec.iam.user_admin', 'sec.cloudtrail.enabled', 'sec.config.recorder'] },
  { id: 'public-files', weak: 'ci-public-files-weak', improved: 'ci-public-files-improved', rules: ['sec.s3.public_access_block', 'rel.s3.versioning', 'cost.ebs.unattached', 'cost.ebs.gp2_to_gp3', 'cost.logs.no_retention'] },
  { id: 'open-api', weak: 'ci-open-api-weak', improved: 'ci-open-api-improved', rules: ['sec.apigw.waf', 'rel.dynamodb.pitr', 'rel.dynamodb.deletion_protection', 'ops.lambda.tracing', 'cost.lambda.arm64'] },
]
