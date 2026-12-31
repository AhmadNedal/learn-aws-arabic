import type { ArchitectureTemplate } from '@/types'
import { cloudExampleTemplates } from './cloudExamples'
import { libraryTemplates } from './templateLibrary'

/**
 * إحداثيات القوالب مصممة لاتجاه RTL: يبدأ تدفق البيانات من اليمين (المستخدم) وينتهي يساراً (البيانات).
 * عرض العقدة تقريباً 220 وارتفاعها 84.
 */
const coreTemplates: ArchitectureTemplate[] = [
  {
    id: 'static-website',
    name: 'استضافة موقع إلكتروني ثابت',
    description:
      'أبسط وأوفر طريقة لاستضافة موقع ثابت أو تطبيق React على AWS: الملفات في S3، وتوزيعها عالمياً عبر CloudFront بشهادة HTTPS مجانية من ACM، والنطاق عبر Route 53.',
    difficulty: 'beginner',
    goals: [
      'فهم دور شبكة توصيل المحتوى CDN.',
      'استخدام Origin Access Control لحماية S3 من الوصول المباشر.',
      'ربط النطاق بالتوزيع عبر سجل Alias.',
      'تفعيل HTTPS بشهادة ACM.',
    ],
    tags: ['fundamentals', 'real-architectures', 'saa'],
    nodes: [
      { id: 'users', serviceId: 'users', x: 1080, y: 120 },
      { id: 'r53', serviceId: 'route53', x: 800, y: 120 },
      { id: 'cf', serviceId: 'cloudfront', x: 520, y: 120, config: { oac: true, https: true } },
      { id: 's3', serviceId: 's3', x: 240, y: 120, label: 'ملفات الموقع', config: { websiteHosting: false, blockPublicAccess: true, versioning: true } },
      { id: 'acm', serviceId: 'acm', x: 520, y: 290 },
    ],
    edges: [
      { source: 'users', target: 'r53', label: 'استعلام DNS' },
      { source: 'r53', target: 'cf', label: 'سجل Alias' },
      { source: 'cf', target: 's3', label: 'OAC' },
      { source: 'acm', target: 'cf', label: 'شهادة TLS' },
    ],
    notes: [{ id: 'n1', text: 'الـ Bucket يبقى خاصاً، و CloudFront وحده يقرأ منه.', x: 200, y: 280 }],
  },
  {
    id: 'serverless-api',
    name: 'واجهة API باستخدام Serverless',
    description:
      'واجهة API كاملة دون أي خادم: API Gateway تستقبل الطلبات، و Lambda تنفّذ المنطق، و DynamoDB تخزّن البيانات، مع صلاحيات IAM محددة ومراقبة عبر CloudWatch.',
    difficulty: 'beginner',
    goals: ['فهم نموذج الحوسبة بدون خوادم.', 'ربط API Gateway مع Lambda.', 'منح Lambda صلاحيات بأقل قدر عبر IAM Role.', 'مراقبة الأخطاء وزمن الاستجابة.'],
    tags: ['serverless', 'fundamentals', 'real-architectures'],
    nodes: [
      { id: 'users', serviceId: 'users', x: 1080, y: 120 },
      { id: 'api', serviceId: 'apigateway', x: 800, y: 120, config: { type: 'http', auth: 'none' } },
      { id: 'fn', serviceId: 'lambda', x: 520, y: 120, label: 'منطق الطلبات' },
      { id: 'db', serviceId: 'dynamodb', x: 240, y: 120, config: { pitr: false } },
      { id: 'iam', serviceId: 'iam', x: 520, y: 300 },
      { id: 'cw', serviceId: 'cloudwatch', x: 800, y: 300 },
    ],
    edges: [
      { source: 'users', target: 'api', label: 'HTTPS' },
      { source: 'api', target: 'fn', label: 'استدعاء' },
      { source: 'fn', target: 'db', label: 'قراءة وكتابة' },
      { source: 'iam', target: 'fn', label: 'Execution Role' },
      { source: 'fn', target: 'cw', label: 'سجلات ومقاييس' },
    ],
  },
  {
    id: 'three-tier',
    name: 'تطبيق ويب بثلاث طبقات',
    description:
      'البنية الكلاسيكية لتطبيقات الويب: طبقة عرض أمامية عبر CloudFront وموازن حمل في شبكة عامة، وطبقة تطبيق على EC2 في شبكة خاصة، وطبقة بيانات على RDS معزولة.',
    difficulty: 'intermediate',
    goals: ['فصل الطبقات في شبكات فرعية عامة وخاصة.', 'دور Application Load Balancer في التوزيع.', 'حماية قاعدة البيانات داخل شبكة خاصة.', 'فهم مسار الطلب من المستخدم إلى البيانات.'],
    tags: ['real-architectures', 'saa', 'networking', 'system-design'],
    zones: [
      { id: 'z-vpc', kind: 'vpc', label: 'VPC 10.0.0.0/16', x: -10, y: -10, w: 840, h: 270 },
      { id: 'z-pub', kind: 'public-subnet', label: 'شبكة فرعية عامة', x: 540, y: 40, w: 270, h: 200 },
      { id: 'z-priv', kind: 'private-subnet', label: 'شبكات فرعية خاصة', x: 10, y: 40, w: 510, h: 200 },
    ],
    nodes: [
      { id: 'users', serviceId: 'users', x: 1420, y: 100 },
      { id: 'r53', serviceId: 'route53', x: 1150, y: 100 },
      { id: 'cf', serviceId: 'cloudfront', x: 880, y: 100 },
      { id: 'alb', serviceId: 'elb', x: 565, y: 100 },
      { id: 'app', serviceId: 'ec2', x: 285, y: 100, label: 'خوادم التطبيق', config: { count: 2, autoScaling: true } },
      { id: 'db', serviceId: 'rds', x: 30, y: 100, config: { multiAz: false } },
    ],
    edges: [
      { source: 'users', target: 'r53', label: 'DNS' },
      { source: 'r53', target: 'cf', label: 'Alias' },
      { source: 'cf', target: 'alb', label: 'HTTPS' },
      { source: 'alb', target: 'app', label: 'توزيع الطلبات' },
      { source: 'app', target: 'db', label: 'SQL' },
    ],
  },
  {
    id: 'event-driven',
    name: 'بنية تعتمد على الأحداث',
    description:
      'خدمة الطلبات تنشر حدثاً إلى EventBridge، فيوجّهه إلى طابور SQS، ثم يعالجه مستهلك Lambda ويحفظ النتيجة في DynamoDB. كل جزء مستقل ويتوسع وحده.',
    difficulty: 'intermediate',
    goals: ['فهم الربط الفضفاض بين الخدمات.', 'التوجيه بالقواعد في EventBridge.', 'دور الطابور في امتصاص الذروات وإعادة المحاولة.', 'تصميم معالجة Idempotent.'],
    tags: ['serverless', 'system-design', 'real-architectures'],
    nodes: [
      { id: 'producer', serviceId: 'lambda', x: 1080, y: 120, label: 'خدمة الطلبات' },
      { id: 'bus', serviceId: 'eventbridge', x: 800, y: 120 },
      { id: 'queue', serviceId: 'sqs', x: 520, y: 120, config: { dlq: false } },
      { id: 'consumer', serviceId: 'lambda', x: 240, y: 120, label: 'معالج الشحن' },
      { id: 'db', serviceId: 'dynamodb', x: -40, y: 120 },
    ],
    edges: [
      { source: 'producer', target: 'bus', label: 'OrderCreated' },
      { source: 'bus', target: 'queue', label: 'قاعدة توجيه' },
      { source: 'queue', target: 'consumer', label: 'دفعات رسائل' },
      { source: 'consumer', target: 'db', label: 'حفظ حالة الشحن' },
    ],
  },
  {
    id: 'image-processing',
    name: 'نظام معالجة الصور',
    description:
      'يرفع المستخدم صورة إلى S3، فيُرسل إشعار إلى SQS، وتعالجه Lambda لإنشاء صور مصغّرة تُحفظ في Bucket آخر، وتُسجَّل بياناتها في DynamoDB.',
    difficulty: 'intermediate',
    goals: ['ربط أحداث S3 بالمعالجة.', 'استخدام SQS كمخزن مؤقت بين الرفع والمعالجة.', 'فصل الملفات الأصلية عن المعالَجة.', 'تخزين البيانات الوصفية في DynamoDB.'],
    tags: ['serverless', 'real-architectures'],
    nodes: [
      { id: 'users', serviceId: 'users', x: 1080, y: 120 },
      { id: 'upload', serviceId: 's3', x: 800, y: 120, label: 'الصور الأصلية' },
      { id: 'queue', serviceId: 'sqs', x: 520, y: 120 },
      { id: 'fn', serviceId: 'lambda', x: 240, y: 120, label: 'تصغير الصور', config: { memory: 1024, timeout: 60 } },
      { id: 'thumbs', serviceId: 's3', x: -40, y: 40, label: 'الصور المصغّرة' },
      { id: 'meta', serviceId: 'dynamodb', x: -40, y: 220, label: 'بيانات الصور' },
    ],
    edges: [
      { source: 'users', target: 'upload', label: 'رفع عبر Presigned URL' },
      { source: 'upload', target: 'queue', label: 'إشعار حدث' },
      { source: 'queue', target: 'fn', label: 'رسائل' },
      { source: 'fn', target: 'thumbs', label: 'حفظ المصغّرات' },
      { source: 'fn', target: 'meta', label: 'حفظ البيانات' },
    ],
  },
  {
    id: 'containers',
    name: 'تطبيق باستخدام الحاويات',
    description:
      'تطبيق مُحوّى يعمل على ECS بمحرك Fargate دون خوادم، خلف Application Load Balancer، بصور مخزنة في ECR وسجلات في CloudWatch.',
    difficulty: 'intermediate',
    goals: ['فهم دور ECS و Fargate.', 'سحب الصور من ECR.', 'ربط خدمة الحاويات بموازن الحمل.', 'جمع سجلات الحاويات.'],
    tags: ['devops', 'real-architectures', 'system-design'],
    nodes: [
      { id: 'users', serviceId: 'users', x: 1080, y: 120 },
      { id: 'alb', serviceId: 'elb', x: 800, y: 120 },
      { id: 'ecs', serviceId: 'ecs', x: 520, y: 120, config: { tasks: 2, launchType: 'fargate' } },
      { id: 'fargate', serviceId: 'fargate', x: 240, y: 120 },
      { id: 'ecr', serviceId: 'ecr', x: 520, y: 300 },
      { id: 'cw', serviceId: 'cloudwatch', x: 240, y: 300 },
    ],
    edges: [
      { source: 'users', target: 'alb', label: 'HTTPS' },
      { source: 'alb', target: 'ecs', label: 'Target Group' },
      { source: 'ecs', target: 'fargate', label: 'تشغيل المهام' },
      { source: 'ecr', target: 'ecs', label: 'سحب الصور' },
      { source: 'ecs', target: 'cw', label: 'سجلات الحاويات' },
    ],
  },
  {
    id: 'high-availability',
    name: 'تطبيق عالي التوافر',
    description:
      'تطبيق موزّع على منطقتي توافر: خوادم EC2 في كل منطقة خلف موازن حمل، وقاعدة RDS بإعداد Multi-AZ، وذاكرة مؤقتة ElastiCache، مع CloudFront و Route 53 في الواجهة.',
    difficulty: 'advanced',
    goals: ['إزالة نقاط الفشل الوحيدة.', 'التوزيع على أكثر من منطقة توافر.', 'التحويل التلقائي في RDS Multi-AZ.', 'تخفيف الحمل عن القاعدة بالتخزين المؤقت.'],
    tags: ['saa', 'sap', 'system-design', 'real-architectures'],
    zones: [
      { id: 'z-vpc', kind: 'vpc', label: 'VPC', x: -20, y: -60, w: 860, h: 480 },
      { id: 'z-a', kind: 'az', label: 'منطقة التوافر A', x: 0, y: -20, w: 560, h: 190 },
      { id: 'z-b', kind: 'az', label: 'منطقة التوافر B', x: 0, y: 210, w: 560, h: 190 },
    ],
    nodes: [
      { id: 'users', serviceId: 'users', x: 1420, y: 150 },
      { id: 'r53', serviceId: 'route53', x: 1150, y: 150, config: { healthChecks: true } },
      { id: 'cf', serviceId: 'cloudfront', x: 880, y: 150 },
      { id: 'alb', serviceId: 'elb', x: 590, y: 150, config: { multiAz: true } },
      { id: 'app-a', serviceId: 'ec2', x: 300, y: 30, label: 'خوادم المنطقة A', config: { autoScaling: true, count: 2, multiAz: true } },
      { id: 'app-b', serviceId: 'ec2', x: 300, y: 260, label: 'خوادم المنطقة B', config: { autoScaling: true, count: 2, multiAz: true } },
      { id: 'db', serviceId: 'rds', x: 20, y: 30, label: 'RDS الأساسية', config: { multiAz: true } },
      { id: 'cache', serviceId: 'elasticache', x: 20, y: 260, config: { multiAz: true } },
      { id: 'cw', serviceId: 'cloudwatch', x: 880, y: 330 },
    ],
    edges: [
      { source: 'users', target: 'r53', label: 'DNS' },
      { source: 'r53', target: 'cf', label: 'Alias' },
      { source: 'cf', target: 'alb', label: 'HTTPS' },
      { source: 'alb', target: 'app-a', label: 'AZ-A' },
      { source: 'alb', target: 'app-b', label: 'AZ-B' },
      { source: 'app-a', target: 'db', label: 'كتابة' },
      { source: 'app-b', target: 'db', label: 'كتابة' },
      { source: 'app-a', target: 'cache', label: 'قراءة مؤقتة' },
      { source: 'app-b', target: 'cache', label: 'قراءة مؤقتة' },
      { source: 'app-a', target: 'cw', label: 'مقاييس' },
      { source: 'app-b', target: 'cw', label: 'مقاييس' },
    ],
    notes: [{ id: 'n1', text: 'RDS Multi-AZ تحتفظ بنسخة احتياطية متزامنة في المنطقة B.', x: -20, y: 440 }],
  },
  {
    id: 'data-analytics',
    name: 'بنية تحليل البيانات',
    description:
      'بحيرة بيانات على S3، يكتشفها Glue ويحوّلها ويفهرسها، ثم تُحلَّل عبر Athena للاستعلامات المؤقتة و Redshift للتقارير الثقيلة، وتُعرض في لوحات QuickSight.',
    difficulty: 'advanced',
    goals: ['فهم مفهوم بحيرة البيانات.', 'دور Glue Data Catalog.', 'الفرق بين Athena و Redshift.', 'عرض البيانات للأعمال عبر QuickSight.'],
    tags: ['databases', 'system-design', 'sap'],
    nodes: [
      { id: 'raw', serviceId: 's3', x: 1080, y: 150, label: 'البيانات الخام' },
      { id: 'glue', serviceId: 'glue', x: 800, y: 150 },
      { id: 'athena', serviceId: 'athena', x: 520, y: 40 },
      { id: 'rs', serviceId: 'redshift', x: 520, y: 260 },
      { id: 'qs', serviceId: 'quicksight', x: 240, y: 150 },
    ],
    edges: [
      { source: 'raw', target: 'glue', label: 'Crawler و ETL' },
      { source: 'glue', target: 'athena', label: 'Data Catalog' },
      { source: 'glue', target: 'rs', label: 'تحميل البيانات' },
      { source: 'athena', target: 'qs', label: 'استعلامات' },
      { source: 'rs', target: 'qs', label: 'تقارير' },
    ],
  },
]

// Core templates first, then the larger library (mostly intermediate and advanced)
export const templates: ArchitectureTemplate[] = [...coreTemplates, ...libraryTemplates]

// Cloud Intelligence before/after examples open in the builder by id but are not listed on the templates page.
export const templateById: Record<string, ArchitectureTemplate> = Object.fromEntries([...templates, ...cloudExampleTemplates].map((t) => [t.id, t]))
