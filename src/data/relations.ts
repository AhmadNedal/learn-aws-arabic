/**
 * قاعدة معرفة العلاقات بين الخدمات:
 * لكل اتصال (من → إلى) نعطي وصفاً قصيراً يظهر على السهم، وشرحاً عربياً لما يحدث فعلاً، وتنبيهاً إذا كان الاتصال غير آمن.
 */
import { serviceById } from './awsServices'

export interface Relation {
  label: string
  text: string
  warning?: string
  /** true إذا كانت العلاقة معروفة (وليست الوصف العام الاحتياطي) */
  known: boolean
}

type Fn = (a: string, b: string) => string
type Rule = { label: string; text: Fn; warning?: Fn }

/* -------------------------------------------------------------- علاقات محددة */
const SPECIFIC: Record<string, Rule> = {
  'users>route53': { label: 'استعلام DNS', text: (a, b) => `يكتب ${a} اسم الموقع في المتصفح، فيسأل ${b} عن العنوان الذي يوصله إلى التطبيق.` },
  'users>cloudfront': { label: 'HTTPS', text: (a, b) => `يصل ${a} إلى أقرب نقطة من شبكة ${b}، فيحصل على المحتوى بسرعة دون الذهاب إلى الخادم الأصلي في كل مرة.` },
  'users>apigateway': { label: 'طلبات API', text: (a, b) => `يرسل تطبيق ${a} طلباته إلى ${b}، وهي البوابة التي تتحقق من الطلب ثم توجهه للخدمة المناسبة.` },
  'users>elb': { label: 'HTTPS', text: (a, b) => `تصل طلبات ${a} إلى ${b} الذي يوزعها على الخوادم السليمة.` },
  'users>s3': { label: 'رفع/تنزيل ملفات', text: (a, b) => `يرفع ${a} الملفات إلى ${b} أو ينزلها مباشرة، والأفضل عبر روابط مؤقتة (Presigned URLs).` },
  'users>cognito': { label: 'تسجيل الدخول', text: (a, b) => `يسجل ${a} الدخول عبر ${b} ويحصل على رمز (Token) يثبت هويته في كل طلب.` },
  'route53>cloudfront': { label: 'سجل Alias', text: (a, b) => `${a} يحوّل اسم النطاق (مثل example.com) إلى عنوان توزيع ${b}.` },
  'route53>elb': { label: 'سجل Alias', text: (a, b) => `${a} يوجّه اسم النطاق إلى ${b}، ويمكنه تحويل المرور لمكان آخر إذا تعطل.` },
  'route53>apigateway': { label: 'نطاق مخصص', text: (a, b) => `${a} يربط نطاقك (مثل api.example.com) بواجهة ${b}.` },
  'route53>s3': { label: 'سجل Alias', text: (a, b) => `${a} يوجّه النطاق إلى موقع ثابت في ${b}. الأفضل وضع CloudFront بينهما.` },
  'cloudfront>s3': { label: 'OAC', text: (a, b) => `${a} يجلب الملفات من ${b} ويخزنها مؤقتاً قرب المستخدمين. مع Origin Access Control يبقى ${b} خاصاً ولا يقرأ منه إلا ${a}.` },
  'cloudfront>elb': { label: 'Origin', text: (a, b) => `${a} يمرر الطلبات الديناميكية إلى ${b}، ويقدّم الملفات الثابتة من الذاكرة المؤقتة مباشرة.` },
  'cloudfront>apigateway': { label: 'Origin', text: (a, b) => `${a} يقف أمام ${b} لتسريع الطلبات وحمايتها على الحافة.` },
  'elb>ec2': { label: 'توزيع الطلبات', text: (a, b) => `${a} يوزّع الطلبات على خوادم ${b}، ويتوقف عن إرسالها لأي خادم يفشل في فحص السلامة.` },
  'elb>ecs': { label: 'Target Group', text: (a, b) => `${a} يوزّع الطلبات على حاويات ${b}، وعند زيادة عدد الحاويات تُضاف تلقائياً.` },
  'elb>eks': { label: 'Ingress', text: (a, b) => `${a} يستقبل الطلبات ويمررها إلى خدمات Kubernetes في ${b}.` },
  'elb>lambda': { label: 'استدعاء', text: (a, b) => `${a} يحوّل كل طلب HTTP إلى استدعاء لدالة ${b}.` },
  'elb>beanstalk': { label: 'توزيع الطلبات', text: (a, b) => `${a} يوزع الطلبات على خوادم بيئة ${b}.` },
  'apigateway>lambda': { label: 'استدعاء', text: (a, b) => `كل طلب يصل إلى ${a} يشغّل دالة ${b} لتنفيذ المنطق، ثم يعيد ${a} النتيجة للمستخدم.` },
  'apigateway>dynamodb': { label: 'تكامل مباشر', text: (a, b) => `${a} يقرأ ويكتب في ${b} مباشرة بدون كود وسيط، مناسب للعمليات البسيطة.` },
  'apigateway>sqs': { label: 'إرسال رسالة', text: (a, b) => `${a} يضع الطلب في طابور ${b} ويرد فوراً، ثم تتم المعالجة لاحقاً.` },
  'apigateway>stepfunctions': { label: 'بدء سير العمل', text: (a, b) => `${a} يبدأ تنفيذ سير عمل في ${b} لكل طلب.` },
  'apigateway>elb': { label: 'تمرير الطلبات', text: (a, b) => `${a} يمرر الطلبات بعد التحقق منها إلى ${b}.` },
  'cognito>apigateway': { label: 'التحقق من JWT', text: (a, b) => `${b} يتحقق من رمز الدخول الصادر عن ${a} قبل قبول الطلب، فلا يصل للخلفية إلا المستخدمون المسجلون.` },
  'cognito>elb': { label: 'المصادقة', text: (a, b) => `${b} يطلب من المستخدم تسجيل الدخول عبر ${a} قبل تمرير الطلب.` },
  'cognito>lambda': { label: 'Trigger', text: (a, b) => `${a} يستدعي ${b} أثناء التسجيل أو الدخول لتنفيذ منطق مخصص.` },
  's3>lambda': { label: 'حدث رفع ملف', text: (a, b) => `عند رفع ملف جديد إلى ${a} يُطلق حدث يشغّل ${b} لمعالجته تلقائياً.` },
  's3>sqs': { label: 'إشعار حدث', text: (a, b) => `${a} يرسل رسالة إلى ${b} عند رفع كل ملف، فتبقى المهام محفوظة حتى تُعالج.` },
  's3>eventbridge': { label: 'حدث', text: (a, b) => `${a} ينشر أحداث الملفات إلى ${b} ليوجهها حسب القواعد.` },
  's3>glacier': { label: 'Lifecycle', text: (a, b) => `قاعدة دورة حياة تنقل الملفات القديمة من ${a} إلى ${b} تلقائياً لتقليل التكلفة.` },
  's3>glue': { label: 'Crawler', text: (a, b) => `${b} يقرأ البيانات في ${a} ويكتشف بنيتها ويحوّلها.` },
  's3>athena': { label: 'استعلام SQL', text: (a, b) => `${b} يستعلم عن البيانات المخزنة في ${a} مباشرة باستخدام SQL.` },
  'glue>athena': { label: 'Data Catalog', text: (a, b) => `${a} يسجل تعريف الجداول في الكتالوج، فيعرف ${b} كيف يقرأ البيانات.` },
  'glue>redshift': { label: 'تحميل البيانات', text: (a, b) => `${a} ينظف البيانات ويحمّلها إلى ${b} للتحليل الثقيل.` },
  'glue>s3': { label: 'حفظ البيانات المحوّلة', text: (a, b) => `${a} يكتب البيانات بعد تحويلها (مثلاً إلى Parquet) في ${b}.` },
  'athena>quicksight': { label: 'استعلامات', text: (a, b) => `${b} يعرض نتائج استعلامات ${a} في لوحات وتقارير.` },
  'redshift>quicksight': { label: 'تقارير', text: (a, b) => `${b} يقرأ من ${a} لبناء لوحات المعلومات.` },
  'kinesis>lambda': { label: 'دفعات بيانات', text: (a, b) => `${b} يقرأ البيانات المتدفقة من ${a} على دفعات ويعالجها لحظياً.` },
  'kinesis>s3': { label: 'Firehose', text: (a, b) => `البيانات المتدفقة في ${a} تُحفظ في ${b} للتحليل لاحقاً.` },
  'kinesis>redshift': { label: 'تحميل مستمر', text: (a, b) => `البيانات المتدفقة في ${a} تُحمّل إلى ${b} للتحليل.` },
  'sqs>lambda': { label: 'دفعات رسائل', text: (a, b) => `${b} يسحب الرسائل من ${a} على دفعات ويعالجها، وإذا فشل تعود الرسالة للطابور لإعادة المحاولة.` },
  'sqs>ec2': { label: 'سحب الرسائل', text: (a, b) => `خوادم ${b} تسحب المهام من ${a} وتعالجها بالسرعة التي تقدر عليها.` },
  'sqs>ecs': { label: 'سحب الرسائل', text: (a, b) => `حاويات ${b} تسحب المهام من ${a}، ويمكن زيادة عددها حسب طول الطابور.` },
  'sns>sqs': { label: 'Fan-out', text: (a, b) => `كل رسالة تُنشر في ${a} تصل نسخة منها إلى ${b}، فيعالجها كل نظام باستقلالية.` },
  'sns>lambda': { label: 'إشعار', text: (a, b) => `${a} يستدعي ${b} لكل رسالة منشورة.` },
  'sns>users': { label: 'بريد/رسالة', text: (a, b) => `${a} يرسل إشعاراً إلى ${b} عبر البريد أو الرسائل النصية.` },
  'eventbridge>lambda': { label: 'قاعدة توجيه', text: (a, b) => `عندما يطابق حدث قاعدة في ${a} يتم تشغيل ${b}.` },
  'eventbridge>sqs': { label: 'قاعدة توجيه', text: (a, b) => `${a} يضع الأحداث المطابقة في طابور ${b} لتُعالج بأمان.` },
  'eventbridge>stepfunctions': { label: 'بدء سير العمل', text: (a, b) => `حدث معين في ${a} يبدأ سير عمل في ${b}.` },
  'eventbridge>sns': { label: 'قاعدة توجيه', text: (a, b) => `${a} يرسل الأحداث المطابقة إلى ${b} لإشعار المشتركين.` },
  'stepfunctions>lambda': { label: 'خطوة', text: (a, b) => `${a} ينفذ ${b} كخطوة من خطوات سير العمل، ويعيد المحاولة إذا فشلت.` },
  'stepfunctions>dynamodb': { label: 'تحديث الحالة', text: (a, b) => `${a} يكتب حالة سير العمل في ${b} مباشرة.` },
  'ec2>ebs': { label: 'قرص التخزين', text: (a, b) => `${b} هو القرص الدائم المربوط بخادم ${a}، عليه نظام التشغيل والبيانات.` },
  'ec2>efs': { label: 'ملفات مشتركة', text: (a, b) => `خوادم ${a} تقرأ وتكتب في نظام ملفات ${b} المشترك بينها.` },
  'ec2>natgateway': { label: 'خروج للإنترنت', text: (a, b) => `${a} في شبكة خاصة، ويخرج للإنترنت (للتحديثات مثلاً) عبر ${b} دون أن يكون مكشوفاً.` },
  'lambda>natgateway': { label: 'خروج للإنترنت', text: (a, b) => `${a} داخل VPC يصل للإنترنت عبر ${b}.` },
  'natgateway>internet': { label: 'خروج فقط', text: (a, b) => `${a} يسمح بالاتصالات الخارجة إلى ${b} ويمنع أي اتصال يبدأ من الخارج.` },
  'ecs>fargate': { label: 'تشغيل المهام', text: (a, b) => `${a} يقرر عدد الحاويات ومكانها، و${b} يوفّر السعة لتشغيلها دون خوادم.` },
  'eks>fargate': { label: 'تشغيل Pods', text: (a, b) => `${a} يشغّل الـ Pods على ${b} دون إدارة عُقد.` },
  'ecr>ecs': { label: 'سحب الصور', text: (a, b) => `${b} يسحب صورة الحاوية من ${a} عند تشغيل أي مهمة جديدة.` },
  'ecr>eks': { label: 'سحب الصور', text: (a, b) => `${b} يسحب صور الحاويات من ${a}.` },
  'ecr>lambda': { label: 'صورة الدالة', text: (a, b) => `${b} يعمل من صورة حاوية مخزنة في ${a}.` },
  'codepipeline>codebuild': { label: 'مرحلة البناء', text: (a, b) => `${a} يرسل الكود إلى ${b} لبنائه وتشغيل الاختبارات.` },
  'codepipeline>codedeploy': { label: 'مرحلة النشر', text: (a, b) => `بعد نجاح البناء يطلب ${a} من ${b} نشر الإصدار الجديد.` },
  'codepipeline>cloudformation': { label: 'نشر البنية', text: (a, b) => `${a} يطبق تغييرات البنية التحتية عبر ${b}.` },
  'codebuild>ecr': { label: 'رفع الصورة', text: (a, b) => `${a} يبني صورة الحاوية ويرفعها إلى ${b}.` },
  'codebuild>s3': { label: 'حفظ الحزمة', text: (a, b) => `${a} يحفظ ناتج البناء في ${b}.` },
  'codedeploy>ec2': { label: 'نشر الإصدار', text: (a, b) => `${a} ينشر الإصدار الجديد على خوادم ${b} تدريجياً ويتراجع عند المشاكل.` },
  'codedeploy>lambda': { label: 'نشر تدريجي', text: (a, b) => `${a} يحوّل المرور تدريجياً إلى الإصدار الجديد من ${b}.` },
  'codedeploy>ecs': { label: 'Blue/Green', text: (a, b) => `${a} يشغّل الإصدار الجديد في ${b} بجانب القديم ثم يحوّل المرور إليه.` },
  'cdk>cloudformation': { label: 'توليد القالب', text: (a, b) => `${a} يحوّل الكود إلى قالب ${b} ثم ينشره.` },
  'directconnect>transitgateway': { label: 'اتصال خاص', text: (a, b) => `${a} يربط مركز بياناتك بـ ${b} الذي يوزع الاتصال على الشبكات.` },
  'directconnect>vpc': { label: 'اتصال خاص', text: (a, b) => `${a} يربط مركز بياناتك بشبكة ${b} مباشرة دون الإنترنت.` },
  'transitgateway>vpc': { label: 'ربط الشبكات', text: (a, b) => `${a} يربط ${b} ببقية الشبكات عبر نقطة مركزية.` },
  'internet>networkfirewall': { label: 'فحص المرور الداخل', text: (a, b) => `كل مرور قادم من ${a} يمر أولاً على ${b} الذي يفحصه ويمنع الأنماط الضارة.` },
  'networkfirewall>natgateway': { label: 'المرور المسموح', text: (_a, b) => `بعد الفحص يمر المرور المسموح فقط عبر ${b} إلى الخارج.` },
  'networkfirewall>internet': { label: 'المرور المسموح', text: (a, b) => `${a} يسمح فقط بالمرور المطابق للقواعد بالخروج إلى ${b}.` },
  'networkfirewall>elb': { label: 'المرور المسموح', text: (a, b) => `بعد فحص ${a} يصل المرور السليم فقط إلى ${b}.` },
  'firewallmanager>waf': { label: 'سياسة مركزية', text: (a, b) => `${a} يفرض قواعد ${b} نفسها على كل الحسابات.` },
  'firewallmanager>networkfirewall': { label: 'سياسة مركزية', text: (a, b) => `${a} يطبق سياسات ${b} على كل الشبكات في المؤسسة.` },
  'internet>nacl': { label: 'قواعد الشبكة الفرعية', text: (a, b) => `${b} يقرر أي مرور من ${a} يُسمح له بدخول الشبكة الفرعية وأيه يُمنع.` },
  'jenkins>ecr': { label: 'رفع الصورة', text: (a, b) => `${a} يبني صورة الحاوية بعد نجاح الاختبارات ويرفعها إلى ${b}.` },
  'jenkins>ec2': { label: 'نشر', text: (a, b) => `${a} ينشر الإصدار الجديد على خوادم ${b}.` },
  'jenkins>codedeploy': { label: 'بدء النشر', text: (a, b) => `${a} يطلب من ${b} نشر الإصدار الجديد بأمان.` },
  'jenkins>s3': { label: 'رفع الملفات', text: (a, b) => `${a} يرفع ناتج البناء إلى ${b}.` },
  'jenkins>eks': { label: 'نشر', text: (a, b) => `${a} ينشر الإصدار الجديد على ${b}.` },
  'github-actions>ecr': { label: 'رفع الصورة', text: (a, b) => `${a} يبني صورة الحاوية مع كل Push ويرفعها إلى ${b}.` },
  'github-actions>s3': { label: 'نشر الموقع', text: (a, b) => `${a} يبني الموقع ويرفع الملفات إلى ${b} تلقائياً.` },
  'github-actions>lambda': { label: 'تحديث الدالة', text: (a, b) => `${a} ينشر الكود الجديد إلى ${b}.` },
  'github-actions>ecs': { label: 'تحديث الخدمة', text: (a, b) => `${a} يحدّث ${b} لتعمل على الصورة الجديدة.` },
  'github-actions>cloudformation': { label: 'نشر البنية', text: (a, b) => `${a} ينشر قوالب ${b} مع كل تغيير.` },
  'gitlab-ci>ecr': { label: 'رفع الصورة', text: (a, b) => `${a} يبني الصورة ويرفعها إلى ${b}.` },
  'gitlab-ci>eks': { label: 'نشر', text: (a, b) => `${a} ينشر التطبيق على ${b}.` },
  'docker>ecr': { label: 'رفع الصورة', text: (a, b) => `صورة التطبيق المبنية بـ ${a} تُرفع إلى ${b} لتستخدمها خدمات التشغيل.` },
  'argocd>eks': { label: 'GitOps', text: (a, b) => `${a} يراقب مستودع Git ويجعل ${b} مطابقاً له دائماً.` },
  'ansible>ec2': { label: 'ضبط الإعدادات', text: (a, b) => `${a} يتصل بخوادم ${b} ويثبت البرمجيات ويضبط إعداداتها.` },
}

