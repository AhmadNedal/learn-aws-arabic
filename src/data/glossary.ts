/**
 * قاموس المصطلحات: كل مصطلح إنجليزي شائع في AWS وتصميم الأنظمة مع شرحه بالعربي.
 * المصطلحات تُلوَّن تلقائياً داخل صفحات الشرح والامتحانات (انظر GlossaryText).
 */

export type GlossaryCategory = 'cloud' | 'compute' | 'networking' | 'storage' | 'databases' | 'security' | 'reliability' | 'devops' | 'billing'

export interface GlossaryTerm {
  id: string
  /** المصطلح كما يُكتب بالإنجليزية */
  term: string
  /** الترجمة العربية الشائعة */
  ar: string
  def: string
  category: GlossaryCategory
  /** صيغ أخرى تُطابق في النص (جمع، اختصار…) */
  aliases?: string[]
  services?: string[]
  related?: string[]
}

export const glossaryCategories: Record<GlossaryCategory, string> = {
  cloud: 'مفاهيم السحابة',
  compute: 'الحوسبة',
  networking: 'الشبكات',
  storage: 'التخزين',
  databases: 'قواعد البيانات',
  security: 'الأمان والهوية',
  reliability: 'الاعتمادية والتصميم',
  devops: 'التشغيل والأتمتة',
  billing: 'التكلفة والفوترة',
}

const g = (id: string, term: string, ar: string, category: GlossaryCategory, def: string, extra: Partial<Pick<GlossaryTerm, 'aliases' | 'services' | 'related'>> = {}): GlossaryTerm => ({
  id,
  term,
  ar,
  category,
  def,
  ...extra,
})

