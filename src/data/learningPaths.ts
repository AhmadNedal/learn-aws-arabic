import type { LearningPath, Lesson } from '@/types'
import { serviceById } from './awsServices'
import { dockerPath } from './dockerPath'
import { k8sPath } from './k8sPath'

const svc = (id: string, minutes = 15, title?: string): Lesson => ({
  id: `svc-${id}`,
  title: title ?? serviceById[id]?.name ?? id,
  type: 'service',
  minutes,
  serviceId: id,
})

const concept = (id: string, title: string, summary: string, minutes = 10): Lesson => ({ id, title, type: 'concept', minutes, summary })

const practice = (templateId: string, title: string, minutes = 20): Lesson => ({ id: `tpl-${templateId}`, title, type: 'practice', minutes, templateId })

const challenge = (challengeId: string, title: string, minutes = 25): Lesson => ({ id: `ch-${challengeId}`, title, type: 'challenge', minutes, challengeId })

export const learningPaths: LearningPath[] = [
  {
    id: 'beginner',
    title: 'مسار تعلم AWS للمبتدئين',
    description: 'ابدأ من الصفر: افهم مفاهيم الحوسبة السحابية، ثم تعرّف على الخدمات الأساسية التي تبني عليها كل البنى السحابية، وطبّق ما تعلمته في المصمم.',
    difficulty: 'beginner',
    hours: 6,
    tags: ['fundamentals'],
    services: ['iam', 'ec2', 's3', 'vpc', 'rds', 'lambda', 'cloudwatch'],
    challenges: ['serverless-images'],
    modules: [
      {
        id: 'b-m1',
        title: 'أساسيات الحوسبة السحابية',
        lessons: [
          concept(
            'c-cloud',
            'ما هي الحوسبة السحابية؟',
            'الحوسبة السحابية تعني استئجار موارد الحوسبة (خوادم وتخزين وقواعد بيانات) عبر الإنترنت عند الحاجة، والدفع مقابل ما تستخدمه فقط، بدلاً من شراء العتاد وإدارته. أهم فوائدها: المرونة، وسرعة البدء، والتوسع حسب الطلب، وتحويل التكاليف الثابتة إلى تكاليف متغيرة.',
          ),
          concept(
            'c-regions',
            'المناطق ومناطق التوافر',
            'البنية العالمية لـ AWS مقسمة إلى مناطق (Regions) مثل me-central-1 في الإمارات و me-south-1 في البحرين. كل منطقة تضم عدة مناطق توافر (Availability Zones)، وهي مراكز بيانات منفصلة فيزيائياً ومتصلة بشبكة سريعة. توزيع تطبيقك على أكثر من منطقة توافر هو أساس التوافر العالي.',
          ),
          concept(
            'c-shared',
            'نموذج المسؤولية المشتركة',
            'AWS مسؤولة عن أمان السحابة نفسها: مراكز البيانات والعتاد والشبكة والطبقة الافتراضية. وأنت مسؤول عن الأمان داخل السحابة: بياناتك، وصلاحيات المستخدمين، وإعدادات الشبكة، وتحديث أنظمة التشغيل في الخوادم التي تديرها. كلما استخدمت خدمات مُدارة أكثر، قلّ الجزء الذي تتحمله.',
          ),
        ],
      },
      { id: 'b-m2', title: 'الهوية والحوسبة', lessons: [svc('iam', 20), svc('ec2', 25), svc('lambda', 20)] },
      { id: 'b-m3', title: 'التخزين والشبكات', lessons: [svc('s3', 20), svc('vpc', 25)] },
      { id: 'b-m4', title: 'قواعد البيانات والمراقبة', lessons: [svc('rds', 20), svc('cloudwatch', 15)] },
      {
        id: 'b-m5',
        title: 'التطبيق العملي',
        lessons: [practice('static-website', 'افتح تصميم استضافة موقع ثابت وعدّل عليه'), practice('serverless-api', 'استكشف واجهة API بدون خوادم'), challenge('serverless-images', 'تحدّي: نظام معالجة صور')],
      },
    ],
  },
  {
    id: 'solutions-architect',
    title: 'مسار AWS Solutions Architect',
    description: 'مسار منظم يغطي المحاور الأساسية لشهادة AWS Solutions Architect Associate: الشبكات، والحوسبة، والتخزين، وقواعد البيانات، والأمان، والتوافر العالي، والتعافي من الكوارث، وتحسين التكلفة.',
    difficulty: 'intermediate',
    hours: 18,
    tags: ['saa', 'sap', 'real-architectures', 'system-design'],
    services: ['vpc', 'route53', 'elb', 'ec2', 'lambda', 's3', 'efs', 'rds', 'aurora', 'dynamodb', 'iam', 'kms', 'cloudfront'],
    challenges: ['scalable-ecommerce', 'highly-available', 'secure-three-tier'],
    modules: [
      {
        id: 'sa-m1',
        title: 'أساسيات AWS',
        lessons: [
          concept(
            'c-wa',
            'إطار AWS Well-Architected',
            'إطار عمل من ست ركائز لتقييم البنى السحابية: التميز التشغيلي، والأمان، والاعتمادية، وكفاءة الأداء، وتحسين التكلفة، والاستدامة. يساعدك على طرح الأسئلة الصحيحة قبل البناء، وهو أساس كثير من أسئلة الشهادة.',
            15,
          ),
          concept(
            'c-scaling',
            'التوسع الأفقي والعمودي',
            'التوسع العمودي يعني تكبير الخادم نفسه (معالج وذاكرة أكبر)، وله حد أقصى ويتطلب غالباً توقفاً. التوسع الأفقي يعني إضافة خوادم أخرى خلف موازن حمل، وهو الأنسب للسحابة لأنه يحقق التوافر والمرونة معاً.',
          ),
        ],
      },
      { id: 'sa-m2', title: 'Networking', lessons: [svc('vpc', 30), svc('route53', 20), svc('cloudfront', 20), svc('elb', 20), svc('natgateway', 10)] },
      { id: 'sa-m3', title: 'Compute', lessons: [svc('ec2', 30), svc('lambda', 25), svc('ecs', 20)] },
      { id: 'sa-m4', title: 'Storage', lessons: [svc('s3', 30), svc('ebs', 15), svc('efs', 15), svc('glacier', 10)] },
      { id: 'sa-m5', title: 'Databases', lessons: [svc('rds', 25), svc('aurora', 20), svc('dynamodb', 25), svc('elasticache', 15)] },
      { id: 'sa-m6', title: 'Security', lessons: [svc('iam', 30), svc('kms', 15), svc('cognito', 15), svc('waf', 15)] },
      {
        id: 'sa-m7',
        title: 'High Availability',
        lessons: [
          concept(
            'c-spof',
            'إزالة نقاط الفشل الوحيدة',
            'نقطة الفشل الوحيدة هي أي مكوّن يتوقف النظام كله إذا تعطل، مثل خادم واحد أو قاعدة بيانات بدون نسخة احتياطية أو NAT Gateway واحد. الحل هو التكرار في كل طبقة وتوزيعه على أكثر من منطقة توافر.',
          ),
          practice('high-availability', 'حلّل تصميم التطبيق عالي التوافر', 25),
          challenge('highly-available', 'تحدّي: تطبيق عالي التوافر', 30),
        ],
      },
      {
        id: 'sa-m8',
        title: 'Disaster Recovery',
        lessons: [
          concept(
            'c-dr',
            'استراتيجيات التعافي من الكوارث',
            'تُقاس الاستراتيجية بمؤشرين: RPO وهو أقصى كمية بيانات يمكن خسارتها، و RTO وهو أقصى وقت مقبول للتعافي. الاستراتيجيات من الأرخص إلى الأسرع: Backup and Restore، ثم Pilot Light، ثم Warm Standby، ثم Multi-Site Active/Active.',
            15,
          ),
          concept(
            'c-backup',
            'النسخ الاحتياطي عبر المناطق',
            'انسخ اللقطات والنسخ الاحتياطية إلى منطقة أخرى باستخدام AWS Backup أو ميزات النسخ في S3 و RDS، واستخدم Route 53 Failover لتحويل المستخدمين عند الحاجة.',
          ),
        ],
      },
      {
        id: 'sa-m9',
        title: 'Cost Optimization',
        lessons: [
          concept(
            'c-pricing',
            'نماذج التسعير وتحسين التكلفة',
            'اختر الحجم المناسب للموارد (Right-sizing)، واستخدم Savings Plans للأحمال الثابتة، و Spot للمهام القابلة للمقاطعة، وفئات S3 المناسبة مع Lifecycle، وأطفئ بيئات التطوير خارج أوقات العمل. راقب التكلفة عبر Cost Explorer و AWS Budgets.',
            15,
          ),
          challenge('scalable-ecommerce', 'تحدّي: متجر إلكتروني قابل للتوسع'),
        ],
      },
    ],
  },
  {
    id: 'serverless',
    title: 'مسار Serverless Architecture',
    description: 'تعلّم بناء أنظمة كاملة دون إدارة أي خادم: واجهات API، ومعالجة الأحداث، وسير العمل، والمصادقة، مع أنماط التصميم المعتمدة على الأحداث.',
    difficulty: 'intermediate',
    hours: 9,
    tags: ['serverless', 'system-design'],
    services: ['lambda', 'apigateway', 'dynamodb', 'sqs', 'sns', 'eventbridge', 'stepfunctions', 'cognito'],
    challenges: ['serverless-images', 'event-driven-orders'],
    modules: [
      { id: 'sl-m1', title: 'الأساسيات', lessons: [svc('lambda', 25), svc('apigateway', 20), svc('dynamodb', 25)] },
      { id: 'sl-m2', title: 'الرسائل والأحداث', lessons: [svc('sqs', 20), svc('sns', 15), svc('eventbridge', 20)] },
      { id: 'sl-m3', title: 'التنسيق والمصادقة', lessons: [svc('stepfunctions', 20), svc('cognito', 15)] },
      {
        id: 'sl-m4',
        title: 'التطبيق العملي',
        lessons: [practice('serverless-api', 'واجهة API بدون خوادم'), practice('event-driven', 'بنية تعتمد على الأحداث'), challenge('event-driven-orders', 'تحدّي: نظام طلبات يعتمد على الأحداث')],
      },
    ],
  },
  {
    id: 'networking-security',
    title: 'مسار الشبكات والأمان السحابي',
    description: 'ابنِ شبكات آمنة ومعزولة، وتحكّم في الوصول والتشفير، واحمِ تطبيقاتك من الهجمات، واكتشف التهديدات مبكراً.',
    difficulty: 'intermediate',
    hours: 10,
    tags: ['networking', 'security'],
    services: ['vpc', 'natgateway', 'route53', 'cloudfront', 'elb', 'transitgateway', 'iam', 'kms', 'nacl', 'networkfirewall', 'waf', 'shield', 'guardduty'],
    challenges: ['secure-three-tier'],
    modules: [
      { id: 'ns-m1', title: 'الشبكات', lessons: [svc('vpc', 30), svc('natgateway', 10), svc('transitgateway', 15), svc('directconnect', 10)] },
      { id: 'ns-m2', title: 'نقاط الدخول', lessons: [svc('route53', 20), svc('cloudfront', 20), svc('elb', 20)] },
      { id: 'ns-m3', title: 'الهوية والتشفير', lessons: [svc('iam', 30), svc('kms', 15), svc('secretsmanager', 10), svc('acm', 10)] },
      { id: 'ns-m4', title: 'الجدران النارية والحماية والكشف', lessons: [svc('nacl', 15), svc('networkfirewall', 20), svc('firewallmanager', 10), svc('waf', 15), svc('shield', 10), svc('guardduty', 10), svc('securityhub', 10), svc('cloudtrail', 10)] },
      { id: 'ns-m5', title: 'التطبيق العملي', lessons: [practice('three-tier', 'تطبيق ويب بثلاث طبقات'), challenge('secure-three-tier', 'تحدّي: بنية آمنة بثلاث طبقات', 30)] },
    ],
  },
  {
    id: 'databases',
    title: 'مسار قواعد البيانات على AWS',
    description: 'اختر قاعدة البيانات المناسبة لكل حالة: العلائقية، و NoSQL، والتخزين المؤقت، ومستودعات البيانات، وقواعد المستندات والرسوم البيانية.',
    difficulty: 'intermediate',
    hours: 7,
    tags: ['databases'],
    services: ['rds', 'aurora', 'dynamodb', 'elasticache', 'redshift', 'documentdb', 'neptune'],
    challenges: ['scalable-ecommerce'],
    modules: [
      {
        id: 'db-m1',
        title: 'اختيار قاعدة البيانات',
        lessons: [
          concept(
            'c-db-choice',
            'Purpose-built databases',
            'لا توجد قاعدة بيانات واحدة لكل شيء. العلائقية (RDS و Aurora) للمعاملات والعلاقات، و DynamoDB للتوسع الهائل بأنماط وصول معروفة، و ElastiCache للسرعة في الذاكرة، و Redshift للتحليلات، و DocumentDB للمستندات المرنة، و Neptune للعلاقات المعقدة.',
            15,
          ),
        ],
      },
      { id: 'db-m2', title: 'القواعد العلائقية', lessons: [svc('rds', 25), svc('aurora', 20)] },
      { id: 'db-m3', title: 'NoSQL والتخزين المؤقت', lessons: [svc('dynamodb', 25), svc('elasticache', 15), svc('documentdb', 10), svc('neptune', 10)] },
      { id: 'db-m4', title: 'التحليلات', lessons: [svc('redshift', 15), svc('athena', 10), practice('data-analytics', 'بنية تحليل البيانات')] },
    ],
  },
  {
    id: 'devops',
    title: 'مسار DevOps و CI/CD على AWS',
    description: 'أتمت بناء التطبيقات واختبارها ونشرها، وعرّف البنية التحتية ككود، وشغّل الحاويات بشكل احترافي.',
    difficulty: 'advanced',
    hours: 8,
    tags: ['devops'],
    services: ['codepipeline', 'codebuild', 'codedeploy', 'ecr', 'cloudformation', 'cdk', 'ecs', 'fargate'],
    challenges: [],
    modules: [
      { id: 'do-m1', title: 'البنية التحتية ككود', lessons: [svc('cloudformation', 20), svc('cdk', 20)] },
      { id: 'do-m2', title: 'خطوط CI/CD', lessons: [svc('codepipeline', 15), svc('codebuild', 15), svc('codedeploy', 15)] },
      { id: 'do-m3', title: 'الحاويات', lessons: [svc('ecr', 10), svc('ecs', 25), svc('fargate', 15), svc('eks', 20)] },
      { id: 'do-m4', title: 'التطبيق العملي', lessons: [practice('containers', 'تطبيق باستخدام الحاويات')] },
    ],
  },
  dockerPath,
  k8sPath,
]

export const pathById: Record<string, LearningPath> = Object.fromEntries(learningPaths.map((p) => [p.id, p]))

export function pathLessons(path: LearningPath): Lesson[] {
  return path.modules.flatMap((m) => m.lessons)
}

/** معرّف الدرس داخل المسار (الدرس نفسه قد يتكرر في أكثر من مسار) */
export const lessonKey = (pathId: string, lessonId: string) => `${pathId}:${lessonId}`
