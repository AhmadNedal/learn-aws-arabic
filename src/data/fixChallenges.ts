import type { FixChallenge, FixContext } from '@/services/fixEvaluator'
import { COMPUTE, DATABASES } from '@/services/fixEvaluator'
import { ec2Capacity } from '@/services/loadSimulator'

/**
 * تحديات «صلّح التصميم»: تصاميم فيها مشاكل مقصودة. المستخدم يكتشفها ويصلحها،
 * وكل مشكلة تُفحص بشرط على التصميم نفسه وليس بخطوات محددة، فأي حل صحيح يُقبل.
 * الإحداثيات لاتجاه RTL: المستخدم يميناً والبيانات يساراً.
 */

const RELATIONAL = ['rds', 'aurora']
const every = (c: FixContext, ids: string[], f: (n: ReturnType<FixContext['of']>[number]) => boolean) => {
  const list = c.of(...ids)
  return list.length > 0 && list.every(f)
}
/** الحوسبة تتحمل تعطل خادم واحد أو منطقة توافر */
const redundantCompute = (c: FixContext) => {
  const ec2 = c.of('ec2')
  if (ec2.length) return ec2.every((n) => c.cfg(n, 'multiAz') === true && (Number(c.cfg(n, 'count') ?? 1) >= 2 || c.cfg(n, 'autoScaling') === true))
  return c.has('lambda', 'ecs', 'eks', 'fargate')
}
const scalingCompute = (c: FixContext) => {
  const list = c.of(...COMPUTE)
  return list.length > 0 && list.every((n) => ['lambda', 'eks'].includes(n.data.serviceId) || (n.data.serviceId === 'beanstalk' && c.cfg(n, 'envType') !== 'single') || c.cfg(n, 'autoScaling') === true)
}

