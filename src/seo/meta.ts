/**
 * بيانات محركات البحث لكل صفحة عامة: العنوان والوصف والرابط الأساسي والبيانات المنظمة.
 * يستخدمها المتصفح عند التنقل، وسكربت البناء لتوليد صفحات HTML جاهزة وخريطة الموقع.
 */
import { learnableServices, serviceById } from '@/data/awsServices'
import { glossary } from '@/data/glossary'
import { examMetas } from '@/data/exams/meta'
import { challenges, challengeById } from '@/data/challenges'
import { fixChallenges, fixChallengeById } from '@/data/fixChallenges'
import { interviews, interviewById } from '@/data/interviews'
import { learningPaths, pathById } from '@/data/learningPaths'
import { templates } from '@/data/templates'
import { t } from '@/localization'
import { SITE_NAME, SITE_URL, absolute } from './site'

export interface Crumb {
  name: string
  path: string
}

export interface SeoMeta {
  path: string
  title: string
  /** العنوان الرئيسي (h1) في النسخة الثابتة */
  heading: string
  description: string
  type: 'website' | 'article'
  noindex: boolean
  image: string
  jsonLd: Record<string, unknown>[]
  breadcrumbs: Crumb[]
  /** أولوية الصفحة في خريطة الموقع */
  priority: number
  /** Short label above the title on the share image */
  kicker: string
  /** AWS icon file names (public/aws-icons) shown on the share image */
  icons: string[]
}

const DEFAULT_IMAGE = '/og/default.png'
/** Share image generated at build time for every indexable page except the home page */
export const ogImagePath = (path: string) => (path === '/' ? DEFAULT_IMAGE : `/og${path}.png`)
const MAX_DESC = 158

/** وصف بطول مناسب لنتائج البحث، يُقص عند حدود الكلمات */
export function clip(text: string, max = MAX_DESC): string {
  const s = text.replace(/\s+/g, ' ').trim()
  if (s.length <= max) return s
  const cut = s.slice(0, max - 1)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20)).replace(/[،,.؛:\s]+$/, '')}…`
}

const title = (page: string) => `${page} | ${SITE_NAME}`

const website = {
  '@type': 'WebSite',
  '@id': `${SITE_URL}/#website`,
  name: SITE_NAME,
  alternateName: 'Sahaba',
  url: `${SITE_URL}/`,
  inLanguage: 'ar',
  description: 'منصة عربية مجانية لتعلّم خدمات AWS وتصميم البنى السحابية.',
  publisher: { '@id': `${SITE_URL}/#organization` },
}
export const AUTHOR = { '@type': 'Person', name: 'Ahmad Nedal', url: 'https://github.com/AhmadNedal' }
const organization = {
  '@type': 'EducationalOrganization',
  '@id': `${SITE_URL}/#organization`,
  name: SITE_NAME,
  alternateName: 'Sahaba',
  url: `${SITE_URL}/`,
  logo: { '@type': 'ImageObject', url: absolute('/icons/icon-512.png'), width: 512, height: 512 },
  description: website.description,
  founder: AUTHOR,
  sameAs: ['https://github.com/AhmadNedal/learn-aws-arabic'],
}
const publisher = { '@id': organization['@id'] }

/** AWS icon file names for the services a page is about (actors such as users have no AWS icon) */
function awsIcons(ids: string[], max = 4): string[] {
  const out: string[] = []
  for (const id of ids) {
    const s = serviceById[id]
    const file = s && s.category !== 'general' ? /^\/aws-icons\/([\w-]+)\.svg$/.exec(s.icon)?.[1] : undefined
    if (file && !out.includes(file)) out.push(file)
    if (out.length === max) break
  }
  return out
}
const nodeServices = (nodes: { serviceId: string }[]) => nodes.map((n) => n.serviceId)

function breadcrumbLd(crumbs: Crumb[]) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: absolute(c.path) })),
  }
}

