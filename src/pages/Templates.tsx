import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { ArrowLeft, Target } from 'lucide-react'
import type { Difficulty } from '@/types'
import { templates } from '@/data/templates'
import { serviceById } from '@/data/awsServices'
import { Button } from '@/components/common/Button'
import { Card, DifficultyBadge, PageHeader } from '@/components/common/ui'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { ArchitecturePreview } from '@/components/architecture/ArchitecturePreview'
import { templateToGraph } from '@/utils/graph'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

export default function Templates() {
  const navigate = useNavigate()
  const { hash } = useLocation()
  const [filter, setFilter] = useState<Difficulty | 'all'>('all')
  const previews = useMemo(() => Object.fromEntries(templates.map((tpl) => [tpl.id, templateToGraph(tpl)])), [])

  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [hash])

  const list = templates.filter((tpl) => filter === 'all' || tpl.difficulty === filter)

  return (
    <div>
      <PageHeader title={t.templates.title} subtitle={t.templates.subtitle} />
      <div className="mb-6 flex flex-wrap gap-2">
        {(['all', 'beginner', 'intermediate', 'advanced'] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={cn('h-9 rounded-xl border px-4 text-sm transition-colors', filter === f ? 'border-aws/50 bg-aws-soft text-fg' : 'border-line text-muted hover:border-line-strong hover:text-fg')}
          >
            {f === 'all' ? t.common.all : t.difficulty[f]}
          </button>
        ))}
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {list.map((tpl) => {
          const services = [...new Set(tpl.nodes.map((n) => n.serviceId))].filter((id) => serviceById[id]?.learnable)
          return (
            <Card key={tpl.id} id={tpl.id} className={cn('flex flex-col overflow-hidden', hash === `#${tpl.id}` && 'ring-2 ring-aws/40')}>
              <div className="grid-bg relative h-56 border-b border-line bg-bg-2">
                <ArchitecturePreview graph={previews[tpl.id]} className="absolute inset-0 size-full p-5" />
              </div>
              <div className="flex flex-1 flex-col p-6">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="text-lg font-semibold">{tpl.name}</h2>
                  <DifficultyBadge level={tpl.difficulty} />
                </div>
                <p className="mt-2 text-sm leading-relaxed text-muted">{tpl.description}</p>

                <div className="mt-5">
                  <h3 className="mb-2 text-xs font-semibold text-subtle">{t.templates.servicesUsed}</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {services.map((id) => (
                      <span key={id} className="flex items-center gap-1.5 rounded-lg border border-line py-0.5 ps-0.5 pe-2 text-xs">
                        <ServiceIcon serviceId={id} size={20} />
                        <bdi dir="ltr">{serviceById[id].shortName}</bdi>
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-5">
                  <h3 className="mb-2 text-xs font-semibold text-subtle">{t.templates.goals}</h3>
                  <ul className="space-y-1.5">
                    {tpl.goals.map((g) => (
                      <li key={g} className="flex items-start gap-2 text-sm leading-relaxed">
                        <Target className="mt-1 size-3.5 shrink-0 text-accent" />
                        <span>{g}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-auto pt-6">
                  <Button variant="primary" className="w-full" iconEnd={<ArrowLeft className="size-4" />} onClick={() => navigate(`/builder?template=${tpl.id}`)}>
                    {t.templates.use}
                  </Button>
                </div>
              </div>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
