import type { LearningPath, Lesson, LessonBlock } from '@/types'

/**
 * The Kubernetes track: orchestration from zero, then Amazon EKS. Rich lessons (text, code samples and tips) with
 * hands-on missions in the Kubernetes lab (/k8s-lab). It follows the Docker path, which ends with the image in Amazon ECR.
 * Lesson text is Arabic content shown to learners; code samples stay in English.
 */

const text = (t: string): LessonBlock => ({ kind: 'text', text: t })
const code = (c: string, caption?: string): LessonBlock => ({ kind: 'code', code: c, caption })
const tip = (t: string): LessonBlock => ({ kind: 'tip', text: t })

const lesson = (id: string, title: string, minutes: number, summary: string, body: LessonBlock[]): Lesson => ({ id, title, type: 'concept', minutes, summary, body })
const lab = (id: string, title: string, minutes: number, group: string): Lesson => ({ id, title, type: 'lab', minutes, lab: { route: '/k8s-lab', group } })

export const k8sPath: LearningPath = {
  id: 'kubernetes',
  title: 'Kubernetes وAmazon EKS',
  description:
    'بعد ما تعلّمت Docker، الخطوة الجاية إدارة حاويات كثيرة على أكثر من خادم. بهالمسار بتفهم Kubernetes من الأساس: الـ Pods والـ Deployments والـ Services، والتحديث بدون توقف، والرجوع عن نسخة خربانة، والأسرار. وبعدين بتنقل كل هالشي لـ Amazon EKS على AWS. كل وحدة معها مهام عملية في مختبر Kubernetes داخل المنصة.',
  difficulty: 'intermediate',
  hours: 7,
  tags: ['devops'],
  services: ['eks', 'ecr', 'elb', 'iam'],
  challenges: [],
  modules: [
    {
      id: 'k8s-m1',
      title: 'ليش Kubernetes؟',
      lessons: [
        lesson(
          'k8s-why',
          'من حاوية وحدة لمئات الحاويات',
          10,
          'Docker ممتاز لتشغيل حاوية على جهاز واحد. بس لما يصير عندك عشرات الحاويات على عدة خوادم، بتحتاج حدا يقرر وين تشتغل كل حاوية، ويبدّل أي وحدة بتوقف، ويوزّع الطلبات عليها، ويحدّثها بدون ما يوقف الموقع. هاد شغل منسّق الحاويات (Orchestrator)، وأشهرها Kubernetes.',
          [
            text(
              'الفكرة الأساسية بـ Kubernetes إنك بتوصف الحالة اللي بدك إياها، مش الخطوات. بتحكيله مثلاً: «بدي 3 نسخ من تطبيقي بالصورة الفلانية». وهو بضل يقارن الحالة الحالية بالمطلوبة ويصلّح أي فرق: نسخة وقفت؟ بيشغّل بدالها. خادم خرب؟ بينقل النسخ لخادم ثاني.',
            ),
            text('هاد بيعطيك: إصلاح ذاتي (Self-healing)، وتوسّع بأمر واحد أو تلقائياً، وتحديث تدريجي بدون توقف مع رجوع سريع، واكتشاف الخدمات وتوزيع الحمل داخلياً.'),
            tip('Kubernetes قوي بس معقّد. إذا تطبيقك بسيط وعلى AWS، ممكن ECS يكفيك بجهد أقل. اختار Kubernetes لما فريقك بيحتاج مزاياه أو بيعرفه أصلاً.'),
          ],
        ),
        lesson('k8s-architecture', 'مكوّنات العنقود', 15, 'عنقود Kubernetes (Cluster) قسمين: طبقة التحكم (Control Plane) اللي بتاخذ القرارات، والعُقد (Nodes) اللي بتشتغل عليها الحاويات فعلياً.', [
          text(
            'طبقة التحكم فيها: خادم الـ API (kube-apiserver) وهو الباب اللي بتمرّ منه كل الأوامر، ومخزن etcd اللي بيحفظ حالة العنقود كلها، والمجدول (scheduler) اللي بيختار لكل Pod أنسب عقدة، ومدير المتحكمات (controller-manager) اللي بيشغّل الحلقات اللي بتصلّح الفروقات.',
          ),
          text('وعلى كل عقدة: kubelet اللي بيستلم التعليمات وبيشغّل الحاويات، وkube-proxy لقواعد الشبكة، وبيئة تشغيل الحاويات (Container runtime) مثل containerd.'),
          text('إنت بتتعامل مع كل هالشي من أداة وحدة اسمها kubectl، بتحكي مع خادم الـ API.'),
          code('kubectl get nodes          # the machines in the cluster\nkubectl cluster-info       # where the control plane is\nkubectl get pods -n kube-system   # the system components', 'أول أوامر بالعنقود'),
          tip('على Amazon EKS، طبقة التحكم كلها بتديرها AWS وبتوزّعها على عدة مناطق توافر. إنت بتهتم بالعقد وبتطبيقاتك بس.'),
        ]),
      ],
    },
    {
      id: 'k8s-m2',
      title: 'Pods وDeployments وServices',
      lessons: [
        lesson(
          'k8s-pods',
          'الـ Pod: أصغر وحدة',
          10,
          'الـ Pod هو أصغر شي بيشغّله Kubernetes: غلاف حوالين حاوية (أو كم حاوية قريبة من بعض) بيشاركوا نفس عنوان الشبكة ونفس المساحات التخزينية. كل Pod إله عنوان IP خاص فيه داخل العنقود.',
          [
            text('بالعادة ما بتعمل Pods لحالها، لأنه لو انحذف Pod ما حدا بيرجّعه. بدلها بتعمل Deployment، وهو اللي بينشئ الـ Pods وبيحافظ على عددها.'),
            text('الـ Pods مؤقتة بطبيعتها: بتنحذف وبتنعمل بأسماء وعناوين جديدة. لهيك ما بتعتمد على عنوان Pod معيّن، وبتستخدم Service، وما بتخزن بيانات مهمة جوّاها.'),
          ],
        ),
        lesson(
          'k8s-deployments',
          'الـ Deployment: عدد ثابت ونسخ جديدة بدون توقف',
          20,
          'الـ Deployment بيحدد الصورة وعدد النسخ (Replicas). وراه في ReplicaSet بيضمن إنه العدد ثابت. ولما تغيّر الصورة، بيعمل ReplicaSet جديد وبينقل النسخ تدريجياً (Rolling update)، وبيحتفظ بالقديم حتى تقدر ترجع إله.',
          [
            code(
              'kubectl create deployment web --image=nginx --replicas=3\nkubectl get pods\nkubectl scale deployment web --replicas=5\n\n# A new version, rolled out gradually\nkubectl set image deployment/web nginx=nginx:1.28\nkubectl rollout status deployment/web\n\n# Something went wrong? Go back\nkubectl rollout undo deployment/web',
              'دورة حياة Deployment',
            ),
            text(
              'أثناء التحديث، Kubernetes ما بيوقف النسخ القديمة إلا لما تجهز الجديدة (حسب إعدادات maxSurge وmaxUnavailable). لهيك لو الصورة الجديدة فيها خطأ، النسخة الجديدة بتعلق بحالة ImagePullBackOff أو CrashLoopBackOff، والنسخ القديمة بتضل تخدم المستخدمين لحد ما ترجع عن التحديث.',
            ),
            code(
              'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  replicas: 3\n  selector:\n    matchLabels:\n      app: web\n  template:\n    metadata:\n      labels:\n        app: web\n    spec:\n      containers:\n        - name: web\n          image: nginx:1.28\n          ports:\n            - containerPort: 80',
              'نفس الشي كملف YAML (الطريقة المعتمدة)',
            ),
            tip('بالإنتاج اكتب الملفات واحفظها في Git، وطبّقها بـ kubectl apply -f. هيك كل تغيير موثّق وبتقدر ترجع إله. الأوامر المباشرة مثل create وscale ممتازة للتعلّم والتجربة.'),
          ],
        ),
        lesson(
          'k8s-services',
          'الـ Service: عنوان ثابت قدّام الـ Pods',
          15,
          'الـ Service بيعطي مجموعة Pods عنواناً ثابتاً واسماً بالـ DNS داخل العنقود، وبيوزّع الطلبات على الـ Pods الجاهزة بس. وبيلاقي الـ Pods عن طريق التسميات (Labels) مثل app: web.',
          [
            text(
              'في ثلاث أنواع أساسية: ClusterIP (الافتراضي) عنوان داخلي بس للتواصل بين التطبيقات داخل العنقود. وNodePort بيفتح منفذاً على كل عقدة. وLoadBalancer بيطلب من مزوّد السحابة موازن حمل بعنوان عام، وعلى AWS هاد بيعمل Elastic Load Balancer.',
            ),
            code(
              'kubectl expose deployment web --port=80            # ClusterIP\nkubectl get svc\n\n# Reach it from your machine while developing\nkubectl port-forward svc/web 8080:80\ncurl localhost:8080',
              'كشف التطبيق وتجربته',
            ),
            text('داخل العنقود، أي تطبيق بيوصل للخدمة باسمها: http://web أو بالاسم الكامل web.default.svc.cluster.local.'),
            tip('على عنقود محلي للتجربة، خدمة LoadBalancer بتضل حالتها <pending> لأنه ما في مزوّد سحابة يعطيها موازن حمل. استخدم port-forward بدلها.'),
          ],
        ),
        lab('k8s-lab-basics', 'مختبر: أول Deployment وService', 20, 'basics'),
      ],
    },
    {
      id: 'k8s-m3',
      title: 'التشغيل الحقيقي: إعدادات وصحة وتوسّع',
      lessons: [
        lesson(
          'k8s-config',
          'الإعدادات والأسرار: ConfigMap وSecret',
          15,
          'الـ ConfigMap بيحفظ الإعدادات العادية، والـ Secret مخصص للقيم الحساسة مثل كلمات المرور. الاثنين بتمررهم للحاوية كمتغيرات بيئة أو كملفات، فما بتحتاج تبني صورة جديدة لكل تغيير إعدادات.',
          [
            code('kubectl create configmap app-config --from-literal=APP_ENV=production\nkubectl create secret generic db-pass --from-literal=password=secret123\nkubectl get secret db-pass -o yaml', 'إنشاء إعدادات وسر'),
            text(
              'انتبه: قيم الـ Secret بتنعرض مشفّرة بـ Base64، وهاد ترميز مش تشفير. أي حدا عنده صلاحية قراءة الـ Secret بيقدر يفكّه بثانية. الحماية الحقيقية بتيجي من صلاحيات RBAC اللي بتحدد مين بيقدر يقرأ الأسرار، ومن تشفير التخزين.',
            ),
            tip('على Amazon EKS (من نسخة Kubernetes 1.28 وطالع)، كل بيانات الـ API ومنها الأسرار بتنشفّر تلقائياً قبل ما تنحفظ في etcd. وكتير فرق بتخزن الأسرار أصلاً في AWS Secrets Manager وبتجيبها للعنقود بأدوات مخصصة.'),
          ],
        ),
        lesson('k8s-health', 'فحوصات الصحة والموارد', 15, 'حتى يعرف Kubernetes إذا تطبيقك بخير، بتعطيه فحوصات (Probes). وحتى يوزّع الـ Pods صح على العقد، بتحدد قدّيش كل حاوية بتحتاج معالج وذاكرة.', [
          text(
            'فحص الجاهزية (Readiness) بيقرر إذا الـ Pod جاهز يستقبل طلبات، فالـ Service ما بيبعت للـ Pod إلا لما ينجح. وفحص الحياة (Liveness) بيعيد تشغيل الحاوية إذا علقت. وفحص البدء (Startup) بيعطي التطبيقات البطيئة وقتاً قبل ما تبدأ باقي الفحوصات.',
          ),
          code(
            'resources:\n  requests:          # what the scheduler reserves on a node\n    cpu: 250m        # a quarter of a CPU core\n    memory: 256Mi\n  limits:\n    memory: 512Mi    # above this the container is killed (OOMKilled)\nreadinessProbe:\n  httpGet:\n    path: /\n    port: 3000',
            'جزء من مواصفات حاوية',
          ),
          tip('لو الحاوية تجاوزت حد الذاكرة بتنقتل وبتعيد التشغيل. ولو تجاوزت حد المعالج ما بتنقتل، بس بتتبطّأ. لهيك كتير فرق بتحدد حداً للذاكرة بس.'),
        ]),
        lesson(
          'k8s-scaling',
          'التوسّع التلقائي',
          10,
          'الـ Horizontal Pod Autoscaler بيزيد عدد الـ Pods أو بيقلّله حسب الاستهلاك، مثلاً حتى يضل متوسط استخدام المعالج حوالي 50%. وبيحتاج metrics-server بالعنقود حتى يقرأ الأرقام.',
          [
            code('kubectl autoscale deployment web --cpu-percent=50 --min=2 --max=10\nkubectl get hpa', 'توسّع تلقائي للـ Pods'),
            text('بس إذا زادت الـ Pods وما ضل مكان على العقد، بتحتاج كمان تزيد العقد نفسها. على EKS هاد شغل Karpenter أو Cluster Autoscaler، أو EKS Auto Mode اللي بيدير العقد عنك.'),
          ],
        ),
        lab('k8s-lab-ops', 'مختبر: توسّع وتحديث ورجوع وأسرار', 25, 'ops'),
      ],
    },
    {
      id: 'k8s-m4',
      title: 'Kubernetes على AWS: Amazon EKS',
      lessons: [
        lesson('k8s-eks', 'شو هو Amazon EKS؟', 15, 'Amazon EKS هو Kubernetes مُدار: AWS بتشغّل طبقة التحكم وبتحدّثها وبتوزّعها على عدة مناطق توافر، وإنت بتستخدم نفس kubectl ونفس الملفات اللي تعلّمتها.', [
          text(
            'للعقد اللي بتشتغل عليها تطبيقاتك عندك خيارات: مجموعات عقد مُدارة (Managed node groups) من خوادم EC2 بتديرها AWS، أو Fargate بحيث كل Pod بيشتغل بدون خادم ظاهر إلك، أو EKS Auto Mode اللي بيختار الخوادم وبيوسّعها وبيحدّثها عنك.',
          ),
          text(
            'التكلفة: كل عنقود EKS عليه رسوم ثابتة لطبقة التحكم، 0.10 دولار بالساعة (حوالي 73 دولار بالشهر) طول ما نسخة Kubernetes تبعه ضمن الدعم العادي، وبترتفع لـ 0.60 دولار بالساعة إذا صارت نسخته ضمن الدعم الممتد. وفوقها بتدفع على العقد (EC2 أو Fargate) وموازنات الحمل والتخزين.',
          ),
          tip('هالرسوم الثابتة بتنحسب حتى لو العنقود فاضي. لهيك عنقود تجريبي ما تنساه شغّال، وحدّث نسخة Kubernetes قبل ما تطلع من الدعم العادي.'),
        ]),
        lesson('k8s-eks-aws', 'كيف بيتكامل EKS مع AWS', 15, 'EKS مش بس Kubernetes على خوادم AWS: الشبكة والصلاحيات وموازنات الحمل كلها مربوطة بخدمات AWS.', [
          text('الشبكة: إضافة Amazon VPC CNI بتعطي كل Pod عنوان IP حقيقي من الـ VPC، فالـ Pods بتتواصل مع قواعد البيانات وباقي الخدمات مثل أي خادم بالشبكة.'),
          text('موازنات الحمل: مع AWS Load Balancer Controller، الـ Ingress بيعمل Application Load Balancer، وخدمة LoadBalancer بتعمل Network Load Balancer.'),
          text(
            'الصلاحيات: إذا تطبيقك بيحتاج يوصل لـ S3 أو DynamoDB، بتعطي الـ Pod دور IAM خاص فيه عن طريق EKS Pod Identity (أو IRSA)، بدون أي مفاتيح داخل الحاوية. ومين بيقدر يدخل العنقود نفسه بتحدده بمداخل الوصول (Access entries) المربوطة بـ IAM.',
          ),
          text('والصور: عقد EKS بتسحب الصور من ECR بصلاحيات دور IAM تبعها، فالصورة اللي رفعتها بمسار Docker بتشتغل مباشرة.'),
        ]),
        lesson(
          'k8s-eks-deploy',
          'من الصفر لتطبيق شغّال على EKS',
          20,
          'أسهل طريقة تعمل فيها عنقود هي أداة eksctl: بأمر واحد بتجهّز الـ VPC والعنقود والعقد، وبتضبط kubectl يحكي مع العنقود الجديد. وبعدها بتطبّق نفس ملفات YAML.',
          [
            code(
              'eksctl create cluster --name sahaba --region us-east-1 --nodes 2 --with-oidc   # takes about 15 minutes\nkubectl get nodes\n\n# A cluster someone else created? Point kubectl at it:\naws eks update-kubeconfig --region us-east-1 --name sahaba\n\nkubectl apply -f deployment.yaml -f service.yaml\nkubectl get svc my-app      # EXTERNAL-IP becomes an *.elb.amazonaws.com address',
              'إنشاء عنقود ونشر التطبيق',
            ),
            text('لما تخلّص، الترتيب مهم: احذف أولاً كل خدمة إلها EXTERNAL-IP، حتى يحذف Kubernetes موازن الحمل اللي أنشأه، وبعدين احذف العنقود. إذا حذفت العنقود أولاً، ممكن يضل موازن الحمل شغّال وتضل تدفع عليه.'),
            code('kubectl get svc --all-namespaces\nkubectl delete svc my-app\neksctl delete cluster --name sahaba', 'التنظيف بالترتيب الصحيح'),
          ],
        ),
        lesson(
          'k8s-helm-ingress',
          'Helm وIngress: موازن ALB واحد لكل تطبيقاتك',
          20,
          'خدمة LoadBalancer بتعمل موازن حمل لكل خدمة، وهاد بيكلّف لما تكثر الخدمات. الـ Ingress بيحل هالمشكلة: موازن ALB واحد بيوزّع الطلبات على عدة خدمات حسب المسار أو اسم النطاق. وعلى EKS اللي بيحوّل الـ Ingress لموازن ALB حقيقي هو AWS Load Balancer Controller، وأسهل طريقة تثبّته فيها هي Helm.',
          [
            text('Helm هو مدير الحزم لـ Kubernetes. المخطط (Chart) بيجمع كل ملفات YAML لبرنامج كامل مع إعدادات بتغيّرها بـ ‎--set، وبتثبّته وبتحدّثه وبترجع عنه بأوامر helm install وupgrade وrollback.'),
            text(
              'الـ Controller بيحتاج صلاحيات على AWS حتى يعمل موازنات الحمل. الطريقة الآمنة: حساب خدمة (ServiceAccount) مربوط بدور IAM، فبياخذ صلاحيات مؤقتة بدون أي مفاتيح. وهاد بيحتاج مزوّد OIDC للعنقود، وeksctl بيفعّله بالخيار ‎--with-oidc.',
            ),
            code(
              'eksctl create iamserviceaccount --cluster sahaba --namespace kube-system \\\n  --name aws-load-balancer-controller \\\n  --attach-policy-arn arn:aws:iam::123456789012:policy/AWSLoadBalancerControllerIAMPolicy --approve\n\nhelm repo add eks https://aws.github.io/eks-charts\nhelm install aws-load-balancer-controller eks/aws-load-balancer-controller -n kube-system \\\n  --set clusterName=sahaba --set serviceAccount.create=false \\\n  --set serviceAccount.name=aws-load-balancer-controller\n\nkubectl apply -f ingress.yaml\nkubectl get ingress     # ADDRESS: k8s-default-myapp-....elb.amazonaws.com',
              'تثبيت الـ Controller ونشر Ingress (الرقم 123456789012 حساب مثال)',
            ),
            tip('موازن ALB اللي بيعمله الـ Ingress بيضل شغّال طول ما الـ Ingress موجود، حتى لو حذفت العنقود بالترتيب الغلط. احذف الـ Ingress أولاً.'),
          ],
        ),
        lab('k8s-lab-eks', 'مختبر: EKS وموازنات الحمل والتنظيف', 30, 'eks'),
        lesson('k8s-ecs-vs-eks', 'ECS ولا EKS؟', 10, 'الاثنين بيشغّلوا حاوياتك بشكل ممتاز على AWS. السؤال الحقيقي: قدّيش بدك من Kubernetes؟', [
          text('• ECS: أبسط، ومتكامل مع AWS بالكامل، وما عليه رسوم لطبقة التحكم. مناسب لأغلب التطبيقات اللي بتشتغل على AWS بس.'),
          text('• EKS: نفس Kubernetes اللي بيشتغل بأي مكان، ومعه أدوات المجتمع الضخمة (Helm وArgo CD وغيرها). مناسب لما فريقك بيعرف Kubernetes، أو بدك تشغّل نفس الشي بأكثر من بيئة.'),
          tip('افتح نموذج «منصة Microservices على EKS» أو «نشر GitOps على EKS بـ Argo CD» في المصمم، وشوف كيف بيتركب العنقود مع موازن الحمل وECR وباقي الخدمات.'),
        ]),
        { id: 'tpl-eks-microservices', title: 'افتح نموذج الخدمات المصغّرة على EKS في المصمم', type: 'practice', minutes: 15, templateId: 'eks-microservices' },
      ],
    },
  ],
}