function itemList(name: string, items: { name: string; path: string }[]) {
  return {
    '@type': 'ItemList',
    name,
    numberOfItems: items.length,
    itemListElement: items.map((x, i) => ({ '@type': 'ListItem', position: i + 1, name: x.name, url: absolute(x.path) })),
  }
}

/** An in-browser lab: an interactive, free learning resource */
function labLd(path: string, name: string, teaches: string[]) {
  return { '@type': 'LearningResource', name, learningResourceType: 'Interactive lab', interactivityType: 'active', teaches, inLanguage: 'ar', url: absolute(path), isAccessibleForFree: true, author: AUTHOR, publisher }
}

const HOME: Crumb = { name: 'الرئيسية', path: '/' }

function page(path: string, t: string, description: string, opts: Partial<Omit<SeoMeta, 'path' | 'title' | 'description'>> & { crumbs?: Crumb[] } = {}): SeoMeta {
  const suffix = ` | ${SITE_NAME}`
  const crumbs = opts.crumbs ?? []
  const noindex = opts.noindex ?? false
  const image = opts.image ?? (noindex ? DEFAULT_IMAGE : ogImagePath(path))
  // Learning resources carry the page's share image so rich results can show it
  const jsonLd = (opts.jsonLd ?? []).map((x) => (x['@type'] === 'WebSite' || x['@type'] === 'EducationalOrganization' || x.image ? x : { ...x, image: absolute(image) }))
  if (crumbs.length > 1) jsonLd.push(breadcrumbLd(crumbs))
  return {
    path,
    title: t,
    heading: opts.heading ?? (t.endsWith(suffix) ? t.slice(0, -suffix.length) : t),
    description: clip(description),
    type: opts.type ?? 'website',
    noindex,
    image,
    jsonLd: jsonLd.map((x) => ({ '@context': 'https://schema.org', ...x })),
    breadcrumbs: crumbs,
    priority: opts.priority ?? 0.6,
    kicker: opts.kicker ?? crumbs[1]?.name ?? SITE_NAME,
    icons: opts.icons ?? awsIcons(['ec2', 's3', 'lambda', 'rds']),
  }
}

const PRIVATE: Record<string, string> = {
  '/builder': 'مصمم البنية السحابية',
  '/my-architectures': 'تصاميمي',
  '/settings': 'الإعدادات',
  '/achievements': 'الإنجازات',
  '/welcome': 'ابدأ رحلتك',
  '/share': 'تصميم مُشارَك',
  '/cloud': 'ذكاء السحابة',
}

