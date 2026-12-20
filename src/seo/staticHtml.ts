/**
 * محتوى HTML ثابت لكل صفحة عامة، يُكتب وقت البناء داخل #root.
 * يراه الزائر الذي لا يشغّل JavaScript ومحركات البحث، ويستبدله React فور التحميل.
 */
import { learnableServices, serviceById } from '@/data/awsServices'
import { categories } from '@/data/categories'
import { getDoc } from '@/data/docs'
import { glossary, glossaryCategories } from '@/data/glossary'
import { examMetas } from '@/data/exams/meta'
import { challenges, challengeById } from '@/data/challenges'
import { fixChallenges, fixChallengeById } from '@/data/fixChallenges'
import { interviews, interviewById } from '@/data/interviews'
import { learningPaths, pathById } from '@/data/learningPaths'
import { templates } from '@/data/templates'
import { t } from '@/localization'
import type { SeoMeta } from './meta'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const a = (href: string, text: string) => `<a href="${esc(href)}">${esc(text)}</a>`
const ul = (items: string[]) => (items.length ? `<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>` : '')
const list = (items: string[]) => ul(items.map(esc))
const section = (title: string, body: string) => (body ? `<section><h2>${esc(title)}</h2>${body}</section>` : '')
const p = (text: string) => (text ? `<p>${esc(text)}</p>` : '')

const NAV: [string, string][] = [
  ['/', 'الرئيسية'],
  ['/services', 'خدمات AWS'],
  ['/paths', 'المسارات التعليمية'],
  ['/daily', 'تحدّي اليوم'],
  ['/exams', 'الامتحانات التجريبية'],
  ['/challenges', 'التحديات'],
  ['/interviews', 'مقابلات System Design'],
  ['/glossary', 'قاموس المصطلحات'],
  ['/templates', 'التصاميم الجاهزة'],
]

function crumbs(m: SeoMeta) {
  if (m.breadcrumbs.length < 2) return ''
  return `<nav aria-label="مسار التنقل"><ol class="crumbs">${m.breadcrumbs.map((c, i) => `<li>${i === m.breadcrumbs.length - 1 ? esc(c.name) : a(c.path, c.name)}</li>`).join('')}</ol></nav>`
}

function home() {
  const services = ['ec2', 's3', 'lambda', 'rds', 'vpc', 'iam', 'cloudfront', 'dynamodb'].map((id) => serviceById[id]).filter(Boolean)
  return [
    p('منصة عربية مجانية لتعلّم خدمات Amazon Web Services وتصميم البنى السحابية عملياً.'),
    section(
      'شو بتلاقي هون',
      ul([
        `${a('/services', 'شرح خدمات AWS بالعربي')}: ${esc(`${learnableServices.length} خدمة مشروحة بالتفصيل مع أمثلة.`)}`,
        `${a('/builder', 'مصمم البنية السحابية')}: صمّم بالسحب والإفلات، وحاكِ الضغط والأعطال، واحسب التكلفة التقريبية.`,
        `${a('/exams', 'امتحانات تجريبية')}: تحضير لشهادتي Cloud Practitioner و Solutions Architect.`,
        `${a('/challenges', 'تحديات عملية')}: صمّم حلولاً لسيناريوهات حقيقية وصلّح تصاميم فيها أخطاء.`,
        `${a('/interviews', 'مقابلات System Design')}: تدرّب على أسئلة المقابلات بوقت محدد.`,
        `${a('/glossary', 'قاموس المصطلحات')}: ${esc(`${glossary.length} مصطلحاً سحابياً مشروحاً بالعربي.`)}`,
      ]),
    ),
    section('خدمات شائعة', ul(services.map((s) => `${a(`/services/${s.id}`, s.name)}: ${esc(s.role)}`))),
  ].join('')
}

function servicesIndex() {
  return categories
    .map((c) => {
      const items = learnableServices.filter((s) => s.category === c.id)
      return section(c.name, ul(items.map((s) => `${a(`/services/${s.id}`, s.name)}: ${esc(s.description)}`)))
    })
    .join('')
}

