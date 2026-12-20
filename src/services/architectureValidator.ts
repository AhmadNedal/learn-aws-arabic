/**
 * محرك التحليل المبني على القواعد (وضع العرض التوضيحي).
 * يفحص التصميم الفعلي فقط: كل مشكلة هنا مبنية على خدمة أو اتصال أو إعداد موجود في المخطط.
 */
import type {
  AnalysisIssue,
  AnalysisResult,
  ArchitectureChange,
  ArchitectureGraph,
  EffortLevel,
  GoalId,
  Level,
  Pillar,
  Priority,
  Recommendation,
  ServiceNode,
  Severity,
} from '@/types'
import { serviceById } from '@/data/awsServices'
import { nodeDisplayName, serviceNodes } from '@/utils/graph'

const PILLARS: Pillar[] = ['security', 'reliability', 'performance', 'scalability', 'cost', 'operations']
const PENALTY: Record<Severity, number> = { critical: 35, high: 22, medium: 12, low: 6 }

const ACTORS = new Set(['users', 'internet'])
const PUBLIC_ENTRY = new Set(['users', 'internet', 'route53', 'cloudfront', 'apigateway'])
const SERVER_COMPUTE = new Set(['ec2', 'ecs', 'eks'])
const RELATIONAL = new Set(['rds', 'aurora'])
const PRIVATE_DATA = new Set(['rds', 'aurora', 'documentdb', 'neptune', 'elasticache', 'redshift'])
const COMPUTE = new Set(['ec2', 'ecs', 'eks', 'fargate', 'lambda', 'beanstalk', 'lightsail'])
const ENCRYPTABLE = ['rds', 'aurora', 's3', 'sqs', 'ebs', 'efs', 'documentdb', 'redshift', 'sns']

interface Finding {
  issue: Omit<AnalysisIssue, 'id'> & { extraPillars?: Pillar[] }
  rec: Omit<Recommendation, 'id' | 'issueId'>
}

class Ctx {
  g: ArchitectureGraph
  services: ServiceNode[]
  byId = new Map<string, ServiceNode>()
  constructor(g: ArchitectureGraph) {
    this.g = g
    this.services = serviceNodes(g)
    for (const n of this.services) this.byId.set(n.id, n)
  }
  of(serviceId: string) {
    return this.services.filter((n) => n.data.serviceId === serviceId)
  }
  ofAny(ids: Iterable<string>) {
    const set = new Set(ids)
    return this.services.filter((n) => set.has(n.data.serviceId))
  }
  has(serviceId: string) {
    return this.services.some((n) => n.data.serviceId === serviceId)
  }
  sid(nodeId: string) {
    return this.byId.get(nodeId)?.data.serviceId
  }
  neighbors(nodeId: string) {
    return this.g.edges.flatMap((e) => (e.source === nodeId ? [e.target] : e.target === nodeId ? [e.source] : [])).filter((id) => this.byId.has(id))
  }
  incoming(nodeId: string) {
    return this.g.edges.filter((e) => e.target === nodeId).map((e) => e.source).filter((id) => this.byId.has(id))
  }
  outgoing(nodeId: string) {
    return this.g.edges.filter((e) => e.source === nodeId).map((e) => e.target).filter((id) => this.byId.has(id))
  }
  connected(a: string, b: string) {
    return this.g.edges.some((e) => (e.source === a && e.target === b) || (e.source === b && e.target === a))
  }
  name(n: ServiceNode | string) {
    const node = typeof n === 'string' ? this.byId.get(n) : n
    return node ? nodeDisplayName(node) : ''
  }
  cfg<T = unknown>(n: ServiceNode, key: string): T {
    return n.data.config?.[key] as T
  }
}