/** بيانات الصفحة حسب المسار. أي مسار غير معروف أو شخصي يُعلَّم بعدم الفهرسة */
export function seoFor(rawPath: string): SeoMeta {
  const path = rawPath.replace(/\/+$/, '') || '/'
  const parts = path.split('/').filter(Boolean)

  if (path === '/')
    return page(
      '/',
      `${SITE_NAME}: تعلّم AWS بالعربي وصمّم بنيتك السحابية`,
      'منصة عربية مجانية لتعلّم خدمات AWS: شرح عربي لأكثر من 50 خدمة، ومصمم بنية سحابية بالسحب والإفلات مع محاكاة الضغط والأعطال، وامتحانات تجريبية للشهادات، وتمارين مقابلات System Design.',
      {
        heading: 'تعلّم AWS بالعربي، وصمّم بنيتك السحابية بإيدك',
        jsonLd: [website, organization],
        priority: 1,
      },
    )

  // Every Cloud Intelligence page is account data and must never be indexed.
  if (parts[0] === 'cloud') return page(path, title(PRIVATE['/cloud']), website.description, { noindex: true })
  if (PRIVATE[path] || (parts[0] === 'exams' && (parts[2] === 'run' || parts[2] === 'attempts'))) return page(path, title(PRIVATE[path] ?? 'الامتحانات التجريبية'), website.description, { noindex: true })

  switch (parts[0]) {
    case 'services': {
      if (parts.length === 1) {
        const items = learnableServices.map((s) => ({ name: s.name, path: `/services/${s.id}` }))
        return page(
          '/services',
          title(`خدمات AWS مشروحة بالعربي (${learnableServices.length} خدمة)`),
          `شرح عربي مبسّط لـ ${learnableServices.length} خدمة من خدمات AWS: الحوسبة والتخزين وقواعد البيانات والشبكات والأمان والمراقبة. لكل خدمة: شو هي، وليش بنستخدمها، وكيف بتشتغل، وأمثلة واقعية.`,
          {
            jsonLd: [{ '@type': 'CollectionPage', name: 'خدمات AWS بالعربي', inLanguage: 'ar', isPartOf: { '@id': website['@id'] }, mainEntity: itemList('خدمات AWS', items) }],
            crumbs: [HOME, { name: 'خدمات AWS', path: '/services' }],
            priority: 0.9,
            icons: awsIcons(['ec2', 's3', 'lambda', 'dynamodb']),
          },
        )
      }
      const s = serviceById[parts[1]]
      if (!s || !s.learnable || parts.length > 2) break
      const p = `/services/${s.id}`
      return page(p, title(`ما هي ${s.name}؟ شرح بالعربي مع أمثلة`), `${s.description} تعلّم متى تستخدم ${s.shortName} وكيف تربطها بباقي خدمات AWS، مع أمثلة عملية وأفضل الممارسات بالعربي.`, {
        type: 'article',
        heading: `${s.name}: ${s.role}`,
        jsonLd: [
          {
            '@type': 'TechArticle',
            headline: `${s.name}: ${s.role}`,
            description: s.description,
            inLanguage: 'ar',
            url: absolute(p),
            about: { '@type': 'Thing', name: s.name },
            educationalLevel: 'beginner',
            isAccessibleForFree: true,
            isPartOf: { '@id': website['@id'] },
            author: AUTHOR,
            publisher,
          },
        ],
        crumbs: [HOME, { name: 'خدمات AWS', path: '/services' }, { name: s.name, path: p }],
        icons: awsIcons([s.id]),
        priority: 0.8,
      })
    }
    case 'glossary':
      if (parts.length > 1) break
      return page(
        '/glossary',
        title(`قاموس مصطلحات AWS والسحابة بالعربي (${glossary.length} مصطلحاً)`),
        `${glossary.length} مصطلحاً من مصطلحات الحوسبة السحابية و AWS بالإنجليزي مع شرح عربي واضح: Region و Availability Zone و Auto Scaling و VPC و IAM وغيرها.`,
        {
          jsonLd: [
            {
              '@type': 'DefinedTermSet',
              '@id': absolute('/glossary#set'),
              name: 'قاموس مصطلحات AWS والسحابة',
              inLanguage: 'ar',
              url: absolute('/glossary'),
              hasDefinedTerm: glossary.map((g) => ({ '@type': 'DefinedTerm', '@id': absolute(`/glossary#${g.id}`), name: g.term, alternateName: g.ar, description: g.def, inDefinedTermSet: absolute('/glossary#set') })),
            },
          ],
          crumbs: [HOME, { name: 'قاموس المصطلحات', path: '/glossary' }],
          priority: 0.9,
          icons: awsIcons(['vpc', 'iam', 'cloudwatch', 'route53']),
        },
      )
    case 'exams': {
      if (parts.length === 1)
        return page(
          '/exams',
          title('امتحانات AWS تجريبية بالعربي'),
          'امتحانات تجريبية مجانية بالعربي لشهادتي AWS Cloud Practitioner و Solutions Architect Associate: 65 سؤالاً بنفس توزيع المجالات الرسمي، مع مؤقت ونتيجة وشرح لكل جواب.',
          {
            jsonLd: [
              {
                '@type': 'CollectionPage',
                name: 'امتحانات AWS التجريبية',
                inLanguage: 'ar',
                mainEntity: itemList(
                  'الامتحانات',
                  examMetas.map((e) => ({ name: e.name, path: `/exams/${e.id}` })),
                ),
              },
            ],
            crumbs: [HOME, { name: 'الامتحانات التجريبية', path: '/exams' }],
            priority: 0.9,
            icons: awsIcons(['iam', 'ec2', 's3', 'vpc']),
          },
        )
      const e = examMetas.find((x) => x.id === parts[1])
      if (!e || parts.length > 2) break
      const p = `/exams/${e.id}`
      return page(
        p,
        title(`امتحان ${e.code} تجريبي بالعربي (${e.id === 'clf' ? 'Cloud Practitioner' : 'Solutions Architect'})`),
        `${e.questionCount} سؤالاً تدريبياً بالعربي لامتحان ${e.name} خلال ${e.minutes} دقيقة. ${e.description} نتيجة مفصلة لكل مجال وشرح لكل جواب ومراجعة للأخطاء.`,
        {
          jsonLd: [
            {
              '@type': 'Quiz',
              name: `امتحان ${e.name} التجريبي`,
              about: { '@type': 'Thing', name: e.name },
              description: e.description,
              inLanguage: 'ar',
              url: absolute(p),
              timeRequired: `PT${e.minutes}M`,
              educationalLevel: e.level,
              isAccessibleForFree: true,
              publisher,
            },
          ],
          crumbs: [HOME, { name: 'الامتحانات التجريبية', path: '/exams' }, { name: e.code, path: p }],
          priority: 0.9,
          icons: awsIcons(e.id === 'clf' ? ['iam', 'ec2', 's3', 'cloudwatch'] : ['vpc', 'elb', 'rds', 'cloudfront']),
        },
      )
    }
    case 'paths': {
      if (parts.length === 1)
        return page('/paths', title('مسارات تعلّم AWS بالعربي'), `${learningPaths.length} مسارات تعليمية منظمة لتعلّم AWS بالعربي من الصفر حتى تصميم بنى سحابية حقيقية والتحضير للشهادات.`, {
          jsonLd: [
            {
              '@type': 'CollectionPage',
              name: 'المسارات التعليمية',
              inLanguage: 'ar',
              mainEntity: itemList(
                'المسارات',
                learningPaths.map((x) => ({ name: x.title, path: `/paths/${x.id}` })),
              ),
            },
          ],
          crumbs: [HOME, { name: 'المسارات التعليمية', path: '/paths' }],
          priority: 0.8,
          icons: awsIcons(['ec2', 'ecs', 'eks', 'lambda']),
        })
      const lp = pathById[parts[1]]
      if (!lp || parts.length > 2) break
      const p = `/paths/${lp.id}`
      return page(p, title(lp.title), lp.description, {
        jsonLd: [
          {
            '@type': 'Course',
            name: lp.title,
            description: lp.description,
            inLanguage: 'ar',
            url: absolute(p),
            provider: publisher,
            author: AUTHOR,
            isAccessibleForFree: true,
            timeRequired: `PT${lp.hours}H`,
            hasCourseInstance: { '@type': 'CourseInstance', courseMode: 'online', courseWorkload: `PT${lp.hours}H` },
            offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD', category: 'Free' },
          },
        ],
        crumbs: [HOME, { name: 'المسارات التعليمية', path: '/paths' }, { name: lp.title, path: p }],
        priority: 0.8,
        icons: awsIcons(lp.services),
      })
    }
    case 'challenges': {
      if (parts.length === 1)
        return page('/challenges', title('تحديات تصميم AWS عملية'), 'تحديات عملية لتصميم بنى AWS لسيناريوهات واقعية، وتحديات «صلّح التصميم» لاكتشاف مشاكل الأمان والاعتمادية والأداء والتكلفة في تصاميم جاهزة.', {
          jsonLd: [
            {
              '@type': 'CollectionPage',
              name: 'التحديات',
              inLanguage: 'ar',
              mainEntity: itemList('التحديات', [...fixChallenges.map((c) => ({ name: c.title, path: `/challenges/fix/${c.id}` })), ...challenges.map((c) => ({ name: c.title, path: `/challenges/${c.id}` }))]),
            },
          ],
          crumbs: [HOME, { name: 'التحديات', path: '/challenges' }],
          priority: 0.8,
          icons: awsIcons(['alb', 'ec2', 'rds', 'elb', 'sqs']),
        })
      if (parts[1] === 'fix') {
        const c = fixChallengeById[parts[2]]
        if (!c || parts.length > 3) break
        const p = `/challenges/fix/${c.id}`
        return page(p, title(`صلّح التصميم: ${c.title}`), c.scenario, {
          jsonLd: [
            { '@type': 'LearningResource', name: c.title, description: c.scenario, learningResourceType: 'Exercise', inLanguage: 'ar', url: absolute(p), isAccessibleForFree: true, timeRequired: `PT${c.minutes}M` },
          ],
          crumbs: [HOME, { name: 'التحديات', path: '/challenges' }, { name: c.title, path: p }],
          icons: awsIcons(nodeServices(c.design.nodes)),
        })
      }
      const c = challengeById[parts[1]]
      if (!c || parts.length > 2) break
      const p = `/challenges/${c.id}`
      return page(p, title(c.title.length > 50 ? c.title : `تحدي: ${c.title}`), c.scenario, {
        jsonLd: [{ '@type': 'LearningResource', name: c.title, description: c.scenario, learningResourceType: 'Exercise', inLanguage: 'ar', url: absolute(p), isAccessibleForFree: true, timeRequired: `PT${c.minutes}M` }],
        crumbs: [HOME, { name: 'التحديات', path: '/challenges' }, { name: c.title, path: p }],
        icons: awsIcons(c.suggestedServices),
      })
    }
    case 'interviews': {
      if (parts.length === 1)
        return page(
          '/interviews',
          title('تمارين مقابلات System Design بالعربي'),
          'تدرّب على أسئلة مقابلات System Design الشائعة بالعربي: صمّم أنظمة مثل إنستغرام وواتساب وكريم على AWS خلال وقت محدد، وخذ تقييماً مفصلاً ورأي مقابِل.',
          {
            jsonLd: [
              {
                '@type': 'CollectionPage',
                name: 'مقابلات System Design',
                inLanguage: 'ar',
                mainEntity: itemList(
                  'التمارين',
                  interviews.map((x) => ({ name: x.title, path: `/interviews/${x.id}` })),
                ),
              },
            ],
            crumbs: [HOME, { name: 'مقابلات System Design', path: '/interviews' }],
            priority: 0.8,
            icons: awsIcons(['apigateway', 'lambda', 'dynamodb', 'cloudfront']),
          },
        )
      const q = interviewById[parts[1]]
      if (!q || parts.length > 2) break
      const p = `/interviews/${q.id}`
      return page(p, title(q.title), `${q.prompt} المتطلبات: ${q.nonFunctional[0]}.`, {
        jsonLd: [
          { '@type': 'LearningResource', name: q.title, description: q.prompt, learningResourceType: 'Interview practice', inLanguage: 'ar', url: absolute(p), isAccessibleForFree: true, timeRequired: `PT${q.minutes}M` },
        ],
        crumbs: [HOME, { name: 'مقابلات System Design', path: '/interviews' }, { name: q.title, path: p }],
        icons: awsIcons(['cloudfront', 'elb', 'elasticache', 'dynamodb']),
      })
    }
    case 'daily':
      if (parts.length > 1) break
      return page('/daily', title('تحدّي AWS اليومي: سؤال كل يوم بالعربي'), 'سؤال واحد كل يوم من أسئلة شهادات AWS (Cloud Practitioner و Solutions Architect) مع شرح عربي للإجابة. جاوب بدقيقة وحافظ على سلسلة أيامك.', {
        crumbs: [HOME, { name: 'تحدّي اليوم', path: '/daily' }],
        priority: 0.7,
        icons: awsIcons(['ec2', 's3', 'iam', 'lambda']),
      })
    case 'docker-lab':
      if (parts.length > 1) break
      return page(
        '/docker-lab',
        title('مختبر Docker بالعربي: جرّب الحاويات بالمتصفح'),
        'طرفية Docker تعليمية داخل المتصفح بمهام موجّهة: شغّل حاويات، وابنِ صورتك من Dockerfile، وشغّل تطبيقاً مع قاعدة بيانات بـ Docker Compose، وارفع الصورة لـ Amazon ECR وشغّلها على ECS وFargate، بدون أي تثبيت.',
        {
          jsonLd: [labLd('/docker-lab', 'مختبر Docker بالعربي', ['Docker', 'Dockerfile', 'Docker Compose', 'Amazon ECR', 'Amazon ECS'])],
          crumbs: [HOME, { name: 'المسارات التعليمية', path: '/paths' }, { name: 'مختبر Docker', path: '/docker-lab' }],
          priority: 0.7,
          kicker: t.seo.labKicker,
          icons: awsIcons(['ecr', 'ecs', 'fargate']),
        },
      )
    case 'k8s-lab':
      if (parts.length > 1) break
      return page(
        '/k8s-lab',
        title('مختبر Kubernetes بالعربي: kubectl وAmazon EKS بالمتصفح'),
        'طرفية Kubernetes تعليمية داخل المتصفح بمهام موجّهة: أنشئ Deployment وService، وجرّب الإصلاح الذاتي والتوسّع والتحديث والرجوع عن نسخة خربانة، وبعدين اعمل عنقود Amazon EKS وانشر عليه ونظّف وراك، بدون أي تثبيت أو تكلفة.',
        {
          jsonLd: [labLd('/k8s-lab', 'مختبر Kubernetes بالعربي', ['Kubernetes', 'kubectl', 'Helm', 'Amazon EKS'])],
          crumbs: [HOME, { name: 'المسارات التعليمية', path: '/paths' }, { name: 'مختبر Kubernetes', path: '/k8s-lab' }],
          priority: 0.7,
          kicker: t.seo.labKicker,
          icons: awsIcons(['eks', 'elb', 'ecr']),
        },
      )
    case 'templates':
      if (parts.length > 1) break
      return page(
        '/templates',
        title('تصاميم AWS جاهزة'),
        `${templates.length} تصاميم AWS جاهزة ومشروحة بالعربي: موقع ثابت، و API بدون خوادم، وتطبيق بثلاث طبقات، ونظام قائم على الأحداث، وغيرها. افتحها بالمصمم وعدّل عليها.`,
        {
          jsonLd: [
            {
              '@type': 'CollectionPage',
              name: 'التصاميم الجاهزة',
              inLanguage: 'ar',
              mainEntity: itemList(
                'التصاميم',
                templates.map((x) => ({ name: x.name, path: '/templates' })),
              ),
            },
          ],
          crumbs: [HOME, { name: 'التصاميم الجاهزة', path: '/templates' }],
          priority: 0.7,
          icons: awsIcons(templates.flatMap((x) => nodeServices(x.nodes))),
        },
      )
  }
  return page(path, title('الصفحة غير موجودة'), website.description, { noindex: true })
}

/** وسوم غلاف التطبيق (index.html) الذي يُقدَّم للصفحات الخاصة وغير المعروفة */
export function shellMeta(): SeoMeta {
  return { ...seoFor('/'), path: '/', noindex: true, jsonLd: [] }
}

/** كل الصفحات العامة القابلة للفهرسة */
export function publicPaths(): string[] {
  return [
    '/',
    '/services',
    ...learnableServices.map((s) => `/services/${s.id}`),
    '/glossary',
    '/daily',
    '/exams',
    ...examMetas.map((e) => `/exams/${e.id}`),
    '/paths',
    ...learningPaths.map((p) => `/paths/${p.id}`),
    '/challenges',
    ...fixChallenges.map((c) => `/challenges/fix/${c.id}`),
    ...challenges.map((c) => `/challenges/${c.id}`),
    '/interviews',
    ...interviews.map((q) => `/interviews/${q.id}`),
    '/templates',
    '/docker-lab',
    '/k8s-lab',
  ]
}
