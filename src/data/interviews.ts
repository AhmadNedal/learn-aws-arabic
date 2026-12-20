import type { Difficulty } from '@/types'
import { COMPUTE, DATABASES, type FixContext } from '@/services/fixEvaluator'

/**
 * تمارين مقابلات System Design: أسئلة شائعة في المقابلات التقنية، بمتطلبات وحجم استخدام واضحين.
 * التقييم الآلي يفحص التصميم نفسه، والمقابِل الذكي (إن كان مفعّلاً) يعطي رأياً كمقابِل حقيقي.
 */

export type RubricArea = 'requirements' | 'scale' | 'reliability' | 'data' | 'security' | 'cost'

export interface RubricItem {
  id: string
  area: RubricArea
  weight: 1 | 2 | 3
  title: string
  /** شرح يظهر بعد التسليم: لماذا يهتم المقابِل بهذه النقطة */
  why: string
  passed: (c: FixContext) => boolean
}

export interface InterviewQuestion {
  id: string
  title: string
  prompt: string
  difficulty: Difficulty
  minutes: number
  /** عدد المستخدمين النشطين بنفس اللحظة في الذروة، ويُستخدم في محاكاة الضغط */
  peakUsers: number
  functional: string[]
  nonFunctional: string[]
  /** أسئلة توضيحية يسألها المرشح الذكي قبل التصميم، مع جواب المقابِل */
  clarifications: { q: string; a: string }[]
  /** أسئلة متابعة يسألها المقابِل عادة بعد رؤية التصميم */
  followUps: string[]
  /** أفكار مفتاحية في الحل النموذجي، تظهر بعد التسليم */
  keyIdeas: string[]
  rubric: RubricItem[]
}

const SERVERLESS_OR_SCALING = (c: FixContext) => {
  const list = c.of(...COMPUTE)
  return list.length > 0 && list.every((n) => ['lambda', 'fargate', 'eks'].includes(n.data.serviceId) || c.cfg(n, 'autoScaling') === true)
}
const loadOk = (users: number) => (c: FixContext) => c.load(users) >= 0.99
const multiAzData = (c: FixContext) => {
  const rel = c.of('rds', 'aurora')
  return rel.every((n) => c.cfg(n, 'multiAz') === true || n.data.serviceId === 'aurora') && c.has(...DATABASES)
}
const monitored = (c: FixContext) => c.has('cloudwatch') && c.touches('cloudwatch')
const authed = (c: FixContext) => c.has('cognito') || c.of('apigateway').some((n) => c.cfg(n, 'auth') !== 'none')

