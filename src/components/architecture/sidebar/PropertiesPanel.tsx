import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { AlertTriangle, ArrowLeft, ArrowLeftRight, BookOpen, ChevronDown, ChevronUp, Copy, Lightbulb, MousePointerClick, Link2, Plus, ShieldCheck, Trash2, Zap } from 'lucide-react'
import type { ArchEdge, ConfigField, NoteNode, ServiceNode, ZoneNode } from '@/types'
import { useArchitectureStore } from '@/store/architectureStore'
import { serviceById } from '@/data/awsServices'
import { categoryById } from '@/data/categories'
import { getDoc } from '@/data/docs'
import { getRelation, suggestedConnections } from '@/data/relations'
import { useUserStore } from '@/store/userStore'
import { Button } from '@/components/common/Button'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { Kbd, Toggle } from '@/components/common/ui'
import { nodeDisplayName } from '@/utils/graph'
import { t } from '@/localization'

function Section({ title, children, icon }: { title: string; children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <section className="border-b border-line px-5 py-4 last:border-b-0">
      <h3 className="mb-2.5 flex items-center gap-1.5 text-[0.75rem] font-semibold text-muted">
        {icon}
        {title}
      </h3>
      {children}
    </section>
  )
}

function ConfigInput({ field, value, onChange }: { field: ConfigField; value: unknown; onChange: (v: string | number | boolean) => void }) {
  const id = `cfg-${field.key}`
  if (field.type === 'toggle') {
    return (
      <div className="flex items-center justify-between gap-3 py-1.5">
        <label htmlFor={id} className="text-[0.8rem] leading-snug">
          {field.label}
          {field.help && <span className="block text-[0.68rem] text-subtle">{field.help}</span>}
        </label>
        <Toggle id={id} checked={Boolean(value)} onChange={onChange} label={field.label} />
      </div>
    )
  }
  if (field.type === 'select') {
    return (
      <label className="block py-1.5">
        <span className="mb-1 block text-[0.8rem]">{field.label}</span>
        <select id={id} className="field h-9 py-0 text-[0.8rem]" value={String(value ?? field.default)} onChange={(e) => onChange(e.target.value)}>
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    )
  }
  return (
    <label className="block py-1.5">
      <span className="mb-1 flex items-center justify-between text-[0.8rem]">
        {field.label}
        {field.unit && <span className="text-[0.7rem] text-subtle">{field.unit}</span>}
      </span>
      <input
        id={id}
        type="number"
        dir="ltr"
        className="field h-9 text-[0.8rem]"
        min={field.min}
        max={field.max}
        value={Number(value ?? field.default)}
        onChange={(e) => {
          const n = Number(e.target.value)
          if (!Number.isNaN(n)) onChange(Math.max(field.min ?? -Infinity, Math.min(field.max ?? Infinity, n)))
        }}
      />
    </label>
  )
}