/* ------------------------------------------------------------ علاقات عامة */
const t = (id: string) => serviceById[id]?.traits ?? []
const has = (id: string, trait: string) => t(id).includes(trait as never)
const PRIVATE_DATA = new Set(['rds', 'aurora', 'documentdb', 'neptune', 'elasticache', 'redshift'])
const IAC = new Set(['cloudformation', 'cdk', 'terraform'])
const CICD = new Set(['jenkins', 'github-actions', 'gitlab-ci', 'codepipeline', 'codebuild'])

function generic(a: string, b: string): Rule | null {
  // الأمان والمراقبة
  if (b === 'cloudwatch') return { label: 'سجلات ومقاييس', text: (x, y) => `${x} يرسل سجلاته ومقاييسه إلى ${y}، فتعرف أداءه وأخطاءه وتنبَّه عند حدوث مشكلة.` }
  if (b === 'xray') return { label: 'تتبع الطلبات', text: (x, y) => `${x} يرسل بيانات التتبع إلى ${y} لمعرفة أين يضيع الوقت في كل طلب.` }
  if (b === 'cloudtrail' || a === 'cloudtrail') return { label: 'تسجيل العمليات', text: (x, y) => `يتم تسجيل كل العمليات بين ${x} و${y} لمعرفة من فعل ماذا ومتى.` }
  if (a === 'iam') return { label: 'صلاحيات (Role)', text: (x, y) => `${x} يمنح ${y} دوراً بصلاحيات محددة، فلا يستطيع الوصول إلا لما يحتاجه.` }
  if (a === 'kms') return { label: 'مفتاح التشفير', text: (x, y) => `${y} يشفّر بياناته باستخدام مفتاح من ${x}.` }
  if (b === 'kms') return { label: 'تشفير', text: (x, y) => `${x} يستخدم مفاتيح ${y} لتشفير البيانات.` }
  if (b === 'secretsmanager') return { label: 'قراءة بيانات الاعتماد', text: (x, y) => `${x} يقرأ كلمات المرور والمفاتيح من ${y} وقت التشغيل بدلاً من كتابتها في الكود.` }
  if (a === 'secretsmanager') return { label: 'بيانات الاعتماد', text: (x, y) => `${x} يحفظ بيانات اعتماد ${y} ويغيّرها دورياً.` }
  if (a === 'backup') return { label: 'نسخ احتياطي', text: (x, y) => `${x} يأخذ نسخاً احتياطية مجدولة من ${y}، ويقدر ينسخها لمنطقة ثانية للتعافي من الكوارث.` }
  if (b === 'backup') return { label: 'نسخ احتياطي', text: (x, y) => `${y} يأخذ نسخاً احتياطية مجدولة من ${x}، ويقدر ينسخها لمنطقة ثانية للتعافي من الكوارث.` }
  if (a === 'acm') return { label: 'شهادة TLS', text: (x, y) => `${x} يوفّر شهادة HTTPS لـ ${y} ويجددها تلقائياً.` }
  if (a === 'waf') return { label: 'فحص الطلبات', text: (x, y) => `${x} يفحص كل طلب قبل وصوله إلى ${y} ويحجب الهجمات مثل SQL Injection.` }
  if (a === 'shield') return { label: 'حماية DDoS', text: (x, y) => `${x} يحمي ${y} من هجمات إغراق الخدمة.` }
  if (a === 'guardduty' || a === 'securityhub' || b === 'guardduty' || b === 'securityhub') return { label: 'نتائج أمنية', text: (x, y) => `تُرسل نتائج كشف التهديدات بين ${x} و${y} لمتابعتها.` }
  if (b === 'networkfirewall') return { label: 'فحص المرور', text: (x, y) => `كل المرور من ${x} يمر على ${y} أولاً ليفحصه حسب القواعد.` }
  if (a === 'networkfirewall') return { label: 'المرور المسموح', text: (x, y) => `${x} يمرر إلى ${y} فقط المرور المسموح بعد الفحص.` }
  if (b === 'nacl' || a === 'nacl') return { label: 'قواعد الشبكة الفرعية', text: (x, y) => `قواعد Network ACL تحدد أي مرور يُسمح به بين ${x} و${y}.` }
  if (a === 'cognito') return { label: 'التحقق من الهوية', text: (x, y) => `${y} يعتمد على ${x} لمعرفة هوية المستخدم.` }

  // البنية ككود والـ CI/CD
  if (IAC.has(a)) return { label: 'إنشاء المورد', text: (x, y) => `${x} ينشئ ${y} ويعدّله من ملفات كود، فتكون البيئة قابلة للتكرار.` }
  if (CICD.has(a) && has(b, 'compute')) return { label: 'نشر الإصدار', text: (x, y) => `${x} يبني الكود ويختبره ثم ينشر الإصدار الجديد على ${y}.` }
  if (CICD.has(a)) return { label: 'خط النشر', text: (x, y) => `${x} يستخدم ${y} ضمن خط البناء والنشر.` }

  // الشبكة والدخول
  if (has(a, 'actor') && has(b, 'entry')) return { label: 'طلبات المستخدمين', text: (x, y) => `${x} يرسلون طلباتهم إلى ${y} كنقطة دخول للتطبيق.` }
  if (a === 'route53') return { label: 'توجيه DNS', text: (x, y) => `${x} يوجّه المستخدمين إلى ${y} عند كتابة اسم النطاق.` }
  if (a === 'cloudfront') return { label: 'Origin', text: (x, y) => `${x} يجلب المحتوى من ${y} ويخزنه مؤقتاً قرب المستخدمين.` }
  if (a === 'elb' && has(b, 'compute')) return { label: 'توزيع الطلبات', text: (x, y) => `${x} يوزع الطلبات على ${y} ويتجاوز أي هدف متعطل.` }
  if (a === 'apigateway' && has(b, 'compute')) return { label: 'تمرير الطلبات', text: (x, y) => `${x} يتحقق من الطلب ثم يمرره إلى ${y}.` }
  if (b === 'natgateway') return { label: 'خروج للإنترنت', text: (x, y) => `${x} يخرج للإنترنت عبر ${y} دون أن يكون مكشوفاً.` }
  if (b === 'vpc' || a === 'vpc') return { label: 'داخل الشبكة', text: (x, y) => `${x} و${y} داخل نفس الشبكة الخاصة المعزولة.` }

  // البيانات والتخزين
  if (has(a, 'compute') && b === 'elasticache') return { label: 'قراءة مؤقتة', text: (x, y) => `${x} يبحث عن البيانات في ${y} أولاً لأنها في الذاكرة وسريعة جداً، ولا يذهب لقاعدة البيانات إلا إذا لم يجدها.` }
  if (has(a, 'compute') && has(b, 'database')) return { label: 'قراءة وكتابة', text: (x, y) => `${x} يحفظ بيانات التطبيق في ${y} ويقرأها منها عند كل طلب.` }
  if (has(a, 'compute') && has(b, 'storage')) return { label: 'حفظ الملفات', text: (x, y) => `${x} يحفظ الملفات في ${y} ويقرأها منها.` }
  if (has(a, 'compute') && b === 'sqs') return { label: 'إرسال رسالة', text: (x, y) => `${x} يضع مهمة في طابور ${y} لتُعالج لاحقاً دون انتظار.` }
  if (has(a, 'compute') && b === 'sns') return { label: 'نشر إشعار', text: (x, y) => `${x} ينشر إشعاراً في ${y} فيصل لكل المشتركين.` }
  if (has(a, 'compute') && b === 'eventbridge') return { label: 'نشر حدث', text: (x, y) => `${x} ينشر حدثاً (مثل «تم إنشاء طلب») في ${y}، والخدمات المهتمة تستقبله.` }
  if (has(a, 'compute') && b === 'kinesis') return { label: 'بيانات متدفقة', text: (x, y) => `${x} يرسل البيانات لحظة بلحظة إلى ${y}.` }
  if (has(a, 'compute') && b === 'stepfunctions') return { label: 'بدء سير العمل', text: (x, y) => `${x} يبدأ سير عمل في ${y}.` }
  if (has(a, 'compute') && has(b, 'compute')) return { label: 'استدعاء', text: (x, y) => `${x} يستدعي ${y} لتنفيذ جزء من العمل.` }
  if (a === 'sqs' && has(b, 'compute')) return { label: 'سحب الرسائل', text: (x, y) => `${y} يسحب الرسائل من ${x} ويعالجها.` }
  if ((a === 'sns' || a === 'eventbridge') && has(b, 'compute')) return { label: 'تشغيل', text: (x, y) => `${x} يشغّل ${y} عند وصول رسالة أو حدث.` }
  return null
}

