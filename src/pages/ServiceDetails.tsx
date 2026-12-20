import { useEffect, useMemo, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { AlertTriangle, ArrowRight, Ban, BookOpen, Check, CheckCircle2, CircleDollarSign, Dumbbell, Lightbulb, ShieldCheck, Sparkles, ThumbsDown, ThumbsUp } from 'lucide-react'
import type { ArchitectureGraph } from '@/types'
import { serviceById } from '@/data/awsServices'
import { categoryById } from '@/data/categories'
import { getDoc } from '@/data/docs'
import { useLearningStore } from '@/store/learningStore'
import { Badge, Card, EmptyState } from '@/components/common/ui'
import { Button, ButtonLink } from '@/components/common/Button'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { ArchitecturePreview } from '@/components/architecture/ArchitecturePreview'
import { CodeBlock } from '@/components/services/CodeBlock'
import { Quiz } from '@/components/services/Quiz'
import { createEdge, createServiceNode } from '@/utils/graph'
import { t } from '@/localization'
import { createHighlighter } from '@/components/glossary/GlossaryText'

const S = t.services.sections

function Section({ id, title, icon, children }: { id: string; title: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24">
      <h2 className="mb-3.5 flex items-center gap-2 text-lg font-semibold">
        {icon && <span className="text-muted">{icon}</span>}
        {title}
      </h2>
      {children}
    </section>
  )
}

function Bullets({ items, icon, hl = (x) => x }: { items: string[]; icon?: ReactNode; hl?: (text: string) => ReactNode }) {
  return (
    <ul className="space-y-2.5">
      {items.map((x) => (
        <li key={x} className="flex items-start gap-2.5 leading-relaxed">
          <span className="mt-1.5 shrink-0">{icon ?? <span className="block size-1.5 rounded-full bg-aws" />}</span>
          <span className="text-fg/90">{hl(x)}</span>
        </li>
      ))}
    </ul>
  )
}

export default function ServiceDetails() {
  const { serviceId = '' } = useParams()
  const navigate = useNavigate()
  const s = serviceById[serviceId]
  const doc = getDoc(serviceId)
  // تلوين مصطلحات القاموس (عدا مصطلح الخدمة نفسها)، مرة واحدة لكل مصطلح في الصفحة
  const hl = createHighlighter([serviceId])
  const learned = useLearningStore((st) => Boolean(st.learnedServices[serviceId]))
  const markLearned = useLearningStore((st) => st.markServiceLearned)
  const recordView = useLearningStore((st) => st.recordServiceView)

  useEffect(() => {
    if (s) recordView(serviceId)
  }, [serviceId, s, recordView])

  const diagram = useMemo<ArchitectureGraph | null>(() => {
    if (!s) return null
    const spec = doc?.diagram ?? { nodes: [serviceId, ...s.related.slice(0, 3)], edges: s.related.slice(0, 3).map((_, i) => [0, i + 1] as [number, number]) }
    const nodes = spec.nodes.map((id, i) => createServiceNode(id, { x: (spec.nodes.length - 1 - i) * 290, y: 0 }))
    const edges = spec.edges.map(([a, b, label]) => createEdge(nodes[a].id, nodes[b].id, label))
    return { nodes, edges }
  }, [s, doc, serviceId])

  if (!s || !doc) {
    return <EmptyState icon={<BookOpen className="size-5" />} title={t.services.notFound} action={<ButtonLink to="/services">{t.services.backToServices}</ButtonLink>} />
  }
  const cat = categoryById[s.category]

  const toc: [string, string][] = [
    ['overview', S.overview],
    ['what', S.what],
    ['why', S.why],
    ['problem', S.problem],
    ['how', S.how],
    ['diagram', S.diagram],
    ['use-cases', S.useCases],
    ['features', S.features],
    ['pros-cons', S.prosCons],
    ['pricing', S.pricing],
    ['security', S.security],
    ['mistakes', S.mistakes],
    ['best-practices', S.bestPractices],
    ...(doc.example ? ([['example', S.example]] as [string, string][]) : []),
    ...(doc.code?.length ? ([['code', S.code]] as [string, string][]) : []),
    ['when', S.whenToUse],
    ['related', S.related],
    ['quiz', S.quiz],
  ]

  return (
    <div>
      <Link to="/services" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowRight className="size-4" />
        {t.services.backToServices}
      </Link>

      {/* الترويسة */}
      <div className="card relative mb-8 overflow-hidden p-6 sm:p-8">
        <div aria-hidden className="pointer-events-none absolute -top-24 -left-24 size-72 rounded-full bg-[radial-gradient(closest-side,rgb(255_153_0/0.12),transparent)]" />
        <div className="relative flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-5">
            <ServiceIcon serviceId={s.id} size={68} />
            <div>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Badge>
                  {cat.name} · <bdi dir="ltr">{cat.englishName}</bdi>
                </Badge>
                {learned && (
                  <Badge tone="success" icon={<CheckCircle2 className="size-3.5" />}>
                    {t.services.learnedBadge}
                  </Badge>
                )}
              </div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
                <bdi dir="ltr">{s.name}</bdi>
              </h1>
              <p className="mt-2 max-w-2xl leading-relaxed text-muted">{s.description}</p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {!learned && (
              <Button variant="secondary" icon={<Check className="size-4" />} onClick={() => markLearned(s.id)}>
                {t.services.markLearned}
              </Button>
            )}
            <Button variant="primary" size="lg" icon={<Dumbbell className="size-4.5" />} onClick={() => navigate(`/builder?service=${s.id}`)}>
              {t.services.practice}
            </Button>
          </div>
        </div>
      </div>

      <div className="grid gap-10 lg:grid-cols-[1fr_220px]">
        <article className="min-w-0 space-y-12">
          <Section id="overview" title={S.overview} icon={<Sparkles className="size-4.5" />}>
            <p className="text-[1.02rem] leading-loose text-fg/90">{hl(doc.overview)}</p>
          </Section>

          <div className="grid gap-5 md:grid-cols-3">
            {(
              [
                ['what', S.what, doc.what],
                ['why', S.why, doc.why],
                ['problem', S.problem, doc.problem],
              ] as const
            ).map(([id, title, text]) => (
              <Card key={id} id={id} className="scroll-mt-24 p-5">
                <h2 className="mb-2 font-semibold">{title}</h2>
                <p className="text-sm leading-loose text-muted">{hl(text)}</p>
              </Card>
            ))}
          </div>

          <Section id="how" title={S.how}>
            <ol className="space-y-3">
              {doc.howItWorks.map((step, i) => (
                <li key={step} className="flex gap-4">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-aws/30 bg-aws-soft text-xs font-semibold text-aws tabular-nums">{i + 1}</span>
                  <p className="pt-0.5 leading-relaxed text-fg/90">{hl(step)}</p>
                </li>
              ))}
            </ol>
          </Section>

          {diagram && (
            <Section id="diagram" title={S.diagram}>
              <div className="grid-bg relative h-56 overflow-hidden rounded-2xl border border-line bg-bg-2 sm:h-64">
                <ArchitecturePreview graph={diagram} className="absolute inset-0 size-full p-6" />
              </div>
            </Section>
          )}

          <Section id="use-cases" title={S.useCases}>
            <div className="grid gap-4 sm:grid-cols-2">
              {doc.useCases.map((u) => (
                <Card key={u.title} className="p-5">
                  <h3 className="font-semibold">{u.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">{hl(u.text)}</p>
                </Card>
              ))}
            </div>
          </Section>

          <Section id="features" title={S.features}>
            <Bullets hl={hl} items={doc.features} />
          </Section>

          <Section id="pros-cons" title={S.prosCons}>
            <div className="grid gap-4 md:grid-cols-2">
              <Card className="border-success/20 p-5">
                <h3 className="mb-3 flex items-center gap-2 font-semibold text-success">
                  <ThumbsUp className="size-4" />
                  {S.pros}
                </h3>
                <Bullets hl={hl} items={doc.pros} icon={<Check className="size-4 text-success" />} />
              </Card>
              <Card className="border-danger/20 p-5">
                <h3 className="mb-3 flex items-center gap-2 font-semibold text-danger">
                  <ThumbsDown className="size-4" />
                  {S.cons}
                </h3>
                <Bullets hl={hl} items={doc.cons} icon={<span className="block size-1.5 rounded-full bg-danger" />} />
              </Card>
            </div>
          </Section>

          <Section id="pricing" title={S.pricing} icon={<CircleDollarSign className="size-4.5" />}>
            <Bullets hl={hl} items={doc.pricing} />
          </Section>

          <Section id="security" title={S.security} icon={<ShieldCheck className="size-4.5" />}>
            <Bullets hl={hl} items={doc.security} icon={<ShieldCheck className="size-4 text-accent" />} />
          </Section>

          <Section id="mistakes" title={S.mistakes} icon={<AlertTriangle className="size-4.5" />}>
            <Bullets hl={hl} items={doc.mistakes} icon={<AlertTriangle className="size-4 text-warning" />} />
          </Section>

          <Section id="best-practices" title={S.bestPractices} icon={<Lightbulb className="size-4.5" />}>
            <Bullets hl={hl} items={doc.bestPractices} icon={<Lightbulb className="size-4 text-aws" />} />
          </Section>

          {doc.example && (
            <Section id="example" title={S.example}>
              <Card className="border-accent/20 bg-accent-soft/40 p-6">
                <h3 className="font-semibold">{doc.example.title}</h3>
                <p className="mt-2 leading-loose text-fg/90">{hl(doc.example.text)}</p>
              </Card>
            </Section>
          )}

          {doc.code && doc.code.length > 0 && (
            <Section id="code" title={S.code}>
              <div className="space-y-4">
                {doc.code.map((c) => (
                  <CodeBlock key={c.title} {...c} />
                ))}
              </div>
            </Section>
          )}

          <div id="when" className="grid scroll-mt-24 gap-4 md:grid-cols-2">
            <Card className="p-5">
              <h2 className="mb-3 flex items-center gap-2 font-semibold">
                <CheckCircle2 className="size-4.5 text-success" />
                {S.whenToUse}
              </h2>
              <Bullets hl={hl} items={doc.whenToUse} icon={<Check className="size-4 text-success" />} />
            </Card>
            <Card className="p-5">
              <h2 className="mb-3 flex items-center gap-2 font-semibold">
                <Ban className="size-4.5 text-danger" />
                {S.whenNotToUse}
              </h2>
              <Bullets hl={hl} items={doc.whenNotToUse} icon={<Ban className="size-4 text-danger" />} />
            </Card>
          </div>

          <Section id="related" title={S.related}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {s.related
                .filter((id) => serviceById[id])
                .map((id) => (
                  <Link key={id} to={`/services/${id}`} className="card flex items-center gap-3 p-3.5 transition-colors hover:border-line-strong">
                    <ServiceIcon serviceId={id} size={34} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">
                        <bdi dir="ltr">{serviceById[id].name}</bdi>
                      </div>
                      <div className="truncate text-xs text-muted">{serviceById[id].description}</div>
                    </div>
                  </Link>
                ))}
            </div>
          </Section>

          <Section id="quiz" title={S.quiz}>
            <Quiz key={serviceId} questions={doc.quiz} onPassed={() => markLearned(s.id)} />
          </Section>

          <Card className="flex flex-col items-start gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <ServiceIcon serviceId={s.id} size={40} />
              <span className="font-medium">{t.services.practice}</span>
            </div>
            <Button variant="primary" icon={<Dumbbell className="size-4" />} onClick={() => navigate(`/builder?service=${s.id}`)}>
              {t.services.practice}
            </Button>
          </Card>
        </article>

        <aside className="hidden lg:block">
          <nav className="sticky top-24 space-y-0.5 border-s border-line ps-4" aria-label={t.services.onThisPage}>
            <div className="mb-2 text-xs font-semibold text-subtle">{t.services.onThisPage}</div>
            {toc.map(([id, label]) => (
              <a key={id} href={`#${id}`} className="block py-1 text-[0.8rem] text-muted transition-colors hover:text-fg">
                {label}
              </a>
            ))}
          </nav>
        </aside>
      </div>
    </div>
  )
}