const list = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join('، ')} و${names[names.length - 1]}`)

function rec(
  title: string,
  problem: string,
  why: string,
  solution: string,
  services: string[],
  benefit: string,
  difficulty: EffortLevel,
  priority: Priority,
  changes: ArchitectureChange[] = [],
): Finding['rec'] {
  return { title, problem, why, solution, services, benefit, difficulty, priority, changes }
}

/* ------------------------------------------------------------------ القواعد */

type Rule = (c: Ctx) => Finding[]

const rules: Rule[] = [
  // 1) قاعدة بيانات قابلة للوصول من الإنترنت
  (c) => {
    const out: Finding[] = []
    for (const db of c.ofAny(PRIVATE_DATA)) {
      if (c.cfg<boolean>(db, 'publiclyAccessible')) {
        out.push({
          issue: { title: `قاعدة البيانات ${c.name(db)} قابلة للوصول من الإنترنت`, description: 'خيار Publicly Accessible مفعّل، أي أن القاعدة تحصل على عنوان عام ويمكن محاولة الاتصال بها من خارج الشبكة.', severity: 'critical', pillar: 'security', nodeIds: [db.id] },
          rec: rec(
            'أغلق الوصول العام إلى قاعدة البيانات',
            `القاعدة ${c.name(db)} مكشوفة للإنترنت.`,
            'أي قاعدة مكشوفة تصبح هدفاً لمحاولات التخمين والاستغلال، حتى مع كلمة مرور قوية.',
            'عطّل Publicly Accessible وضع القاعدة في شبكة فرعية خاصة، واسمح بالاتصال من Security Group الخاصة بالتطبيق فقط.',
            ['vpc', serviceById[db.data.serviceId]?.id ?? 'rds'],
            'تقليل سطح الهجوم بشكل كبير وحماية بيانات المستخدمين.',
            'easy',
            'essential',
            [{ type: 'updateConfig', nodeId: db.id, key: 'publiclyAccessible', value: false }],
          ),
        })
      }
      const publicCallers = c.incoming(db.id).filter((id) => PUBLIC_ENTRY.has(c.sid(id) ?? ''))
      for (const caller of publicCallers) {
        const compute = c.services.find((n) => COMPUTE.has(n.data.serviceId) && n.id !== db.id)
        const changes: ArchitectureChange[] = [{ type: 'removeEdge', source: caller, target: db.id }]
        if (compute && !c.connected(compute.id, db.id)) changes.push({ type: 'addEdge', source: compute.id, target: db.id, label: 'استعلامات' })
        out.push({
          issue: { title: `اتصال مباشر من ${c.name(caller)} إلى ${c.name(db)}`, description: 'نقطة دخول عامة تتصل بقاعدة البيانات مباشرة دون المرور بطبقة التطبيق.', severity: 'critical', pillar: 'security', nodeIds: [caller, db.id] },
          rec: rec(
            'مرّر الوصول إلى البيانات عبر طبقة التطبيق',
            `${c.name(caller)} يصل إلى ${c.name(db)} مباشرة.`,
            'طبقة التطبيق هي المكان الذي يتحقق من الصلاحيات ويصفّي المدخلات، وتجاوزها يكشف البيانات.',
            compute ? `احذف الاتصال المباشر واجعل ${c.name(compute)} الوحيد الذي يتصل بالقاعدة.` : 'احذف الاتصال المباشر وأضف خدمة حوسبة بين نقطة الدخول والقاعدة.',
            compute ? [compute.data.serviceId] : ['lambda', 'ec2'],
            'فصل واضح بين الطبقات وحماية أفضل للبيانات.',
            'medium',
            'essential',
            changes,
          ),
        })
      }
    }
    return out
  },

  // 2) غياب موازن الحمل أمام خوادم
  (c) => {
    if (c.has('elb')) return []
    const targets = c.ofAny(SERVER_COMPUTE).filter((n) => c.incoming(n.id).some((id) => PUBLIC_ENTRY.has(c.sid(id) ?? '')))
    if (targets.length === 0) return []
    const entry = c.incoming(targets[0].id).find((id) => PUBLIC_ENTRY.has(c.sid(id) ?? ''))!
    const changes: ArchitectureChange[] = [{ type: 'addNode', tempId: 'lb', serviceId: 'elb', nearNodeId: targets[0].id }]
    for (const tgt of targets) {
      for (const src of c.incoming(tgt.id).filter((id) => PUBLIC_ENTRY.has(c.sid(id) ?? ''))) changes.push({ type: 'removeEdge', source: src, target: tgt.id })
    }
    changes.push({ type: 'addEdge', source: entry, target: 'lb', label: 'HTTPS' })
    for (const tgt of targets) changes.push({ type: 'addEdge', source: 'lb', target: tgt.id, label: 'توزيع الطلبات' })
    return [
      {
        issue: {
          title: 'عدم وجود Load Balancer أمام الخوادم',
          description: `الطلبات تصل مباشرة إلى ${list(targets.map((n) => c.name(n)))} دون موازن حمل.`,
          severity: 'high',
          pillar: 'reliability',
          extraPillars: ['scalability'],
          nodeIds: targets.map((n) => n.id),
        },
        rec: rec(
          'أضف Application Load Balancer أمام طبقة التطبيق',
          'الطلبات تذهب مباشرة إلى الخوادم.',
          'بدون موازن حمل لا يمكن توزيع الطلبات على عدة خوادم، ولا تجاوز الخادم المتعطل، ولا التوسع التلقائي بسلاسة.',
          'ضع Application Load Balancer في شبكات فرعية عامة، واجعل الخوادم في شبكات خاصة خلفه مع فحوصات سلامة.',
          ['elb', 'ec2'],
          'توافر أعلى وإمكانية إضافة خوادم دون تغيير نقطة الدخول.',
          'medium',
          'essential',
          changes,
        ),
      },
    ]
  },

  // 3) خادم EC2 واحد = نقطة فشل وحيدة
  (c) => {
    const ec2 = c.of('ec2')
    if (ec2.length === 0) return []
    const total = ec2.reduce((s, n) => s + Number(c.cfg(n, 'count') ?? 1), 0)
    const anyScaling = ec2.some((n) => c.cfg<boolean>(n, 'autoScaling'))
    const out: Finding[] = []
    if (total <= 1 && !anyScaling) {
      out.push({
        issue: { title: 'وجود Single Point of Failure في طبقة الحوسبة', description: `يعمل التطبيق على خادم واحد (${c.name(ec2[0])})، وتعطله يعني توقف الخدمة.`, severity: 'high', pillar: 'reliability', extraPillars: ['scalability'], nodeIds: [ec2[0].id] },
        rec: rec(
          'شغّل الخوادم ضمن Auto Scaling Group على منطقتي توافر',
          'خادم EC2 واحد يخدم كل الطلبات.',
          'تعطّل الخادم أو منطقة التوافر يوقف التطبيق بالكامل، ولا يمكن التعامل مع زيادة الحمل.',
          'فعّل Auto Scaling بحد أدنى خادمين موزعين على منطقتي توافر خلف Load Balancer.',
          ['ec2', 'elb'],
          'استمرار الخدمة عند تعطل خادم، وتوسع تلقائي عند الذروة.',
          'medium',
          'essential',
          [
            { type: 'updateConfig', nodeId: ec2[0].id, key: 'autoScaling', value: true },
            { type: 'updateConfig', nodeId: ec2[0].id, key: 'count', value: 2 },
            { type: 'updateConfig', nodeId: ec2[0].id, key: 'multiAz', value: true },
          ],
        ),
      })
    } else if (ec2.length === 1 && !c.cfg<boolean>(ec2[0], 'multiAz')) {
      out.push({
        issue: { title: 'الخوادم في منطقة توافر واحدة', description: `خوادم ${c.name(ec2[0])} غير موزعة على أكثر من منطقة توافر.`, severity: 'medium', pillar: 'reliability', nodeIds: [ec2[0].id] },
        rec: rec(
          'وزّع الخوادم على أكثر من منطقة توافر',
          'كل الخوادم في منطقة توافر واحدة.',
          'تعطل منطقة التوافر نادر لكنه يحدث، وعندها تتوقف كل الخوادم معاً.',
          'اضبط Auto Scaling Group لتستخدم شبكات فرعية في منطقتين أو أكثر.',
          ['ec2'],
          'تحمّل فشل منطقة توافر كاملة.',
          'easy',
          'recommended',
          [{ type: 'updateConfig', nodeId: ec2[0].id, key: 'multiAz', value: true }],
        ),
      })
    }
    return out
  },

  // 4) قاعدة علائقية بدون Multi-AZ
  (c) => {
    const dbs = c.ofAny(RELATIONAL).filter((n) => !c.cfg<boolean>(n, 'multiAz'))
    if (dbs.length === 0) return []
    return [
      {
        issue: { title: `قاعدة البيانات ${list(dbs.map((n) => c.name(n)))} بدون Multi-AZ`, description: 'لا توجد نسخة احتياطية متزامنة في منطقة توافر أخرى، فتعطل المنطقة يوقف القاعدة.', severity: 'high', pillar: 'reliability', nodeIds: dbs.map((n) => n.id) },
        rec: rec(
          'فعّل Multi-AZ لقاعدة البيانات',
          'القاعدة تعمل في منطقة توافر واحدة.',
          'قاعدة البيانات غالباً هي أهم مكوّن، وتعطلها يوقف التطبيق حتى لو كانت الخوادم سليمة.',
          'فعّل Multi-AZ ليتم الاحتفاظ بنسخة احتياطية متزامنة والتحويل إليها تلقائياً عند الفشل.',
          dbs.map((n) => n.data.serviceId),
          'تحويل تلقائي عند الفشل خلال دقائق دون فقدان البيانات المؤكدة. لاحظ أن التكلفة تزيد تقريباً بقيمة خادم إضافي.',
          'easy',
          'recommended',
          dbs.map((n) => ({ type: 'updateConfig' as const, nodeId: n.id, key: 'multiAz', value: true })),
        ),
      },
    ]
  },

  // 5) النسخ الاحتياطي
  (c) => {
    const out: Finding[] = []
    const noBackup = c.ofAny(RELATIONAL).filter((n) => Number(c.cfg(n, 'backupRetention') ?? 7) === 0)
    if (noBackup.length) {
      out.push({
        issue: { title: 'عدم وجود استراتيجية للنسخ الاحتياطي', description: `مدة الاحتفاظ بالنسخ الاحتياطية في ${list(noBackup.map((n) => c.name(n)))} صفر، أي أن النسخ التلقائي معطّل.`, severity: 'critical', pillar: 'reliability', nodeIds: noBackup.map((n) => n.id) },
        rec: rec(
          'فعّل النسخ الاحتياطي التلقائي',
          'النسخ الاحتياطي التلقائي معطّل.',
          'أي حذف خاطئ أو تلف في البيانات لا يمكن التعافي منه.',
          'اضبط مدة الاحتفاظ على 7 أيام على الأقل لتتمكن من الاستعادة لأي لحظة خلال هذه المدة.',
          ['rds', 'aurora'],
          'إمكانية استعادة البيانات لأي ثانية خلال فترة الاحتفاظ.',
          'easy',
          'essential',
          noBackup.map((n) => ({ type: 'updateConfig' as const, nodeId: n.id, key: 'backupRetention', value: 7 })),
        ),
      })
    }
    const ddb = c.of('dynamodb').filter((n) => !c.cfg<boolean>(n, 'pitr'))
    if (ddb.length) {
      out.push({
        issue: { title: 'جداول DynamoDB بدون Point-in-Time Recovery', description: `الاستعادة لنقطة زمنية غير مفعلة في ${list(ddb.map((n) => c.name(n)))}.`, severity: 'medium', pillar: 'reliability', nodeIds: ddb.map((n) => n.id) },
        rec: rec(
          'فعّل Point-in-Time Recovery في DynamoDB',
          'لا يمكن استعادة الجدول إلى لحظة سابقة.',
          'كتابة خاطئة من التطبيق قد تفسد البيانات دون طريقة للرجوع.',
          'فعّل PITR لاستعادة الجدول لأي ثانية خلال آخر 35 يوماً.',
          ['dynamodb'],
          'حماية من الأخطاء البرمجية والحذف غير المقصود.',
          'easy',
          'recommended',
          ddb.map((n) => ({ type: 'updateConfig' as const, nodeId: n.id, key: 'pitr', value: true })),
        ),
      })
    }
    const s3 = c.of('s3').filter((n) => !c.cfg<boolean>(n, 'versioning'))
    if (s3.length) {
      out.push({
        issue: { title: 'Versioning غير مفعّل في S3', description: `الإصدارات السابقة للملفات غير محفوظة في ${list(s3.map((n) => c.name(n)))}.`, severity: 'low', pillar: 'reliability', nodeIds: s3.map((n) => n.id) },
        rec: rec(
          'فعّل Versioning في S3',
          'حذف ملف أو استبداله لا يمكن التراجع عنه.',
          'الأخطاء البشرية والبرمجية في رفع الملفات شائعة.',
          'فعّل Versioning مع قاعدة Lifecycle تحذف الإصدارات القديمة بعد مدة.',
          ['s3'],
          'استعادة الملفات المحذوفة أو المعدّلة بالخطأ.',
          'easy',
          'optional',
          s3.map((n) => ({ type: 'updateConfig' as const, nodeId: n.id, key: 'versioning', value: true })),
        ),
      })
    }
    return out
  },

  // 6) غياب المصادقة
  (c) => {
    const apis = c.of('apigateway').filter((n) => (c.cfg<string>(n, 'auth') ?? 'none') === 'none')
    if (apis.length === 0) return []
    if (c.has('cognito')) {
      const linked = apis.filter((a) => c.of('cognito').some((cg) => c.connected(cg.id, a.id)))
      if (linked.length === apis.length) return []
    }
    const api = apis[0]
    const changes: ArchitectureChange[] = [
      { type: 'addNode', tempId: 'auth', serviceId: 'cognito', nearNodeId: api.id },
      { type: 'addEdge', source: 'auth', target: api.id, label: 'التحقق من JWT' },
      ...apis.map((a) => ({ type: 'updateConfig' as const, nodeId: a.id, key: 'auth', value: 'cognito' })),
    ]
    return [
      {
        issue: { title: 'غياب طبقة المصادقة', description: `${c.name(api)} يقبل الطلبات دون أي مصادقة.`, severity: 'high', pillar: 'security', nodeIds: apis.map((n) => n.id) },
        rec: rec(
          'أضف مصادقة باستخدام Amazon Cognito',
          'واجهة الـ API مفتوحة لأي شخص.',
          'بدون مصادقة لا يمكن معرفة من يرسل الطلب، ولا منع إساءة الاستخدام أو الوصول لبيانات الآخرين.',
          'استخدم Cognito User Pool لتسجيل الدخول، واجعل API Gateway تتحقق من رمز JWT قبل تمرير الطلب.',
          ['cognito', 'apigateway'],
          'التحقق من هوية كل طلب وربط البيانات بأصحابها.',
          'medium',
          'essential',
          changes,
        ),
      },
    ]
  },

  // 7) التخزين المؤقت
  (c) => {
    if (c.has('elasticache')) return []
    const db = c.ofAny(RELATIONAL)[0]
    if (!db) return []
    const app = c.neighbors(db.id).map((id) => c.byId.get(id)!).find((n) => COMPUTE.has(n.data.serviceId))
    if (!app) return []
    return [
      {
        issue: { title: 'عدم وجود استراتيجية Caching', description: `كل القراءات تصل إلى ${c.name(db)} مباشرة.`, severity: 'medium', pillar: 'performance', extraPillars: ['scalability'], nodeIds: [db.id] },
        rec: rec(
          'أضف طبقة تخزين مؤقت باستخدام ElastiCache',
          'القراءات المتكررة تُرسل إلى قاعدة البيانات في كل مرة.',
          'القاعدة العلائقية تصبح عنق الزجاجة الأول مع زيادة المستخدمين، وتوسيعها مكلف.',
          `أضف ElastiCache واستخدم نمط Cache-Aside في ${c.name(app)} للبيانات التي تُقرأ كثيراً.`,
          ['elasticache'],
          'زمن استجابة أقل بكثير وتخفيف كبير لحمل القاعدة.',
          'medium',
          'recommended',
          [
            { type: 'addNode', tempId: 'cache', serviceId: 'elasticache', nearNodeId: db.id },
            { type: 'addEdge', source: app.id, target: 'cache', label: 'قراءة مؤقتة' },
          ],
        ),
      },
    ]
  },

  // 8) شبكة توصيل المحتوى
  (c) => {
    if (c.has('cloudfront')) return []
    const out: Finding[] = []
    const s3Direct = c.of('s3').find((s) => c.incoming(s.id).some((id) => ['users', 'internet', 'route53'].includes(c.sid(id) ?? '')))
    if (s3Direct) {
      const src = c.incoming(s3Direct.id).find((id) => ['users', 'internet', 'route53'].includes(c.sid(id) ?? ''))!
      out.push({
        issue: { title: 'تقديم الملفات من S3 مباشرة للمستخدمين', description: `المستخدمون يصلون إلى ${c.name(s3Direct)} دون CDN، وهذا يتطلب غالباً جعل الـ Bucket عاماً.`, severity: 'medium', pillar: 'performance', extraPillars: ['security', 'cost'], nodeIds: [s3Direct.id] },
        rec: rec(
          'قدّم المحتوى عبر CloudFront مع Origin Access Control',
          'الملفات تُقدَّم من S3 مباشرة.',
          'المستخدمون البعيدون يعانون من بطء، وتكلفة نقل البيانات أعلى، والـ Bucket مكشوف.',
          'أضف CloudFront أمام S3، وفعّل OAC، وأبقِ حظر الوصول العام مفعّلاً على الـ Bucket.',
          ['cloudfront', 's3'],
          'تحميل أسرع عالمياً، و HTTPS، وحماية الـ Bucket.',
          'easy',
          'recommended',
          [
            { type: 'addNode', tempId: 'cdn', serviceId: 'cloudfront', nearNodeId: s3Direct.id },
            { type: 'removeEdge', source: src, target: s3Direct.id },
            { type: 'addEdge', source: src, target: 'cdn', label: 'HTTPS' },
            { type: 'addEdge', source: 'cdn', target: s3Direct.id, label: 'OAC' },
            { type: 'updateConfig', nodeId: s3Direct.id, key: 'blockPublicAccess', value: true },
          ],
        ),
      })
    } else {
      const lb = c.of('elb').find((n) => c.cfg<string>(n, 'scheme') !== 'internal' && c.incoming(n.id).some((id) => ['users', 'internet', 'route53'].includes(c.sid(id) ?? '')))
      if (lb) {
        const src = c.incoming(lb.id).find((id) => ['users', 'internet', 'route53'].includes(c.sid(id) ?? ''))!
        out.push({
          issue: { title: 'لا توجد طبقة CDN أمام التطبيق', description: `كل الطلبات، بما فيها الملفات الثابتة، تصل إلى ${c.name(lb)}.`, severity: 'low', pillar: 'performance', nodeIds: [lb.id] },
          rec: rec(
            'ضع CloudFront أمام موازن الحمل',
            'لا يوجد تخزين مؤقت على الحافة.',
            'الملفات الثابتة تستهلك موارد الخوادم دون داعٍ، والمستخدمون البعيدون يلاحظون البطء.',
            'أضف CloudFront بسلوكين: تخزين مؤقت طويل للملفات الثابتة، وتمرير مسارات API بدون تخزين.',
            ['cloudfront'],
            'أداء أفضل وحمل أقل على الخوادم وحماية على الحافة.',
            'easy',
            'optional',
            [
              { type: 'addNode', tempId: 'cdn', serviceId: 'cloudfront', nearNodeId: lb.id },
              { type: 'removeEdge', source: src, target: lb.id },
              { type: 'addEdge', source: src, target: 'cdn', label: 'HTTPS' },
              { type: 'addEdge', source: 'cdn', target: lb.id, label: 'Origin' },
            ],
          ),
        })
      }
    }
    return out
  },

  // 9) جدار حماية WAF
  (c) => {
    if (c.has('waf')) return []
    const entries = [...c.of('cloudfront'), ...c.of('apigateway'), ...c.of('elb').filter((n) => c.cfg<string>(n, 'scheme') !== 'internal')]
    if (entries.length === 0) return []
    const target = entries[0]
    return [
      {
        issue: { title: 'نقاط الدخول العامة بدون جدار حماية', description: `${c.name(target)} يستقبل طلبات الإنترنت دون فحص للهجمات الشائعة.`, severity: 'medium', pillar: 'security', nodeIds: entries.map((n) => n.id) },
        rec: rec(
          'اربط AWS WAF بنقطة الدخول',
          'لا يوجد فحص للطلبات الضارة.',
          'التطبيقات العامة تتعرض باستمرار لمحاولات SQL Injection و XSS والروبوتات وسيل الطلبات.',
          `أنشئ Web ACL بالقواعد المُدارة الأساسية وقاعدة لتحديد المعدل، واربطها بـ ${c.name(target)}.`,
          ['waf'],
          'حجب الهجمات الشائعة قبل وصولها للتطبيق.',
          'easy',
          'recommended',
          [
            { type: 'addNode', tempId: 'waf', serviceId: 'waf', nearNodeId: target.id },
            { type: 'addEdge', source: 'waf', target: target.id, label: 'فحص الطلبات' },
          ],
        ),
      },
    ]
  },

  // 10) غياب المراقبة
  (c) => {
    if (c.has('cloudwatch')) return []
    const workloads = c.services.filter((n) => COMPUTE.has(n.data.serviceId) || n.data.serviceId === 'apigateway' || RELATIONAL.has(n.data.serviceId))
    if (workloads.length === 0) return []
    const changes: ArchitectureChange[] = [{ type: 'addNode', tempId: 'cw', serviceId: 'cloudwatch', nearNodeId: workloads[0].id }]
    for (const w of workloads.slice(0, 3)) changes.push({ type: 'addEdge', source: w.id, target: 'cw', label: 'مقاييس وسجلات' })
    return [
      {
        issue: { title: 'غياب نظام المراقبة', description: 'لا توجد خدمة لجمع المقاييس والسجلات أو للتنبيه عند حدوث مشكلة.', severity: 'high', pillar: 'operations', nodeIds: workloads.map((n) => n.id) },
        rec: rec(
          'أضف Amazon CloudWatch للمقاييس والسجلات والتنبيهات',
          'لا توجد مراقبة للتطبيق.',
          'بدون مراقبة ستعرف بالأعطال من شكاوى المستخدمين، ولن تجد ما يساعدك في تحديد السبب.',
          'اجمع السجلات في CloudWatch Logs، وأنشئ تنبيهات على الأخطاء وزمن الاستجابة، وأرسلها إلى الفريق عبر SNS.',
          ['cloudwatch', 'sns'],
          'اكتشاف الأعطال مبكراً وتسريع حلها.',
          'easy',
          'essential',
          changes,
        ),
      },
    ]
  },

  // 11) حظر الوصول العام في S3
  (c) => {
    const open = c.of('s3').filter((n) => c.cfg<boolean>(n, 'blockPublicAccess') === false)
    if (open.length === 0) return []
    return [
      {
        issue: { title: 'حظر الوصول العام معطّل في S3', description: `${list(open.map((n) => c.name(n)))} يسمح بسياسات وصول عامة.`, severity: 'high', pillar: 'security', nodeIds: open.map((n) => n.id) },
        rec: rec(
          'فعّل Block Public Access في S3',
          'الـ Bucket قد يصبح عاماً بسياسة واحدة خاطئة.',
          'تسريبات البيانات من Buckets مكشوفة من أشهر الحوادث الأمنية في السحابة.',
          'فعّل حظر الوصول العام، وقدّم المحتوى العام عبر CloudFront مع OAC أو Presigned URLs.',
          ['s3', 'cloudfront'],
          'منع التسريب غير المقصود للملفات.',
          'easy',
          'essential',
          open.map((n) => ({ type: 'updateConfig' as const, nodeId: n.id, key: 'blockPublicAccess', value: true })),
        ),
      },
    ]
  },

  // 12) التشفير
  (c) => {
    const plain = c.ofAny(ENCRYPTABLE).filter((n) => c.cfg<boolean>(n, 'encryption') === false)
    if (plain.length === 0) return []
    return [
      {
        issue: { title: 'تخزين بيانات بدون تشفير', description: `التشفير معطّل في ${list(plain.map((n) => c.name(n)))}.`, severity: 'high', pillar: 'security', nodeIds: plain.map((n) => n.id) },
        rec: rec(
          'فعّل التشفير أثناء التخزين',
          'البيانات مخزنة دون تشفير.',
          'التشفير متطلب أساسي في أغلب معايير الامتثال، ويحمي البيانات حتى لو تسربت النسخ أو الأقراص.',
          'فعّل التشفير بمفاتيح AWS المُدارة أو بمفاتيح KMS خاصة بك عند الحاجة لتحكم أكبر.',
          ['kms'],
          'حماية البيانات المخزنة والالتزام بالمعايير، دون أثر ملحوظ في الأداء.',
          'easy',
          'essential',
          plain.map((n) => ({ type: 'updateConfig' as const, nodeId: n.id, key: 'encryption', value: true })),
        ),
      },
    ]
  },

  // 13) طوابير الرسائل الفاشلة
  (c) => {
    const out: Finding[] = []
    const queues = c.of('sqs').filter((n) => !c.cfg<boolean>(n, 'dlq'))
    if (queues.length) {
      out.push({
        issue: { title: 'طوابير SQS بدون Dead-Letter Queue', description: `الرسائل الفاشلة في ${list(queues.map((n) => c.name(n)))} ستُعاد معالجتها بلا نهاية أو تضيع بعد انتهاء مدة الاحتفاظ.`, severity: 'medium', pillar: 'reliability', nodeIds: queues.map((n) => n.id) },
        rec: rec(
          'أضف Dead-Letter Queue لكل طابور',
          'لا يوجد مكان للرسائل التي تفشل معالجتها.',
          'رسالة واحدة معطوبة قد تستهلك المعالجة مراراً، والرسائل الفاشلة قد تختفي دون أن يلاحظها أحد.',
          'أنشئ DLQ مع maxReceiveCount مناسب (مثلاً 5)، وأضف تنبيهاً عندما تحتوي رسائل.',
          ['sqs', 'cloudwatch'],
          'عزل الرسائل الفاشلة للتحقيق دون تعطيل المعالجة.',
          'easy',
          'recommended',
          queues.map((n) => ({ type: 'updateConfig' as const, nodeId: n.id, key: 'dlq', value: true })),
        ),
      })
    }
    // S3 → Lambda مباشرة
    for (const s3 of c.of('s3')) {
      const fn = c.outgoing(s3.id).find((id) => c.sid(id) === 'lambda')
      if (!fn) continue
      out.push({
        issue: { title: 'معالجة أحداث S3 مباشرة دون طابور', description: `${c.name(s3)} يستدعي ${c.name(fn)} مباشرة عند كل رفع.`, severity: 'low', pillar: 'reliability', extraPillars: ['scalability'], nodeIds: [s3.id, fn] },
        rec: rec(
          'ضع SQS بين S3 و Lambda',
          'لا يوجد مخزن مؤقت بين الحدث والمعالجة.',
          'عند رفع آلاف الملفات دفعة واحدة قد تصل Lambda إلى حد التزامن، وإعادة المحاولة محدودة.',
          'أرسل إشعارات S3 إلى طابور SQS، واجعل Lambda تستهلك الرسائل على دفعات مع DLQ.',
          ['sqs'],
          'امتصاص الذروات والتحكم في سرعة المعالجة وعدم فقدان أي ملف.',
          'easy',
          'optional',
          [
            { type: 'addNode', tempId: 'q', serviceId: 'sqs', nearNodeId: fn },
            { type: 'removeEdge', source: s3.id, target: fn },
            { type: 'addEdge', source: s3.id, target: 'q', label: 'إشعار حدث' },
            { type: 'addEdge', source: 'q', target: fn, label: 'دفعات رسائل' },
          ],
        ),
      })
      break
    }
    return out
  },

  // 14) إدارة الأسرار
  (c) => {
    if (c.has('secretsmanager')) return []
    const db = c.ofAny(RELATIONAL)[0]
    if (!db) return []
    const app = c.neighbors(db.id).map((id) => c.byId.get(id)!).find((n) => COMPUTE.has(n.data.serviceId))
    if (!app) return []
    return [
      {
        issue: { title: 'لا توجد إدارة آمنة لكلمة مرور قاعدة البيانات', description: `لم يظهر في التصميم مكان آمن لتخزين بيانات اعتماد ${c.name(db)}.`, severity: 'low', pillar: 'security', nodeIds: [app.id, db.id] },
        rec: rec(
          'خزّن بيانات الاعتماد في AWS Secrets Manager',
          'كلمة مرور القاعدة غالباً في ملف إعداد أو متغير بيئة.',
          'الأسرار في الكود أو الإعدادات تتسرب بسهولة ونادراً ما تُغيَّر.',
          `اجعل ${c.name(app)} يقرأ كلمة المرور من Secrets Manager وقت التشغيل، وفعّل التدوير التلقائي.`,
          ['secretsmanager'],
          'لا أسرار في الكود، وتدوير تلقائي دون توقف.',
          'easy',
          'optional',
          [
            { type: 'addNode', tempId: 'sec', serviceId: 'secretsmanager', nearNodeId: app.id },
            { type: 'addEdge', source: app.id, target: 'sec', label: 'قراءة بيانات الاعتماد' },
          ],
        ),
      },
    ]
  },

  // 15) الشبكة الخاصة VPC
  (c) => {
    const needsVpc = c.services.filter((n) => ['ec2', 'rds', 'aurora', 'elasticache', 'documentdb', 'neptune'].includes(n.data.serviceId))
    if (needsVpc.length === 0) return []
    const hasVpc = c.g.nodes.some((n) => n.type === 'zone' && (n.data as { kind: string }).kind === 'vpc') || c.has('vpc')
    if (hasVpc) return []
    return [
      {
        issue: { title: 'العزل الشبكي غير موضّح في التصميم', description: `الخدمات ${list(needsVpc.slice(0, 3).map((n) => c.name(n)))} تعمل داخل شبكة VPC، لكن التصميم لا يوضح الشبكات الفرعية العامة والخاصة.`, severity: 'low', pillar: 'security', nodeIds: needsVpc.map((n) => n.id) },
        rec: rec(
          'وضّح حدود VPC والشبكات الفرعية',
          'التصميم لا يبيّن ما هو عام وما هو خاص.',
          'وضع الموارد الحساسة في شبكات خاصة من أهم قرارات الأمان، ويجب أن يكون واضحاً للفريق.',
          'من «عناصر التصميم» أضف حاوية VPC، وشبكة فرعية عامة لموازن الحمل، وشبكة خاصة للخوادم وقاعدة البيانات.',
          ['vpc', 'natgateway'],
          'تصميم أوضح وفصل صريح بين الطبقات.',
          'easy',
          'recommended',
        ),
      },
    ]
  },

  // 16) سجلات التدقيق
  (c) => {
    if (c.has('cloudtrail') || c.services.length < 4) return []
    return [
      {
        issue: { title: 'لا يوجد سجل تدقيق للعمليات', description: 'التصميم لا يتضمن AWS CloudTrail لتسجيل من يغيّر الموارد ومتى.', severity: 'low', pillar: 'security', extraPillars: ['operations'], nodeIds: [] },
        rec: rec(
          'فعّل AWS CloudTrail',
          'لا يوجد تسجيل لعمليات API في الحساب.',
          'عند حادث أمني أو تغيير غير متوقع ستحتاج معرفة ما حدث بدقة.',
          'أنشئ Trail يغطي كل المناطق ويحفظ السجلات في S3 محمي، مع التحقق من سلامة الملفات.',
          ['cloudtrail'],
          'قدرة على التحقيق والتدقيق والامتثال.',
          'easy',
          'optional',
          [{ type: 'addNode', tempId: 'trail', serviceId: 'cloudtrail' }],
        ),
      },
    ]
  },

  // 17) إعدادات مفردة متفرقة
  (c) => {
    const out: Finding[] = []
    const lbSingle = c.of('elb').filter((n) => c.cfg<boolean>(n, 'multiAz') === false)
    if (lbSingle.length) {
      out.push({
        issue: { title: 'موازن الحمل في منطقة توافر واحدة', description: `${c.name(lbSingle[0])} مضبوط على منطقة توافر واحدة.`, severity: 'high', pillar: 'reliability', nodeIds: lbSingle.map((n) => n.id) },
        rec: rec('شغّل موازن الحمل على منطقتي توافر على الأقل', 'الموازن في منطقة واحدة.', 'الموازن نفسه يصبح نقطة فشل وحيدة.', 'اختر شبكتين فرعيتين في منطقتين مختلفتين عند إنشاء الموازن.', ['elb'], 'استمرار الخدمة عند تعطل منطقة توافر.', 'easy', 'essential', lbSingle.map((n) => ({ type: 'updateConfig' as const, nodeId: n.id, key: 'multiAz', value: true }))),
      })
    }
    const cfNoHttps = c.of('cloudfront').filter((n) => c.cfg<boolean>(n, 'https') === false)
    if (cfNoHttps.length) {
      out.push({
        issue: { title: 'CloudFront لا يجبر HTTPS', description: 'يمكن الوصول إلى المحتوى عبر HTTP غير المشفر.', severity: 'medium', pillar: 'security', nodeIds: cfNoHttps.map((n) => n.id) },
        rec: rec('أجبر HTTPS في CloudFront', 'الاتصال قد يتم دون تشفير.', 'البيانات المرسلة عبر HTTP يمكن اعتراضها أو تعديلها.', 'اضبط Viewer Protocol Policy على Redirect HTTP to HTTPS مع شهادة ACM.', ['cloudfront', 'acm'], 'تشفير كل الاتصالات.', 'easy', 'recommended', cfNoHttps.map((n) => ({ type: 'updateConfig' as const, nodeId: n.id, key: 'https', value: true }))),
      })
    }
    const cfNoOac = c.of('cloudfront').filter((n) => c.cfg<boolean>(n, 'oac') === false && c.outgoing(n.id).some((id) => c.sid(id) === 's3'))
    if (cfNoOac.length) {
      out.push({
        issue: { title: 'S3 خلف CloudFront بدون Origin Access Control', description: 'يمكن تجاوز CloudFront والوصول إلى الـ Bucket مباشرة.', severity: 'medium', pillar: 'security', nodeIds: cfNoOac.map((n) => n.id) },
        rec: rec('فعّل Origin Access Control', 'الـ Bucket لا يقتصر على CloudFront.', 'تجاوز CloudFront يعني تجاوز WAF والتخزين المؤقت وتسجيل الوصول.', 'فعّل OAC واجعل سياسة الـ Bucket تسمح لتوزيع CloudFront فقط.', ['cloudfront', 's3'], 'نقطة دخول واحدة محمية للمحتوى.', 'easy', 'recommended', cfNoOac.map((n) => ({ type: 'updateConfig' as const, nodeId: n.id, key: 'oac', value: true }))),
      })
    }
    return out
  },

  // 18) التكلفة
  (c) => {
    const out: Finding[] = []
    const ec2 = c.of('ec2').filter((n) => c.cfg<string>(n, 'pricing') === 'on-demand' && (Number(c.cfg(n, 'count') ?? 1) >= 2 || c.cfg<boolean>(n, 'autoScaling')))
    if (ec2.length) {
      out.push({
        issue: { title: 'خوادم دائمة بتسعير On-Demand', description: `${list(ec2.map((n) => c.name(n)))} تعمل باستمرار بأعلى نموذج تسعير.`, severity: 'low', pillar: 'cost', nodeIds: ec2.map((n) => n.id) },
        rec: rec(
          'استخدم Savings Plans للحمل الأساسي الثابت',
          'الحد الأدنى من الخوادم يعمل طوال الوقت بتسعير On-Demand.',
          'الأحمال الثابتة على On-Demand تكلّف أكثر بكثير من الحاجة.',
          'التزم بـ Compute Savings Plan يغطي الحد الأدنى من الخوادم، واترك الذروات على On-Demand أو Spot.',
          ['ec2'],
          'خفض ملحوظ في تكلفة الحوسبة دون تغيير البنية.',
          'easy',
          'optional',
          ec2.map((n) => ({ type: 'updateConfig' as const, nodeId: n.id, key: 'pricing', value: 'savings' })),
        ),
      })
    }
    const s3 = c.of('s3').filter((n) => !c.cfg<boolean>(n, 'lifecycle') && c.cfg<string>(n, 'storageClass') === 'standard')
    if (s3.length && c.services.length >= 3) {
      out.push({
        issue: { title: 'لا توجد قواعد Lifecycle لبيانات S3', description: `كل البيانات في ${list(s3.map((n) => c.name(n)))} تبقى في الفئة Standard مهما قدمت.`, severity: 'low', pillar: 'cost', nodeIds: s3.map((n) => n.id) },
        rec: rec('أضف قواعد Lifecycle أو استخدم Intelligent-Tiering', 'البيانات القديمة تُخزّن بأعلى سعر.', 'كثير من الملفات لا يُقرأ بعد أسابيع من رفعه.', 'انقل البيانات بعد 30 يوماً إلى Standard-IA ثم إلى Glacier، أو استخدم Intelligent-Tiering.', ['s3', 'glacier'], 'تخفيض تكلفة التخزين على المدى الطويل.', 'easy', 'optional', s3.map((n) => ({ type: 'updateConfig' as const, nodeId: n.id, key: 'lifecycle', value: true }))),
      })
    }
    return out
  },

  // 20) جدار ناري للمرور الخارج عبر NAT
  (c) => {
    if (c.has('networkfirewall')) return []
    const nat = c.of('natgateway')[0]
    if (!nat) return []
    const callers = c.incoming(nat.id)
    const changes: ArchitectureChange[] = [{ type: 'addNode', tempId: 'fw', serviceId: 'networkfirewall', nearNodeId: nat.id }]
    for (const src of callers) {
      changes.push({ type: 'removeEdge', source: src, target: nat.id })
      changes.push({ type: 'addEdge', source: src, target: 'fw', label: 'فحص المرور الخارج' })
    }
    changes.push({ type: 'addEdge', source: 'fw', target: nat.id, label: 'المرور المسموح' })
    return [
      {
        issue: { title: 'المرور الخارج إلى الإنترنت بدون جدار ناري', description: `الموارد تخرج للإنترنت عبر ${c.name(nat)} دون فحص أو تقييد للوجهات.`, severity: 'low', pillar: 'security', nodeIds: [nat.id, ...callers] },
        rec: rec(
          'أضف AWS Network Firewall قبل NAT Gateway',
          'أي خادم في الشبكة الخاصة يستطيع الاتصال بأي عنوان على الإنترنت.',
          'إذا اختُرق خادم يمكنه تسريب البيانات أو الاتصال بخوادم ضارة دون أن يمنعه شيء.',
          'وجّه المرور الخارج عبر Network Firewall، واسمح فقط بالنطاقات التي يحتاجها التطبيق (مثل مستودعات التحديثات وخدمات AWS).',
          ['networkfirewall', 'natgateway'],
          'تحكم كامل بما يخرج من شبكتك، وسجل لكل محاولة مرفوضة.',
          'medium',
          'optional',
          changes,
        ),
      },
    ]
  },

  // 19) خدمات غير متصلة
  (c) => {
    if (c.services.length < 2) return []
    const SUPPORT = new Set(['iam', 'cloudtrail', 'guardduty', 'securityhub', 'config', 'kms', 'shield', 'acm', 'cloudformation', 'cdk', 'codepipeline', 'codebuild', 'codedeploy', 'firewallmanager', 'terraform', 'ansible', 'docker'])
    const isolated = c.services.filter((n) => !SUPPORT.has(n.data.serviceId) && !ACTORS.has(n.data.serviceId) && c.neighbors(n.id).length === 0)
    if (isolated.length === 0) return []
    return [
      {
        issue: { title: 'خدمات غير متصلة بباقي التصميم', description: `${list(isolated.map((n) => c.name(n)))} لا ترتبط بأي خدمة أخرى، فلا يتضح دورها في تدفق البيانات.`, severity: 'low', pillar: 'operations', nodeIds: isolated.map((n) => n.id) },
        rec: rec(
          'اربط كل خدمة بدورها في التصميم',
          'بعض الخدمات معزولة في المخطط.',
          'المخطط الواضح هو توثيق للفريق، والخدمة المعزولة إما زائدة أو ينقصها اتصال.',
          'اسحب من نقطة الاتصال إلى الخدمة المرتبطة، واكتب وصفاً للاتصال، أو احذف الخدمة إن لم تكن ضرورية.',
          [],
          'مخطط أوضح وفهم أدق لتدفق البيانات.',
          'easy',
          'optional',
        ),
      },
    ]
  },
]

/* ---------------------------------------------------------------- الملخص */

function describe(c: Ctx): { summary: string; dataFlow: string[] } {
  const svcCount = c.services.filter((n) => !ACTORS.has(n.data.serviceId)).length
  const has = (ids: string[]) => ids.some((id) => c.has(id))
  let pattern = 'بنية مختلطة'
  if (has(['lambda']) && !has(['ec2', 'ecs', 'eks'])) pattern = 'بنية بدون خوادم (Serverless)'
  else if (has(['ecs', 'eks', 'fargate'])) pattern = 'بنية قائمة على الحاويات'
  else if (has(['ec2', 'beanstalk', 'lightsail'])) pattern = 'بنية تقليدية قائمة على الخوادم'
  else if (has(['glue', 'athena', 'redshift', 'quicksight'])) pattern = 'بنية لتحليل البيانات'
  else if (has(['s3', 'cloudfront']) && !has([...COMPUTE])) pattern = 'بنية لتقديم المحتوى الثابت'
  if (has(['eventbridge', 'sns', 'sqs']) && has(['lambda'])) pattern += ' تعتمد على الأحداث والرسائل'

  const entries = c.services.filter((n) => c.incoming(n.id).length === 0 && c.outgoing(n.id).length > 0)
  const dbs = c.services.filter((n) => serviceById[n.data.serviceId]?.traits.includes('database') || n.data.serviceId === 's3')

  const parts = [`يتكون التصميم من ${svcCount} ${svcCount === 1 ? 'خدمة' : svcCount === 2 ? 'خدمتين' : svcCount <= 10 ? 'خدمات' : 'خدمة'} و${c.g.edges.length} ${c.g.edges.length === 1 ? 'اتصال' : 'اتصالات'}، وهو ${pattern}.`]
  if (entries.length) parts.push(`تبدأ الطلبات من ${list(entries.slice(0, 3).map((n) => c.name(n)))}.`)
  if (dbs.length) parts.push(`وتُحفظ البيانات في ${list(dbs.slice(0, 3).map((n) => c.name(n)))}.`)

  // تدفق البيانات: قائمة القفزات بترتيب الاجتياز من نقاط البداية
  const dataFlow: string[] = []
  const visited = new Set<string>()
  const queue = entries.length ? entries.map((n) => n.id) : c.services.slice(0, 1).map((n) => n.id)
  while (queue.length && dataFlow.length < 10) {
    const id = queue.shift()!
    if (visited.has(id)) continue
    visited.add(id)
    for (const e of c.g.edges.filter((x) => x.source === id)) {
      const target = c.byId.get(e.target)
      if (!target) continue
      const role = serviceById[target.data.serviceId]?.role ?? ''
      const label = e.data?.label ? ` عبر «${e.data.label}»` : ''
      dataFlow.push(`من ${c.name(id)} إلى ${c.name(target)}${label}: ${role}.`)
      if (!visited.has(target.id)) queue.push(target.id)
    }
  }
  return { summary: parts.join(' '), dataFlow }
}

/* ----------------------------------------------------------------- التشغيل */

export function analyzeWithRules(graph: ArchitectureGraph, level: Level = 'beginner', goals: GoalId[] = []): AnalysisResult {
  const c = new Ctx(graph)
  const findings = rules.flatMap((r) => r(c))

  const issues: AnalysisIssue[] = []
  const recommendations: Recommendation[] = []
  const penalties: Record<Pillar, number> = { security: 0, reliability: 0, performance: 0, scalability: 0, cost: 0, operations: 0 }
  const notes: Record<Pillar, string[]> = { security: [], reliability: [], performance: [], scalability: [], cost: [], operations: [] }

  findings.forEach((f, i) => {
    const id = `i${i + 1}`
    const { extraPillars, ...issue } = f.issue
    issues.push({ id, ...issue })
    recommendations.push({ id: `r${i + 1}`, issueId: id, ...f.rec })
    penalties[issue.pillar] += PENALTY[issue.severity]
    notes[issue.pillar].push(issue.title)
    for (const p of extraPillars ?? []) {
      penalties[p] += Math.round(PENALTY[issue.severity] * 0.6)
      notes[p].push(issue.title)
    }
  })

  const scores = Object.fromEntries(PILLARS.map((p) => [p, Math.max(15, 100 - penalties[p])])) as Record<Pillar, number>
  const scoreNotes = Object.fromEntries(
    PILLARS.map((p) => [p, notes[p].length ? `تأثر التقييم بـ: ${notes[p].slice(0, 3).join('، ')}.` : 'لم نرصد مشاكل واضحة في هذا الجانب ضمن حدود ما يظهر في التصميم.']),
  ) as Record<Pillar, string>

  const sevOrder: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 }
  const prOrder: Record<Priority, number> = { essential: 0, recommended: 1, optional: 2 }
  issues.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity])
  recommendations.sort((a, b) => prOrder[a.priority] - prOrder[b.priority])

  const { summary, dataFlow } = describe(c)

  const resourceIds = [...new Set(recommendations.flatMap((r) => r.services))].filter((id) => serviceById[id]?.learnable).slice(0, 6)
  const learningResources = resourceIds.map((serviceId) => ({
    serviceId,
    reason: `تعتمد عليها توصية «${recommendations.find((r) => r.services.includes(serviceId))?.title ?? ''}».`,
  }))

  const assumptions = [
    'نفترض أن اتجاه الأسهم في المخطط يمثل اتجاه الطلبات أو تدفق البيانات.',
    'التقييم مبني على الخدمات والإعدادات الظاهرة فقط، ولا يعرف حجم الحمل الفعلي أو متطلبات العمل.',
  ]
  if (level === 'beginner') assumptions.push('رتّبنا التوصيات بحيث تبدأ بالأساسيات الأهم لمستوى المبتدئ.')
  if (goals.includes('security')) assumptions.push('بما أن الأمان من أهدافك، ركّزنا على توصيات الأمان أولاً ضمن نفس الأولوية.')

  const essential = recommendations.filter((r) => r.priority === 'essential').length
  const improvedExplanation = recommendations.length
    ? `التصميم المقترح يعالج ${recommendations.length} ${recommendations.length <= 10 ? 'نقاط' : 'نقطة'}، ${essential === 0 ? 'وكلها تحسينات إضافية وليست ضرورية' : essential === 1 ? 'منها تحسين واحد ضروري' : `منها ${essential} تحسينات ضرورية`}. ${recommendations
        .slice(0, 3)
        .map((r) => `${r.title}: ${r.benefit}`)
        .join(' ')}`
    : 'التصميم الحالي متوازن ضمن حدود هذا التحليل، ولا توجد تغييرات مقترحة.'

  if (goals.includes('security')) {
    recommendations.sort((a, b) => prOrder[a.priority] - prOrder[b.priority] || Number(issueById(issues, b.issueId)?.pillar === 'security') - Number(issueById(issues, a.issueId)?.pillar === 'security'))
  }

  return { mode: 'demo', createdAt: Date.now(), summary, dataFlow, scores, scoreNotes, issues, recommendations, improvedExplanation, learningResources, assumptions }
}

function issueById(issues: AnalysisIssue[], id?: string) {
  return issues.find((i) => i.id === id)
}

export function overallScore(scores: Record<Pillar, number>): number {
  const vals = Object.values(scores)
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length)
}