/** تحذيرات للاتصالات غير الآمنة أو غير المعتادة */
function warningFor(a: string, b: string): string | undefined {
  const publicSide = has(a, 'actor') || ['route53', 'cloudfront', 'internet'].includes(a) || (a === 'apigateway' && b !== 'dynamodb')
  if (publicSide && PRIVATE_DATA.has(b)) return 'قاعدة البيانات يجب ألا تكون متاحة من الإنترنت مباشرة. مرّر الطلبات عبر خدمة حوسبة مثل Lambda أو EC2.'
  if (has(a, 'actor') && ['ec2', 'ecs', 'eks'].includes(b)) return 'يُفضّل وضع Load Balancer أمام الخوادم بدلاً من وصول المستخدمين إليها مباشرة.'
  if (a === 'route53' && b === 's3') return 'الأفضل وضع CloudFront بين Route 53 و S3 حتى يبقى الـ Bucket خاصاً ويحصل الموقع على HTTPS.'
  return undefined
}

export function getRelation(sourceServiceId: string, targetServiceId: string, sourceName: string, targetName: string): Relation {
  const key = `${sourceServiceId}>${targetServiceId}`
  const rule = SPECIFIC[key] ?? generic(sourceServiceId, targetServiceId)
  const warning = warningFor(sourceServiceId, targetServiceId)
  if (rule) return { label: rule.label, text: rule.text(sourceName, targetName), warning, known: true }
  return {
    label: 'يتصل بـ',
    text: `${sourceName} يرسل طلبات أو بيانات إلى ${targetName}. اكتب وصفاً للاتصال ليتضح ما الذي ينتقل بينهما بالضبط.`,
    warning,
    known: false,
  }
}

