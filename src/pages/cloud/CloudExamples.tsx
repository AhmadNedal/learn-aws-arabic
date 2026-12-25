import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router'
import { ArrowLeft, CircleX, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Badge, Card, PageHeader } from '@/components/common/ui'
import { ArchitecturePreview } from '@/components/architecture/ArchitecturePreview'
import { cloudExamples } from '@/data/cloudExamples'
import { templateById } from '@/data/templates'
import { templateToGraph } from '@/utils/graph'
import { t } from '@/localization'

const c = t.cloud
const e = c.examples
const rules = c.rules as Record<string, { title: string; description: string; remediation: string }>

/** Before/after designs: what a scan would find in the weak one, and how the improved one answers each finding. */
export default function CloudExamples() {
  const navigate = useNavigate()
  const previews = useMemo(() => Object.fromEntries(cloudExamples.flatMap((x) => [x.weak, x.improved]).map((id) => [id, templateToGraph(templateById[id])])), [])

  return (
    <div>
      <PageHeader eyebrow={<Badge tone="aws">{c.brand}</Badge>} title={e.title} subtitle={e.subtitle} />
      <div className="space-y-8">
        {cloudExamples.map((x) => {
          const text = e.items[x.id]
          return (
            <Card key={x.id} id={x.id} className="overflow-hidden">
              <div className="p-6 pb-4">
                <h2 className="text-lg font-semibold">{text.title}</h2>
                <p className="mt-2 text-sm leading-relaxed text-muted">{text.scenario}</p>
              </div>
              <div className="grid gap-px border-y border-line bg-line md:grid-cols-2">
                {(
                  [
                    ['weak', x.weak, e.before, 'danger'],
                    ['improved', x.improved, e.after, 'success'],
                  ] as const
                ).map(([kind, id, label, tone]) => (
                  <div key={kind} className="flex flex-col bg-card">
                    <div className="grid-bg relative h-52 bg-bg-2">
                      <span className="absolute start-3 top-3 z-10">
                        <Badge tone={tone}>{label}</Badge>
                      </span>
                      <ArchitecturePreview graph={previews[id]} className="absolute inset-0 size-full p-5" />
                    </div>
                    <div className="flex flex-1 flex-col gap-3 p-4">
                      <p className="text-sm text-muted">{templateById[id].description}</p>
                      <Button variant={kind === 'improved' ? 'primary' : 'secondary'} className="mt-auto" iconEnd={<ArrowLeft className="size-4" />} onClick={() => navigate(`/builder?template=${id}`)}>
                        {kind === 'improved' ? e.openImproved : e.openWeak}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="p-6">
                <h3 className="mb-3 text-sm font-semibold">{e.findsTitle}</h3>
                <ol className="space-y-3">
                  {x.rules.map((rid, i) => (
                    <li key={rid} className="grid gap-2 rounded-xl border border-line p-3 text-sm md:grid-cols-2">
                      <div className="flex gap-2">
                        <CircleX className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
                        <div>
                          <p className="font-medium">{rules[rid].title}</p>
                          <p className="mt-0.5 text-xs text-muted">{rules[rid].description}</p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                        <p className="text-xs leading-relaxed">{text.fixes[i]}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </Card>
          )
        })}
      </div>
      <p className="mt-8 text-center text-sm text-muted">
        {e.cta}{' '}
        <Link to="/cloud/connect" className="text-accent">
          {e.ctaLink}
        </Link>
      </p>
    </div>
  )
}