export const glossary: GlossaryTerm[] = [
  /* مفاهيم السحابة */
  g('region', 'Region', 'منطقة', 'cloud', 'موقع جغرافي فيه عدة مراكز بيانات لـ AWS، مثل us-east-1 في فرجينيا. تختار المنطقة حسب قربها من المستخدمين والمتطلبات القانونية والخدمات المتاحة فيها.', {
    aliases: ['Regions'],
    related: ['availability-zone'],
  }),
  g('availability-zone', 'Availability Zone', 'منطقة توافر', 'cloud', 'مركز بيانات أو أكثر داخل المنطقة، بكهرباء وشبكة وتبريد مستقلة عن غيره. توزيع التطبيق على أكثر من منطقة توافر يحميه من تعطل واحدة منها.', {
    aliases: ['Availability Zones', 'AZ', 'AZs'],
    related: ['region', 'multi-az'],
  }),
  g('edge-location', 'Edge Location', 'موقع حافة', 'cloud', 'نقطة صغيرة قريبة من المستخدمين في مدن كثيرة حول العالم، تستخدمها CloudFront و Route 53 لتقديم المحتوى والرد على الطلبات بسرعة.', {
    aliases: ['Edge Locations'],
    services: ['cloudfront', 'route53'],
  }),
  g('capex', 'CapEx', 'النفقات الرأسمالية', 'cloud', 'دفع مبلغ كبير مقدماً لشراء أصول مثل الخوادم ومراكز البيانات. السحابة تستبدلها بالنفقات التشغيلية.', { related: ['opex'] }),
  g('opex', 'OpEx', 'النفقات التشغيلية', 'cloud', 'دفع مستمر حسب الاستهلاك الفعلي بدل الاستثمار المسبق، وهو نموذج الدفع في السحابة.', { related: ['capex', 'pay-as-you-go'] }),
  g('elasticity', 'Elasticity', 'المرونة', 'cloud', 'زيادة الموارد وإنقاصها تلقائياً حسب الحمل الفعلي، فلا تدفع مقابل سعة لا تستخدمها.', { related: ['scalability', 'auto-scaling'] }),
  g('scalability', 'Scalability', 'قابلية التوسع', 'cloud', 'قدرة النظام على تحمل حمل أكبر بإضافة موارد، إما بخوادم أكثر (أفقياً) أو بخادم أقوى (عمودياً).', { related: ['horizontal-scaling', 'vertical-scaling'] }),
  g('high-availability', 'High Availability', 'التوافر العالي', 'cloud', 'تصميم النظام ليبقى متاحاً معظم الوقت رغم أعطال المكونات، غالباً بتكرارها في أكثر من منطقة توافر.', {
    aliases: ['HA'],
    related: ['fault-tolerance', 'multi-az'],
  }),
  g('fault-tolerance', 'Fault Tolerance', 'تحمّل الأعطال', 'cloud', 'استمرار النظام بالعمل دون انقطاع ملحوظ عند تعطل أحد مكوناته، لوجود بديل جاهز يتولى العمل فوراً.', { aliases: ['Fault Tolerant'] }),
  g('durability', 'Durability', 'المتانة', 'cloud', 'احتمال عدم فقدان البيانات المخزنة. مثلاً S3 مصممة لمتانة 99.999999999% بحفظ نسخ في عدة مناطق توافر.', { services: ['s3'] }),
  g('latency', 'Latency', 'زمن الاستجابة', 'cloud', 'الوقت الذي يستغرقه الطلب للوصول والرد. يقل بتقريب الخدمة من المستخدمين أو باستخدام الذاكرة المؤقتة.', { related: ['throughput', 'cdn'] }),
  g('throughput', 'Throughput', 'الإنتاجية', 'cloud', 'كمية البيانات أو الطلبات التي يعالجها النظام في وحدة زمن، مثل ميغابايت في الثانية.', { related: ['latency', 'iops'] }),
  g('iaas', 'IaaS', 'البنية التحتية كخدمة', 'cloud', 'تستأجر خوادم وشبكات وتخزيناً وتدير أنت نظام التشغيل والتطبيقات، مثل Amazon EC2.', { services: ['ec2'], related: ['paas', 'saas'] }),
  g('paas', 'PaaS', 'المنصة كخدمة', 'cloud', 'ترفع الكود والمنصة تدير الخوادم ونظام التشغيل والتوسع، مثل Elastic Beanstalk.', { services: ['beanstalk'], related: ['iaas', 'saas'] }),
  g('saas', 'SaaS', 'البرمجيات كخدمة', 'cloud', 'تطبيق جاهز تستخدمه عبر الإنترنت دون أي إدارة تقنية، مثل البريد الإلكتروني على الويب.', { related: ['iaas', 'paas'] }),
  g('serverless', 'Serverless', 'بدون خوادم', 'cloud', 'نمط تشغيل لا تدير فيه أي خادم: الخدمة تتوسع تلقائياً وتدفع حسب الاستخدام الفعلي، مثل Lambda و DynamoDB.', { services: ['lambda', 'dynamodb', 'fargate'] }),
  g('managed-service', 'Managed Service', 'خدمة مُدارة', 'cloud', 'خدمة تتولى AWS فيها التشغيل والتحديثات والنسخ الاحتياطي والتوسع، وتركز أنت على استخدامها، مثل RDS.', {
    aliases: ['Managed Services'],
    services: ['rds'],
  }),
  g(
    'shared-responsibility',
    'Shared Responsibility Model',
    'نموذج المسؤولية المشتركة',
    'cloud',
    'تقسيم مسؤوليات الأمان: AWS تؤمّن السحابة نفسها (المباني والعتاد والشبكة)، وأنت تؤمّن ما تضعه فيها (البيانات والصلاحيات والإعدادات).',
  ),
  g('well-architected', 'Well-Architected Framework', 'إطار البنية الجيدة', 'cloud', 'دليل من AWS لتقييم التصاميم وفق ست ركائز: التميز التشغيلي، والأمان، والاعتمادية، وكفاءة الأداء، وتحسين التكلفة، والاستدامة.', {
    aliases: ['Well-Architected'],
  }),
  g('rehost', 'Lift and Shift', 'النقل كما هو', 'cloud', 'ترحيل التطبيق إلى السحابة دون تعديله، غالباً إلى خوادم EC2. يسمى أيضاً Rehost.', { aliases: ['Rehost'], related: ['replatform'] }),
  g('replatform', 'Replatform', 'النقل مع تحسين بسيط', 'cloud', 'ترحيل مع تغييرات صغيرة للاستفادة من خدمات مُدارة، مثل نقل قاعدة البيانات إلى RDS دون إعادة كتابة التطبيق.', { related: ['rehost'] }),
  g('hybrid-cloud', 'Hybrid Cloud', 'السحابة الهجينة', 'cloud', 'الجمع بين مراكز بيانات الشركة والسحابة مع ربطهما ببعض، غالباً عبر VPN أو Direct Connect.', { aliases: ['Hybrid'], services: ['directconnect'] }),

  /* الحوسبة */
  g('instance', 'Instance', 'نسخة خادم', 'compute', 'خادم افتراضي واحد يعمل في EC2 أو قاعدة بيانات في RDS. لكل نسخة نوع يحدد المعالج والذاكرة.', {
    aliases: ['Instances', 'EC2 instance', 'EC2 instances'],
    services: ['ec2'],
    related: ['instance-type', 'ami'],
  }),
  g('ami', 'AMI', 'صورة الخادم', 'compute', 'Amazon Machine Image: قالب يحتوي نظام التشغيل والبرامج، تُنشأ منه خوادم EC2 متطابقة.', { services: ['ec2'] }),
  g('instance-type', 'Instance Type', 'نوع الخادم', 'compute', 'يحدد عدد المعالجات والذاكرة والشبكة، مثل t3.micro. الحرف الأول يدل على العائلة: t عام قابل للتسارع، و c للحوسبة، و r للذاكرة.', {
    aliases: ['Instance Types'],
    services: ['ec2'],
  }),
  g('on-demand', 'On-Demand', 'حسب الطلب', 'compute', 'الدفع بالثانية أو بالساعة دون التزام. الأكثر مرونة والأغلى سعراً.', { related: ['spot', 'savings-plans'] }),
  g('spot', 'Spot Instances', 'خوادم Spot', 'compute', 'سعة EC2 غير المستغلة بخصم قد يصل إلى 90%، لكن AWS قد تستردها بإشعار قصير. مناسبة للأحمال التي تتحمل الانقطاع.', {
    aliases: ['Spot', 'Spot Instance'],
    services: ['ec2'],
  }),
  g('reserved-instances', 'Reserved Instances', 'الخوادم المحجوزة', 'compute', 'التزام باستخدام نوع خادم معين لسنة أو ثلاث مقابل خصم كبير.', { aliases: ['Reserved Instance', 'RI'], related: ['savings-plans'] }),
  g('savings-plans', 'Savings Plans', 'خطط الادخار', 'billing', 'التزام بمبلغ إنفاق ساعي لسنة أو ثلاث مقابل خصم، وهي أكثر مرونة من الخوادم المحجوزة لأنها تنطبق على عائلات ومناطق مختلفة.', {
    aliases: ['Savings Plan', 'Compute Savings Plans'],
  }),
  g('auto-scaling', 'Auto Scaling', 'التوسع التلقائي', 'compute', 'إضافة الخوادم أو المهام وإزالتها تلقائياً حسب مقاييس مثل استهلاك المعالج أو عدد الطلبات.', {
    aliases: ['Auto Scaling Group', 'ASG', 'Service Auto Scaling'],
    services: ['ec2', 'ecs'],
    related: ['elasticity'],
  }),
  g('launch-template', 'Launch Template', 'قالب التشغيل', 'compute', 'إعدادات جاهزة لإنشاء خوادم EC2 (الصورة والنوع والشبكة)، يستخدمها Auto Scaling لإنشاء خوادم متطابقة.', { services: ['ec2'] }),
  g('container', 'Container', 'حاوية', 'compute', 'حزمة تجمع التطبيق مع كل ما يحتاجه ليعمل بنفس الشكل في أي مكان. أخف من الخادم الافتراضي وتبدأ بسرعة.', {
    aliases: ['Containers'],
    services: ['ecs', 'eks', 'fargate'],
    related: ['docker'],
  }),
  g('docker', 'Docker', 'دوكر', 'compute', 'الأداة الأشهر لبناء الحاويات وتشغيلها. تُخزَّن صورها في سجل مثل Amazon ECR.', { services: ['ecr', 'docker'] }),
  g('kubernetes', 'Kubernetes', 'كوبرنيتيس', 'compute', 'نظام مفتوح المصدر لإدارة الحاويات على نطاق واسع: التوزيع والتوسع والتعافي. تقدمه AWS كخدمة مُدارة باسم EKS.', { aliases: ['K8s'], services: ['eks'] }),
  g('task', 'Task', 'مهمة', 'compute', 'في ECS: نسخة تعمل من تعريف الحاوية (حاوية أو أكثر معاً). الخدمة تحافظ على عدد المهام المطلوب.', { aliases: ['Tasks'], services: ['ecs'] }),
  g('cold-start', 'Cold Start', 'البدء البارد', 'compute', 'تأخير إضافي في أول استدعاء لدالة Lambda بعد فترة خمول، لأن AWS تجهّز بيئة التشغيل من جديد.', { services: ['lambda'] }),
  g('placement-group', 'Placement Group', 'مجموعة التموضع', 'compute', 'طريقة لتحديد مكان خوادم EC2 المادي: متقاربة جداً لأقل تأخير (Cluster)، أو متباعدة لتقليل الأعطال المشتركة (Spread).', {
    aliases: ['Cluster placement group'],
    services: ['ec2'],
  }),
  g('graviton', 'Graviton', 'معالجات Graviton', 'compute', 'معالجات ARM من تصميم AWS، أرخص عادةً بنحو 20% بأداء مماثل أو أفضل، مثل أنواع t4g و m7g.', { services: ['ec2'] }),
  g('hypervisor', 'Hypervisor', 'المحاكي الافتراضي', 'compute', 'البرنامج الذي يقسم الخادم المادي إلى خوادم افتراضية معزولة. تأمينه وتحديثه من مسؤولية AWS.'),

  /* الشبكات */
  g('vpc', 'VPC', 'شبكة سحابية خاصة', 'networking', 'Virtual Private Cloud: شبكتك المعزولة داخل AWS، تحدد فيها نطاق العناوين والشبكات الفرعية وقواعد المرور.', { services: ['vpc'], related: ['subnet', 'cidr'] }),
  g('subnet', 'Subnet', 'شبكة فرعية', 'networking', 'جزء من نطاق عناوين الـ VPC داخل منطقة توافر واحدة. تكون عامة إذا وصلت للإنترنت مباشرة، أو خاصة إذا لم تصل.', {
    aliases: ['Subnets'],
    related: ['public-subnet', 'private-subnet'],
  }),
  g('public-subnet', 'Public Subnet', 'شبكة فرعية عامة', 'networking', 'شبكة فرعية جدول توجيهها يرسل حركة الإنترنت إلى Internet Gateway. تضع فيها الموازنات وبوابات NAT.', {
    aliases: ['Public Subnets'],
    related: ['internet-gateway'],
  }),
  g('private-subnet', 'Private Subnet', 'شبكة فرعية خاصة', 'networking', 'شبكة فرعية لا تصل إلى الإنترنت مباشرة. تضع فيها الخوادم وقواعد البيانات، وتخرج للإنترنت عند الحاجة عبر NAT Gateway.', {
    aliases: ['Private Subnets'],
    related: ['nat-gateway'],
  }),
  g('cidr', 'CIDR', 'نطاق العناوين', 'networking', 'طريقة كتابة نطاق عناوين IP مثل 10.0.0.0/16، والرقم بعد الشرطة يحدد حجم النطاق: كلما صغر الرقم كبر النطاق.'),
  g('internet-gateway', 'Internet Gateway', 'بوابة الإنترنت', 'networking', 'تربط الـ VPC بالإنترنت في الاتجاهين، وتُستخدم في جداول توجيه الشبكات العامة.', { aliases: ['IGW'], related: ['public-subnet'] }),
  g('nat-gateway', 'NAT Gateway', 'بوابة NAT', 'networking', 'تسمح للموارد في الشبكات الخاصة بالخروج إلى الإنترنت (مثلاً للتحديثات) وتمنع الاتصالات القادمة من الخارج.', {
    aliases: ['NAT'],
    services: ['natgateway'],
    related: ['private-subnet'],
  }),
  g('route-table', 'Route Table', 'جدول التوجيه', 'networking', 'قواعد تحدد أين تذهب حركة الشبكة الفرعية، مثل إرسال 0.0.0.0/0 إلى بوابة الإنترنت أو NAT.', { aliases: ['Route Tables'] }),
  g('security-group', 'Security Group', 'مجموعة أمان', 'networking', 'جدار حماية افتراضي حول الخادم أو المورد. فيه قواعد سماح فقط، ويتذكر الاتصالات فيسمح بالرد تلقائياً.', {
    aliases: ['Security Groups', 'SG'],
    related: ['nacl', 'stateful'],
  }),
  g('nacl', 'Network ACL', 'قائمة التحكم الشبكية', 'networking', 'جدار على مستوى الشبكة الفرعية بقواعد سماح ومنع مرقّمة، ولا يتذكر الاتصالات فتحتاج قواعد للاتجاهين.', {
    aliases: ['NACL', 'NACLs', 'Network ACLs'],
    services: ['nacl'],
    related: ['security-group', 'stateless'],
  }),
  g('stateful', 'Stateful', 'يتذكر الحالة', 'networking', 'يتتبع الاتصالات القائمة، فإذا سمحت بالطلب الخارج يُسمح بالرد تلقائياً. Security Groups من هذا النوع.', { related: ['stateless'] }),
  g('stateless', 'Stateless', 'بلا حالة', 'networking', 'لا يتذكر ما سبق: كل طلب أو حزمة تُقيَّم وحدها. يُقال للتطبيق «بلا حالة» إذا لم يحفظ بيانات الجلسة على الخادم نفسه.', { related: ['stateful', 'stateless-app'] }),
  g('vpc-endpoint', 'VPC Endpoint', 'نقطة وصول خاصة', 'networking', 'وصول خاص من الـ VPC إلى خدمات AWS دون المرور بالإنترنت أو NAT. نوع Gateway مجاني لـ S3 و DynamoDB.', {
    aliases: ['VPC Endpoints', 'Gateway Endpoint', 'Gateway Endpoints', 'Interface Endpoint'],
    related: ['privatelink'],
  }),
  g('privatelink', 'PrivateLink', 'الربط الخاص', 'networking', 'تقنية لربط خدمة بشبكات أخرى عبر عنوان خاص داخل الـ VPC، دون إنترنت أو ربط شبكات كامل.'),
  g('vpc-peering', 'VPC Peering', 'ربط الشبكات', 'networking', 'ربط مباشر بين شبكتي VPC لتتواصل مواردهما بعناوين خاصة. لا ينتقل الربط عبر شبكة ثالثة.', { related: ['transit-gateway'] }),
  g('transit-gateway', 'Transit Gateway', 'بوابة العبور', 'networking', 'مركز يربط عدداً كبيراً من شبكات VPC والشبكات المحلية في نقطة واحدة بدل الربط بين كل زوج.', { services: ['transitgateway'] }),
  g('load-balancer', 'Load Balancer', 'موازن الحمل', 'networking', 'يوزّع الطلبات على عدة خوادم سليمة ويتجاهل المعطلة. أنواعه في AWS: ALB و NLB و GWLB.', {
    aliases: ['Load Balancers', 'Elastic Load Balancing', 'ELB'],
    services: ['elb'],
    related: ['alb', 'nlb', 'health-check'],
  }),
  g('alb', 'Application Load Balancer', 'موازن التطبيقات', 'networking', 'موازن للطبقة السابعة (HTTP و HTTPS) يوجّه الطلبات حسب المسار أو اسم النطاق.', { aliases: ['ALB'], services: ['elb'] }),
  g('nlb', 'Network Load Balancer', 'موازن الشبكة', 'networking', 'موازن للطبقة الرابعة (TCP و UDP) بأداء عالٍ جداً وزمن منخفض، ويدعم عناوين IP ثابتة.', { aliases: ['NLB'], services: ['elb'] }),
  g('health-check', 'Health Check', 'فحص السلامة', 'networking', 'طلب دوري يتأكد أن الخادم أو الموقع يعمل. الموازن و Route 53 يتوقفان عن إرسال الطلبات للهدف الذي يفشل.', { aliases: ['Health Checks'] }),
  g('target-group', 'Target Group', 'مجموعة الأهداف', 'networking', 'الخوادم أو الحاويات أو الدوال التي يرسل إليها الموازن الطلبات، مع إعدادات فحص السلامة.', { aliases: ['Target Groups'] }),
  g('listener', 'Listener', 'المستمع', 'networking', 'جزء في الموازن يستقبل الطلبات على منفذ وبروتوكول معين (مثل HTTPS:443) ويقرر إلى أين يرسلها.'),
  g('dns', 'DNS', 'نظام أسماء النطاقات', 'networking', 'يترجم اسماً مثل example.com إلى عنوان IP. خدمة AWS له هي Route 53.', { services: ['route53'] }),
  g('alias-record', 'Alias Record', 'سجل Alias', 'networking', 'سجل في Route 53 يشير مباشرة إلى مورد AWS مثل CloudFront أو موازن، ويعمل حتى على النطاق الرئيسي ولا تُحاسب على استعلاماته.', {
    aliases: ['Alias'],
    services: ['route53'],
  }),
  g('ttl', 'TTL', 'مدة الصلاحية', 'networking', 'Time To Live: كم ثانية تبقى القيمة محفوظة في الذاكرة المؤقتة (DNS أو CDN) قبل طلبها من جديد.'),
  g('cdn', 'CDN', 'شبكة توصيل المحتوى', 'networking', 'شبكة خوادم حول العالم تخزّن المحتوى قرب المستخدمين لتسريعه. في AWS هي CloudFront.', { services: ['cloudfront'] }),
  g('origin', 'Origin', 'المصدر', 'networking', 'الخادم الأصلي الذي تجلب منه CloudFront المحتوى عند عدم وجوده في الذاكرة المؤقتة، مثل حاوية S3 أو موازن.', { services: ['cloudfront'] }),
  g('vpn', 'VPN', 'شبكة خاصة افتراضية', 'networking', 'اتصال مشفر عبر الإنترنت بين شبكتك و AWS. أسرع في الإعداد من Direct Connect لكنه يمر عبر الإنترنت.', { aliases: ['Site-to-Site VPN'], related: ['hybrid-cloud'] }),
  g('elastic-ip', 'Elastic IP', 'عنوان IP ثابت', 'networking', 'عنوان IPv4 عام ثابت تملكه في حسابك وتربطه بخادم أو بوابة NAT.', { services: ['ec2'] }),
  g('egress', 'Egress', 'الحركة الخارجة', 'networking', 'البيانات الخارجة من الشبكة أو من AWS إلى الإنترنت. تُحاسب عادةً، بعكس الداخلة (Ingress).', { related: ['ingress'] }),
  g('ingress', 'Ingress', 'الحركة الداخلة', 'networking', 'البيانات الداخلة إلى الشبكة. قواعد Ingress في Security Group تحدد ما يُسمح بدخوله.', { related: ['egress'] }),

  /* التخزين */
  g('object-storage', 'Object Storage', 'تخزين الكائنات', 'storage', 'تخزين الملفات ككائنات كاملة مع بياناتها الوصفية، يصل إليها عبر HTTP. مناسب للصور والنسخ الاحتياطية، مثل S3.', {
    services: ['s3'],
    related: ['block-storage', 'file-storage'],
  }),
  g('block-storage', 'Block Storage', 'التخزين الكتلي', 'storage', 'قرص يُربط بخادم ويعامله النظام كقرص صلب، مناسب لأنظمة التشغيل وقواعد البيانات، مثل EBS.', { services: ['ebs'] }),
  g('file-storage', 'File Storage', 'تخزين الملفات', 'storage', 'نظام ملفات مشترك بمجلدات يصل إليه عدة خوادم معاً عبر الشبكة، مثل EFS و FSx.', { services: ['efs', 'fsx'] }),
  g('bucket', 'Bucket', 'حاوية S3', 'storage', 'وعاء تُخزَّن فيه الكائنات في S3. اسمه فريد عالمياً، وتحدد فيه الصلاحيات والتشفير والإصدارات.', { aliases: ['Buckets', 'S3 bucket'], services: ['s3'] }),
  g('storage-class', 'Storage Class', 'فئة التخزين', 'storage', 'مستويات S3 بأسعار وسرعات استرجاع مختلفة، مثل Standard و Standard-IA و Glacier، حسب تكرار الوصول.', {
    aliases: ['Storage Classes'],
    services: ['s3', 'glacier'],
  }),
  g('lifecycle', 'Lifecycle Policy', 'قواعد دورة الحياة', 'storage', 'قواعد تنقل كائنات S3 تلقائياً إلى فئات أرخص بعد مدة، أو تحذفها عند انتهاء الحاجة إليها.', {
    aliases: ['Lifecycle', 'Lifecycle policies', 'Lifecycle rules'],
    services: ['s3'],
  }),
  g('versioning', 'Versioning', 'الإصدارات', 'storage', 'الاحتفاظ بكل نسخة من الكائن في S3، فيمكن استرجاع النسخة السابقة بعد الحذف أو الكتابة فوقها بالخطأ.', { services: ['s3'] }),
  g('iops', 'IOPS', 'عمليات الإدخال والإخراج في الثانية', 'storage', 'عدد عمليات القراءة والكتابة التي يتحملها القرص في الثانية، مهم لأداء قواعد البيانات.', { services: ['ebs'] }),
  g('snapshot', 'Snapshot', 'لقطة', 'storage', 'نسخة من قرص أو قاعدة بيانات في لحظة معينة، تُستخدم للنسخ الاحتياطي أو لإنشاء نسخة جديدة منها.', { aliases: ['Snapshots'], services: ['ebs', 'rds'] }),
  g('multipart-upload', 'Multipart Upload', 'الرفع المتعدد الأجزاء', 'storage', 'تقسيم الملف الكبير إلى أجزاء تُرفع بالتوازي إلى S3، ويُعاد الجزء الفاشل فقط.', { services: ['s3'] }),
  g('presigned-url', 'Presigned URL', 'رابط موقّع مسبقاً', 'storage', 'رابط مؤقت يسمح برفع كائن أو تنزيله من S3 دون بيانات اعتماد، لمدة محددة.', { aliases: ['Presigned URLs'], services: ['s3'] }),
  g('nfs', 'NFS', 'نظام ملفات الشبكة', 'storage', 'بروتوكول لمشاركة الملفات عبر الشبكة بين خوادم Linux، تستخدمه Amazon EFS.', { services: ['efs'] }),

  /* قواعد البيانات */
  g('relational', 'Relational Database', 'قاعدة بيانات علائقية', 'databases', 'تخزن البيانات في جداول بعلاقات بينها، ويُستعلم عنها بلغة SQL، مثل MySQL و PostgreSQL في RDS و Aurora.', {
    aliases: ['SQL'],
    services: ['rds', 'aurora'],
    related: ['nosql'],
  }),
  g('nosql', 'NoSQL', 'قاعدة بيانات غير علائقية', 'databases', 'قواعد مرنة الشكل مثل المفتاح والقيمة أو المستندات أو الرسوم البيانية، تتوسع أفقياً بسهولة، مثل DynamoDB.', {
    services: ['dynamodb', 'documentdb', 'neptune'],
  }),
  g('partition-key', 'Partition Key', 'مفتاح التقسيم', 'databases', 'المفتاح الذي يحدد مكان حفظ العنصر في DynamoDB. اختيار مفتاح متنوع القيم يوزع الحمل بالتساوي.', { aliases: ['Primary Key'], services: ['dynamodb'] }),
  g('read-replica', 'Read Replica', 'نسخة قراءة', 'databases', 'نسخة من قاعدة البيانات تستقبل استعلامات القراءة فقط لتخفيف الحمل عن الأساسية. النسخ إليها غير متزامن.', {
    aliases: ['Read Replicas'],
    services: ['rds', 'aurora'],
    related: ['multi-az'],
  }),
  g('multi-az', 'Multi-AZ', 'تعدد مناطق التوافر', 'databases', 'تشغيل نسخة احتياطية متزامنة في منطقة توافر أخرى مع تحويل تلقائي إليها عند العطل. هدفه الاعتمادية وليس تسريع القراءة.', {
    services: ['rds', 'aurora', 'elasticache'],
    related: ['failover', 'read-replica'],
  }),
  g('failover', 'Failover', 'التحويل عند العطل', 'databases', 'انتقال العمل تلقائياً إلى النسخة الاحتياطية عند تعطل الأساسية.', { related: ['multi-az'] }),
  g('cache', 'Cache', 'ذاكرة مؤقتة', 'databases', 'تخزين نتائج متكررة في ذاكرة سريعة لتقليل الحمل وزمن الاستجابة، مثل ElastiCache و CloudFront.', { aliases: ['Caching'], services: ['elasticache', 'cloudfront'] }),
  g('in-memory', 'In-Memory', 'داخل الذاكرة', 'databases', 'تخزين البيانات في الذاكرة RAM بدل الأقراص، فتكون القراءة بالميكروثانية، مثل Redis و Valkey.', { services: ['elasticache'] }),
  g('data-warehouse', 'Data Warehouse', 'مستودع البيانات', 'databases', 'قاعدة مصممة لتحليل كميات ضخمة من البيانات التاريخية بالاستعلامات المعقدة، مثل Redshift.', { services: ['redshift'], related: ['olap'] }),
  g('oltp', 'OLTP', 'معالجة المعاملات', 'databases', 'أحمال كثيرة من العمليات الصغيرة والسريعة مثل الطلبات والدفع، تناسبها RDS و DynamoDB.', { related: ['olap'] }),
  g('olap', 'OLAP', 'المعالجة التحليلية', 'databases', 'استعلامات تحليلية على كميات كبيرة من البيانات، تناسبها Redshift و Athena.', { related: ['oltp', 'data-warehouse'] }),
  g('acid', 'ACID', 'خصائص المعاملات', 'databases', 'ضمانات المعاملات في القواعد العلائقية: الذرية، والاتساق، والعزل، والديمومة. أي إما أن تتم المعاملة كاملة أو لا تتم.'),
  g('pitr', 'Point-in-Time Recovery', 'الاستعادة لأي لحظة', 'databases', 'استعادة قاعدة البيانات أو الجدول إلى أي ثانية خلال فترة الاحتفاظ، مفيدة بعد حذف أو تعديل بالخطأ.', {
    aliases: ['PITR'],
    services: ['rds', 'dynamodb'],
  }),

  /* الأمان والهوية */
  g('iam', 'IAM', 'إدارة الهوية والصلاحيات', 'security', 'Identity and Access Management: تحدد من يستطيع الدخول (المستخدمون والأدوار) وماذا يستطيع أن يفعل (السياسات).', {
    services: ['iam'],
    related: ['iam-role', 'iam-policy'],
  }),
  g('iam-role', 'IAM Role', 'دور IAM', 'security', 'هوية بصلاحيات محددة يتقمّصها خادم أو خدمة أو مستخدم، وتعطي بيانات اعتماد مؤقتة بدل المفاتيح الدائمة.', {
    aliases: ['Role', 'Roles', 'IAM Roles', 'Instance Profile'],
    services: ['iam'],
  }),
  g('iam-policy', 'IAM Policy', 'سياسة الصلاحيات', 'security', 'مستند JSON يحدد العمليات المسموحة أو الممنوعة على موارد معينة.', { aliases: ['Policy', 'Policies', 'Bucket Policy', 'Key Policy'], services: ['iam'] }),
  g('least-privilege', 'Least Privilege', 'أقل الصلاحيات', 'security', 'منح كل هوية الصلاحيات التي تحتاجها فقط، فيقل الضرر إذا اختُرقت أو أخطأت.', { services: ['iam'] }),
  g('mfa', 'MFA', 'المصادقة متعددة العوامل', 'security', 'طلب دليل ثانٍ مع كلمة المرور، مثل رمز من تطبيق على الجوال، ليصعب اختراق الحساب.', { services: ['iam', 'cognito'] }),
  g('root-user', 'Root User', 'المستخدم الجذر', 'security', 'الحساب الذي أُنشئ به حساب AWS، وله صلاحيات كاملة. فعّل عليه MFA ولا تستخدمه للعمل اليومي.', { services: ['iam'] }),
  g('access-keys', 'Access Keys', 'مفاتيح الوصول', 'security', 'معرّف وسر دائمان لاستدعاء AWS برمجياً. الأفضل استبدالهما بالأدوار والبيانات المؤقتة كلما أمكن.', { aliases: ['Access Key'], services: ['iam'] }),
  g('encryption-at-rest', 'Encryption at Rest', 'التشفير أثناء التخزين', 'security', 'تشفير البيانات المحفوظة على الأقراص والحاويات وقواعد البيانات، غالباً بمفاتيح KMS.', {
    services: ['kms'],
    related: ['encryption-in-transit'],
  }),
  g('encryption-in-transit', 'Encryption in Transit', 'التشفير أثناء النقل', 'security', 'تشفير البيانات أثناء انتقالها عبر الشبكة باستخدام TLS، مثل HTTPS.', { related: ['tls'] }),
  g('tls', 'TLS', 'بروتوكول التشفير', 'security', 'البروتوكول الذي يشفر الاتصال في HTTPS. شهاداته العامة تقدمها ACM مجاناً.', { aliases: ['SSL', 'HTTPS'], services: ['acm'] }),
  g('kms-key', 'KMS Key', 'مفتاح التشفير', 'security', 'مفتاح تديره AWS KMS لتشفير البيانات، ويمكن التحكم بمن يستخدمه وتسجيل كل استخدام له.', { aliases: ['Customer managed key', 'CMK'], services: ['kms'] }),
  g('secret', 'Secret', 'سر', 'security', 'معلومة حساسة مثل كلمة مرور قاعدة البيانات أو مفتاح API. تُحفظ في Secrets Manager لا في الكود.', { aliases: ['Secrets'], services: ['secretsmanager'] }),
  g('sso', 'SSO', 'الدخول الموحد', 'security', 'تسجيل دخول واحد يفتح عدة تطبيقات أو حسابات، يقدمه IAM Identity Center للموظفين.', { aliases: ['Single Sign-On', 'IAM Identity Center'], related: ['federation'] }),
  g('federation', 'Federation', 'الهوية الموحدة', 'security', 'السماح لمستخدمين من مزود هوية خارجي (مثل حسابات الشركة أو Google) بالدخول دون إنشاء مستخدمين جدد.', {
    aliases: ['Identity Provider', 'IdP'],
    related: ['sso'],
  }),
  g('scp', 'SCP', 'سياسة التحكم بالخدمات', 'security', 'Service Control Policy في AWS Organizations: حد أقصى للصلاحيات على حسابات المؤسسة، لا يتجاوزه أي مستخدم فيها.', { aliases: ['SCPs', 'Service Control Policy'] }),
  g('ddos', 'DDoS', 'هجوم حجب الخدمة الموزع', 'security', 'إغراق الموقع بطلبات من مصادر كثيرة لإيقافه. AWS Shield يحمي منه.', { services: ['shield'] }),
  g('sql-injection', 'SQL Injection', 'حقن SQL', 'security', 'إدخال أوامر SQL خبيثة في حقول التطبيق للوصول إلى البيانات. يحجبه AWS WAF والاستعلامات المهيّأة في الكود.', { aliases: ['SQLi'], services: ['waf'] }),
  g('xss', 'XSS', 'حقن السكربتات', 'security', 'Cross-Site Scripting: حقن كود JavaScript في صفحات الموقع ليعمل في متصفحات الزوار. يحجبه WAF وترميز المخرجات.', { services: ['waf'] }),
  g('compliance', 'Compliance', 'الامتثال', 'security', 'الالتزام بالمعايير والقوانين مثل PCI DSS و ISO 27001. تقارير امتثال AWS متاحة في AWS Artifact.'),
  g('pii', 'PII', 'البيانات الشخصية', 'security', 'معلومات تحدد هوية شخص، مثل الاسم ورقم الهاتف والبطاقة. تكتشفها Amazon Macie في S3.'),

  /* الاعتمادية والتصميم */
  g('rpo', 'RPO', 'أقصى فقد مقبول للبيانات', 'reliability', 'Recovery Point Objective: أقصى مدة من البيانات يمكن تحمل فقدها عند الكارثة. RPO ساعة يعني نسخاً احتياطياً كل ساعة على الأقل.', {
    related: ['rto', 'disaster-recovery'],
  }),
  g('rto', 'RTO', 'أقصى وقت مقبول للتوقف', 'reliability', 'Recovery Time Objective: أقصى وقت مسموح لاستعادة الخدمة بعد الكارثة.', { related: ['rpo', 'disaster-recovery'] }),
  g(
    'disaster-recovery',
    'Disaster Recovery',
    'التعافي من الكوارث',
    'reliability',
    'خطة استعادة النظام بعد كارثة تصيب منطقة كاملة. استراتيجياتها من الأرخص للأسرع: Backup and Restore، و Pilot Light، و Warm Standby، و Active-Active.',
    { aliases: ['DR'], related: ['pilot-light', 'warm-standby', 'active-active'] },
  ),
  g('pilot-light', 'Pilot Light', 'الشعلة الصغيرة', 'reliability', 'استراتيجية تعافٍ يعمل فيها الحد الأدنى فقط في المنطقة الاحتياطية (مثل قاعدة البيانات المنسوخة)، وتُشغَّل بقية الموارد عند الكارثة.', {
    related: ['disaster-recovery'],
  }),
  g('warm-standby', 'Warm Standby', 'الاحتياط الدافئ', 'reliability', 'نسخة كاملة لكن بحجم مصغر تعمل دائماً في منطقة أخرى، وتُوسَّع عند الكارثة. أسرع من Pilot Light وأغلى.', { related: ['disaster-recovery'] }),
  g('active-active', 'Active-Active', 'التشغيل في الموقعين', 'reliability', 'تشغيل النظام كاملاً في أكثر من منطقة واستقبال الطلبات فيها معاً. أسرع تعافٍ وأعلى تكلفة.', {
    aliases: ['Multi-Site'],
    related: ['disaster-recovery'],
  }),
  g('decoupling', 'Loose Coupling', 'الربط المرن', 'reliability', 'فصل مكونات النظام بحيث يعمل كل منها ويتوسع ويتعطل باستقلال، غالباً بطابور أو ناقل أحداث بينها.', {
    aliases: ['Decoupling', 'Decouple'],
    services: ['sqs', 'sns', 'eventbridge'],
  }),
  g('queue', 'Queue', 'طابور', 'reliability', 'مخزن مؤقت للرسائل بين المرسل والمعالج، فلا تضيع الطلبات عند الذروة. في AWS هو SQS.', { aliases: ['Queues'], services: ['sqs'] }),
  g('pub-sub', 'Pub/Sub', 'النشر والاشتراك', 'reliability', 'نمط يرسل فيه الناشر رسالة واحدة تصل لكل المشتركين، مثل Amazon SNS.', { services: ['sns'], related: ['fan-out'] }),
  g('fan-out', 'Fan-out', 'التوزيع المتفرع', 'reliability', 'إرسال الحدث الواحد إلى عدة مستقبلين معاً، مثل موضوع SNS مشترك فيه عدة طوابير SQS.', { services: ['sns', 'sqs'] }),
  g('dlq', 'Dead-Letter Queue', 'طابور الرسائل الفاشلة', 'reliability', 'طابور تذهب إليه الرسائل التي فشلت معالجتها عدة مرات، لتحليلها لاحقاً بدل أن تضيع أو تتكرر بلا نهاية.', {
    aliases: ['DLQ'],
    services: ['sqs', 'lambda'],
  }),
  g('event-driven', 'Event-Driven', 'قائم على الأحداث', 'reliability', 'نمط تتفاعل فيه المكونات مع الأحداث (مثل رفع ملف أو طلب جديد) بدل استدعاء بعضها مباشرة.', {
    aliases: ['Event-driven architecture'],
    services: ['eventbridge', 'lambda'],
  }),
  g('idempotent', 'Idempotent', 'متكرر بلا أثر', 'reliability', 'عملية إذا نُفذت مرتين تكون النتيجة نفسها كأنها نُفذت مرة، مهمة لأن الرسائل قد تصل أكثر من مرة.', { aliases: ['Idempotency'] }),
  g('throttling', 'Throttling', 'تحديد المعدل', 'reliability', 'رفض الطلبات الزائدة عن حد معين في الثانية لحماية النظام من الضغط أو الإساءة.', { aliases: ['Rate limiting'], services: ['apigateway', 'waf'] }),
  g('microservices', 'Microservices', 'الخدمات المصغرة', 'reliability', 'تقسيم التطبيق إلى خدمات صغيرة مستقلة، لكل منها بياناتها ونشرها الخاص، تتواصل عبر واجهات أو أحداث.', { related: ['monolith'] }),
  g('monolith', 'Monolith', 'التطبيق المتكامل', 'reliability', 'تطبيق واحد كبير يحتوي كل الوظائف ويُنشر دفعة واحدة. أبسط في البداية وأصعب في التوسع لاحقاً.', { related: ['microservices'] }),
  g('stateless-app', 'Stateless Application', 'تطبيق بلا حالة', 'reliability', 'تطبيق لا يحفظ جلسات المستخدمين على الخادم نفسه بل في مخزن خارجي، فيمكن إضافة الخوادم وحذفها بحرية.', { related: ['stateless'] }),
  g('spof', 'Single Point of Failure', 'نقطة فشل وحيدة', 'reliability', 'مكوّن إذا تعطل توقف النظام كله، مثل خادم واحد أو قاعدة بلا نسخة احتياطية.', { aliases: ['SPOF'] }),
  g('horizontal-scaling', 'Horizontal Scaling', 'التوسع الأفقي', 'reliability', 'إضافة خوادم أو نسخ أكثر لتقاسم الحمل. أفضل للاعتمادية من تكبير خادم واحد.', { aliases: ['Scale out'], related: ['vertical-scaling'] }),
  g('vertical-scaling', 'Vertical Scaling', 'التوسع العمودي', 'reliability', 'تكبير الخادم نفسه بمعالج وذاكرة أكبر. له حد أقصى وغالباً يتطلب إعادة تشغيل.', { aliases: ['Scale up'], related: ['horizontal-scaling'] }),
  g('blue-green', 'Blue/Green Deployment', 'النشر الأزرق والأخضر', 'reliability', 'تشغيل بيئة جديدة كاملة بجانب الحالية ثم تحويل الحركة إليها، مع إمكانية الرجوع الفوري.', {
    aliases: ['Blue/Green'],
    services: ['codedeploy'],
  }),
  g('canary', 'Canary Deployment', 'النشر التدريجي', 'reliability', 'إرسال نسبة صغيرة من الحركة للإصدار الجديد أولاً ومراقبته، ثم زيادتها إذا كان سليماً.', { aliases: ['Canary'], services: ['codedeploy'] }),

  /* التشغيل والأتمتة */
  g('cicd', 'CI/CD', 'التكامل والنشر المستمر', 'devops', 'أتمتة بناء الكود واختباره مع كل تعديل (CI) ثم نشره تلقائياً (CD)، مثل CodePipeline و Jenkins.', { services: ['codepipeline', 'codebuild', 'jenkins'] }),
  g('iac', 'Infrastructure as Code', 'البنية ككود', 'devops', 'وصف البنية في ملفات نصية تُنشئها الأدوات بنفس الشكل في كل مرة، مثل CloudFormation و Terraform.', {
    aliases: ['IaC'],
    services: ['cloudformation', 'terraform', 'cdk'],
  }),
  g('pipeline', 'Pipeline', 'خط النشر', 'devops', 'سلسلة مراحل آلية تأخذ الكود من المستودع إلى الإنتاج: بناء، فاختبار، فنشر.', { services: ['codepipeline'] }),
  g('drift', 'Drift', 'الانحراف', 'devops', 'اختلاف الموارد الفعلية عن تعريفها في قالب البنية ككود، غالباً بسبب تعديل يدوي.', { services: ['cloudformation'] }),
  g('observability', 'Observability', 'قابلية المراقبة', 'devops', 'فهم ما يحدث داخل النظام من مخرجاته: المقاييس والسجلات والتتبع.', { services: ['cloudwatch', 'xray'] }),
  g('metric', 'Metric', 'مقياس', 'devops', 'قيمة رقمية تتغير مع الوقت، مثل استهلاك المعالج أو عدد الطلبات، تُجمع في CloudWatch.', { aliases: ['Metrics'], services: ['cloudwatch'] }),
  g('alarm', 'Alarm', 'تنبيه', 'devops', 'قاعدة في CloudWatch تراقب مقياساً وتنفذ إجراءً (إشعار أو توسع) عند تجاوزه حداً معيناً.', { aliases: ['Alarms'], services: ['cloudwatch'] }),
  g('tracing', 'Distributed Tracing', 'التتبع الموزع', 'devops', 'تتبع رحلة الطلب الواحد عبر كل الخدمات لمعرفة أين يتأخر أو يفشل، مثل AWS X-Ray.', { aliases: ['Tracing'], services: ['xray'] }),

  /* التكلفة والفوترة */
  g('pay-as-you-go', 'Pay-as-you-go', 'الدفع حسب الاستخدام', 'billing', 'تدفع مقابل ما تستهلكه فعلاً دون عقود طويلة أو دفع مسبق.', { related: ['opex'] }),
  g('data-transfer', 'Data Transfer', 'نقل البيانات', 'billing', 'رسوم انتقال البيانات. الداخل إلى AWS من الإنترنت مجاني عموماً، والخارج إلى الإنترنت أو بين المناطق يُحاسب.', {
    aliases: ['Data Transfer Out'],
    related: ['egress'],
  }),
  g('cost-allocation-tags', 'Cost Allocation Tags', 'وسوم توزيع التكلفة', 'billing', 'وسوم على الموارد (مثل Project=Sahaba) تظهر بها التكاليف مقسمة حسب المشروع أو القسم.', { aliases: ['Tags', 'Tagging'] }),
  g('tco', 'TCO', 'التكلفة الإجمالية للملكية', 'billing', 'كل تكاليف تشغيل النظام على مدى عمره: العتاد والكهرباء والموظفين والصيانة، وليس سعر الخادم فقط.'),
  g('right-sizing', 'Right-sizing', 'اختيار الحجم المناسب', 'billing', 'مطابقة حجم الموارد مع الاستخدام الفعلي لتجنب الدفع مقابل سعة زائدة. يساعد فيه Compute Optimizer.', { aliases: ['Rightsizing'] }),
  g('consolidated-billing', 'Consolidated Billing', 'الفوترة الموحدة', 'billing', 'فاتورة واحدة لكل حسابات AWS Organizations، مع تجميع الاستخدام للوصول لشرائح أسعار أرخص.'),
]

export const glossaryById: Record<string, GlossaryTerm> = Object.fromEntries(glossary.map((x) => [x.id, x]))
