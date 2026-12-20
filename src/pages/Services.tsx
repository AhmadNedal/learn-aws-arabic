import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { CheckCircle2, Search } from 'lucide-react'
import type { CategoryId } from '@/types'
import { learnableServices } from '@/data/awsServices'
import { categories } from '@/data/categories'
import { useLearningStore } from '@/store/learningStore'
import { PageHeader } from '@/components/common/ui'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { t } from '@/localization'
import { matches } from '@/utils/format'
import { cn } from '@/utils/cn'

export default function Services() {
  const [params, setParams] = useSearchParams()
  const [query, setQuery] = useState('')
  const cat = (params.get('category') as CategoryId | null) ?? 'all'
  const learned = useLearningStore((s) => s.learnedServices)

  const list = useMemo(
    () => learnableServices.filter((s) => (cat === 'all' || s.category === cat) && matches(query, s.name, s.shortName, s.description, ...(s.keywords ?? []))),
    [cat, query],
  )

  return (
    <div>
      <PageHeader title={t.services.title} subtitle={t.services.subtitle} actions={<span className="text-sm text-muted">{t.services.count(learnableServices.length)}</span>} />

      <div className="mb-6 space-y-4">
        <div className="relative max-w-xl">
          <Search className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-subtle" />
          <input className="field h-11 pr-10" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.services.search} aria-label={t.services.search} />
        </div>
        <div className="flex flex-wrap gap-2">
          {[{ id: 'all', name: t.services.filterAll }, ...categories.filter((c) => c.id !== 'general')].map((c) => (
            <button
              key={c.id}
              onClick={() => setParams(c.id === 'all' ? {} : { category: c.id }, { replace: true })}
              className={cn('h-9 rounded-xl border px-3.5 text-sm transition-colors', cat === c.id ? 'border-aws/50 bg-aws-soft text-fg' : 'border-line text-muted hover:border-line-strong hover:text-fg')}
            >
              {c.name}
            </button>
          ))}
        </div>
      </div>

      {list.length === 0 ? (
        <p className="py-16 text-center text-muted">{t.common.noResults}</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((s) => (
            <Link key={s.id} to={`/services/${s.id}`} className="card group flex flex-col p-5 transition-[border-color,transform] duration-150 hover:-translate-y-0.5 hover:border-line-strong">
              <div className="flex items-start justify-between gap-3">
                <ServiceIcon serviceId={s.id} size={44} />
                {learned[s.id] && (
                  <span className="flex items-center gap-1 text-xs text-success">
                    <CheckCircle2 className="size-3.5" />
                    {t.services.learned}
                  </span>
                )}
              </div>
              <h2 className="mt-4 font-semibold">
                <bdi dir="ltr">{s.name}</bdi>
              </h2>
              <div className="mt-0.5 text-xs text-subtle">{categories.find((c) => c.id === s.category)?.name}</div>
              <p className="mt-2.5 text-sm leading-relaxed text-muted">{s.description}</p>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
