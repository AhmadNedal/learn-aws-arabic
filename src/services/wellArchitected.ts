/**
 * مراجعة تعليمية مستوحاة من AWS Well-Architected Framework.
 * كل ركيزة لها ممارسات تُفحص على التصميم الفعلي، والدرجة نسبة الممارسات المحققة من التي تنطبق عليه.
 * ليست مراجعة رسمية من AWS.
 */
import type { ArchitectureChange, ArchitectureGraph, ServiceNode } from '@/types'
import { COMPUTE, DATABASES, fixContext, type FixContext } from './fixEvaluator'
import { singlePointsOfFailure } from './failureSimulator'
import { steadyLoad } from './loadSimulator'
import { nodeDisplayName } from '@/utils/graph'

export type WaPillar = 'operational' | 'security' | 'reliability' | 'performance' | 'cost' | 'sustainability'
export const WA_PILLARS: WaPillar[] = ['operational', 'security', 'reliability', 'performance', 'cost', 'sustainability']

const RELATIONAL = ['rds', 'aurora']
const ENCRYPTABLE = ['rds', 'aurora', 's3', 'sqs', 'efs', 'documentdb', 'redshift', 'sns']
const PUBLIC_ENTRY = ['cloudfront', 'elb', 'apigateway']
const SERVERLESS = ['lambda', 'fargate', 'dynamodb', 's3', 'sqs', 'sns', 'eventbridge', 'stepfunctions', 'apigateway']

interface Ctx extends FixContext {
  users: number
  loadTest: () => ReturnType<typeof steadyLoad> | null
  spof: () => string[]
}

interface Check {
  id: string
  pillar: WaPillar
  weight: 1 | 2 | 3
  title: string
  why: string
  fix: string
  applies: (c: Ctx) => boolean
  /** يعيد الخدمات التي لا تحقق الممارسة (فارغة = متحققة) */
  failing: (c: Ctx) => ServiceNode[] | boolean
  changes?: (c: Ctx, failing: ServiceNode[]) => ArchitectureChange[]
}

const set = (n: ServiceNode, key: string, value: string | number | boolean): ArchitectureChange => ({ type: 'updateConfig', nodeId: n.id, key, value })
const addLinked = (serviceId: string, tempId: string, from: ServiceNode[], dir: 'out' | 'in', label?: string): ArchitectureChange[] => [
  { type: 'addNode', tempId, serviceId, nearNodeId: from[0]?.id },
  ...from.map((n) => (dir === 'out' ? { type: 'addEdge' as const, source: n.id, target: tempId, label } : { type: 'addEdge' as const, source: tempId, target: n.id, label })),
]
const where = (c: Ctx, ids: string[], bad: (n: ServiceNode) => boolean) => c.of(...ids).filter(bad)