/** علاقات الخدمة الحالية مع باقي الخدمات في التصميم، مشروحة */
function RelationsInDesign({ node }: { node: ServiceNode }) {
  const nodes = useArchitectureStore((st) => st.nodes)
  const edges = useArchitectureStore((st) => st.edges)
  const select = useArchitectureStore((st) => st.selectOnly)
  const items = edges
    .filter((e) => e.source === node.id || e.target === node.id)
    .map((e) => {
      const src = nodes.find((n) => n.id === e.source)
      const tgt = nodes.find((n) => n.id === e.target)
      if (src?.type !== 'service' || tgt?.type !== 'service') return null
      const other = src.id === node.id ? tgt : src
      const rel = getRelation(src.data.serviceId, tgt.data.serviceId, nodeDisplayName(src), nodeDisplayName(tgt))
      return { e, other, out: src.id === node.id, rel }
    })
    .filter(Boolean) as { e: ArchEdge; other: ServiceNode; out: boolean; rel: ReturnType<typeof getRelation> }[]
  if (items.length === 0) return <p className="text-[0.76rem] leading-relaxed text-subtle">{t.builder.howToConnect}</p>
  return (
    <ul className="space-y-2">
      {items.map(({ e, other, out, rel }) => (
        <li key={e.id}>
          <button onClick={() => select(other.id)} className="w-full rounded-xl border border-line bg-tint/[0.02] p-2.5 text-start transition-colors hover:border-line-strong">
            <div className="flex items-center gap-2 text-[0.75rem]">
              <span className="text-subtle">{out ? t.builder.sendsTo : t.builder.receivesFrom}</span>
              <ServiceIcon serviceId={other.data.serviceId} size={18} />
              <bdi className="truncate font-medium">{nodeDisplayName(other)}</bdi>
            </div>
            {(e.data?.label || rel.known) && <div className="mt-1 text-[0.7rem] font-medium text-accent">{e.data?.label || rel.label}</div>}
            <p className="mt-1 text-[0.72rem] leading-relaxed text-muted">{rel.text}</p>
            {rel.warning && (
              <p className="mt-1.5 flex items-start gap-1 text-[0.7rem] leading-relaxed text-warning">
                <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                {rel.warning}
              </p>
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}

/** إضافة خدمة مرتبطة وربطها بضغطة واحدة */
function QuickConnect({ node }: { node: ServiceNode }) {
  const addConnected = useArchitectureStore((st) => st.addConnectedService)
  const chosen = useUserStore((st) => st.services)
  const suggestions = suggestedConnections(node.data.serviceId, (id) => !serviceById[id]?.thirdParty || chosen.includes(id))
  if (suggestions.length === 0) return null
  return (
    <Section title={t.builder.quickConnect} icon={<Zap className="size-3.5" />}>
      <p className="mb-2.5 text-[0.72rem] leading-relaxed text-subtle">{t.builder.quickConnectHint}</p>
      <div className="space-y-1.5">
        {suggestions.map(({ serviceId, direction }) => {
          const rel =
            direction === 'out'
              ? getRelation(node.data.serviceId, serviceId, serviceById[node.data.serviceId].shortName, serviceById[serviceId].shortName)
              : getRelation(serviceId, node.data.serviceId, serviceById[serviceId].shortName, serviceById[node.data.serviceId].shortName)
          return (
            <button
              key={serviceId}
              onClick={() => addConnected(node.id, serviceId, direction)}
              title={rel.text}
              data-quick={serviceId}
              className="group flex w-full items-center gap-2.5 rounded-xl border border-line px-2.5 py-2 text-start transition-colors hover:border-aws/40 hover:bg-aws-soft"
            >
              <ServiceIcon serviceId={serviceId} size={26} />
              <span className="min-w-0 flex-1">
                <bdi dir="ltr" className="block truncate text-[0.76rem] font-medium">
                  {serviceById[serviceId].shortName}
                </bdi>
                <span className="block truncate text-[0.68rem] text-subtle">
                  {direction === 'out' ? t.builder.sendsTo : t.builder.receivesFrom} · {rel.label}
                </span>
              </span>
              <Plus className="size-3.5 shrink-0 text-subtle group-hover:text-aws" />
            </button>
          )
        })}
      </div>
    </Section>
  )
}

function ServiceDetails({ node }: { node: ServiceNode }) {
  const s = serviceById[node.data.serviceId]
  const doc = getDoc(node.data.serviceId)
  const edges = useArchitectureStore((st) => st.edges)
  const updateData = useArchitectureStore((st) => st.updateServiceData)
  const updateConfig = useArchitectureStore((st) => st.updateServiceConfig)
  const remove = useArchitectureStore((st) => st.deleteElements)
  const connections = edges.filter((e) => e.source === node.id || e.target === node.id).length
  if (!s) return null
  const cat = categoryById[s.category]

  return (
    <div>
      <div className="border-b border-line p-5">
        <div className="flex items-start gap-3">
          <ServiceIcon serviceId={s.id} size={44} />
          <div className="min-w-0">
            <h2 className="text-[0.95rem] leading-snug font-semibold">
              <bdi dir="ltr">{s.name}</bdi>
            </h2>
            <div className="mt-0.5 text-[0.72rem] text-subtle">
              {cat.name} · <bdi dir="ltr">{cat.englishName}</bdi>
            </div>
          </div>
        </div>
        <label className="mt-4 block">
          <span className="mb-1 block text-[0.75rem] text-muted">{t.properties.displayName}</span>
          <input className="field h-9 text-[0.82rem]" value={node.data.label ?? ''} placeholder={t.properties.displayNamePlaceholder} onChange={(e) => updateData(node.id, { label: e.target.value || undefined })} />
        </label>
        <div className="mt-3 flex items-center gap-1.5 text-[0.72rem] text-muted">
          <Link2 className="size-3.5" />
          {t.properties.connections(connections)}
        </div>
      </div>

      <Section title={t.properties.about}>
        {s.thirdParty && <span className="mb-2 inline-block rounded-md bg-[#0EA5E9]/15 px-2 py-0.5 text-[0.68rem] text-sky-fg">{t.builder.thirdPartyBadge}</span>}
        <p className="text-[0.8rem] leading-relaxed text-fg/90">{s.description}</p>
        {doc && <p className="mt-2 line-clamp-4 text-[0.78rem] leading-relaxed text-muted">{doc.what}</p>}
      </Section>

      <Section title={t.builder.relationsInDesign} icon={<Link2 className="size-3.5" />}>
        <RelationsInDesign node={node} />
      </Section>

      <QuickConnect node={node} />

      <Section title={t.properties.category}>
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-tint/[0.05] px-2.5 py-1 text-[0.78rem]">
          {cat.name} <bdi dir="ltr" className="text-subtle">({cat.englishName})</bdi>
        </span>
      </Section>

      {doc && (
        <Section title={t.properties.uses}>
          <ul className="space-y-1.5">
            {doc.useCases.slice(0, 3).map((u) => (
              <li key={u.title} className="text-[0.78rem] leading-relaxed">
                <span className="font-medium text-fg">{u.title}: </span>
                <span className="text-muted">{u.text}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {!doc && s.uses && (
        <Section title={t.properties.uses}>
          <ul className="list-disc space-y-1.5 ps-4 text-[0.78rem] leading-relaxed text-muted marker:text-subtle">
            {s.uses.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Section>
      )}

      {s.configs.length > 0 && (
        <Section title={t.properties.settings}>
          <div className="divide-y divide-line/60">
            {s.configs.map((f) => (
              <ConfigInput key={f.key} field={f} value={node.data.config?.[f.key]} onChange={(v) => updateConfig(node.id, f.key, v)} />
            ))}
          </div>
        </Section>
      )}

      {!doc && s.notes && (
        <Section title={t.properties.notes} icon={<ShieldCheck className="size-3.5" />}>
          <ul className="list-disc space-y-1.5 ps-4 text-[0.78rem] leading-relaxed text-muted marker:text-subtle">
            {s.notes.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Section>
      )}

      {doc && (
        <Section title={t.properties.notes} icon={<ShieldCheck className="size-3.5" />}>
          <ul className="list-disc space-y-1.5 ps-4 text-[0.78rem] leading-relaxed text-muted marker:text-subtle">
            {doc.security.slice(0, 2).map((x) => (
              <li key={x}>{x}</li>
            ))}
            {doc.mistakes.slice(0, 1).map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Section>
      )}

      {doc && (
        <Section title={t.properties.bestPractices} icon={<Lightbulb className="size-3.5" />}>
          <ul className="list-disc space-y-1.5 ps-4 text-[0.78rem] leading-relaxed text-muted marker:text-subtle">
            {doc.bestPractices.slice(0, 3).map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Section>
      )}

      <div className="space-y-2 p-5">
        {s.learnable && (
          <Link to={`/services/${s.id}`} className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-accent-soft text-sm font-medium text-accent transition-colors hover:bg-accent/20">
            <BookOpen className="size-4" />
            {t.properties.fullDocs}
            <ArrowLeft className="size-4" />
          </Link>
        )}
        <Button variant="ghost" size="sm" className="w-full text-danger hover:bg-danger/10 hover:text-danger" icon={<Trash2 className="size-4" />} onClick={() => remove([node.id], [])}>
          {t.builder.deleteElement}
        </Button>
      </div>
    </div>
  )
}

function EdgeDetails({ edge }: { edge: ArchEdge }) {
  const nodes = useArchitectureStore((s) => s.nodes)
  const updateLabel = useArchitectureStore((s) => s.updateEdgeLabel)
  const remove = useArchitectureStore((s) => s.deleteElements)
  const reverse = useArchitectureStore((s) => s.reverseEdge)
  const name = (id: string) => {
    const n = nodes.find((x) => x.id === id)
    return n?.type === 'service' ? nodeDisplayName(n as ServiceNode) : '—'
  }
  const src = nodes.find((x) => x.id === edge.source)
  const tgt = nodes.find((x) => x.id === edge.target)
  const rel = src?.type === 'service' && tgt?.type === 'service' ? getRelation(src.data.serviceId, tgt.data.serviceId, name(edge.source), name(edge.target)) : null
  return (
    <div>
      <div className="border-b border-line p-5">
        <h2 className="text-[0.95rem] font-semibold">{t.builder.edgeDetails}</h2>
      </div>
      <Section title={`${t.builder.edgeFrom} / ${t.builder.edgeTo}`}>
        <div className="space-y-2 text-[0.8rem]">
          <div className="flex items-center gap-2">
            <span className="w-8 text-subtle">{t.builder.edgeFrom}</span>
            <bdi className="font-medium">{name(edge.source)}</bdi>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-8 text-subtle">{t.builder.edgeTo}</span>
            <bdi className="font-medium">{name(edge.target)}</bdi>
          </div>
        </div>
      </Section>
      {rel && (
        <Section title={t.builder.relationTitle} icon={<Lightbulb className="size-3.5" />}>
          <p className="text-[0.8rem] leading-relaxed text-fg/90">{rel.text}</p>
          {rel.warning && (
            <p className="mt-2.5 flex items-start gap-1.5 rounded-lg border border-warning/25 bg-warning/[0.06] p-2.5 text-[0.75rem] leading-relaxed text-warning">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              {rel.warning}
            </p>
          )}
        </Section>
      )}
      <Section title={t.builder.edgeLabel}>
        <input className="field h-9 text-[0.82rem]" value={edge.data?.label ?? ''} placeholder={rel?.known ? rel.label : t.builder.edgeLabelPlaceholder} onChange={(e) => updateLabel(edge.id, e.target.value)} />
      </Section>
      <div className="space-y-1 p-5">
        <Button variant="ghost" size="sm" className="w-full" icon={<ArrowLeftRight className="size-4" />} onClick={() => reverse(edge.id)}>
          {t.builder.reverseEdge}
        </Button>
        <Button variant="ghost" size="sm" className="w-full text-danger hover:bg-danger/10 hover:text-danger" icon={<Trash2 className="size-4" />} onClick={() => remove([], [edge.id])}>
          {t.builder.deleteEdge}
        </Button>
      </div>
    </div>
  )
}

function NoteDetails({ node }: { node: NoteNode }) {
  const update = useArchitectureStore((s) => s.updateNoteText)
  const remove = useArchitectureStore((s) => s.deleteElements)
  return (
    <div>
      <div className="border-b border-line p-5">
        <h2 className="text-[0.95rem] font-semibold">{t.builder.noteDetails}</h2>
      </div>
      <Section title={t.builder.noteText}>
        <textarea className="field min-h-28 resize-y text-[0.82rem] leading-relaxed" value={node.data.text} onChange={(e) => update(node.id, e.target.value)} />
      </Section>
      <div className="p-5">
        <Button variant="ghost" size="sm" className="w-full text-danger hover:bg-danger/10 hover:text-danger" icon={<Trash2 className="size-4" />} onClick={() => remove([node.id], [])}>
          {t.builder.deleteElement}
        </Button>
      </div>
    </div>
  )
}

function ZoneDetails({ node }: { node: ZoneNode }) {
  const update = useArchitectureStore((s) => s.updateZoneLabel)
  const remove = useArchitectureStore((s) => s.deleteElements)
  return (
    <div>
      <div className="border-b border-line p-5">
        <h2 className="text-[0.95rem] font-semibold">{t.builder.zoneDetails}</h2>
        <p className="mt-1 text-[0.75rem] text-subtle">{t.builder.zones[node.data.kind]}</p>
        <p className="mt-3 rounded-lg bg-tint/[0.03] p-3 text-[0.78rem] leading-relaxed text-muted">{t.builder.zoneExplain[node.data.kind]}</p>
      </div>
      <Section title={t.builder.zoneName}>
        <input className="field h-9 text-[0.82rem]" value={node.data.label} onChange={(e) => update(node.id, e.target.value)} />
        <p className="mt-2 text-[0.72rem] leading-relaxed text-subtle">{t.builder.zoneHint}</p>
      </Section>
      <div className="p-5">
        <Button variant="ghost" size="sm" className="w-full text-danger hover:bg-danger/10 hover:text-danger" icon={<Trash2 className="size-4" />} onClick={() => remove([node.id], [])}>
          {t.builder.deleteElement}
        </Button>
      </div>
    </div>
  )
}

const TIPS_KEY = 'sahaba:builder-tips-hidden'

function readTipsHidden() {
  try {
    return window.localStorage.getItem(TIPS_KEY) === '1'
  } catch {
    return false
  }
}

function Tips() {
  const [hidden, setHidden] = useState(readTipsHidden)
  const toggle = () => {
    const next = !hidden
    setHidden(next)
    try {
      window.localStorage.setItem(TIPS_KEY, next ? '1' : '0')
    } catch {
      /* التخزين غير متاح */
    }
  }

  if (hidden)
    return (
      <div className="p-5" data-tips="hidden">
        <div className="flex flex-col items-center rounded-xl border border-dashed border-line px-4 py-8 text-center">
          <MousePointerClick className="size-6 text-subtle" />
          <p className="mt-3 text-[0.8rem] leading-relaxed text-muted">{t.properties.emptyHint}</p>
        </div>
        <Button variant="ghost" size="sm" className="mt-3 w-full" icon={<ChevronDown className="size-4" />} onClick={toggle} data-tips-toggle>
          {t.properties.tipsShow}
        </Button>
      </div>
    )

  return (
    <div className="p-5" data-tips="shown">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[0.95rem] font-semibold">{t.properties.tipsTitle}</h2>
        <Button variant="ghost" size="sm" className="-me-2 h-8 px-2.5 text-[0.76rem] text-muted" icon={<ChevronUp className="size-4" />} onClick={toggle} data-tips-toggle>
          {t.properties.tipsHide}
        </Button>
      </div>
      <ol className="mt-4 space-y-4">
        {t.properties.tips.map((tip, i) => (
          <li key={tip.title} className="flex gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-aws-soft text-[0.72rem] font-semibold text-aws tabular-nums">{i + 1}</span>
            <div>
              <div className="text-[0.82rem] font-medium">{tip.title}</div>
              <p className="mt-0.5 text-[0.76rem] leading-relaxed text-muted">{tip.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <h3 className="mt-7 mb-3 text-[0.75rem] font-semibold text-muted">{t.properties.shortcutsTitle}</h3>
      <div className="space-y-2">
        {t.properties.shortcuts.map(([k, label]) => (
          <div key={k} className="flex items-center justify-between text-[0.76rem]">
            <span className="text-muted">{label}</span>
            <Kbd>{k}</Kbd>
          </div>
        ))}
      </div>
    </div>
  )
}

export function PropertiesPanel(_props: { onAddService?: (id: string) => void }) {
  const nodes = useArchitectureStore((s) => s.nodes)
  const edges = useArchitectureStore((s) => s.edges)
  const duplicate = useArchitectureStore((s) => s.duplicateSelected)
  const deleteSelected = useArchitectureStore((s) => s.deleteSelected)
  const selectedNodes = useMemo(() => nodes.filter((n) => n.selected), [nodes])
  const selectedEdges = useMemo(() => edges.filter((e) => e.selected), [edges])

  const total = selectedNodes.length + selectedEdges.length
  if (total > 1) {
    return (
      <div className="p-5">
        <h2 className="text-[0.95rem] font-semibold">{t.builder.multiSelected(total)}</h2>
        <p className="mt-1.5 text-[0.78rem] text-muted">{t.builder.multiHint}</p>
        <div className="mt-5 flex gap-2">
          <Button size="sm" icon={<Copy className="size-4" />} onClick={duplicate} disabled={selectedNodes.length === 0}>
            {t.common.duplicate}
          </Button>
          <Button size="sm" variant="ghost" className="text-danger hover:bg-danger/10 hover:text-danger" icon={<Trash2 className="size-4" />} onClick={deleteSelected}>
            {t.common.delete}
          </Button>
        </div>
      </div>
    )
  }
  if (selectedNodes.length === 1) {
    const n = selectedNodes[0]
    if (n.type === 'service') return <ServiceDetails node={n} />
    if (n.type === 'note') return <NoteDetails node={n} />
    if (n.type === 'zone') return <ZoneDetails node={n} />
  }
  if (selectedEdges.length === 1) return <EdgeDetails edge={selectedEdges[0]} />
  return <Tips />
}
