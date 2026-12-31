import type { LearningPath, Lesson, LessonBlock } from '@/types'

/**
 * The Docker track: containers from zero, with rich lessons (text, code samples and tips) and hands-on missions in the
 * Docker lab (/docker-lab). Lesson text is Arabic content shown to learners; code samples stay in English.
 * The last module takes the same image to AWS: Amazon ECR, Amazon ECS and AWS Fargate. The Kubernetes path continues from here.
 */

const text = (t: string): LessonBlock => ({ kind: 'text', text: t })
const code = (c: string, caption?: string): LessonBlock => ({ kind: 'code', code: c, caption })
const tip = (t: string): LessonBlock => ({ kind: 'tip', text: t })

const lesson = (id: string, title: string, minutes: number, summary: string, body: LessonBlock[]): Lesson => ({ id, title, type: 'concept', minutes, summary, body })
const lab = (id: string, title: string, minutes: number, group: string): Lesson => ({ id, title, type: 'lab', minutes, lab: { route: '/docker-lab', group } })

export const dockerPath: LearningPath = {
  id: 'docker',
  title: 'تعلّم Docker من الصفر',
  description:
    'افهم الحاويات خطوة خطوة: ليش بنستخدمها، وكيف تشغّل حاوية، وتكتب Dockerfile لتطبيقك، وتحفظ البيانات، وتشغّل تطبيقاً كاملاً بأمر واحد عبر Docker Compose. وبالآخر بتاخذ نفس الصورة لـ AWS: بترفعها لـ Amazon ECR وبتشغّلها على ECS وFargate. كل وحدة معها مهام عملية في مختبر Docker داخل المنصة، بدون ما تثبّت أي شيء.',
  difficulty: 'beginner',
  hours: 6,
  tags: ['devops', 'fundamentals'],
  services: ['docker', 'ecr', 'ecs', 'fargate'],
  challenges: [],
  modules: [
    {
      id: 'dk-m1',
      title: 'ليش Docker؟',
      lessons: [
        lesson(
          'dk-why',
          'مشكلة «بيشتغل على جهازي»',
          10,
          'كل مطوّر سمعها: التطبيق بيشتغل على جهازي، بس على السيرفر لأ. السبب غالباً اختلاف البيئة: نسخة Node أو Python، أو مكتبة ناقصة، أو إعداد مختلف. Docker بيحل هالمشكلة بإنه بيغلّف التطبيق مع كل اللي بيحتاجه في حزمة واحدة بتشتغل بنفس الطريقة بأي مكان.',
          [
            text('الحاوية (Container) هي عملية معزولة على الجهاز، معها نظام ملفات خاص فيها: الكود، ونسخة اللغة، والمكتبات، والإعدادات. لو شغّلتها على لابتوبك أو على سيرفر أو على AWS، بتلاقي جوّاها نفس البيئة بالضبط.'),
            text(
              'الفرق عن الآلة الافتراضية (Virtual Machine): الآلة الافتراضية فيها نظام تشغيل كامل، فحجمها كبير وتشغيلها بطيء نسبياً. أما الحاويات فبتشارك نواة (Kernel) نظام التشغيل المضيف، فهي أخف بكثير وبتشتغل خلال ثوانٍ، وبتقدر تشغّل عشرات منها على نفس الجهاز.',
            ),
            tip('الحاوية مش بديل كامل للآلة الافتراضية: الآلة الافتراضية بتعطيك عزلاً أقوى ونظام تشغيل مختلف إذا احتجته. على AWS كثير من الحاويات بتشتغل أصلاً فوق آلات افتراضية.'),
          ],
        ),
        lesson(
          'dk-image-container',
          'الصورة والحاوية: الوصفة والطبخة',
          10,
          'الصورة (Image) قالب جاهز للقراءة فقط فيه كل ملفات التطبيق وبيئته، والحاوية (Container) هي نسخة شغالة من هالصورة. من صورة وحدة بتقدر تشغّل حاويات كثيرة، تماماً مثل وصفة وحدة بتطبخ منها أكثر من طبخة.',
          [
            text('الصور بتنحفظ في سجلات (Registries). أشهرها Docker Hub، ومنه بتنزل الصور الرسمية مثل nginx وnode وpostgres. وعلى AWS في سجل خاص اسمه Amazon ECR رح نستخدمه بآخر المسار.'),
            text('اسم الصورة بيتكوّن من اسم المستودع ووسم (Tag) بيحدد النسخة. إذا ما كتبت الوسم، Docker بيفترض latest.'),
            code('nginx              # same as nginx:latest\nnginx:alpine       # a smaller variant\nnode:22-alpine     # Node.js 22 on Alpine Linux\npostgres:17        # PostgreSQL 17', 'أمثلة على أسماء الصور'),
            tip('في الإنتاج لا تعتمد على latest، لأنها بتتغير مع الوقت. حدّد نسخة واضحة حتى يكون كل تشغيل مثل اللي قبله.'),
          ],
        ),
      ],
    },
    {
      id: 'dk-m2',
      title: 'أول حاوية',
      lessons: [
        lesson('dk-run', 'أوامر التشغيل الأساسية', 15, 'خمسة أوامر بتغطي أغلب شغلك اليومي مع الحاويات: run لتشغيل حاوية، وps لعرضها، وlogs لقراءة مخرجاتها، وstop لإيقافها، وrm لحذفها.', [
          code(
            'docker run hello-world          # pull the image if needed, then run it\ndocker run -d --name web nginx  # -d: run in the background, --name: a readable name\ndocker ps                       # running containers\ndocker ps -a                    # all containers, including stopped ones\ndocker logs web                 # what the container printed\ndocker stop web                 # stop it\ndocker rm web                   # remove it (it must be stopped first)',
            'دورة حياة الحاوية',
          ),
          text('لما تشغّل صورة مش موجودة عندك، Docker بينزلها تلقائياً من السجل أولاً، وبعدين بيشغّلها. وبتقدر تنزلها مسبقاً بأمر docker pull.'),
          text('بدون الخيار -d، الحاوية بتشتغل بالواجهة والطرفية بتضل مشغولة فيها لحد ما توقفها. لهيك الخوادم (مثل nginx) عادةً بنشغّلها بالخلفية بـ -d.'),
          tip('الحاوية الموقوفة ما بتنحذف لحالها، وبتضل تاخذ مساحة. إذا بدك تنحذف أول ما توقف، استخدم الخيار ‎--rm.'),
        ]),
        lesson(
          'dk-ports-env',
          'المنافذ ومتغيرات البيئة',
          15,
          'الحاوية معزولة شبكياً: حتى لو التطبيق جوّاها بيسمع على منفذ، ما بتقدر توصله من جهازك إلا إذا ربطت منفذاً على جهازك بمنفذ الحاوية بالخيار -p. ومتغيرات البيئة (-e) هي الطريقة المعتادة لتمرير الإعدادات للتطبيق بدون ما تغيّر الصورة.',
          [
            code(
              '# -p HOST_PORT:CONTAINER_PORT\ndocker run -d -p 8080:80 nginx\ncurl localhost:8080             # reaches port 80 inside the container\n\n# -e KEY=value: settings for the app\ndocker run -d -p 3000:3000 -e APP_ENV=production my-app',
              'ربط المنافذ وتمرير الإعدادات',
            ),
            text(
              'ترتيب -p مهم: الرقم الأول منفذ جهازك، والثاني منفذ التطبيق جوّا الحاوية. ما بتقدر تربط نفس منفذ جهازك بحاويتين بنفس الوقت، بس بتقدر تشغّل حاويتين بنفس المنفذ الداخلي على منافذ مختلفة من جهازك (مثلاً 8080 و8081).',
            ),
            tip('لا تحط كلمات المرور والمفاتيح داخل الصورة نفسها. مرّرها وقت التشغيل، وعلى AWS خزّنها في Secrets Manager وخلّي الخدمة تمررها للحاوية.'),
          ],
        ),
        lab('dk-lab-first', 'مختبر: شغّل أول حاوياتك', 15, 'first'),
      ],
    },
    {
      id: 'dk-m3',
      title: 'بناء صورتك',
      lessons: [
        lesson('dk-dockerfile', 'الـ Dockerfile سطراً بسطر', 20, 'الـ Dockerfile ملف نصي فيه تعليمات بناء صورتك بالترتيب: ابدأ من صورة أساسية، وانسخ الكود، وثبّت المكتبات، وحدّد الأمر اللي بيشتغل لما تبدأ الحاوية.', [
          code(
            'FROM node:22-alpine          # the base image\nWORKDIR /app                 # the working folder inside the image\nCOPY package.json ./         # copy the dependency list\nRUN npm install --omit=dev   # runs once, while building the image\nCOPY . .                     # copy the source code\nUSER node                    # do not run as root\nEXPOSE 3000                  # documents the port the app listens on\nCMD ["node", "server.js"]    # runs every time a container starts',
            'Dockerfile لتطبيق Node.js',
          ),
          text('الفرق المهم: RUN بيتنفّذ وقت بناء الصورة ونتيجته بتنحفظ فيها، أما CMD فهو الأمر اللي بيشتغل كل مرة بتبدأ فيها حاوية من الصورة. وEXPOSE للتوثيق فقط، وما بيفتح أي منفذ لحاله: الربط الفعلي بيصير بـ -p.'),
          code(
            'docker build -t my-app .     # -t: name the image, ".": the build context (this folder)\ndocker images                # my-app is now in the list\ndocker run -d -p 3000:3000 my-app',
            'بناء الصورة وتشغيلها',
          ),
          tip('النقطة بآخر أمر البناء مش زيادة: هي «سياق البناء»، أي المجلد اللي بيرسله Docker للبناء، ومنه بتنسخ تعليمات COPY.'),
        ]),
        lesson(
          'dk-layers',
          'الطبقات والكاش وملف ‎.dockerignore',
          15,
          'كل تعليمة في الـ Dockerfile بتعمل طبقة (Layer). لما تبني الصورة مرة ثانية، Docker بيعيد استخدام الطبقات اللي ما تغيّر شيء قبلها من الكاش، وبيعيد بناء أول طبقة تغيّرت وكل اللي بعدها. هيك ترتيب التعليمات بيأثر كثيراً على سرعة البناء.',
          [
            text('لهيك بننسخ package.json لحاله ونثبّت المكتبات قبل ما ننسخ باقي الكود: الكود بيتغير كل يوم، بس قائمة المكتبات نادراً. فلما تعدّل الكود بس، خطوة npm install البطيئة بتيجي من الكاش.'),
            code(
              '# Slow: any code change reinstalls every dependency\nCOPY . .\nRUN npm install\n\n# Fast: dependencies are reinstalled only when package.json changes\nCOPY package.json ./\nRUN npm install\nCOPY . .',
              'نفس التعليمات بترتيبين',
            ),
            text('ملف ‎.dockerignore بيستثني ملفات من سياق البناء، مثل node_modules ومجلد .git وملفات ‎.env. هيك البناء أسرع، والصورة أصغر، وما بتتسرب أسرارك لجوّا الصورة بالغلط.'),
            code('node_modules\n.git\n.env\n*.log', '.dockerignore'),
          ],
        ),
        lab('dk-lab-build', 'مختبر: ابنِ صورتك وشوف الكاش', 20, 'build'),
        lesson(
          'dk-small-secure',
          'صور صغيرة وآمنة: Multi-stage',
          15,
          'الصورة الأصغر أسرع بالتنزيل والتشغيل، وفيها أدوات أقل ممكن يستغلها مهاجم. أهم ثلاث عادات: ابدأ من صورة أساسية صغيرة (مثل alpine أو slim)، واستخدم البناء متعدد المراحل (Multi-stage)، وشغّل التطبيق بمستخدم غير root.',
          [
            text('في البناء متعدد المراحل بتبني التطبيق في مرحلة أولى فيها كل أدوات البناء، وبعدين بتنسخ الناتج النهائي فقط إلى مرحلة ثانية نظيفة. الصورة النهائية ما فيها أدوات البناء ولا ملفات المصدر.'),
            code(
              '# Stage 1: build with all the tools\nFROM node:22-alpine AS build\nWORKDIR /app\nCOPY package.json package-lock.json ./\nRUN npm ci\nCOPY . .\nRUN npm run build\n\n# Stage 2: only what is needed to run\nFROM node:22-alpine\nWORKDIR /app\nCOPY --from=build /app/dist ./dist\nUSER node\nCMD ["node", "dist/server.js"]',
              'Dockerfile بمرحلتين',
            ),
            tip('مثال حقيقي: منصة سحابة نفسها عندها Dockerfile بمرحلتين في مستودعها على GitHub: مرحلة تبني الموقع، ومرحلة تشغيل ما فيها إلا الملفات النهائية وتشتغل بمستخدم node.'),
          ],
        ),
      ],
    },
    {
      id: 'dk-m4',
      title: 'البيانات والشبكات وCompose',
      lessons: [
        lesson(
          'dk-volumes',
          'حفظ البيانات: Volumes',
          15,
          'أي شيء بتكتبه الحاوية داخل نظام ملفاتها بيضيع لما تحذفها. لحفظ البيانات (مثل ملفات قاعدة البيانات) بنستخدم Volume: مساحة تخزين يديرها Docker خارج الحاوية، بتضل موجودة حتى لو انحذفت الحاوية، وبتقدر تربطها بحاوية جديدة.',
          [
            code(
              'docker volume create pgdata\ndocker run -d --name db \\\n  -e POSTGRES_PASSWORD=secret \\\n  -v pgdata:/var/lib/postgresql/data \\\n  postgres:17\n\ndocker rm -f db        # the container is gone\ndocker volume ls       # pgdata is still here, with the data',
              'قاعدة بيانات ببيانات دائمة',
            ),
            text('وفي نوع ثاني اسمه Bind Mount: بيربط مجلداً من جهازك مباشرة داخل الحاوية (مثلاً ‎-v ./src:/app/src)، وهو مفيد وقت التطوير حتى تشوف تعديلاتك فوراً بدون إعادة بناء.'),
            tip('على AWS ما بتحفظ بيانات الإنتاج داخل الحاويات: قاعدة البيانات بتكون خدمة مُدارة مثل RDS، والملفات المشتركة على EFS أو S3.'),
          ],
        ),
        lesson('dk-networks', 'تواصل الحاويات: Networks', 10, 'لما تحط حاويات على نفس الشبكة اللي إنت أنشأتها، بتقدر توصل لبعضها باسم الحاوية بدل عنوان IP. مثلاً تطبيقك بيتصل بقاعدة البيانات على العنوان db:5432.', [
          code(
            'docker network create app-net\ndocker run -d --name db --network app-net -e POSTGRES_PASSWORD=secret postgres:17\ndocker run -d --name web --network app-net -p 3000:3000 \\\n  -e DATABASE_URL=postgres://postgres:secret@db:5432/postgres my-app',
            'الحاوية web بتوصل لـ db بالاسم',
          ),
          text('الشبكة الافتراضية bridge ما بتوفر هالتسمية التلقائية، لهيك أنشئ شبكة خاصة لكل تطبيق. وما تحتاج تربط منفذ قاعدة البيانات بجهازك (-p) إذا التطبيق بس هو اللي بيتصل فيها: هيك بتضل مخفية عن الخارج.'),
        ]),
        lesson(
          'dk-compose',
          'Docker Compose: التطبيق كله بأمر واحد',
          20,
          'بدل ما تكتب أوامر run طويلة لكل حاوية، بتوصف التطبيق كله في ملف compose.yaml: الخدمات، والمنافذ، والمتغيرات، والـ Volumes. وبعدين بتشغّل كل شيء بأمر واحد، وCompose بينشئ شبكة للتطبيق بحيث كل خدمة بتوصل للثانية باسمها.',
          [
            code(
              'services:\n  web:\n    build: .\n    ports:\n      - "3000:3000"\n    environment:\n      DATABASE_URL: postgres://app:secret@db:5432/app\n    depends_on:\n      - db\n  db:\n    image: postgres:17\n    environment:\n      POSTGRES_USER: app\n      POSTGRES_PASSWORD: secret\n      POSTGRES_DB: app\n    volumes:\n      - db-data:/var/lib/postgresql/data\n\nvolumes:\n  db-data:',
              'compose.yaml لتطبيق وقاعدة بيانات',
            ),
            code(
              'docker compose up -d     # build and start everything\ndocker compose ps        # the services and their state\ndocker compose logs web  # logs of one service\ndocker compose down      # stop and remove (the volume stays)',
              'أوامر Compose',
            ),
            tip('depends_on بيرتّب التشغيل فقط، ومش معناه إن قاعدة البيانات جاهزة تستقبل اتصالات. خلّي تطبيقك يعيد محاولة الاتصال إذا فشل بالبداية.'),
          ],
        ),
        lab('dk-lab-data', 'مختبر: قاعدة بيانات وCompose', 20, 'data'),
      ],
    },
    {
      id: 'dk-m5',
      title: 'Docker على AWS: ECR وECS وFargate',
      lessons: [
        lesson(
          'dk-next-aws',
          'من جهازك إلى AWS: الصورة الكاملة',
          10,
          'الصورة اللي بنيتها على جهازك بتشتغل بنفس الشكل على AWS. المسار المعتاد خطوتين: ترفع الصورة لسجل خاص في Amazon ECR، وبعدين خدمة تشغيل بتسحبها من هناك وبتشغّلها وبتراقبها.',
          [
            text('أهم خيارات التشغيل على AWS:'),
            text('• Amazon ECS: خدمة AWS لإدارة الحاويات. بتحكيلها «بدي 3 نسخ من هالصورة شغالة دايماً» وهي بتشغّلها، وبتبدّل أي نسخة بتوقف، وبتربطها مع موازن الحمل.'),
            text('• AWS Fargate: طريقة تشغيل مع ECS (ومع EKS كمان) بدون ما تدير أي خادم. بتحدد المعالج والذاكرة لكل مهمة، وAWS بيتكفّل بالباقي.'),
            text('• Amazon EKS: نسخة Kubernetes مُدارة من AWS، للفرق اللي بتستخدم Kubernetes. إلها مسار خاص بعد هالمسار.'),
            text('• AWS Lambda: كمان بتقبل صور الحاويات، وبتناسب المهام القصيرة اللي بتشتغل عند حدوث حدث، مش الخوادم اللي بتضل شغالة.'),
            tip('إذا قرأت عن AWS App Runner بشروحات قديمة: AWS أوقفت قبوله لعملاء جدد من 30 أبريل 2026، وبتنصح بدله بـ ECS Express Mode اللي رح نحكي عنه بهالوحدة.'),
          ],
        ),
        lesson(
          'dk-ecr',
          'Amazon ECR: سجل صورك الخاص',
          15,
          'Amazon ECR سجل صور خاص داخل حسابك. بتعمل فيه مستودعاً (Repository) لكل تطبيق، وبترفع له الصور بنفس أوامر Docker اللي بتعرفها، والوصول إله بيتحكم فيه IAM بدل كلمة مرور خاصة بالسجل.',
          [
            text('عنوان أي مستودع بيتكوّن من رقم حسابك والمنطقة واسم المستودع. وقبل الرفع لازم تسمّي الصورة بهالعنوان بأمر docker tag، لأن Docker بيعرف وين يرفع من اسم الصورة نفسه.'),
            code(
              'aws ecr create-repository --repository-name my-app \\\n  --image-scanning-configuration scanOnPush=true\n\n# Log Docker in with a temporary token (valid for 12 hours)\naws ecr get-login-password --region us-east-1 | docker login \\\n  --username AWS --password-stdin 123456789012.dkr.ecr.us-east-1.amazonaws.com\n\ndocker tag my-app:latest 123456789012.dkr.ecr.us-east-1.amazonaws.com/my-app:latest\ndocker push 123456789012.dkr.ecr.us-east-1.amazonaws.com/my-app:latest',
              'إنشاء مستودع ورفع صورة (الرقم 123456789012 حساب مثال)',
            ),
            text('رمز تسجيل الدخول بيصلح 12 ساعة بس، وبيعتمد على صلاحيات IAM للمستخدم أو الدور اللي طلبه. هيك ما في كلمة مرور دائمة للسجل ممكن تتسرب.'),
            text(
              'خيارات مهمة بالمستودع: الفحص عند الرفع (Scan on push) بيدوّر على ثغرات معروفة بالمكتبات جوّا الصورة، ومنع تغيير الوسوم (Tag immutability) بيمنع إنك ترفع صورة مختلفة بنفس الوسم، وسياسات دورة الحياة (Lifecycle policies) بتحذف الصور القديمة تلقائياً حتى ما تدفع على تخزين ما بتحتاجه.',
            ),
            tip('في خطوط النشر (مثل GitHub Actions) لا تحط مفاتيح AWS دائمة كأسرار. استخدم OIDC مع دور IAM، فبياخذ خط النشر صلاحيات مؤقتة لكل تشغيل.'),
          ],
        ),
        lesson(
          'dk-ecs',
          'Amazon ECS: العنقود والمهمة والخدمة',
          20,
          'ECS إله أربع كلمات لازم تعرفها: العنقود (Cluster) تجميع منطقي لتطبيقاتك، وتعريف المهمة (Task Definition) هو وصفة التشغيل، والمهمة (Task) نسخة شغالة من الوصفة، والخدمة (Service) بتضمن إنه عدد معيّن من المهام يضل شغّال دايماً.',
          [
            text(
              'تعريف المهمة ملف JSON فيه: الصورة، والمعالج والذاكرة، والمنافذ، ومتغيرات البيئة، ووين تروح السجلات، والأدوار. وكل ما تسجّله من جديد بيعمل نسخة (Revision) جديدة برقم أعلى، فبتقدر ترجع لنسخة قديمة بسهولة.',
            ),
            code(
              '{\n  "family": "my-app",\n  "networkMode": "awsvpc",\n  "requiresCompatibilities": ["FARGATE"],\n  "cpu": "256",\n  "memory": "512",\n  "executionRoleArn": "arn:aws:iam::123456789012:role/ecsTaskExecutionRole",\n  "containerDefinitions": [{\n    "name": "web",\n    "image": "123456789012.dkr.ecr.us-east-1.amazonaws.com/my-app:latest",\n    "portMappings": [{ "containerPort": 3000 }],\n    "logConfiguration": { "logDriver": "awslogs", "options": { "awslogs-group": "/ecs/my-app", "awslogs-region": "us-east-1", "awslogs-stream-prefix": "ecs" } }\n  }]\n}',
              'تعريف مهمة مختصر',
            ),
            text(
              'في دورين بيختلطوا على الناس: دور تنفيذ المهمة (Task execution role) هو اللي بيستخدمه ECS نفسه حتى يسحب الصورة من ECR، ويكتب السجلات في CloudWatch، ويقرأ الأسرار. أما دور المهمة (Task role) فهو صلاحيات كود تطبيقك، مثلاً لو تطبيقك بيقرأ من S3.',
            ),
            tip('لا تحط كلمات المرور في environment داخل تعريف المهمة. استخدم الحقل secrets وخلّيه يشير لـ Secrets Manager أو Parameter Store، وECS بيمررها للحاوية وقت التشغيل.'),
          ],
        ),
        lesson(
          'dk-fargate',
          'التشغيل على Fargate خلف موازن حمل',
          20,
          'مع Fargate ما في خوادم تديرها: كل مهمة بتاخذ واجهة شبكة خاصة فيها وعنوان IP من الـ VPC (وضع الشبكة awsvpc)، وإلها مجموعة أمان (Security Group) خاصة. والخدمة بتسجّل المهام تلقائياً خلف موازن الحمل.',
          [
            code(
              'aws ecs create-cluster --cluster-name sahaba\naws ecs register-task-definition --cli-input-json file://taskdef.json\naws ecs create-service --cluster sahaba --service-name web \\\n  --task-definition my-app --desired-count 2 --launch-type FARGATE \\\n  --network-configuration "awsvpcConfiguration={subnets=[subnet-a,subnet-b],securityGroups=[sg-app],assignPublicIp=DISABLED}"',
              'تشغيل خدمة فيها مهمتين',
            ),
            text(
              'الشكل المعتاد للإنتاج: موازن حمل Application Load Balancer في شبكات فرعية عامة، والمهام في شبكات فرعية خاصة موزّعة على منطقتي توافر أو أكثر، وبدون عناوين عامة. المهام بتسحب الصور من ECR عن طريق NAT Gateway أو نقاط اتصال VPC (VPC Endpoints).',
            ),
            text(
              'التوسّع التلقائي (Service Auto Scaling) بيزيد عدد المهام أو بيقلّله حسب استهلاك المعالج أو عدد الطلبات على موازن الحمل. ووقت النشر، ECS بيبدّل المهام القديمة بجديدة تدريجياً، ومع قاطع دائرة النشر (Deployment circuit breaker) بيرجع تلقائياً للنسخة السابقة إذا النسخة الجديدة فشلت.',
            ),
            tip('Fargate بتتحاسب عليه بالثانية حسب المعالج والذاكرة، بحد أدنى دقيقة لكل مهمة، من لحظة ما تبدأ تنزيل الصورة لحد ما توقف المهمة. وللشغل اللي بيتحمّل الانقطاع في Fargate Spot أرخص بكثير.'),
          ],
        ),
        lesson(
          'dk-ecs-express',
          'أسرع طريق: ECS Express Mode',
          10,
          'ECS Express Mode طريقة مختصرة لنشر تطبيقات الويب والـ APIs على Fargate: بتعطيه الصورة ودورين (دور تنفيذ المهمة ودور البنية التحتية)، وهو بيجهّز الباقي.',
          [
            text('بيجهّز تلقائياً: خدمة ECS على Fargate، ورابط خاص للتطبيق، وموازن حمل مع شهادة HTTPS، وسياسات توسّع تلقائي، ومراقبة، وإعدادات الشبكة.'),
            text('ما في رسوم إضافية على Express Mode نفسه: بتدفع بس على الموارد اللي بيستخدمها، مثل Fargate وموازن الحمل وسجلات CloudWatch ونقل البيانات.'),
            tip(
              'بداية ممتازة لمشروع جديد. ولما تحتاج تحكّم أكثر (شبكات خاصة، عدة حاويات بالمهمة، إعدادات نشر متقدمة)، بتبني الموارد بنفسك مثل ما عملنا بهالوحدة، والأفضل بأداة بنية تحتية ككود مثل CloudFormation أو CDK أو Terraform.',
            ),
          ],
        ),
        lab('dk-lab-aws', 'مختبر: ارفع على ECR وشغّل على Fargate', 25, 'aws'),
        lesson('dk-aws-choose', 'أي خدمة أختار لحاوياتي؟', 10, 'ما في جواب واحد لكل المشاريع. اختار حسب نوع الشغل وخبرة فريقك وقدّيش بدك تتحكم بالتفاصيل.', [
          text('• مهام قصيرة بتشتغل عند حدث (رفع ملف، رسالة، طلب API قليل الاستخدام): Lambda، حتى لو الكود جوّا صورة حاوية.'),
          text('• تطبيق ويب أو API شغّال دايماً وما بدك تدير خوادم: ECS على Fargate، أو Express Mode كبداية سريعة.'),
          text('• حمل كبير وثابت، أو بتحتاج GPU أو نوع خادم معيّن: ECS على EC2، وبتتحكم بالخوادم وتكلفتها.'),
          text('• فريقك بيستخدم Kubernetes أو بدك نفس الأدوات بأكثر من مكان: Amazon EKS.'),
          text('• موقع أو تطبيق صغير وبسيط بسعر ثابت: حاويات Amazon Lightsail.'),
          tip('أهم عادة على AWS: نظّف وراك. أي خدمة أو موازن حمل أو مستودع تجريبي بتضل شغالة، بتضل تتحاسب عليها. احذفها أول ما تخلّص تجربتك.'),
        ]),
        { id: 'tpl-containers', title: 'افتح نموذج الحاويات على AWS في المصمم', type: 'practice', minutes: 15, templateId: 'containers' },
      ],
    },
  ],
}