const CHECKS: Check[] = [
  /* ----------------------------- التميّز التشغيلي ----------------------------- */
  {
    id: 'ops-monitoring',
    pillar: 'operational',
    weight: 3,
    title: 'مراقبة الخدمات بمقاييس وتنبيهات',
    why: 'بدون مقاييس وسجلات وتنبيهات بتعرف بالمشكلة من المستخدمين بدل ما تعرفها قبلهم.',
    fix: 'أضف CloudWatch واربطه بخدمات الحوسبة، واعمل تنبيهات (Alarms) على الأخطاء وزمن الاستجابة.',
    applies: (c) => c.has(...COMPUTE),
    failing: (c) => !(c.has('cloudwatch') && c.linked('cloudwatch', COMPUTE)),
    changes: (c) => addLinked('cloudwatch', 'cw', c.of(...COMPUTE), 'out', 'سجلات ومقاييس'),
  },
  {
    id: 'ops-audit',
    pillar: 'operational',
    weight: 2,
    title: 'سجل لكل تغيير في الحساب',
    why: 'لما يصير خطأ أو حادثة، لازم تعرف مين غيّر شو ومتى.',
    fix: 'فعّل AWS CloudTrail لتسجيل كل استدعاءات AWS في الحساب.',
    applies: (c) => c.services.length >= 3,
    failing: (c) => !c.has('cloudtrail'),
    changes: (c) => [{ type: 'addNode', tempId: 'trail', serviceId: 'cloudtrail', nearNodeId: c.services[0]?.id }],
  },
  {
    id: 'ops-tracing',
    pillar: 'operational',
    weight: 1,
    title: 'تتبع الطلب عبر الخدمات',
    why: 'لما الطلب يمر بعدة خدمات، التتبع (Tracing) بيوريك وين ضاع الوقت أو وين صار الخطأ.',
    fix: 'فعّل AWS X-Ray لخدمات الحوسبة.',
    applies: (c) => c.of(...COMPUTE).length >= 2,
    failing: (c) => !c.has('xray'),
    changes: (c) => addLinked('xray', 'xray', c.of(...COMPUTE), 'out', 'تتبع'),
  },
  {
    id: 'ops-dlq',
    pillar: 'operational',
    weight: 2,
    title: 'مكان للرسائل اللي فشلت معالجتها',
    why: 'الرسالة اللي تفشل كل مرة لازم تنحفظ لتفحصها وتعيدها، مش تختفي.',
    fix: 'فعّل طابور الرسائل الفاشلة (DLQ) على طوابير SQS.',
    applies: (c) => c.has('sqs'),
    failing: (c) => where(c, ['sqs'], (n) => c.cfg(n, 'dlq') !== true),
    changes: (_c, bad) => bad.map((n) => set(n, 'dlq', true)),
  },

  /* ----------------------------------- الأمان ---------------------------------- */
  {
    id: 'sec-db-private',
    pillar: 'security',
    weight: 3,
    title: 'قواعد البيانات خاصة',
    why: 'قاعدة البيانات اللي بتوصلها من الإنترنت هدف مباشر لمحاولات الاختراق.',
    fix: 'أوقف «قابلة للوصول من الإنترنت» واحذف أي اتصال مباشر من المستخدمين للقاعدة.',
    applies: (c) => c.has(...DATABASES),
    failing: (c) => [...where(c, RELATIONAL, (n) => c.cfg(n, 'publiclyAccessible') === true), ...(c.publicDirect(...DATABASES) ? c.of(...DATABASES) : [])],
    changes: (c) => where(c, RELATIONAL, (n) => c.cfg(n, 'publiclyAccessible') === true).map((n) => set(n, 'publiclyAccessible', false)),
  },
  {
    id: 'sec-encryption',
    pillar: 'security',
    weight: 3,
    title: 'تشفير البيانات المخزنة',
    why: 'التشفير بيحمي البيانات والنسخ الاحتياطية لو تسربت أو انسرقت.',
    fix: 'فعّل التشفير (عبر KMS) على قواعد البيانات والتخزين والطوابير.',
    applies: (c) => c.has(...ENCRYPTABLE),
    failing: (c) => where(c, ENCRYPTABLE, (n) => c.cfg(n, 'encryption') === false),
    changes: (_c, bad) => bad.map((n) => set(n, 'encryption', true)),
  },
  {
    id: 'sec-transit',
    pillar: 'security',
    weight: 3,
    title: 'تشفير البيانات أثناء النقل (HTTPS)',
    why: 'بدون HTTPS كلمات المرور والبيانات بتنتقل نصاً مقروءاً.',
    fix: 'فعّل HTTPS على CloudFront ومستمع HTTPS على Load Balancer بشهادة من ACM.',
    applies: (c) => c.has('cloudfront', 'elb'),
    failing: (c) => where(c, ['cloudfront', 'elb'], (n) => c.cfg(n, 'https') === false),
    changes: (_c, bad) => bad.map((n) => set(n, 'https', true)),
  },
  {
    id: 'sec-s3-public',
    pillar: 'security',
    weight: 3,
    title: 'حظر الوصول العام لـ S3',
    why: 'الـ Bucket المفتوح من أشهر أسباب تسرب البيانات.',
    fix: 'فعّل «حظر الوصول العام»، وقدّم الملفات للزوار عبر CloudFront مع Origin Access Control.',
    applies: (c) => c.has('s3'),
    failing: (c) => where(c, ['s3'], (n) => c.cfg(n, 'blockPublicAccess') === false),
    changes: (_c, bad) => bad.map((n) => set(n, 'blockPublicAccess', true)),
  },
  {
    id: 'sec-waf',
    pillar: 'security',
    weight: 2,
    title: 'جدار حماية أمام نقاط الدخول العامة',
    why: 'WAF بيصد الهجمات الشائعة مثل SQL Injection ومحاولات تخمين كلمات المرور قبل ما توصل للتطبيق.',
    fix: 'اربط AWS WAF بـ CloudFront أو Load Balancer أو API Gateway.',
    applies: (c) => c.has(...PUBLIC_ENTRY) && c.has('users', 'internet'),
    failing: (c) => !(c.has('waf') && c.linked('waf', PUBLIC_ENTRY)),
    changes: (c) => {
      const entry = c.of('cloudfront')[0] ?? c.of('elb', 'apigateway')[0]
      return entry ? addLinked('waf', 'waf', [entry], 'out', 'حماية') : []
    },
  },
  {
    id: 'sec-secrets',
    pillar: 'security',
    weight: 2,
    title: 'كلمات المرور في مخزن أسرار',
    why: 'كلمة مرور القاعدة المكتوبة بملف أو بالكود بتنتشر مع كل نسخة منه.',
    fix: 'خزّن بيانات الدخول في AWS Secrets Manager، والتطبيق يقرأها وقت التشغيل.',
    applies: (c) => c.has(...RELATIONAL, 'documentdb') && c.has(...COMPUTE),
    failing: (c) => !(c.has('secretsmanager') && c.linked('secretsmanager', COMPUTE)),
    changes: (c) =>
      addLinked(
        'secretsmanager',
        'secrets',
        c.of(...COMPUTE).filter((n) => c.reaches([n.data.serviceId], [...RELATIONAL, 'documentdb'])),
        'out',
        'قراءة الأسرار',
      ),
  },
  {
    id: 'sec-threat-detection',
    pillar: 'security',
    weight: 1,
    title: 'اكتشاف النشاط المشبوه تلقائياً',
    why: 'GuardDuty بيحلل السجلات وبينبهك على أي نشاط غريب بالحساب.',
    fix: 'فعّل Amazon GuardDuty.',
    applies: (c) => c.services.length >= 4,
    failing: (c) => !c.has('guardduty', 'securityhub'),
    changes: (c) => [{ type: 'addNode', tempId: 'gd', serviceId: 'guardduty', nearNodeId: c.services[0]?.id }],
  },
  {
    id: 'sec-private-compute',
    pillar: 'security',
    weight: 2,
    title: 'الخوادم لا تستقبل الإنترنت مباشرة',
    why: 'الخادم المكشوف للإنترنت نقطة هجوم إضافية، والأفضل يستقبل الطلبات من موازن الحمل فقط.',
    fix: 'ضع Load Balancer أمام الخوادم وأوقف العنوان العام عنها.',
    applies: (c) => c.has('ec2'),
    failing: (c) => [...where(c, ['ec2'], (n) => c.cfg(n, 'publicIp') === true), ...(c.publicDirect('ec2') ? c.of('ec2') : [])],
    changes: (c) => where(c, ['ec2'], (n) => c.cfg(n, 'publicIp') === true).map((n) => set(n, 'publicIp', false)),
  },
  {
    id: 'sec-api-auth',
    pillar: 'security',
    weight: 3,
    title: 'مصادقة على الواجهات البرمجية',
    why: 'الواجهة بدون مصادقة بيقدر أي حدا يستدعيها.',
    fix: 'اختر طريقة مصادقة في API Gateway مثل Cognito أو IAM.',
    applies: (c) => c.has('apigateway'),
    failing: (c) => where(c, ['apigateway'], (n) => c.cfg(n, 'auth') === 'none'),
    changes: (_c, bad) => bad.map((n) => set(n, 'auth', 'cognito')),
  },

  /* --------------------------------- الاعتمادية -------------------------------- */
  {
    id: 'rel-spof',
    pillar: 'reliability',
    weight: 3,
    title: 'لا توجد نقطة فشل وحيدة',
    why: 'لو تعطل أي جزء من هذه الأجزاء لحاله، الموقع كله بيوقف.',
    fix: 'وزّع هذه الخدمات على أكثر من منطقة توافر (Multi-AZ) أو استخدم أكثر من نسخة منها. جرّب «لو تعطّل…؟» لتشوف الأثر.',
    applies: (c) => c.services.length >= 2,
    failing: (c) =>
      c
        .spof()
        .map((id) => c.services.find((n) => n.id === id)!)
        .filter(Boolean),
    changes: (c, bad) =>
      bad.flatMap((n) => {
        const sid = n.data.serviceId
        if (sid === 'ec2') return [set(n, 'multiAz', true), set(n, 'count', Math.max(2, Number(c.cfg(n, 'count') ?? 1)))]
        if (['rds', 'aurora', 'elb', 'elasticache'].includes(sid)) return [set(n, 'multiAz', true)]
        if (sid === 'ecs' || sid === 'eks') return [set(n, 'multiAz', true)]
        return []
      }),
  },
  {
    id: 'rel-backups',
    pillar: 'reliability',
    weight: 2,
    title: 'نسخ احتياطية تقدر ترجع لها',
    why: 'الحذف بالغلط أو تلف البيانات بيصير، والنسخ الاحتياطي هو طريق الرجوع.',
    fix: 'خلي مدة الاحتفاظ بالنسخ الاحتياطية في RDS أسبوعاً على الأقل، وفعّل Point-in-Time Recovery في DynamoDB.',
    applies: (c) => c.has('rds', 'dynamodb', 'aurora'),
    failing: (c) => [...where(c, ['rds', 'aurora'], (n) => Number(c.cfg(n, 'backupRetention') ?? 7) < 7), ...where(c, ['dynamodb'], (n) => c.cfg(n, 'pitr') !== true)],
    changes: (_c, bad) => bad.map((n) => (n.data.serviceId === 'dynamodb' ? set(n, 'pitr', true) : set(n, 'backupRetention', 7))),
  },
  {
    id: 'rel-decouple',
    pillar: 'reliability',
    weight: 2,
    title: 'فصل الأجزاء بطوابير أو أحداث',
    why: 'لما خدمة بتستدعي خدمة ثانية مباشرة، فشل الثانية أو بطؤها بيوقع الأولى معها.',
    fix: 'ضع SQS أو EventBridge بين الخدمات اللي ما بتحتاج رداً فورياً.',
    applies: (c) => c.has(...COMPUTE),
    failing: (c) => c.edge(COMPUTE, COMPUTE) || c.edge('s3', 'lambda'),
  },
  {
    id: 'rel-throttling',
    pillar: 'reliability',
    weight: 1,
    title: 'حماية الخلفية من الطلبات الزائدة',
    why: 'تحديد معدل الطلبات بيمنع موجة مفاجئة أو هجوم من إغراق الخدمات.',
    fix: 'فعّل Throttling في API Gateway.',
    applies: (c) => c.has('apigateway'),
    failing: (c) => where(c, ['apigateway'], (n) => c.cfg(n, 'throttling') === false),
    changes: (_c, bad) => bad.map((n) => set(n, 'throttling', true)),
  },

  /* -------------------------------- كفاءة الأداء ------------------------------- */
  {
    id: 'perf-scaling',
    pillar: 'performance',
    weight: 3,
    title: 'الحوسبة تتوسع مع الحمل',
    why: 'العدد الثابت من الخوادم إما بيختنق وقت الذروة أو بيضيع فلوس باقي الوقت.',
    fix: 'فعّل Auto Scaling، أو استخدم خدمات تتوسع لحالها مثل Lambda و Fargate.',
    applies: (c) => c.has('ec2', 'ecs', 'beanstalk', 'lightsail'),
    failing: (c) => where(c, ['ec2', 'ecs', 'beanstalk', 'lightsail'], (n) => (n.data.serviceId === 'beanstalk' ? c.cfg(n, 'envType') === 'single' : n.data.serviceId === 'lightsail' || c.cfg(n, 'autoScaling') !== true)),
    changes: (_c, bad) => bad.flatMap((n) => (n.data.serviceId === 'ec2' || n.data.serviceId === 'ecs' ? [set(n, 'autoScaling', true)] : n.data.serviceId === 'beanstalk' ? [set(n, 'envType', 'lb')] : [])),
  },
  {
    id: 'perf-cdn',
    pillar: 'performance',
    weight: 2,
    title: 'المحتوى قريب من المستخدمين',
    why: 'CloudFront بيخدم الملفات والصفحات من أقرب موقع للمستخدم، فبتنزل سرعة الاستجابة وبيخف الحمل عن الخوادم.',
    fix: 'ضع CloudFront أمام S3 أو أمام موازن الحمل.',
    applies: (c) => c.has('users', 'internet') && c.has('s3', 'elb'),
    failing: (c) => !c.has('cloudfront'),
  },
  {
    id: 'perf-cache',
    pillar: 'performance',
    weight: 2,
    title: 'تخفيف القراءات المتكررة عن قاعدة البيانات',
    why: 'أغلب الطلبات قراءات متكررة لنفس البيانات، والكاش بيرد عليها بأقل من مللي ثانية.',
    fix: 'أضف ElastiCache بين التطبيق وقاعدة البيانات، أو نسخ قراءة (Read Replicas).',
    applies: (c) => c.has(...RELATIONAL) && c.has(...COMPUTE),
    failing: (c) => !(c.edge(COMPUTE, 'elasticache') || where(c, ['rds'], (n) => Number(c.cfg(n, 'readReplicas') ?? 0) >= 1).length > 0 || c.has('aurora')),
    changes: (c) =>
      addLinked(
        'elasticache',
        'cache',
        c.of(...COMPUTE).filter((n) => c.reaches([n.data.serviceId], RELATIONAL)),
        'out',
        'قراءات متكررة',
      ),
  },
  {
    id: 'perf-load',
    pillar: 'performance',
    weight: 3,
    title: 'يتحمل عدد المستخدمين المستهدف',
    why: 'محاكاة الضغط بحمل ثابت بتوريك إذا التصميم بيخدم العدد المستهدف بدون رفض طلبات.',
    fix: 'افتح «ضغط الزيارات» على نفس العدد وطبّق اقتراحات عنق الزجاجة.',
    applies: (c) => Boolean(c.loadTest()),
    failing: (c) => (c.loadTest()!.success < 0.99 ? c.services.filter((n) => n.id === c.loadTest()!.bottleneck) : []),
  },

  /* ------------------------------- تحسين التكلفة ------------------------------- */
  {
    id: 'cost-rightsize',
    pillar: 'cost',
    weight: 3,
    title: 'حجم الموارد مناسب للحمل',
    why: 'خادم أو قاعدة مستخدم منها أقل من 15% بالذروة يعني إنك بتدفع على طاقة ما بتحتاجها.',
    fix: 'صغّر نوع الخادم أو فئة القاعدة أو عدد النسخ، واعتمد على Auto Scaling للذروات.',
    applies: (c) => Boolean(c.loadTest()) && c.has('ec2', 'rds', 'aurora'),
    failing: (c) => {
      const r = c.loadTest()!.result
      return c.of('ec2', 'rds', 'aurora').filter((n) => {
        const pk = r.peak.get(n.id)
        return pk !== undefined && pk.util < 0.15 && pk.util > 0
      })
    },
  },
  {
    id: 'cost-pricing',
    pillar: 'cost',
    weight: 2,
    title: 'نموذج تسعير مناسب للخوادم الدائمة',
    why: 'الخوادم اللي شغالة طول السنة أرخص بكثير بـ Savings Plans من On-Demand.',
    fix: 'استخدم Savings Plans للحد الأدنى الدائم من الخوادم، و Spot للأعمال اللي بتتحمل الانقطاع.',
    applies: (c) => where(c, ['ec2'], (n) => Number(c.cfg(n, 'count') ?? 1) >= 2).length > 0,
    failing: (c) => where(c, ['ec2'], (n) => Number(c.cfg(n, 'count') ?? 1) >= 2 && (c.cfg(n, 'pricing') ?? 'on-demand') === 'on-demand'),
    changes: (_c, bad) => bad.map((n) => set(n, 'pricing', 'savings')),
  },
  {
    id: 'cost-storage',
    pillar: 'cost',
    weight: 1,
    title: 'فئة التخزين حسب عمر البيانات',
    why: 'الملفات القديمة اللي نادراً حدا بيفتحها أرخص بكثير بفئات التخزين الأبطأ.',
    fix: 'فعّل قواعد Lifecycle أو Intelligent-Tiering في S3.',
    applies: (c) => c.has('s3'),
    failing: (c) => where(c, ['s3'], (n) => c.cfg(n, 'lifecycle') !== true && c.cfg(n, 'storageClass') !== 'intelligent'),
    changes: (_c, bad) => bad.map((n) => set(n, 'lifecycle', true)),
  },

  /* ---------------------------------- الاستدامة --------------------------------- */
  {
    id: 'sus-demand',
    pillar: 'sustainability',
    weight: 3,
    title: 'الموارد تشتغل حسب الطلب',
    why: 'كل خادم شغال بدون حمل بيستهلك طاقة. الخدمات اللي بتتوسع وبتنكمش مع الطلب بتقلل الهدر.',
    fix: 'استخدم Auto Scaling أو خدمات Serverless بتشتغل بس لما في طلبات.',
    applies: (c) => c.has(...COMPUTE),
    failing: (c) => where(c, COMPUTE, (n) => !SERVERLESS.includes(n.data.serviceId) && n.data.serviceId !== 'eks' && c.cfg(n, 'autoScaling') !== true),
  },
  {
    id: 'sus-graviton',
    pillar: 'sustainability',
    weight: 1,
    title: 'معالجات أكفأ في الطاقة (Graviton)',
    why: 'معالجات AWS Graviton بتعطي أداء أعلى لكل واط مقارنة بالمعالجات التقليدية المشابهة.',
    fix: 'اختر فئات Graviton لقواعد البيانات (مثل db.t4g و db.r6g).',
    applies: (c) => c.has('rds'),
    failing: (c) => where(c, ['rds'], (n) => !/g\./.test(String(c.cfg(n, 'instanceClass') ?? 'db.t4g.medium'))),
  },
  {
    id: 'sus-data',
    pillar: 'sustainability',
    weight: 2,
    title: 'عدم الاحتفاظ ببيانات ما إلها لزوم',
    why: 'كل بيانات مخزنة بتستهلك موارد. نقل القديم لفئات أبرد أو حذفه بيقلل الأثر.',
    fix: 'فعّل قواعد Lifecycle في S3 لنقل الملفات القديمة أو حذفها.',
    applies: (c) => c.has('s3'),
    failing: (c) => where(c, ['s3'], (n) => c.cfg(n, 'lifecycle') !== true && c.cfg(n, 'storageClass') !== 'intelligent'),
    changes: (_c, bad) => bad.map((n) => set(n, 'lifecycle', true)),
  },
  {
    id: 'sus-idle',
    pillar: 'sustainability',
    weight: 2,
    title: 'لا موارد شبه خاملة',
    why: 'الموارد المستخدمة بنسبة قليلة جداً بتستهلك طاقة بدون فائدة.',
    fix: 'صغّر الموارد قليلة الاستخدام أو اجمعها.',
    applies: (c) => Boolean(c.loadTest()) && c.has('ec2', 'rds', 'aurora'),
    failing: (c) => {
      const r = c.loadTest()!.result
      return c.of('ec2', 'rds', 'aurora').filter((n) => {
        const pk = r.peak.get(n.id)
        return pk !== undefined && pk.util < 0.1 && pk.util > 0
      })
    },
  },
]

