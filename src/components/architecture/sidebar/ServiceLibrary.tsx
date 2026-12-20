import { useMemo, useState, type DragEvent } from 'react'
import { Check, ChevronDown, Search, Settings2, SquareDashed, StickyNote } from 'lucide-react'
import type { ZoneKind } from '@/types'
import { awsServices } from '@/data/awsServices'
import { categories } from '@/data/categories'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { zoneStyles } from '../nodes/zoneStyles'
import { useUserStore } from '@/store/userStore'
import { t } from '@/localization'
import { matches } from '@/utils/format'
import { cn } from '@/utils/cn'

export const DND_SERVICE = 'application/x-aws-service'
export const DND_ELEMENT = 'application/x-canvas-element'

export type ElementKind = 'note' | ZoneKind

const ZONES: ZoneKind[] = ['vpc', 'public-subnet', 'private-subnet', 'security-group', 'az', 'region', 'asg', 'datacenter']

function onDragService(e: DragEvent, id: string) {
  e.dataTransfer.setData(DND_SERVICE, id)
  e.dataTransfer.effectAllowed = 'move'
}

function onDragElement(e: DragEvent, kind: ElementKind) {
  e.dataTransfer.setData(DND_ELEMENT, kind)
  e.dataTransfer.effectAllowed = 'move'
}