export const interviews: InterviewQuestion[] = [
  {
    id: 'photo-sharing',
    title: 'صمّم تطبيق مشاركة صور مثل إنستغرام',
    prompt: 'المستخدمون يرفعون صوراً، ويتابعون بعضهم، ويشوفون صفحة رئيسية (Feed) فيها آخر صور من يتابعونهم. صمّم النظام على AWS.',
    difficulty: 'advanced',
    minutes: 45,
    peakUsers: 100_000,
    functional: ['رفع صورة مع وصف', 'متابعة مستخدمين آخرين', 'صفحة رئيسية بآخر صور المتابَعين', 'الإعجاب والتعليق'],
    nonFunctional: ['100,000 مستخدم نشط بنفس اللحظة وقت الذروة', 'القراءة أكثر بكثير من الكتابة (نحو 100 مشاهدة لكل رفع)', 'الصور تفتح بسرعة في كل الدول العربية', 'ما في صورة بتضيع بعد ما ينجح رفعها'],
    clarifications: [
      { q: 'كم حجم الصورة الواحدة تقريباً؟', a: 'بمتوسط 2MB، وبنحتاج نسخ مصغّرة بأحجام مختلفة.' },
      { q: 'هل الفيد لازم يكون لحظي؟', a: 'تأخير ثوانٍ مقبول. المهم يفتح بسرعة.' },
      { q: 'هل في فيديو؟', a: 'لا، صور فقط بهذه المرحلة.' },
    ],
    followUps: [
      'كيف بتولّد الفيد لمستخدم بيتابع 5,000 حساب؟ وشو بتعمل مع حساب مشهور عنده ملايين المتابعين؟',
      'شو بيصير لو فشل توليد الصور المصغّرة؟',
      'كيف بتمنع رفع صور كبيرة جداً أو ضارة؟',
      'كيف بتوزع البيانات لو كبرت قاعدة البيانات كثير؟',
    ],
    keyIdeas: [
      'الرفع مباشرة إلى S3 بروابط مؤقتة (Presigned URLs) بدل تمرير الملفات عبر الخوادم.',
      'CloudFront لتوزيع الصور قرب المستخدمين، فأغلب القراءات ما بتوصل للخلفية.',
      'معالجة غير متزامنة للصور المصغّرة عبر حدث S3 ثم SQS ثم Lambda، مع DLQ.',
      'قاعدة NoSQL مثل DynamoDB للبيانات الوصفية والمتابعات، وكاش للفيد الجاهز.',
      'Auto Scaling أو Serverless للحوسبة حتى تتحمل الذروة.',
    ],
    rubric: [
      { id: 'cdn', area: 'scale', weight: 3, title: 'الصور تُخدم عبر CDN', why: 'أغلب الحمل قراءة صور، و CloudFront بيرد عليها من الحافة.', passed: (c) => c.edge('cloudfront', 's3') },
      { id: 'storage', area: 'data', weight: 2, title: 'الصور مخزنة في S3', why: 'تخزين الملفات الكبيرة في قاعدة البيانات مكلف وبطيء.', passed: (c) => c.has('s3') && c.reaches(COMPUTE, 's3') },
      {
        id: 'async',
        area: 'reliability',
        weight: 3,
        title: 'معالجة الصور غير متزامنة عبر طابور',
        why: 'المستخدم ما لازم يستنى توليد النسخ المصغّرة، وفشلها ما لازم يضيّع الصورة.',
        passed: (c) => c.reaches('s3', 'sqs') || c.reaches('s3', 'eventbridge'),
      },
      { id: 'dlq', area: 'reliability', weight: 1, title: 'طابور للرسائل الفاشلة', why: 'الصور اللي فشلت معالجتها لازم تنحفظ لتنعاد.', passed: (c) => c.of('sqs').some((n) => c.cfg(n, 'dlq') === true) },
      { id: 'metadata', area: 'data', weight: 2, title: 'قاعدة بيانات للبيانات الوصفية والمتابعات', why: 'لازم مكان للمستخدمين والمتابعات والإعجابات.', passed: (c) => c.reaches(COMPUTE, DATABASES) },
      {
        id: 'feed-cache',
        area: 'scale',
        weight: 2,
        title: 'كاش للفيد أو القراءات المتكررة',
        why: 'توليد الفيد من الصفر لكل طلب مكلف جداً على هذا الحجم.',
        passed: (c) => c.edge(COMPUTE, 'elasticache') || c.of('dynamodb').some((n) => c.cfg(n, 'dax') === true),
      },
      { id: 'scaling', area: 'scale', weight: 2, title: 'الحوسبة تتوسع تلقائياً', why: 'الذروة أعلى بكثير من المتوسط.', passed: SERVERLESS_OR_SCALING },
      { id: 'auth', area: 'security', weight: 2, title: 'تسجيل دخول المستخدمين', why: 'كل الأفعال مرتبطة بمستخدم مسجّل.', passed: authed },
      { id: 'peak', area: 'requirements', weight: 3, title: 'يتحمل 100,000 مستخدم بالذروة', why: 'هذا المتطلب غير الوظيفي الأساسي بالسؤال.', passed: loadOk(100_000) },
      { id: 'monitoring', area: 'reliability', weight: 1, title: 'مراقبة وتنبيهات', why: 'نظام بهذا الحجم لازم تعرف مشاكله قبل المستخدمين.', passed: monitored },
    ],
  },
  {
    id: 'url-shortener',
    title: 'صمّم خدمة لاختصار الروابط مثل bit.ly',
    prompt: 'المستخدم يعطي رابطاً طويلاً ويحصل على رابط قصير. أي حدا يفتح الرابط القصير ينتقل للرابط الأصلي. صمّم الخدمة على AWS.',
    difficulty: 'beginner',
    minutes: 30,
    peakUsers: 50_000,
    functional: ['إنشاء رابط قصير لرابط طويل', 'التحويل من الرابط القصير للأصلي', 'إحصائيات بسيطة لعدد النقرات'],
    nonFunctional: ['50,000 مستخدم نشط بنفس اللحظة', 'التحويل أسرع ما يمكن (أقل من 100ms)', 'نسبة القراءة للكتابة نحو 100 إلى 1', 'الروابط ما بتنتهي إلا بطلب صاحبها'],
    clarifications: [
      { q: 'كم رابط جديد باليوم؟', a: 'نحو مليون رابط جديد باليوم.' },
      { q: 'هل الإحصائيات لازم تكون لحظية؟', a: 'لا، تأخير دقائق مقبول.' },
    ],
    followUps: ['كيف بتولّد مفتاحاً قصيراً فريداً بدون تصادم؟', 'شو بيصير لو رابط واحد صار مشهور جداً فجأة؟', 'كيف بتحسب النقرات بدون ما تبطّئ التحويل؟'],
    keyIdeas: [
      'تخزين مفتاح-قيمة بسيط مثل DynamoDB يناسب البحث بالمفتاح القصير.',
      'كاش (ElastiCache أو DAX) أو CloudFront للروابط الأكثر طلباً.',
      'تسجيل النقرات بشكل غير متزامن (Kinesis أو SQS) بدل الكتابة مع كل تحويل.',
      'Serverless (API Gateway و Lambda) يناسب الحمل المتغير.',
    ],
    rubric: [
      {
        id: 'kv',
        area: 'data',
        weight: 3,
        title: 'تخزين مناسب للبحث بالمفتاح',
        why: 'كل تحويل هو بحث بمفتاح واحد، وقاعدة مفتاح-قيمة بتعمله بسرعة ثابتة.',
        passed: (c) => c.reaches(COMPUTE, ['dynamodb', 'rds', 'aurora']),
      },
      {
        id: 'cache',
        area: 'scale',
        weight: 3,
        title: 'كاش للروابط الأكثر طلباً',
        why: 'القراءة أضعاف الكتابة، والروابط المشهورة بتنطلب آلاف المرات.',
        passed: (c) => c.edge(COMPUTE, 'elasticache') || c.of('dynamodb').some((n) => c.cfg(n, 'dax') === true) || c.has('cloudfront'),
      },
      {
        id: 'async-stats',
        area: 'scale',
        weight: 2,
        title: 'تسجيل النقرات غير متزامن',
        why: 'كتابة الإحصائيات مع كل تحويل بتبطئ أهم عملية بالنظام.',
        passed: (c) => c.reaches(COMPUTE, ['sqs', 'kinesis', 'eventbridge']),
      },
      { id: 'entry', area: 'requirements', weight: 1, title: 'نقطة دخول عامة للطلبات', why: 'الروابط القصيرة بتنفتح من أي متصفح.', passed: (c) => c.has('apigateway', 'elb', 'cloudfront') },
      { id: 'scaling', area: 'scale', weight: 2, title: 'الحوسبة تتوسع تلقائياً', why: 'رابط واحد ممكن يصير مشهور بلحظة.', passed: SERVERLESS_OR_SCALING },
      {
        id: 'throttle',
        area: 'security',
        weight: 1,
        title: 'حماية من إساءة الاستخدام',
        why: 'خدمة عامة لإنشاء الروابط بتنستخدم للسبام إذا ما في حدود.',
        passed: (c) => c.has('waf') || c.of('apigateway').some((n) => c.cfg(n, 'throttling') !== false),
      },
      { id: 'peak', area: 'requirements', weight: 3, title: 'يتحمل 50,000 مستخدم بالذروة', why: 'المتطلب الأساسي بالسؤال.', passed: loadOk(50_000) },
    ],
  },
  {
    id: 'chat-app',
    title: 'صمّم تطبيق محادثة مثل واتساب',
    prompt: 'محادثات فردية وجماعية، الرسائل بتوصل لحظياً للمتصلين، والمستخدم غير المتصل بيوصله إشعار وبيشوف رسائله لما يفتح التطبيق.',
    difficulty: 'advanced',
    minutes: 45,
    peakUsers: 50_000,
    functional: ['إرسال واستقبال رسائل لحظياً', 'محادثات جماعية حتى 200 عضو', 'إشعار للمستخدم غير المتصل', 'إرسال صور ومرفقات'],
    nonFunctional: ['50,000 مستخدم متصل بنفس اللحظة', 'الرسالة توصل خلال أقل من ثانية للمتصلين', 'ما في رسالة بتضيع', 'ترتيب الرسائل محفوظ داخل المحادثة'],
    clarifications: [
      { q: 'هل لازم نحتفظ بالرسائل على الخادم؟', a: 'نعم، لمدة 30 يوماً على الأقل.' },
      { q: 'هل في تشفير طرف لطرف؟', a: 'مش بهذه المرحلة، بس البيانات لازم تكون مشفرة على الخادم.' },
    ],
    followUps: ['كيف بتعرف على أي اتصال WebSocket المستخدم موجود؟', 'كيف بتضمن ترتيب الرسائل بمحادثة جماعية؟', 'شو بيصير لو انقطع اتصال المستخدم بنص رسالة؟'],
    keyIdeas: [
      'API Gateway WebSocket للاتصال اللحظي مع Lambda لمعالجة الرسائل.',
      'DynamoDB لتخزين الرسائل بمفتاح المحادثة وترتيبها بالوقت.',
      'SNS أو خدمة إشعارات للمستخدمين غير المتصلين.',
      'S3 للمرفقات مع روابط مؤقتة.',
    ],
    rubric: [
      {
        id: 'realtime',
        area: 'requirements',
        weight: 3,
        title: 'اتصال لحظي (WebSocket)',
        why: 'السؤال عن الطلب كل ثانية (Polling) مكلف وبطيء على هذا الحجم.',
        passed: (c) => c.of('apigateway').some((n) => c.cfg(n, 'type') === 'websocket') || c.has('elb'),
      },
      { id: 'store', area: 'data', weight: 3, title: 'الرسائل محفوظة في قاعدة بيانات', why: 'الرسائل لازم توصل حتى لو المستلم مش متصل.', passed: (c) => c.reaches(COMPUTE, DATABASES) },
      { id: 'notify', area: 'requirements', weight: 2, title: 'إشعارات للمستخدمين غير المتصلين', why: 'متطلب وظيفي صريح.', passed: (c) => c.has('sns') },
      { id: 'media', area: 'data', weight: 2, title: 'المرفقات في S3', why: 'الصور ما لازم تمر عبر اتصال المحادثة.', passed: (c) => c.has('s3') },
      {
        id: 'encryption',
        area: 'security',
        weight: 2,
        title: 'تشفير البيانات المخزنة',
        why: 'المحادثات بيانات خاصة جداً.',
        passed: (c) => c.of('rds', 'aurora', 's3', 'sqs').every((n) => c.cfg(n, 'encryption') !== false),
      },
      { id: 'auth', area: 'security', weight: 2, title: 'هوية المستخدم', why: 'كل اتصال لازم يكون مرتبط بمستخدم موثّق.', passed: authed },
      { id: 'peak', area: 'requirements', weight: 3, title: 'يتحمل 50,000 مستخدم بالذروة', why: 'المتطلب الأساسي بالسؤال.', passed: loadOk(50_000) },
      { id: 'monitoring', area: 'reliability', weight: 1, title: 'مراقبة وتنبيهات', why: 'تأخر الرسائل لازم يتلاحظ فوراً.', passed: monitored },
    ],
  },
  {
    id: 'ride-hailing',
    title: 'صمّم تطبيق توصيل ركاب مثل كريم',
    prompt: 'الراكب يطلب رحلة، والنظام يلاقي أقرب سائق متاح، والطرفان يشوفوا موقع بعض لحظياً لحد ما تخلص الرحلة.',
    difficulty: 'advanced',
    minutes: 45,
    peakUsers: 50_000,
    functional: ['طلب رحلة', 'مطابقة الراكب مع أقرب سائق', 'تتبع موقع السائق لحظياً', 'الدفع والتقييم بعد الرحلة'],
    nonFunctional: ['50,000 مستخدم نشط بالذروة (ركاب وسائقون)', 'السائقون يرسلون موقعهم كل 4 ثوانٍ', 'المطابقة خلال ثوانٍ', 'الرحلة ما بتضيع لو تعطل جزء من النظام'],
    clarifications: [
      { q: 'كم سائق متصل بنفس اللحظة؟', a: 'نحو 15,000 سائق بالذروة.' },
      { q: 'هل الدفع داخل النظام؟', a: 'نتكامل مع مزود دفع خارجي، بس سجل الدفعات عندنا.' },
    ],
    followUps: ['كيف بتلاقي السائقين القريبين بسرعة من بين آلاف المواقع؟', 'شو بيصير لو قبل سائقان نفس الرحلة بنفس اللحظة؟', 'كيف بتتعامل مع سيل تحديثات المواقع؟'],
    keyIdeas: [
      'تحديثات المواقع عبر Kinesis أو طابور لأنها سيل مستمر عالي الحجم.',
      'تخزين المواقع الحالية في كاش سريع (مثل ElastiCache مع فهارس جغرافية).',
      'فصل خدمة المطابقة عن خدمة الرحلات بأحداث (EventBridge أو SQS).',
      'قاعدة بيانات متينة للرحلات والدفعات.',
    ],
    rubric: [
      { id: 'stream', area: 'scale', weight: 3, title: 'سيل المواقع عبر Kinesis أو طابور', why: 'آلاف التحديثات بالثانية ما لازم تضرب قاعدة البيانات مباشرة.', passed: (c) => c.has('kinesis', 'sqs') },
      { id: 'geo-cache', area: 'scale', weight: 2, title: 'المواقع الحالية في كاش سريع', why: 'البحث عن أقرب سائق لازم يصير بالذاكرة.', passed: (c) => c.has('elasticache') },
      {
        id: 'decoupled',
        area: 'reliability',
        weight: 2,
        title: 'الخدمات مفصولة بأحداث',
        why: 'تعطل الإشعارات أو الدفع ما لازم يوقف طلب الرحلات.',
        passed: (c) => c.has('eventbridge', 'sns', 'sqs') && c.of(...COMPUTE).length >= 2,
      },
      { id: 'trips-db', area: 'data', weight: 2, title: 'قاعدة بيانات متينة للرحلات', why: 'الرحلات والدفعات بيانات ما لازم تضيع.', passed: (c) => c.reaches(COMPUTE, DATABASES) },
      { id: 'ha-data', area: 'reliability', weight: 2, title: 'البيانات موزعة على أكثر من منطقة توافر', why: 'تعطل منطقة واحدة ما لازم يوقف الخدمة.', passed: multiAzData },
      { id: 'scaling', area: 'scale', weight: 2, title: 'الحوسبة تتوسع تلقائياً', why: 'الذروة (المساء والمواسم) أضعاف المعدل.', passed: SERVERLESS_OR_SCALING },
      { id: 'peak', area: 'requirements', weight: 3, title: 'يتحمل 50,000 مستخدم بالذروة', why: 'المتطلب الأساسي بالسؤال.', passed: loadOk(50_000) },
      { id: 'secrets', area: 'security', weight: 1, title: 'أسرار التكامل مع الدفع محمية', why: 'مفاتيح مزود الدفع لازم تكون في Secrets Manager.', passed: (c) => c.has('secretsmanager') },
    ],
  },
  {
    id: 'video-streaming',
    title: 'صمّم منصة بث فيديو مثل شاهد',
    prompt: 'منصة مسلسلات وأفلام: فريق المحتوى يرفع الحلقات، والمشتركون يشاهدونها على الجوال والتلفزيون بجودة تناسب سرعة الإنترنت عندهم.',
    difficulty: 'intermediate',
    minutes: 40,
    peakUsers: 250_000,
    functional: ['رفع الحلقات وتحويلها لعدة جودات', 'تصفح الكتالوج والبحث', 'تشغيل الفيديو ومتابعة المشاهدة من حيث توقف', 'الاشتراكات'],
    nonFunctional: ['250,000 مشاهد بنفس اللحظة وقت عرض حلقة جديدة', 'بدء التشغيل خلال ثانيتين', 'المحتوى محمي للمشتركين فقط', 'تكلفة نقل البيانات تحت السيطرة'],
    clarifications: [
      { q: 'هل في بث مباشر؟', a: 'لا، محتوى مسجّل فقط.' },
      { q: 'وين المشاهدين؟', a: 'أغلبهم بالخليج ومصر والشام.' },
    ],
    followUps: ['كيف بتتعامل مع ملايين الطلبات أول ساعة من نزول الحلقة؟', 'كيف بتمنع مشاركة روابط الفيديو مع غير المشتركين؟', 'وين بتحفظ مكان توقف المشاهد؟'],
    keyIdeas: [
      'الفيديو في S3 ويتوزع عبر CloudFront، وهو أهم قرار بالتصميم.',
      'تحويل الجودات غير متزامن (Step Functions أو طابور مع حوسبة).',
      'روابط موقّعة (Signed URLs) أو Cookies لحماية المحتوى.',
      'DynamoDB لحالة المشاهدة لأنها كتابات كثيرة وصغيرة.',
    ],
    rubric: [
      { id: 'cdn', area: 'scale', weight: 3, title: 'الفيديو يُوزع عبر CloudFront', why: 'بدون CDN مستحيل تخدم 250 ألف مشاهد ولا تتحكم بتكلفة النقل.', passed: (c) => c.edge('cloudfront', 's3') },
      {
        id: 'transcode',
        area: 'requirements',
        weight: 2,
        title: 'تحويل الجودات غير متزامن',
        why: 'التحويل عملية طويلة وما لازم تمر عبر طلب المستخدم.',
        passed: (c) => c.reaches('s3', ['sqs', 'stepfunctions', 'eventbridge', 'lambda']),
      },
      { id: 'catalog', area: 'data', weight: 2, title: 'قاعدة بيانات للكتالوج وحالة المشاهدة', why: 'لازم مكان للحلقات ومكان توقف كل مشاهد.', passed: (c) => c.reaches(COMPUTE, DATABASES) },
      { id: 'auth', area: 'security', weight: 2, title: 'المحتوى للمشتركين فقط', why: 'نموذج العمل كله قائم على الاشتراك.', passed: authed },
      {
        id: 's3-private',
        area: 'security',
        weight: 2,
        title: 'الفيديو الأصلي غير مكشوف',
        why: 'ملفات S3 لازم توصل فقط عبر CloudFront.',
        passed: (c) => c.of('s3').every((n) => c.cfg(n, 'blockPublicAccess') !== false) && !c.publicDirect('s3'),
      },
      {
        id: 'storage-cost',
        area: 'cost',
        weight: 1,
        title: 'تخزين المحتوى القديم أرخص',
        why: 'الحلقات القديمة نادراً بتنطلب.',
        passed: (c) => c.of('s3').some((n) => c.cfg(n, 'lifecycle') === true || c.cfg(n, 'storageClass') === 'intelligent'),
      },
      { id: 'peak', area: 'requirements', weight: 3, title: 'يتحمل 250,000 مشاهد بالذروة', why: 'المتطلب الأساسي بالسؤال.', passed: loadOk(250_000) },
    ],
  },
  {
    id: 'flash-sale',
    title: 'صمّم متجراً يتحمل عروض الساعة مثل نون',
    prompt: 'متجر إلكتروني بيعمل عروضاً محدودة الكمية تبدأ بساعة محددة. لحظة بدء العرض بيدخل عشرات الآلاف بنفس الثانية ليشتروا نفس المنتجات.',
    difficulty: 'intermediate',
    minutes: 40,
    peakUsers: 100_000,
    functional: ['تصفح المنتجات والعروض', 'سلة وشراء', 'الكمية المحدودة ما بتنباع أكثر من مرة', 'تأكيد الطلب للمستخدم'],
    nonFunctional: ['100,000 مستخدم بنفس اللحظة عند بدء العرض', 'ما في بيع لأكثر من الكمية المتوفرة', 'الموقع ما بيوقع حتى لو تأخرت بعض الطلبات', 'الدفع آمن'],
    clarifications: [
      { q: 'هل المستخدم لازم يعرف النتيجة فوراً؟', a: 'رسالة «طلبك قيد المعالجة» مقبولة، والتأكيد خلال دقيقة.' },
      { q: 'متى بنعرف موعد العرض؟', a: 'قبل يوم على الأقل.' },
    ],
    followUps: ['كيف بتمنع بيع نفس القطعة لشخصين؟', 'ليش الطابور مفيد هون حتى لو بيأخر التأكيد؟', 'كيف بتجهز الخوادم إذا عارف موعد الذروة مسبقاً؟'],
    keyIdeas: [
      'CloudFront وكاش لصفحات المنتجات، لأن الكل بيطلب نفس الصفحات.',
      'طابور SQS لاستقبال الطلبات وتنفيذها بالترتيب بدل ضرب القاعدة كلها بنفس اللحظة.',
      'تحديث شرطي للمخزون (Conditional Write) لمنع البيع الزائد.',
      'Scheduled Scaling قبل موعد العرض.',
    ],
    rubric: [
      { id: 'cdn', area: 'scale', weight: 2, title: 'صفحات المنتجات عبر CloudFront', why: 'الكل بيطلب نفس الصفحات بنفس اللحظة.', passed: (c) => c.has('cloudfront') },
      { id: 'queue', area: 'reliability', weight: 3, title: 'الطلبات تمر عبر طابور', why: 'الطابور بيمتص القفزة بدل ما يوقع قاعدة البيانات.', passed: (c) => c.reaches(COMPUTE, 'sqs') },
      {
        id: 'cache',
        area: 'scale',
        weight: 2,
        title: 'كاش لبيانات المنتجات',
        why: 'القراءات المتكررة ما لازم توصل للقاعدة.',
        passed: (c) => c.edge(COMPUTE, 'elasticache') || c.of('dynamodb').some((n) => c.cfg(n, 'dax') === true),
      },
      { id: 'scaling', area: 'scale', weight: 2, title: 'الحوسبة تتوسع تلقائياً', why: 'لحظة العرض أضعاف الحمل العادي.', passed: SERVERLESS_OR_SCALING },
      { id: 'db-ha', area: 'reliability', weight: 2, title: 'قاعدة الطلبات موزعة على أكثر من منطقة توافر', why: 'خسارة الطلبات وقت العرض خسارة مباشرة.', passed: multiAzData },
      { id: 'waf', area: 'security', weight: 1, title: 'حماية من البوتات', why: 'البوتات بتحاول تشتري كل الكمية بثوانٍ.', passed: (c) => c.has('waf') },
      { id: 'peak', area: 'requirements', weight: 3, title: 'يتحمل 100,000 مستخدم بالذروة', why: 'المتطلب الأساسي بالسؤال.', passed: loadOk(100_000) },
    ],
  },
]

export const interviewById: Record<string, InterviewQuestion> = Object.fromEntries(interviews.map((q) => [q.id, q]))

export const INTERVIEW_PREFIX = 'iv:'
export const interviewKey = (id: string) => `${INTERVIEW_PREFIX}${id}`
export const interviewFromKey = (key: string | null | undefined) => (key?.startsWith(INTERVIEW_PREFIX) ? (interviewById[key.slice(INTERVIEW_PREFIX.length)] ?? null) : null)
