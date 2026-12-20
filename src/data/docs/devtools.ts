import type { ServiceDoc } from '@/types'

export const devtoolsDocs: Record<string, ServiceDoc> = {
  codebuild: {
    overview: 'AWS CodeBuild خدمة بناء مُدارة تجمّع الكود وتشغّل الاختبارات وتنتج الحزم الجاهزة للنشر، دون أن تدير خوادم بناء.',
    what: 'تشغّل أوامر البناء داخل حاويات مؤقتة وفق ملف buildspec.yml في المستودع.',
    why: 'خوادم البناء التقليدية تحتاج صيانة وتصبح عنق زجاجة عند تعدد البناءات.',
    problem: 'تحل مشكلة إدارة بيئات البناء وتوسيعها.',
    howItWorks: ['تحدد المصدر وصورة البيئة.', 'تُنفّذ المراحل في buildspec.yml.', 'تُرفع النتائج إلى S3 أو ECR.'],
    useCases: [
      { title: 'بناء الحاويات', text: 'بناء صورة Docker ورفعها إلى ECR.' },
      { title: 'تشغيل الاختبارات', text: 'تشغيل اختبارات الوحدة مع كل Pull Request.' },
    ],
    features: ['بيئات مُدارة أو مخصصة.', 'توسع تلقائي.', 'تقارير الاختبارات.'],
    pros: ['الدفع بالدقيقة.', 'لا خوادم.'],
    cons: ['أبطأ في البدء من خوادم بناء جاهزة دائماً.'],
    pricing: ['حسب دقائق البناء وحجم بيئة الحوسبة.'],
    security: ['استخدم دوراً بأقل صلاحيات، وخذ الأسرار من Secrets Manager.'],
    mistakes: ['طباعة الأسرار في سجلات البناء.'],
    bestPractices: ['فعّل التخزين المؤقت للحزم لتسريع البناء.'],
    whenToUse: ['لمراحل البناء والاختبار في CI/CD.'],
    whenNotToUse: ['لتشغيل تطبيقات دائمة.'],
    code: [
      {
        title: 'ملف buildspec.yml لبناء صورة Docker',
        language: 'yaml',
        code: `version: 0.2
phases:
  pre_build:
    commands:
      - aws ecr get-login-password | docker login --username AWS --password-stdin $REPO_URI
  build:
    commands:
      - docker build -t $REPO_URI:$CODEBUILD_RESOLVED_SOURCE_VERSION .
  post_build:
    commands:
      - docker push $REPO_URI:$CODEBUILD_RESOLVED_SOURCE_VERSION`,
      },
    ],
    quiz: [
      {
        question: 'ما الملف الذي يحدد خطوات البناء في CodeBuild؟',
        options: ['Dockerfile', 'buildspec.yml', 'package.json', 'template.yaml'],
        answer: 1,
        explanation: 'buildspec.yml يصف مراحل البناء وأوامره.',
      },
    ],
  },

  codepipeline: {
    overview: 'AWS CodePipeline يؤتمت رحلة الكود من المستودع إلى الإنتاج عبر مراحل: المصدر، والبناء، والاختبار، والنشر، مع موافقات يدوية عند الحاجة.',
    what: 'خدمة تنسيق CI/CD تربط مراحل وإجراءات من خدمات AWS وأدوات خارجية مثل GitHub.',
    why: 'النشر اليدوي بطيء ومعرّض للأخطاء وغير قابل للتكرار.',
    problem: 'تحل مشكلة توحيد وأتمتة عملية الإطلاق.',
    howItWorks: ['تبدأ عند تغيير في المستودع.', 'تمرر الكود إلى CodeBuild.', 'تنشر عبر CodeDeploy أو CloudFormation أو ECS.'],
    useCases: [{ title: 'إطلاق مستمر', text: 'كل دمج في الفرع الرئيسي ينشر تلقائياً إلى بيئة الاختبار ثم الإنتاج بعد الموافقة.' }],
    features: ['مراحل وإجراءات متعددة.', 'موافقات يدوية.', 'تكامل مع GitHub و Bitbucket.'],
    pros: ['أتمتة كاملة.', 'تكامل مع AWS.'],
    cons: ['أقل مرونة من بعض أدوات CI/CD الخارجية.'],
    pricing: ['حسب نوع الـ Pipeline: لكل Pipeline نشط شهرياً أو حسب دقائق التنفيذ.'],
    security: ['استخدم موافقة يدوية قبل الإنتاج.'],
    mistakes: ['النشر للإنتاج مباشرة دون مرحلة اختبار.'],
    bestPractices: ['اجعل البنية التحتية جزءاً من الـ Pipeline.'],
    whenToUse: ['لأتمتة الإطلاق في بيئة AWS.'],
    whenNotToUse: ['إذا كان فريقك يعتمد على GitHub Actions بشكل كامل ويكفيه.'],
    quiz: [
      {
        question: 'ما الفائدة الأساسية من CodePipeline؟',
        options: ['تخزين الكود', 'أتمتة مراحل البناء والنشر', 'مراقبة الأداء', 'إدارة الصلاحيات'],
        answer: 1,
        explanation: 'تؤتمت سلسلة الإطلاق من المصدر إلى الإنتاج.',
      },
    ],
  },

  codedeploy: {
    overview: 'AWS CodeDeploy يؤتمت نشر الإصدارات على EC2 والخوادم المحلية و Lambda و ECS، باستراتيجيات تقلل التوقف والمخاطر.',
    what: 'خدمة نشر تدعم In-place و Blue/Green و Canary، مع التراجع التلقائي عند فشل التنبيهات.',
    why: 'النشر الخاطئ قد يوقف الخدمة بالكامل، والتراجع اليدوي بطيء.',
    problem: 'تحل مشكلة النشر الآمن والتراجع السريع.',
    howItWorks: ['تحدد التطبيق ومجموعة النشر.', 'تختار الاستراتيجية.', 'تراقب الخدمة التنبيهات وتتراجع تلقائياً عند المشكلة.'],
    useCases: [{ title: 'نشر Canary لـ Lambda', text: 'تحويل 10% من المرور للإصدار الجديد لخمس دقائق ثم الباقي.' }],
    features: ['Blue/Green.', 'Canary و Linear.', 'التراجع التلقائي.'],
    pros: ['نشر آمن وقابل للتكرار.'],
    cons: ['إعداد الوكيل مطلوب لخوادم EC2.'],
    pricing: ['مجاني للنشر على EC2 و Lambda و ECS، مع رسوم للخوادم المحلية.'],
    security: ['قيّد من يستطيع بدء النشر للإنتاج.'],
    mistakes: ['عدم ربط التنبيهات بعملية النشر فلا يحدث التراجع التلقائي.'],
    bestPractices: ['استخدم Canary مع تنبيهات CloudWatch.'],
    whenToUse: ['لنشر آمن ومتدرج.'],
    whenNotToUse: ['للمواقع الثابتة على S3.'],
    quiz: [
      {
        question: 'أي استراتيجية تنقل جزءاً صغيراً من المرور أولاً للإصدار الجديد؟',
        options: ['In-place', 'Canary', 'All-at-once', 'Recreate'],
        answer: 1,
        explanation: 'Canary يختبر الإصدار على نسبة صغيرة قبل التعميم.',
      },
    ],
  },

  ecr: {
    overview: 'Amazon ECR سجل مُدار وآمن لتخزين صور الحاويات ومشاركتها ونشرها إلى ECS و EKS و Lambda.',
    what: 'مستودعات خاصة أو عامة لصور Docker و OCI، مع فحص الثغرات وقواعد دورة الحياة.',
    why: 'تحتاج الحاويات مكاناً موثوقاً وقريباً لتخزين الصور وسحبها بسرعة.',
    problem: 'تحل مشكلة تخزين صور الحاويات بأمان وإدارة إصداراتها.',
    howItWorks: ['تنشئ مستودعاً.', 'تبني الصورة وترفعها.', 'تسحبها خدمات التشغيل بصلاحيات IAM.'],
    useCases: [{ title: 'خطوط CI/CD للحاويات', text: 'CodeBuild يرفع الصورة و ECS يسحبها.' }],
    features: ['فحص الثغرات.', 'Lifecycle Policies.', 'النسخ بين المناطق.'],
    pros: ['تكامل مباشر مع IAM وخدمات الحاويات.'],
    cons: ['تكلفة التخزين تتراكم دون تنظيف الصور القديمة.'],
    pricing: ['حسب حجم التخزين ونقل البيانات إلى خارج المنطقة.'],
    security: ['فعّل الفحص عند الرفع.', 'استخدم وسوماً غير قابلة للتعديل.'],
    mistakes: ['الاحتفاظ بآلاف الصور القديمة.'],
    bestPractices: ['أضف Lifecycle Policy لحذف الصور القديمة.'],
    whenToUse: ['لكل صور الحاويات على AWS.'],
    whenNotToUse: ['لتخزين ملفات عامة، فاستخدم S3.'],
    quiz: [
      {
        question: 'ما الذي تخزنه ECR؟',
        options: ['قواعد البيانات', 'صور الحاويات', 'سجلات التطبيق', 'الشهادات'],
        answer: 1,
        explanation: 'ECR سجل لصور الحاويات.',
      },
    ],
  },

  cloudformation: {
    overview: 'AWS CloudFormation تتيح لك وصف البنية التحتية كاملة في ملفات YAML أو JSON، وتنشئها وتحدثها وتحذفها كوحدة واحدة تسمى Stack.',
    what: 'خدمة البنية التحتية ككود (IaC) الأصلية في AWS، تدير الاعتماديات بين الموارد وترتيب إنشائها.',
    why: 'إنشاء الموارد يدوياً من الواجهة غير قابل للتكرار ويؤدي لاختلاف البيئات.',
    problem: 'تحل مشكلة التكرار والتوثيق والتحكم في إصدارات البنية التحتية.',
    howItWorks: ['تكتب قالباً يصف الموارد.', 'تنشئ Stack منه.', 'لتعديل البنية تعدّل القالب وتراجع Change Set قبل التطبيق.'],
    useCases: [{ title: 'بيئات متطابقة', text: 'إنشاء بيئات تطوير واختبار وإنتاج من القالب نفسه.' }],
    features: ['Change Sets.', 'StackSets لعدة حسابات.', 'كشف الانحراف.', 'التراجع التلقائي عند الفشل.'],
    pros: ['مجانية لموارد AWS.', 'تكرار وموثوقية.'],
    cons: ['القوالب الكبيرة قد تصبح طويلة ومعقدة.'],
    pricing: ['مجانية لموارد AWS، مع رسوم لبعض العمليات على موارد الطرف الثالث.'],
    security: ['استخدم Stack Policies لحماية الموارد الحرجة من الاستبدال.'],
    mistakes: ['تعديل الموارد يدوياً بعد إنشائها بالقالب فيحدث انحراف.'],
    bestPractices: ['راجع Change Sets قبل التطبيق.', 'خزّن القوالب في Git.'],
    whenToUse: ['لكل بنية تحتية تريدها قابلة للتكرار.'],
    whenNotToUse: ['إذا فضّل فريقك لغة برمجة، فاستخدم CDK الذي يولّد CloudFormation.'],
    code: [
      {
        title: 'قالب بسيط لإنشاء S3 Bucket',
        language: 'yaml',
        code: `AWSTemplateFormatVersion: '2010-09-09'
Resources:
  AssetsBucket:
    Type: AWS::S3::Bucket
    Properties:
      VersioningConfiguration:
        Status: Enabled
      PublicAccessBlockConfiguration:
        BlockPublicAcls: true
        BlockPublicPolicy: true
        IgnorePublicAcls: true
        RestrictPublicBuckets: true`,
      },
    ],
    quiz: [
      {
        question: 'ما الذي يتيح لك معاينة التغييرات قبل تطبيقها في CloudFormation؟',
        options: ['Drift Detection', 'Change Sets', 'StackSets', 'Outputs'],
        answer: 1,
        explanation: 'Change Set يعرض ما سيُضاف أو يُعدّل أو يُستبدل.',
      },
    ],
  },

  cdk: {
    overview: 'AWS CDK إطار عمل لتعريف البنية التحتية بلغات برمجة مثل TypeScript و Python، ثم تحويلها إلى قوالب CloudFormation ونشرها.',
    what: 'مكتبة Constructs جاهزة تمثل الموارد وأنماطاً كاملة، مع أداة سطر أوامر للنشر.',
    why: 'كتابة YAML طويل ومتكرر صعبة، بينما لغات البرمجة توفر الحلقات والدوال والأنواع والاختبارات.',
    problem: 'تحل مشكلة الإسهاب والتكرار في قوالب البنية التحتية.',
    howItWorks: ['تكتب الكود بلغتك.', 'يحوّله cdk synth إلى CloudFormation.', 'ينشره cdk deploy.'],
    useCases: [{ title: 'أنماط قابلة لإعادة الاستخدام', text: 'Construct واحد ينشئ خدمة ECS كاملة بموازن ومراقبة.' }],
    features: ['Constructs عالية المستوى.', 'دعم عدة لغات.', 'cdk diff لمعاينة التغييرات.'],
    pros: ['إنتاجية عالية.', 'أنواع وفحص في وقت الكتابة.'],
    cons: ['يحتاج فهم CloudFormation عند تتبع المشاكل.'],
    pricing: ['مجاني، وتدفع فقط مقابل الموارد المنشأة.'],
    security: ['استخدم cdk-nag لفحص القواعد الأمنية.'],
    mistakes: ['إنشاء Constructs معقدة جداً يصعب صيانتها.'],
    bestPractices: ['اكتب اختبارات للبنية، واستخدم cdk diff قبل النشر.'],
    whenToUse: ['للفرق التي تفضّل البرمجة على YAML.'],
    whenNotToUse: ['للقوالب البسيطة جداً حيث يكفي CloudFormation مباشرة.'],
    code: [
      {
        title: 'دالة Lambda مع جدول DynamoDB',
        language: 'typescript',
        code: `const table = new dynamodb.TableV2(this, 'Orders', {
  partitionKey: { name: 'id', type: dynamodb.AttributeType.STRING },
  pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
})

const fn = new lambda.Function(this, 'OrdersFn', {
  runtime: lambda.Runtime.NODEJS_22_X,
  handler: 'index.handler',
  code: lambda.Code.fromAsset('lambda'),
  environment: { TABLE_NAME: table.tableName },
})

table.grantReadWriteData(fn) // صلاحيات بأقل قدر ممكن`,
      },
    ],
    quiz: [
      {
        question: 'إلى ماذا يتحول كود CDK قبل النشر؟',
        options: ['Terraform', 'قوالب CloudFormation', 'Dockerfile', 'سكربت Bash'],
        answer: 1,
        explanation: 'CDK يولّد قوالب CloudFormation وينشرها.',
      },
    ],
  },
}