/** ارتباطات شائعة حسب نوع الخدمة، تُضاف إلى الاقتراحات */
const COMMON: Partial<Record<string, string[]>> = {
  compute: ['rds', 'dynamodb', 'elasticache', 's3', 'sqs', 'cloudwatch', 'secretsmanager'],
  database: ['cloudwatch', 'secretsmanager', 'kms'],
  entry: ['waf', 'acm', 'cloudwatch'],
  storage: ['cloudfront', 'lambda', 'kms'],
  queue: ['lambda', 'cloudwatch'],
  messaging: ['lambda', 'sqs'],
}

/** الخدمات التي تتصل بها هذه الخدمة عادةً، مرتبة حسب الأهمية، مع اتجاه الاتصال الطبيعي */
export function suggestedConnections(serviceId: string, available: (id: string) => boolean): { serviceId: string; direction: 'out' | 'in' }[] {
  const s = serviceById[serviceId]
  if (!s) return []
  const score = new Map<string, number>()
  const bump = (id: string, n: number) => score.set(id, (score.get(id) ?? 0) + n)
  for (const key of Object.keys(SPECIFIC)) {
    const [x, y] = key.split('>')
    if (x === serviceId) bump(y, 4)
    if (y === serviceId) bump(x, 2.4)
  }
  s.related.forEach((id, i) => bump(id, 3 - i * 0.2))
  for (const trait of s.traits) COMMON[trait]?.forEach((id, i) => bump(id, 3.6 - i * 0.3))
  // خدمات عامة أقل فائدة كاقتراح مباشر
  for (const id of ['vpc', 'iam', 'kms', 'cloudtrail']) if (score.has(id)) bump(id, -2)

  const out: { serviceId: string; direction: 'out' | 'in'; score: number }[] = []
  for (const [id, sc] of score) {
    if (!serviceById[id] || id === serviceId || !available(id)) continue
    const outKnown = Boolean(SPECIFIC[`${serviceId}>${id}`] ?? generic(serviceId, id))
    const inKnown = Boolean(SPECIFIC[`${id}>${serviceId}`] ?? generic(id, serviceId))
    if (!outKnown && !inKnown) continue
    // نفضّل الاتجاه الموصوف بعلاقة محددة
    const direction = SPECIFIC[`${serviceId}>${id}`] ? 'out' : SPECIFIC[`${id}>${serviceId}`] ? 'in' : outKnown ? 'out' : 'in'
    if (warningFor(direction === 'out' ? serviceId : id, direction === 'out' ? id : serviceId)) continue
    out.push({ serviceId: id, direction, score: sc })
  }
  return out
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map(({ serviceId: id, direction }) => ({ serviceId: id, direction }))
}