function service(id: string) {
  const s = serviceById[id]
  const d = getDoc(id)
  if (!s) return ''
  const h = t.services.sections
  const parts = [p(s.description)]
  if (d) {
    parts.push(
      section(h.overview, p(d.overview)),
      section(h.what, p(d.what)),
      section(h.why, p(d.why)),
      section(h.problem, p(d.problem)),
      section(h.how, `<ol>${d.howItWorks.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>`),
      section(h.useCases, ul(d.useCases.map((u) => `<strong>${esc(u.title)}</strong>: ${esc(u.text)}`))),
      section(h.features, list(d.features)),
      section(h.pros, list(d.pros)),
      section(h.cons, list(d.cons)),
      section(h.whenToUse, list(d.whenToUse)),
      section(h.whenNotToUse, list(d.whenNotToUse)),
      section(h.pricing, list(d.pricing)),
      section(h.security, list(d.security)),
      section(h.mistakes, list(d.mistakes)),
      section(h.bestPractices, list(d.bestPractices)),
    )
    if (d.example) parts.push(section(d.example.title, p(d.example.text)))
  }
  const related = (s.related ?? []).map((r) => serviceById[r]).filter((r) => r?.learnable)
  if (related.length) parts.push(section(h.related, ul(related.map((r) => a(`/services/${r.id}`, r.name)))))
  return parts.join('')
}

function glossaryPage() {
  return Object.entries(glossaryCategories)
    .map(([id, label]) => {
      const items = glossary.filter((g) => g.category === id)
      if (!items.length) return ''
      return section(label, `<dl>${items.map((g) => `<div id="${esc(g.id)}"><dt>${esc(g.term)} (${esc(g.ar)})</dt><dd>${esc(g.def)}</dd></div>`).join('')}</dl>`)
    })
    .join('')
}

function body(m: SeoMeta): string {
  const parts = m.path.split('/').filter(Boolean)
  switch (parts[0]) {
    case undefined:
      return home()
    case 'services':
      return parts[1] ? service(parts[1]) : servicesIndex()
    case 'glossary':
      return glossaryPage()
    case 'exams': {
      if (!parts[1]) return ul(examMetas.map((e) => `${a(`/exams/${e.id}`, `${e.name} (${e.code})`)}: ${esc(e.description)}`))
      const e = examMetas.find((x) => x.id === parts[1])!
      return [p(e.description), list([`عدد الأسئلة: ${e.questionCount}`, `المدة: ${e.minutes} دقيقة`, `علامة النجاح: ${e.passingScore} من 1000`])].join('')
    }
    case 'paths': {
      if (!parts[1]) return ul(learningPaths.map((x) => `${a(`/paths/${x.id}`, x.title)}: ${esc(x.description)}`))
      const lp = pathById[parts[1]]
      return [p(lp.description), ...lp.modules.map((mod) => section(mod.title, list(mod.lessons.map((l) => l.title))))].join('')
    }
    case 'challenges': {
      if (!parts[1])
        return [
          section('صلّح التصميم', ul(fixChallenges.map((c) => `${a(`/challenges/fix/${c.id}`, c.title)}: ${esc(c.scenario)}`))),
          section('صمّم الحل', ul(challenges.map((c) => `${a(`/challenges/${c.id}`, c.title)}: ${esc(c.scenario)}`))),
        ].join('')
      if (parts[1] === 'fix') return p(fixChallengeById[parts[2]].scenario)
      const c = challengeById[parts[1]]
      return [p(c.scenario), section('المتطلبات', list(c.requirements))].join('')
    }
    case 'interviews': {
      if (!parts[1]) return ul(interviews.map((q) => `${a(`/interviews/${q.id}`, q.title)}: ${esc(q.prompt)}`))
      const q = interviewById[parts[1]]
      return [p(q.prompt), section('المتطلبات الوظيفية', list(q.functional)), section('المتطلبات غير الوظيفية', list(q.nonFunctional))].join('')
    }
    case 'daily':
      return [
        p('كل يوم سؤال جديد من بنك أسئلة امتحانات AWS التجريبية، نفس السؤال لكل الناس بنفس اليوم.'),
        list(['جاوب واقرأ الشرح العربي للإجابة الصحيحة.', 'حافظ على سلسلة أيامك واجمع الشارات.', 'شارك نتيجتك كصورة ستوري.']),
      ].join('')
    case 'templates':
      return ul(templates.map((x) => `<strong>${esc(x.name)}</strong>: ${esc(x.description)}`))
  }
  return ''
}

/** HTML الصفحة الثابت: تنقل، ومسار، وعنوان، ومحتوى */
export function staticBody(m: SeoMeta): string {
  const nav = `<nav aria-label="أقسام الموقع"><ul class="nav">${NAV.map(([href, label]) => `<li>${a(href, label)}</li>`).join('')}</ul></nav>`
  return `<header><a href="/" class="brand">سحابة</a>${nav}</header><main>${crumbs(m)}<h1>${esc(m.heading)}</h1>${body(m)}<p class="cta">${a('/welcome', 'ابدأ التعلّم مجاناً')}</p></main>`
}