export interface WaCheckResult {
  id: string
  pillar: WaPillar
  weight: number
  title: string
  why: string
  fix: string
  passed: boolean
  nodes: { id: string; name: string }[]
  changes: ArchitectureChange[]
}

export interface WaPillarResult {
  pillar: WaPillar
  score: number | null
  checks: WaCheckResult[]
  top: WaCheckResult | null
}

export interface WaReview {
  overall: number
  pillars: WaPillarResult[]
  users: number
  empty: boolean
}

export function reviewWellArchitected(graph: ArchitectureGraph, users = 10_000): WaReview {
  const base = fixContext(graph)
  let loadMemo: ReturnType<typeof steadyLoad> | null | undefined
  let spofMemo: string[] | undefined
  const c: Ctx = {
    ...base,
    users,
    loadTest: () => {
      if (loadMemo === undefined) {
        const r = steadyLoad(graph, users)
        loadMemo = r.result.empty ? null : r
      }
      return loadMemo
    },
    spof: () => (spofMemo ??= singlePointsOfFailure(graph)),
  }
  const results: WaCheckResult[] = []
  for (const ch of CHECKS) {
    let applies = false
    try {
      applies = ch.applies(c)
    } catch {
      applies = false
    }
    if (!applies) continue
    const f = ch.failing(c)
    const nodes = typeof f === 'boolean' ? [] : f
    const passed = typeof f === 'boolean' ? !f : f.length === 0
    let changes: ArchitectureChange[] = []
    if (!passed && ch.changes) {
      try {
        changes = ch.changes(c, nodes)
      } catch {
        changes = []
      }
    }
    const unique = [...new Map(nodes.map((n) => [n.id, n])).values()]
    results.push({ id: ch.id, pillar: ch.pillar, weight: ch.weight, title: ch.title, why: ch.why, fix: ch.fix, passed, nodes: unique.map((n) => ({ id: n.id, name: nodeDisplayName(n) })), changes })
  }
  const pillars = WA_PILLARS.map((p): WaPillarResult => {
    const checks = results.filter((r) => r.pillar === p)
    const total = checks.reduce((s, r) => s + r.weight, 0)
    const got = checks.filter((r) => r.passed).reduce((s, r) => s + r.weight, 0)
    const failing = checks.filter((r) => !r.passed).sort((a, b) => b.weight - a.weight || b.changes.length - a.changes.length)
    return { pillar: p, score: total ? Math.round((100 * got) / total) : null, checks, top: failing[0] ?? null }
  })
  const scored = pillars.filter((p) => p.score !== null)
  return { overall: scored.length ? Math.round(scored.reduce((s, p) => s + p.score!, 0) / scored.length) : 0, pillars, users, empty: base.services.length === 0 }
}