export const fixChallenges: FixChallenge[] = [
  {
    id: 'leaky-store',
    title: 'متجر إلكتروني مكشوف',
    scenario: 'متجر صغير لبيع الإكسسوارات بنته شركة ناشئة على عجل. وصلهم بريد من باحث أمني يقول إنه شاف بيانات العملاء وصور المنتجات بدون ما يسجل دخول. افتح التصميم وصلّح الثغرات قبل ما يلاحظها غيره.',
    difficulty: 'beginner',
    minutes: 15,
    tags: ['security', 'fundamentals'],
    design: {
      nodes: [
        { id: 'users', serviceId: 'users', x: 1100, y: 190 },
        { id: 'ec2', serviceId: 'ec2', x: 800, y: 50, label: 'خادم المتجر', config: { count: 1, publicIp: true, instanceType: 't3.medium' } },
        { id: 'rds', serviceId: 'rds', x: 480, y: 190, label: 'قاعدة الطلبات', config: { publiclyAccessible: true, encryption: false } },
        { id: 's3', serviceId: 's3', x: 800, y: 360, label: 'صور المنتجات', config: { blockPublicAccess: false, websiteHosting: true } },
      ],
      edges: [
        { source: 'users', target: 'ec2', label: 'HTTP' },
        { source: 'ec2', target: 'rds', label: 'SQL' },
        { source: 'users', target: 's3', label: 'تحميل الصور مباشرة' },
        { source: 'users', target: 'rds', label: 'اتصال الإدارة من البيت' },
      ],
      notes: [{ id: 'n1', text: 'المطوّر بيفتح قاعدة البيانات من بيته عشان يعدّل الطلبات بسرعة.', x: 440, y: 360 }],
    },
    problems: [
      {
        id: 'db-public',
        pillar: 'security',
        title: 'قاعدة البيانات مكشوفة للإنترنت',
        hint: 'مين بيقدر يوصل لقاعدة الطلبات غير خادم المتجر؟ شوف الأسهم الداخلة عليها وإعداداتها.',
        explanation: 'قاعدة البيانات لازم تكون خاصة: يوصلها التطبيق فقط. أوقف «قابلة للوصول من الإنترنت» واحذف الاتصال المباشر من المستخدمين. للإدارة استخدم Session Manager أو VPN بدل فتح القاعدة للعالم.',
        services: ['rds', 'aurora'],
        fixed: (c) => every(c, RELATIONAL, (n) => c.cfg(n, 'publiclyAccessible') !== true) && !c.publicDirect(...DATABASES),
      },
      {
        id: 'db-encryption',
        pillar: 'security',
        title: 'بيانات العملاء غير مشفرة',
        hint: 'لو حدا سرق نسخة من قرص قاعدة البيانات، شو بيقدر يقرأ؟',
        explanation: 'فعّل تشفير التخزين في RDS (عبر KMS). التشفير لا يغيّر أداء التطبيق تقريباً، ويحمي البيانات والنسخ الاحتياطية لو تسربت.',
        services: ['rds', 'aurora'],
        fixed: (c) => every(c, RELATIONAL, (n) => c.cfg(n, 'encryption') !== false),
      },
      {
        id: 's3-public',
        pillar: 'security',
        title: 'الصور في Bucket مفتوح للعامة',
        hint: 'الصور لازم توصل للزوار، بس مش مباشرة من الـ Bucket. في خدمة بتوزع الملفات وبتحمي المصدر.',
        explanation: 'فعّل «حظر الوصول العام» على الـ Bucket، وضع CloudFront أمامه مع Origin Access Control. الزوار يحمّلون الصور من CloudFront بسرعة أعلى، والـ Bucket نفسه يبقى مغلقاً.',
        services: ['s3'],
        fixed: (c) => every(c, ['s3'], (n) => c.cfg(n, 'blockPublicAccess') !== false) && !c.publicDirect('s3') && c.edge('cloudfront', 's3'),
      },
      {
        id: 'server-exposed',
        pillar: 'security',
        title: 'الخادم يستقبل الإنترنت مباشرة',
        hint: 'الخادم عنده IP عام والمستخدمين بيوصلوله رأساً. شو الخدمة اللي بتقعد بالنص؟',
        explanation: 'ضع Application Load Balancer أمام الخادم وأوقف العنوان العام عنه. الموازن وحده يستقبل الإنترنت، والخادم يبقى في شبكة خاصة، وهيك بتقدر تضيف خوادم لاحقاً بدون ما تغيّر شيء عند المستخدمين.',
        services: ['ec2'],
        fixed: (c) => !c.publicDirect(...COMPUTE) && c.edge('elb', COMPUTE) && c.of('ec2').every((n) => c.cfg(n, 'publicIp') !== true),
      },
    ],
    keep: [
      { label: 'المستخدمون يصلون إلى المتجر', test: (c) => c.has('users') && c.reaches('users', COMPUTE) },
      { label: 'المتجر يحفظ الطلبات في قاعدة بيانات', test: (c) => c.reaches(COMPUTE, DATABASES) },
      { label: 'صور المنتجات ما زالت في S3', test: (c) => c.has('s3') },
    ],
  },
  {
    id: 'fragile-booking',
    title: 'نظام حجوزات يسقط مع أول عطل',
    scenario: 'عيادة أسنان عندها نظام حجوزات أونلاين. الشهر الماضي تعطلت منطقة توافر واحدة عند AWS لساعتين، والنظام وقف كامل والمرضى ما قدروا يحجزوا. المطلوب: النظام يضل شغال لو تعطّل أي جزء واحد.',
    difficulty: 'intermediate',
    minutes: 20,
    tags: ['real-architectures', 'saa'],
    design: {
      nodes: [
        { id: 'users', serviceId: 'users', x: 1380, y: 160 },
        { id: 'r53', serviceId: 'route53', x: 1100, y: 160 },
        { id: 'elb', serviceId: 'elb', x: 820, y: 160, config: { multiAz: false } },
        { id: 'ec2', serviceId: 'ec2', x: 540, y: 160, label: 'خادم الحجوزات', config: { count: 1, autoScaling: false, multiAz: false } },
        { id: 'rds', serviceId: 'rds', x: 240, y: 70, label: 'قاعدة الحجوزات', config: { multiAz: false } },
        { id: 'cache', serviceId: 'elasticache', x: 240, y: 260, label: 'جلسات المستخدمين', config: { multiAz: false } },
      ],
      edges: [
        { source: 'users', target: 'r53', label: 'DNS' },
        { source: 'r53', target: 'elb', label: 'Alias' },
        { source: 'elb', target: 'ec2', label: 'HTTPS' },
        { source: 'ec2', target: 'rds', label: 'SQL' },
        { source: 'ec2', target: 'cache', label: 'الجلسات' },
      ],
    },
    problems: [
      {
        id: 'elb-single-az',
        pillar: 'reliability',
        title: 'الموازن في منطقة توافر واحدة',
        hint: 'جرّب أداة «لو تعطّل…؟» وعطّل منطقة توافر. شو أول شي بيوقف؟',
        explanation: 'Load Balancer لازم يكون على منطقتي توافر على الأقل، وهيك لو تعطلت وحدة بيضل يستقبل الطلبات من الثانية.',
        services: ['elb'],
        fixed: (c) => every(c, ['elb'], (n) => c.cfg(n, 'multiAz') !== false),
      },
      {
        id: 'single-server',
        pillar: 'reliability',
        title: 'خادم واحد يحمل النظام كله',
        hint: 'شو بصير لو انطفى خادم الحجوزات لأي سبب؟',
        explanation: 'استخدم خادمين على الأقل موزعين على منطقتي توافر، ويفضل مع Auto Scaling ليستبدل أي خادم يتعطل تلقائياً.',
        services: ['ec2'],
        fixed: redundantCompute,
      },
      {
        id: 'db-single-az',
        pillar: 'reliability',
        title: 'قاعدة البيانات بدون نسخة احتياطية جاهزة',
        hint: 'قاعدة البيانات موجودة بمنطقة توافر وحدة. في إعداد بيعمل نسخة متزامنة بمنطقة ثانية.',
        explanation: 'فعّل Multi-AZ في RDS: نسخة احتياطية متزامنة في منطقة توافر أخرى، والتبديل لها تلقائي خلال دقيقة أو دقيقتين تقريباً عند العطل.',
        services: ['rds', 'aurora'],
        fixed: (c) => every(c, RELATIONAL, (n) => c.cfg(n, 'multiAz') === true) || (!c.has(...RELATIONAL) && c.has('dynamodb')),
      },
      {
        id: 'cache-single-az',
        pillar: 'reliability',
        title: 'جلسات المستخدمين تضيع مع العطل',
        hint: 'لو تعطلت عقدة التخزين المؤقت، كل المستخدمين بيطلعوا من حساباتهم.',
        explanation: 'فعّل Multi-AZ مع التبديل التلقائي في ElastiCache، أو استخدم ElastiCache Serverless اللي بيوزع البيانات تلقائياً.',
        services: ['elasticache'],
        fixed: (c) => every(c, ['elasticache'], (n) => c.cfg(n, 'multiAz') === true || c.cfg(n, 'serverless') === true),
      },
      {
        id: 'no-monitoring',
        pillar: 'operations',
        title: 'لا أحد يعرف أن النظام توقف',
        hint: 'العيادة عرفت بالعطل من اتصالات المرضى. كيف بتعرف قبلهم؟',
        explanation: 'أضف CloudWatch واربطه بالخدمات: مقاييس وتنبيهات (Alarms) ترسل لك إشعاراً لحظة ارتفاع الأخطاء أو توقف خادم، قبل ما يلاحظ المرضى.',
        services: [],
        fixed: (c) => c.has('cloudwatch') && c.touches('cloudwatch'),
      },
    ],
    keep: [
      { label: 'المستخدمون يصلون إلى نظام الحجوزات', test: (c) => c.reaches('users', COMPUTE) },
      { label: 'الحجوزات تُحفظ في قاعدة بيانات', test: (c) => c.reaches(COMPUTE, DATABASES) },
      { label: 'جلسات المستخدمين ما زالت في ElastiCache', test: (c) => c.has('elasticache') },
    ],
  },
  {
    id: 'lost-uploads',
    title: 'صور ضايعة في نظام Serverless',
    scenario: 'تطبيق لطباعة الصور: المستخدم يرفع الصورة، ودالة Lambda تجهزها للطباعة. وقت العروض بتضيع صور كثير بدون أثر، وكمان اكتشفوا إن أي حدا بيعرف الرابط بيقدر يرفع على حسابهم. صلّح النظام.',
    difficulty: 'intermediate',
    minutes: 20,
    tags: ['serverless', 'security'],
    design: {
      nodes: [
        { id: 'users', serviceId: 'users', x: 1380, y: 160 },
        { id: 'api', serviceId: 'apigateway', x: 1100, y: 160, config: { auth: 'none', throttling: false } },
        { id: 'upload', serviceId: 'lambda', x: 820, y: 160, label: 'استقبال الرفع' },
        { id: 's3', serviceId: 's3', x: 540, y: 160, label: 'الصور الأصلية' },
        { id: 'process', serviceId: 'lambda', x: 240, y: 160, label: 'تجهيز الطباعة' },
        { id: 'ddb', serviceId: 'dynamodb', x: 240, y: 350, label: 'الطلبات', config: { pitr: false } },
      ],
      edges: [
        { source: 'users', target: 'api', label: 'HTTPS' },
        { source: 'api', target: 'upload', label: 'استدعاء' },
        { source: 'upload', target: 's3', label: 'حفظ الملف' },
        { source: 's3', target: 'process', label: 'حدث رفع مباشر' },
        { source: 'process', target: 'ddb', label: 'حالة الطلب' },
      ],
      notes: [{ id: 'n1', text: 'لما تفشل دالة التجهيز ما بنعرف أي صورة ضاعت.', x: 500, y: 330 }],
    },
    problems: [
      {
        id: 'no-auth',
        pillar: 'security',
        title: 'الواجهة بدون مصادقة',
        hint: 'مين مسموح له يستدعي API Gateway هسا؟',
        explanation: 'اختر طريقة مصادقة في API Gateway، مثل Cognito أو JWT، حتى يرفع المستخدمون المسجلون فقط.',
        services: ['apigateway'],
        fixed: (c) => every(c, ['apigateway'], (n) => c.cfg(n, 'auth') !== 'none'),
      },
      {
        id: 'no-throttling',
        pillar: 'reliability',
        title: 'لا حدود لعدد الطلبات',
        hint: 'لو حدا أرسل مليون طلب بدقيقة، شو بيصير بالدوال والفاتورة؟',
        explanation: 'فعّل Throttling في API Gateway ليرفض الطلبات الزائدة بلطف (429) بدل ما تغرق الخلفية وتزيد الفاتورة.',
        services: ['apigateway'],
        fixed: (c) => every(c, ['apigateway'], (n) => c.cfg(n, 'throttling') !== false),
      },
      {
        id: 'no-buffer',
        pillar: 'reliability',
        title: 'لا يوجد طابور بين الرفع والمعالجة',
        hint: 'شو بصير بحدث الرفع لو دالة التجهيز كانت مشغولة أو فشلت؟ وين بيستنى؟',
        explanation: 'اجعل S3 يرسل حدث الرفع إلى SQS، والدالة تسحب الرسائل منه. الطابور يحفظ كل حدث لحد ما يتعالج، ولو فشلت المعالجة الرسالة بترجع للطابور وتنعاد.',
        services: ['s3', 'lambda'],
        fixed: (c) => c.reaches('s3', 'sqs') && c.edge('sqs', 'lambda') && !c.edge('s3', 'lambda'),
      },
      {
        id: 'no-dlq',
        pillar: 'operations',
        title: 'الرسائل الفاشلة تختفي بدون أثر',
        hint: 'لو فشلت صورة كل مرة (ملف تالف مثلاً)، وين بتروح بالآخر؟',
        explanation: 'فعّل طابور الرسائل الفاشلة (DLQ): بعد عدد محاولات محدد تنتقل الرسالة إليه، فتقدر تشوف الصور اللي فشلت وتعيد معالجتها.',
        services: ['sqs'],
        fixed: (c) => every(c, ['sqs'], (n) => c.cfg(n, 'dlq') === true),
      },
      {
        id: 'no-backup',
        pillar: 'reliability',
        title: 'جدول الطلبات بدون نسخ احتياطي',
        hint: 'لو انحذفت بيانات الطلبات بالغلط، كيف بترجعها؟',
        explanation: 'فعّل Point-in-Time Recovery في DynamoDB لتستعيد الجدول لأي لحظة خلال آخر 35 يوماً.',
        services: ['dynamodb'],
        fixed: (c) => every(c, ['dynamodb'], (n) => c.cfg(n, 'pitr') === true),
      },
    ],
    keep: [
      { label: 'المستخدمون يرفعون الصور عبر API Gateway', test: (c) => c.edge('users', 'apigateway') && c.has('s3') },
      { label: 'دالة تعالج الصور بعد رفعها', test: (c) => c.reaches('s3', 'lambda') },
      { label: 'حالة الطلبات محفوظة في DynamoDB', test: (c) => c.has('dynamodb') },
    ],
  },
  {
    id: 'bloated-bill',
    title: 'فاتورة منفوخة لموقع صغير',
    scenario: 'موقع أخبار محلي أقصى عدد زوار بنفس اللحظة حوالي 2,000. الفاتورة الشهرية صارت أعلى من راتب المحرر. صمّموه وقت كان في ميزانية مفتوحة. خفّض التكلفة، بشرط إن الموقع يضل يتحمل الذروة.',
    difficulty: 'intermediate',
    minutes: 20,
    tags: ['real-architectures', 'saa'],
    design: {
      nodes: [
        { id: 'users', serviceId: 'users', x: 1380, y: 160 },
        { id: 'elb', serviceId: 'elb', x: 1100, y: 160 },
        { id: 'ec2', serviceId: 'ec2', x: 820, y: 160, label: 'خوادم الموقع', config: { count: 12, instanceType: 'r6i.2xlarge', autoScaling: false, multiAz: true, pricing: 'on-demand' } },
        { id: 'rds', serviceId: 'rds', x: 520, y: 70, label: 'قاعدة الأخبار', config: { instanceClass: 'db.r6g.2xlarge', readReplicas: 5, multiAz: true } },
        { id: 's3', serviceId: 's3', x: 520, y: 270, label: 'الصور والأرشيف', config: { storageClass: 'standard', lifecycle: false } },
      ],
      edges: [
        { source: 'users', target: 'elb', label: 'HTTPS' },
        { source: 'elb', target: 'ec2', label: 'توزيع الطلبات' },
        { source: 'ec2', target: 'rds', label: 'SQL' },
        { source: 'ec2', target: 's3', label: 'يخدم الصور للزوار' },
      ],
      notes: [{ id: 'n1', text: 'أرشيف الصور من 2015، ونادراً حدا بيفتحه.', x: 220, y: 300 }],
    },
    problems: [
      {
        id: 'oversized-fleet',
        pillar: 'cost',
        title: '12 خادماً ضخماً شغالة طول الوقت',
        hint: 'افتح «ضغط الزيارات» على 2,000 مستخدم وشوف كم بالمية من طاقة الخوادم مستخدمة.',
        explanation: 'الموقع يحتاج جزءاً صغيراً من هذه الطاقة. استخدم خوادم أصغر وعدداً أقل، وفعّل Auto Scaling ليضيف خوادم وقت الأخبار العاجلة فقط ويزيلها بعدها.',
        services: ['ec2'],
        fixed: (c) => {
          const ec2 = c.of('ec2')
          if (!ec2.length) return c.has(...COMPUTE)
          const capacity = ec2.reduce((s, n) => s + Number(c.cfg(n, 'count') ?? 1) * ec2Capacity(c.cfg(n, 'instanceType')), 0)
          return capacity <= 2_400 && ec2.every((n) => c.cfg(n, 'autoScaling') === true)
        },
      },
      {
        id: 'oversized-db',
        pillar: 'cost',
        title: 'قاعدة بيانات أكبر بكثير من الحاجة',
        hint: 'كم نسخة قراءة بيحتاج موقع ذروته 2,000 زائر؟ وهل بيحتاج أكبر فئة خوادم؟',
        explanation: 'نسخة أساسية بفئة متوسطة مع Multi-AZ كافية لهذا الحمل. كل نسخة قراءة إضافية قاعدة كاملة تدفع ثمنها كل ساعة.',
        services: ['rds'],
        fixed: (c) => every(c, ['rds'], (n) => Number(c.cfg(n, 'readReplicas') ?? 0) <= 1 && c.cfg(n, 'instanceClass') !== 'db.r6g.2xlarge') || (!c.has('rds') && c.has('aurora', 'dynamodb')),
      },
      {
        id: 'on-demand',
        pillar: 'cost',
        title: 'خوادم دائمة بسعر On-Demand',
        hint: 'الخوادم الأساسية شغالة 24 ساعة طول السنة. في نموذج تسعير أرخص لهيك استخدام.',
        explanation: 'للاستخدام الثابت طويل المدى، Savings Plans بتوفر نسبة كبيرة مقابل التزام لسنة أو ثلاث. و Spot مناسب للأعمال اللي بتتحمل الانقطاع.',
        services: ['ec2'],
        fixed: (c) => every(c, ['ec2'], (n) => c.cfg(n, 'pricing') !== 'on-demand') || (!c.has('ec2') && c.has(...COMPUTE)),
      },
      {
        id: 'no-lifecycle',
        pillar: 'cost',
        title: 'أرشيف قديم في أغلى فئة تخزين',
        hint: 'اقرأ الملاحظة عن الأرشيف. هل لازم يضل بنفس فئة الصور الجديدة؟',
        explanation: 'أضف قواعد Lifecycle لنقل الملفات القديمة لفئات أرخص (مثل Standard-IA ثم Glacier)، أو استخدم Intelligent-Tiering ليختار الفئة تلقائياً.',
        services: ['s3'],
        fixed: (c) => every(c, ['s3'], (n) => c.cfg(n, 'lifecycle') === true || c.cfg(n, 'storageClass') === 'intelligent'),
      },
      {
        id: 'no-cdn',
        pillar: 'cost',
        title: 'الخوادم تخدم الصور بنفسها',
        hint: 'كل صورة بتمر من الخوادم. في خدمة بتخزن الصور قريب من الزوار.',
        explanation: 'ضع CloudFront أمام S3 للصور. الصور تنخدم من مواقع الحافة، فتخف الطلبات عن الخوادم، ونقل البيانات عبر CloudFront غالباً أرخص من نقلها من الخوادم مباشرة.',
        services: ['s3', 'ec2'],
        fixed: (c) => c.edge('cloudfront', 's3'),
      },
    ],
    keep: [
      { label: 'الموقع ما زال يتحمل 2,000 مستخدم بالذروة', test: (c) => c.load(2_000) >= 0.99 },
      { label: 'الأخبار محفوظة في قاعدة بيانات', test: (c) => c.reaches('users', DATABASES) },
      { label: 'الصور والأرشيف ما زالت في S3', test: (c) => c.has('s3') },
    ],
  },
  {
    id: 'open-bank',
    title: 'بوابة بنك بلا أسوار',
    scenario: 'بنك صغير أطلق بوابة إلكترونية لعملائه، وطلب منك مراجعة أمنية قبل التدقيق الخارجي الأسبوع الجاي. التطبيق شغال وموزع جيداً، لكن الأمان مش بالمستوى المطلوب لبيانات مالية.',
    difficulty: 'advanced',
    minutes: 25,
    tags: ['security', 'saa'],
    design: {
      zones: [
        { id: 'z-vpc', kind: 'vpc', label: 'VPC 10.0.0.0/16', x: 240, y: 30, w: 880, h: 280 },
        { id: 'z-pub', kind: 'public-subnet', label: 'شبكة فرعية عامة', x: 260, y: 70, w: 840, h: 220 },
      ],
      nodes: [
        { id: 'users', serviceId: 'users', x: 1460, y: 150 },
        { id: 'cf', serviceId: 'cloudfront', x: 1180, y: 150, config: { https: false } },
        { id: 'elb', serviceId: 'elb', x: 860, y: 150, config: { https: false } },
        { id: 'ec2', serviceId: 'ec2', x: 580, y: 150, label: 'خوادم البوابة', config: { count: 2, autoScaling: true, multiAz: true } },
        { id: 'rds', serviceId: 'rds', x: 290, y: 150, label: 'حسابات العملاء', config: { encryption: false, multiAz: true } },
      ],
      edges: [
        { source: 'users', target: 'cf', label: 'HTTP' },
        { source: 'cf', target: 'elb', label: 'HTTP' },
        { source: 'elb', target: 'ec2', label: 'HTTP' },
        { source: 'ec2', target: 'rds', label: 'SQL' },
      ],
      notes: [{ id: 'n1', text: 'كلمة مرور قاعدة البيانات مكتوبة في ملف config.json على الخوادم.', x: 560, y: 360 }],
    },
    problems: [
      {
        id: 'no-https',
        pillar: 'security',
        title: 'البيانات تنتقل بدون تشفير',
        hint: 'اقرأ أسماء الأسهم بين المستخدم والخوادم. شو البروتوكول؟',
        explanation: 'فعّل HTTPS في CloudFront ومستمع HTTPS في Load Balancer بشهادة من ACM، حتى تبقى كلمات المرور وأرقام الحسابات مشفرة طول الطريق.',
        services: ['cloudfront', 'elb'],
        fixed: (c) => every(c, ['cloudfront', 'elb'], (n) => c.cfg(n, 'https') !== false),
      },
      {
        id: 'no-waf',
        pillar: 'security',
        title: 'لا جدار حماية لتطبيقات الويب',
        hint: 'شو بيوقف محاولات SQL Injection أو آلاف محاولات تسجيل الدخول قبل ما توصل للخوادم؟',
        explanation: 'اربط AWS WAF بـ CloudFront أو الموازن. قواعده المُدارة تصد الهجمات الشائعة مثل SQL Injection، وقواعد معدل الطلبات توقف محاولات تخمين كلمات المرور.',
        services: ['cloudfront', 'elb'],
        fixed: (c) => c.has('waf') && c.linked('waf', ['cloudfront', 'elb', 'apigateway']),
      },
      {
        id: 'hardcoded-secret',
        pillar: 'security',
        title: 'كلمة مرور القاعدة مكتوبة في ملف',
        hint: 'اقرأ الملاحظة تحت التصميم. وين المكان الصح لكلمات المرور؟',
        explanation: 'خزّن بيانات الدخول في AWS Secrets Manager، والخوادم تقرأها وقت التشغيل بصلاحية IAM. وبتقدر كمان تفعّل التدوير التلقائي لكلمة المرور.',
        services: ['ec2'],
        fixed: (c) => c.has('secretsmanager') && c.linked('secretsmanager', COMPUTE),
      },
      {
        id: 'db-unencrypted',
        pillar: 'security',
        title: 'حسابات العملاء غير مشفرة',
        hint: 'البيانات المالية لازم تكون محمية حتى وهي مخزنة على القرص.',
        explanation: 'فعّل تشفير التخزين في RDS عبر KMS. انتبه: التشفير يُفعَّل عند إنشاء القاعدة، فالقاعدة الموجودة تحتاج نسخة مشفرة (Snapshot) ثم استعادتها.',
        services: ['rds', 'aurora'],
        fixed: (c) => every(c, RELATIONAL, (n) => c.cfg(n, 'encryption') !== false),
      },
      {
        id: 'db-public-subnet',
        pillar: 'security',
        title: 'قاعدة البيانات في شبكة فرعية عامة',
        hint: 'كل شي داخل «شبكة فرعية عامة». هل لازم قاعدة البيانات تكون هناك؟',
        explanation: 'انقل قاعدة البيانات (ويفضل الخوادم كمان) إلى شبكة فرعية خاصة ليس لها طريق مباشر للإنترنت. أضف حاوية «شبكة فرعية خاصة» واسحب القاعدة إليها.',
        services: ['rds', 'aurora'],
        fixed: (c) => every(c, RELATIONAL, (n) => !c.zonesOf(n).includes('public-subnet') && c.zonesOf(n).includes('private-subnet')),
      },
      {
        id: 'no-audit',
        pillar: 'operations',
        title: 'لا يوجد سجل لمن فعل ماذا',
        hint: 'المدقق الخارجي رح يسأل: مين غيّر إعدادات الحساب ومتى؟',
        explanation: 'فعّل CloudTrail لتسجيل كل استدعاءات AWS في الحساب، و GuardDuty لاكتشاف النشاط المشبوه تلقائياً.',
        services: [],
        fixed: (c) => c.has('cloudtrail', 'guardduty'),
      },
    ],
    keep: [
      { label: 'العملاء يصلون إلى البوابة', test: (c) => c.reaches('users', COMPUTE) },
      { label: 'البوابة تقرأ حسابات العملاء من قاعدة البيانات', test: (c) => c.reaches(COMPUTE, DATABASES) },
    ],
  },
  {
    id: 'black-friday',
    title: 'متجر يختنق في الجمعة البيضاء',
    scenario: 'متجر ملابس جاهز للجمعة البيضاء ومتوقع 50,000 مستخدم بنفس اللحظة. السنة الماضية وقع الموقع أول ساعة من العرض وخسروا مبيعات اليوم كله. جهّز التصميم ليتحمل الضغط.',
    difficulty: 'advanced',
    minutes: 25,
    tags: ['system-design', 'saa'],
    design: {
      nodes: [
        { id: 'users', serviceId: 'users', x: 1380, y: 160 },
        { id: 'r53', serviceId: 'route53', x: 1100, y: 160 },
        { id: 'elb', serviceId: 'elb', x: 820, y: 160 },
        { id: 'ec2', serviceId: 'ec2', x: 540, y: 160, label: 'خوادم المتجر', config: { count: 2, instanceType: 't3.medium', autoScaling: false, multiAz: true } },
        { id: 'rds', serviceId: 'rds', x: 240, y: 70, label: 'قاعدة المنتجات', config: { instanceClass: 'db.t4g.medium', multiAz: true } },
        { id: 's3', serviceId: 's3', x: 240, y: 270, label: 'صور المنتجات' },
      ],
      edges: [
        { source: 'users', target: 'r53', label: 'DNS' },
        { source: 'r53', target: 'elb', label: 'Alias' },
        { source: 'elb', target: 'ec2', label: 'HTTPS' },
        { source: 'ec2', target: 'rds', label: 'SQL' },
        { source: 'ec2', target: 's3', label: 'يحمّل الصور' },
      ],
      notes: [{ id: 'n1', text: 'نفس المنتجات بتنعرض لآلاف الزوار بنفس الدقيقة.', x: 200, y: 400 }],
    },
    problems: [
      {
        id: 'no-autoscaling',
        pillar: 'performance',
        title: 'عدد الخوادم ثابت مهما زاد الضغط',
        hint: 'افتح «ضغط الزيارات» وارفع المستخدمين. هل عدد الخوادم بيتغير؟',
        explanation: 'فعّل Auto Scaling بحد أقصى كافٍ للذروة. ولأن العرض موعده معروف، ارفع الحد الأدنى قبله بساعة (Scheduled Scaling) حتى لا تنتظر الخوادم الجديدة وقت الضغط.',
        services: ['ec2'],
        fixed: scalingCompute,
      },
      {
        id: 'db-reads',
        pillar: 'performance',
        title: 'كل زائر يسأل قاعدة البيانات نفس السؤال',
        hint: 'اقرأ الملاحظة. لو آلاف الزوار طلبوا نفس صفحة المنتج، كم مرة لازم نقرأها من القاعدة؟',
        explanation: 'أضف ElastiCache بين الخوادم والقاعدة لتخزين المنتجات المطلوبة كثيراً، أو نسخ قراءة (Read Replicas) لتوزيع الاستعلامات. الكاش يرد خلال أقل من مللي ثانية ويخفف عن القاعدة كثيراً.',
        services: ['rds'],
        fixed: (c) => c.edge(COMPUTE, 'elasticache') || every(c, ['rds'], (n) => Number(c.cfg(n, 'readReplicas') ?? 0) >= 2) || every(c, ['aurora'], (n) => c.cfg(n, 'mode') === 'serverless'),
      },
      {
        id: 'no-cdn',
        pillar: 'performance',
        title: 'الصور تمر من الخوادم في كل طلب',
        hint: 'الصور ما بتتغير. ليش كل زائر بيحمّلها من الخوادم؟',
        explanation: 'ضع CloudFront أمام الموقع وأمام S3. الصور والصفحات المتكررة تنخدم من الحافة، وجزء صغير فقط من الطلبات يصل للخوادم.',
        services: ['s3', 'ec2'],
        fixed: (c) => c.edge('cloudfront', 's3'),
      },
      {
        id: 'peak',
        pillar: 'performance',
        title: 'التصميم لا يتحمل 50,000 مستخدم',
        hint: 'شغّل «ضغط الزيارات» على 50,000 مستخدم بحمل ثابت، وشوف مين عنق الزجاجة. صلّحه وأعد المحاولة.',
        explanation: 'المطلوب أن تنجح 99% من الطلبات على الأقل بحمل 50,000 مستخدم. عادة يحتاج هذا: Auto Scaling بحد أقصى كافٍ أو خوادم أكبر، وتخفيف القراءات عن القاعدة، و CloudFront ليقلل ما يصل للخوادم.',
        services: ['ec2', 'rds'],
        fixed: (c) => c.load(50_000) >= 0.99,
      },
    ],
    keep: [
      { label: 'الزوار يصلون إلى المتجر وقاعدة المنتجات', test: (c) => c.reaches('users', DATABASES) },
      { label: 'صور المنتجات ما زالت في S3', test: (c) => c.has('s3') },
    ],
  },
]

export const fixChallengeById: Record<string, FixChallenge> = Object.fromEntries(fixChallenges.map((c) => [c.id, c]))

/** معرف التحدي كما يُحفظ في التصميم ونتائج التعلم */
export const FIX_PREFIX = 'fix:'
export const fixKey = (id: string) => `${FIX_PREFIX}${id}`
export const fixFromKey = (key: string | null | undefined) => (key?.startsWith(FIX_PREFIX) ? (fixChallengeById[key.slice(FIX_PREFIX.length)] ?? null) : null)
