import { Link } from 'react-router'
import { ArrowLeft, BookA, BookOpen, BriefcaseBusiness, ClipboardCheck, Trophy, Workflow } from 'lucide-react'
import { learnableServices, serviceById } from '@/data/awsServices'
import { examMetas as exams } from '@/data/exams/meta'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { t } from '@/localization'

const POPULAR = ['ec2', 's3', 'lambda', 'rds', 'vpc', 'iam', 'cloudfront', 'dynamodb', 'elb', 'route53', 'sqs', 'cloudwatch']

const FEATURES = [
  { key: 'services', to: '/services', icon: BookOpen, tone: 'text-aws bg-aws-soft' },
  { key: 'builder', to: '/builder', icon: Workflow, tone: 'text-accent bg-accent-soft' },
  { key: 'exams', to: '/exams', icon: ClipboardCheck, tone: 'text-success bg-success/10' },
  { key: 'challenges', to: '/challenges', icon: Trophy, tone: 'text-warning bg-warning/10' },
  { key: 'interviews', to: '/interviews', icon: BriefcaseBusiness, tone: 'text-sky-fg bg-sky-500/10' },
  { key: 'glossary', to: '/glossary', icon: BookA, tone: 'text-accent bg-accent-soft' },
] as const

/** الصفحة الرئيسية للزوار الجدد ومحركات البحث */
export default function Landing() {
  return (
    <div className="space-y-16 pb-10" data-landing>
      <section className="pt-6 text-center sm:pt-12">
        <p className="mb-3 text-sm font-medium text-aws">{t.landing.eyebrow}</p>
        <h1 className="mx-auto max-w-3xl text-3xl leading-tight font-bold tracking-tight sm:text-5xl sm:leading-tight">{t.landing.title}</h1>
        <p className="mx-auto mt-5 max-w-2xl text-base leading-loose text-muted sm:text-lg">{t.landing.subtitle}</p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link to="/welcome" className="inline-flex h-12 items-center gap-2 rounded-xl bg-aws px-6 font-semibold text-[#151005] shadow-[0_8px_24px_-10px_rgb(255_153_0/0.55)] hover:bg-[#ffad33]" data-landing-start>
            {t.landing.start}
            <ArrowLeft className="size-4.5" />
          </Link>
          <Link to="/services" className="inline-flex h-12 items-center rounded-xl border border-line-strong px-6 font-medium hover:bg-tint/[0.05]">
            {t.landing.browse}
          </Link>
        </div>
      </section>

      <section aria-labelledby="features-title">
        <h2 id="features-title" className="mb-6 text-center text-2xl font-bold">
          {t.landing.featuresTitle}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => {
            const Icon = f.icon
            const copy = t.landing.features[f.key]
            return (
              <Link key={f.key} to={f.to} className="card group p-6 transition-colors hover:border-line-strong">
                <span className={`flex size-11 items-center justify-center rounded-xl ${f.tone}`}>
                  <Icon className="size-5" />
                </span>
                <h3 className="mt-4 text-lg font-semibold">{copy.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{copy.text}</p>
              </Link>
            )
          })}
        </div>
      </section>

      <section aria-labelledby="popular-title">
        <div className="mb-5 flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="popular-title" className="text-2xl font-bold">
            {t.landing.popular}
          </h2>
          <Link to="/services" className="inline-flex items-center gap-1 text-sm font-medium text-aws">
            {t.landing.allServices(learnableServices.length)}
            <ArrowLeft className="size-4" />
          </Link>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {POPULAR.filter((id) => serviceById[id]).map((id) => {
            const s = serviceById[id]
            return (
              <Link key={id} to={`/services/${id}`} className="card flex items-center gap-3 p-3.5 hover:border-line-strong">
                <ServiceIcon serviceId={id} size={36} />
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold" dir="ltr">
                    {s.shortName}
                  </div>
                  <div className="truncate text-[0.76rem] text-muted">{s.role}</div>
                </div>
              </Link>
            )
          })}
        </div>
      </section>

      <section aria-labelledby="exams-title">
        <h2 id="exams-title" className="mb-5 text-2xl font-bold">
          {t.landing.examsTitle}
        </h2>
        <div className="grid gap-4 md:grid-cols-2">
          {exams.map((e) => (
            <Link key={e.id} to={`/exams/${e.id}`} className="card group flex flex-col p-6 hover:border-line-strong">
              <span className="font-mono text-sm text-subtle" dir="ltr">
                {e.code}
              </span>
              <h3 className="mt-1 text-lg font-semibold" dir="ltr">
                <bdi>{e.name}</bdi>
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{e.description}</p>
              <span className="mt-4 text-sm text-muted">{t.landing.examMeta(e.questionCount, e.minutes)}</span>
            </Link>
          ))}
        </div>
      </section>

      <section className="card p-8 text-center">
        <h2 className="text-2xl font-bold">{t.landing.ctaTitle}</h2>
        <p className="mx-auto mt-2 max-w-xl leading-relaxed text-muted">{t.landing.ctaText}</p>
        <Link to="/welcome" className="mt-6 inline-flex h-12 items-center gap-2 rounded-xl bg-aws px-6 font-semibold text-[#151005] hover:bg-[#ffad33]">
          {t.landing.start}
          <ArrowLeft className="size-4.5" />
        </Link>
      </section>
    </div>
  )
}