export function ServiceLibrary({ onAddService, onAddElement, highlightIds = [] }: { onAddService: (id: string) => void; onAddElement: (kind: ElementKind) => void; highlightIds?: string[] }) {
  const [query, setQuery] = useState('')
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const [pickTools, setPickTools] = useState(false)
  const chosen = useUserStore((st) => st.services)
  const updateUser = useUserStore((st) => st.update)
  const allTools = useMemo(() => awsServices.filter((s) => s.thirdParty), [])

  // الأدوات الخارجية تظهر فقط إذا اختارها المستخدم
  const filtered = useMemo(
    () => awsServices.filter((s) => (!s.thirdParty || chosen.includes(s.id)) && matches(query, s.name, s.shortName, s.description, ...(s.keywords ?? []))),
    [query, chosen],
  )
  const toggleTool = (id: string) => updateUser({ services: chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id] })

  return (
    <div className="flex h-full flex-col" data-tour="library">
      <div className="border-b border-line p-4">
        <h2 className="text-sm font-semibold">{t.builder.library}</h2>
        <p className="mt-1 text-[0.72rem] leading-relaxed text-subtle">{t.builder.libraryHint}</p>
        <div className="relative mt-3">
          <Search className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-subtle" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.builder.librarySearch} className="field h-9 pr-9 text-sm" aria-label={t.builder.librarySearch} />
        </div>
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        {!query && (
          <div className="mb-2">
            <div className="px-2 pt-2 pb-1.5 text-[0.7rem] font-medium text-subtle">{t.builder.elements}</div>
            <div className="grid grid-cols-2 gap-1.5 px-1">
              <button
                draggable
                onDragStart={(e) => onDragElement(e, 'note')}
                onClick={() => onAddElement('note')}
                className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-2 text-[0.75rem] text-muted transition-colors hover:border-line-strong hover:text-fg"
              >
                <StickyNote className="size-4 text-warning" />
                {t.builder.note}
              </button>
              {ZONES.map((z) => (
                <button
                  key={z}
                  draggable
                  onDragStart={(e) => onDragElement(e, z)}
                  onClick={() => onAddElement(z)}
                  title={t.builder.zoneExplain[z]}
                  className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-2 text-start text-[0.75rem] leading-tight text-muted transition-colors hover:border-line-strong hover:text-fg"
                >
                  <SquareDashed className="size-4 shrink-0" style={{ color: zoneStyles[z].text }} />
                  <span className="truncate">{t.builder.zones[z]}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {categories.map((cat) => {
          const items = filtered.filter((s) => s.category === cat.id)
          if (cat.id === 'thirdparty' && !query) {
            return (
              <div key={cat.id} className="my-1 rounded-xl border border-dashed border-[#0EA5E9]/30 bg-[#0EA5E9]/[0.03] p-1">
                <div className="flex items-center justify-between px-2 py-1.5">
                  <span className="text-[0.78rem] font-semibold">{t.builder.toolsTitle}</span>
                  <button onClick={() => setPickTools(!pickTools)} className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[0.7rem] text-sky-fg hover:bg-tint/[0.05]" aria-expanded={pickTools}>
                    <Settings2 className="size-3.5" />
                    {t.builder.toolsManage}
                  </button>
                </div>
                {pickTools && (
                  <div className="mb-1.5 px-2">
                    <p className="mb-2 text-[0.7rem] leading-relaxed text-subtle">{t.builder.toolsHint}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {allTools.map((tool) => {
                        const on = chosen.includes(tool.id)
                        return (
                          <button
                            key={tool.id}
                            onClick={() => toggleTool(tool.id)}
                            aria-pressed={on}
                            className={cn('flex items-center gap-1.5 rounded-lg border py-0.5 ps-0.5 pe-2 text-[0.7rem]', on ? 'border-[#0EA5E9]/50 bg-[#0EA5E9]/10' : 'border-line text-muted hover:text-fg')}
                          >
                            <ServiceIcon serviceId={tool.id} size={18} />
                            <bdi dir="ltr">{tool.shortName}</bdi>
                            {on && <Check className="size-3 text-sky-fg" />}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
                {items.length === 0 && !pickTools && <p className="px-2 pb-2 text-[0.7rem] text-subtle">{t.builder.toolsEmpty}</p>}
                {items.map((s) => (
                  <button
                    key={s.id}
                    draggable
                    onDragStart={(e) => onDragService(e, s.id)}
                    onClick={() => onAddService(s.id)}
                    className="group flex w-full cursor-grab items-center gap-2.5 rounded-xl px-2 py-2 text-start transition-colors hover:bg-tint/[0.05] active:cursor-grabbing"
                    title={s.description}
                  >
                    <ServiceIcon serviceId={s.id} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.8rem] font-medium">
                        <bdi dir="ltr">{s.name}</bdi>
                      </span>
                      <span className="block truncate text-[0.7rem] text-subtle">{s.description}</span>
                    </span>
                  </button>
                ))}
              </div>
            )
          }
          if (items.length === 0) return null
          const isClosed = !query && closed[cat.id]
          return (
            <div key={cat.id}>
              <button onClick={() => setClosed({ ...closed, [cat.id]: !closed[cat.id] })} className="flex w-full items-center justify-between rounded-lg px-2 py-2 text-start hover:bg-tint/[0.03]" aria-expanded={!isClosed}>
                <span className="text-[0.78rem] font-semibold">
                  {cat.name} <span className="font-normal text-subtle">({items.length})</span>
                </span>
                <ChevronDown className={cn('size-4 text-subtle transition-transform', isClosed && 'rotate-90')} />
              </button>
              {!isClosed && (
                <div className="space-y-0.5 pb-2">
                  {items.map((s) => (
                    <button
                      key={s.id}
                      draggable
                      onDragStart={(e) => onDragService(e, s.id)}
                      onClick={() => onAddService(s.id)}
                      className={cn(
                        'group flex w-full cursor-grab items-center gap-2.5 rounded-xl px-2 py-2 text-start transition-colors hover:bg-tint/[0.05] active:cursor-grabbing',
                        highlightIds.includes(s.id) && 'bg-aws-soft ring-1 ring-aws/30',
                      )}
                      title={s.description}
                    >
                      <ServiceIcon serviceId={s.id} size={32} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[0.8rem] font-medium">
                          <bdi dir="ltr">{s.name}</bdi>
                        </span>
                        <span className="block truncate text-[0.7rem] text-subtle">{s.description}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
        {filtered.length === 0 && <div className="px-4 py-10 text-center text-sm text-muted">{t.common.noResults}</div>}
      </div>
    </div>
  )
}
