import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { BookA, BookOpen, Search } from 'lucide-react'
import { glossary, glossaryById, glossaryCategories, type GlossaryCategory } from '@/data/glossary'
import { serviceById } from '@/data/awsServices'
import { EmptyState, PageHeader } from '@/components/common/ui'
import { matches } from '@/utils/format'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

export default function Glossary() {
  const { hash } = useLocation()
  const [query, setQuery] = useState('')
  const [cat, setCat] = useState<GlossaryCategory | 'all'>('all')
  const target = decodeURIComponent(hash.replace('#', ''))

  const list = useMemo(
    () =>
      glossary
        .filter((x) => cat === 'all' || x.category === cat)
        .filter((x) => !query.trim() || matches(query, x.term, x.ar, x.def, ...(x.aliases ?? [])))
        .sort((a, b) => a.term.localeCompare(b.term, 'en')),
    [query, cat],
  )

  // الانتقال إلى المصطلح المطلوب في الرابط (مثلاً /glossary#nat-gateway)
  useEffect(() => {
    if (!target || !glossaryById[target]) return
    setQuery('')
    setCat('all')
    window.setTimeout(() => document.getElementById(`term-${target}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60)
  }, [target])

  return (
    <div>
      <PageHeader title={t.glossary.title} subtitle={t.glossary.subtitle(glossary.length)} />
      <div className="mb-5 flex flex-col gap-3">
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-subtle" />
          <input className="field h-11 pr-10" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.glossary.search} aria-label={t.glossary.search} data-glossary-search />
        </div>
        <div className="flex flex-wrap gap-2">
          {(['all', ...Object.keys(glossaryCategories)] as (GlossaryCategory | 'all')[]).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCat(c)}
              aria-pressed={cat === c}
              className={cn('rounded-full border px-3 py-1 text-sm', cat === c ? 'border-accent/50 bg-accent-soft' : 'border-line text-muted hover:text-fg')}
            >
              {c === 'all' ? t.glossary.all : glossaryCategories[c]}
            </button>
          ))}
        </div>
        <p className="text-[0.78rem] text-subtle">{t.glossary.hint}</p>
      </div>

      {list.length === 0 ? (
        <EmptyState icon={<BookA className="size-5" />} title={t.glossary.empty} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2" data-glossary-list>
          {list.map((x) => (
            <article key={x.id} id={`term-${x.id}`} className={cn('card scroll-mt-24 p-5 transition-shadow', target === x.id && 'ring-2 ring-accent/60')} data-glossary-item={x.id}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold" dir="ltr">
                    <bdi>{x.term}</bdi>
                  </h2>
                  <div className="text-sm font-medium text-accent">{x.ar}</div>
                </div>
                <span className="shrink-0 rounded-full bg-tint/[0.05] px-2.5 py-0.5 text-[0.7rem] text-muted">{glossaryCategories[x.category]}</span>
              </div>
              <p className="mt-2.5 text-[0.9rem] leading-relaxed text-body">{x.def}</p>
              {x.aliases && x.aliases.length > 0 && (
                <p className="mt-2 text-[0.74rem] text-subtle">
                  {t.glossary.aliases}:{' '}
                  <span dir="ltr">
                    <bdi>{x.aliases.join('، ')}</bdi>
                  </span>
                </p>
              )}
              {((x.services?.length ?? 0) > 0 || (x.related?.length ?? 0) > 0) && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {x.services
                    ?.filter((s) => serviceById[s]?.learnable)
                    .map((s) => (
                      <Link key={s} to={`/services/${s}`} className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-0.5 text-[0.72rem] text-muted hover:text-fg">
                        <BookOpen className="size-3" />
                        {serviceById[s].shortName}
                      </Link>
                    ))}
                  {x.related
                    ?.filter((r) => glossaryById[r])
                    .map((r) => (
                      <Link key={r} to={`/glossary#${r}`} className="rounded-full bg-accent-soft px-2.5 py-0.5 text-[0.72rem] text-fg hover:underline" dir="ltr">
                        {glossaryById[r].term}
                      </Link>
                    ))}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
