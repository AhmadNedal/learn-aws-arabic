import { useMemo, useState } from 'react'
import { ArrowLeftRight, Check, History, Pencil, RotateCcw, Save, Trash2, X } from 'lucide-react'
import type { ArchitectureGraph } from '@/types'
import { useArchitectureStore, MAX_VERSIONS } from '@/store/architectureStore'
import { serviceById } from '@/data/awsServices'
import { ask, toast } from '@/store/uiStore'
import { compareVersions, type Metric } from '@/services/versionCompare'
import { formatUsd } from '@/services/costEstimator'
import { cleanGraph } from '@/utils/graph'
import { timeAgo } from '@/utils/format'
import { Modal } from '@/components/common/overlays'
import { Button, IconButton } from '@/components/common/Button'
import { Badge } from '@/components/common/ui'
import { ArchitecturePreview } from '@/components/architecture/ArchitecturePreview'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const CURRENT = 'current'
const USERS = [1_000, 10_000, 50_000]

function MetricRow({ m }: { m: Metric }) {
  const label = m.key === 'services' ? t.versions.servicesCount : m.key === 'cost' ? t.versions.monthly : m.key === 'wa' ? t.versions.wa : m.key === 'spof' ? t.versions.spof : ''
  const fmt = (v: number) => (m.key === 'cost' ? formatUsd(v) : m.key === 'load' ? `${v}%` : String(v))
  const cell = (side: 'a' | 'b', v: number) => (
    <td className={cn('px-3 py-2 text-center font-mono tabular-nums', m.better === side && 'font-semibold text-success-fg', m.better && m.better !== side && 'text-muted')} dir="ltr">
      {fmt(v)}
    </td>
  )
  return (
    <tr className="border-t border-line" data-metric={m.key} data-better={m.better ?? 'same'}>
      <th scope="row" className="px-3 py-2 text-start font-normal text-muted">
        {label}
      </th>
      {cell('a', m.a)}
      {cell('b', m.b)}
    </tr>
  )
}

function Compare({
  graphs,
  options,
  a,
  b,
  setA,
  setB,
}: {
  graphs: Record<string, ArchitectureGraph>
  options: { id: string; name: string }[]
  a: string
  b: string
  setA: (v: string) => void
  setB: (v: string) => void
}) {
  const [users, setUsers] = useState(10_000)
  const diff = useMemo(() => (graphs[a] && graphs[b] ? compareVersions(graphs[a], graphs[b], users) : null), [graphs, a, b, users])
  if (!diff) return null
  const changedIds = new Set(diff.changed.map((c) => c.id))
  const select = (value: string, onChange: (v: string) => void, label: string) => (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-[0.72rem] text-subtle">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="h-9 rounded-lg border border-line bg-bg px-2 text-[0.82rem] text-fg">
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  )
  const list = (title: string, items: string[], tone: string) =>
    items.length > 0 && (
      <div>
        <h4 className={cn('mb-1 text-[0.74rem] font-semibold', tone)}>
          {title} ({items.length})
        </h4>
        <ul className="space-y-0.5 text-[0.78rem]">
          {items.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      </div>
    )
  const none = !diff.added.length && !diff.removed.length && !diff.changed.length && !diff.edgesAdded.length && !diff.edgesRemoved.length
  return (
    <section className="space-y-4" data-compare>
      <div className="flex flex-wrap items-end gap-3">
        {select(a, setA, t.versions.pickA)}
        <ArrowLeftRight className="mb-2.5 size-4 shrink-0 text-muted" />
        {select(b, setB, t.versions.pickB)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {[a, b].map((id, i) => (
          <div key={i} className="relative aspect-[16/10] overflow-hidden rounded-xl border border-line bg-bg-2">
            <ArchitecturePreview graph={graphs[id]} highlight={i === 0 ? [...diff.removed.map((x) => x.id), ...changedIds] : [...diff.added.map((x) => x.id), ...changedIds]} className="absolute inset-0 size-full p-3" />
            <span className="absolute start-2 top-2 rounded-md bg-panel/90 px-1.5 py-0.5 text-[0.68rem] text-muted">{options.find((o) => o.id === id)?.name}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[0.72rem] text-subtle">{t.versions.loadUsers}:</span>
        {USERS.map((u) => (
          <button
            key={u}
            type="button"
            onClick={() => setUsers(u)}
            aria-pressed={users === u}
            className={cn('rounded-lg border px-2 py-0.5 text-[0.72rem]', users === u ? 'border-accent/60 bg-accent/15' : 'border-line text-muted hover:text-fg')}
          >
            {u.toLocaleString('en-US')}
          </button>
        ))}
      </div>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-[0.8rem]">
          <thead className="bg-tint/[0.03] text-[0.72rem] text-subtle">
            <tr>
              <th className="px-3 py-2 text-start font-medium">{t.versions.metric}</th>
              <th className="px-3 py-2 font-medium">{options.find((o) => o.id === a)?.name}</th>
              <th className="px-3 py-2 font-medium">{options.find((o) => o.id === b)?.name}</th>
            </tr>
          </thead>
          <tbody>
            {diff.metrics.map((m) =>
              m.key === 'load' ? (
                <tr key={m.key} className="border-t border-line" data-metric="load" data-better={m.better ?? 'same'}>
                  <th scope="row" className="px-3 py-2 text-start font-normal text-muted">
                    {t.versions.load(users.toLocaleString('en-US'))}
                  </th>
                  {(['a', 'b'] as const).map((side) => (
                    <td key={side} className={cn('px-3 py-2 text-center font-mono tabular-nums', m.better === side && 'font-semibold text-success-fg', m.better && m.better !== side && 'text-muted')} dir="ltr">
                      {m[side]}%
                    </td>
                  ))}
                </tr>
              ) : (
                <MetricRow key={m.key} m={m} />
              ),
            )}
          </tbody>
        </table>
      </div>
      {none ? (
        <p className="text-sm text-muted">{t.versions.noChanges}</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {list(
            t.versions.added,
            diff.added.map((x) => x.name),
            'text-success-fg',
          )}
          {list(
            t.versions.removed,
            diff.removed.map((x) => x.name),
            'text-danger-fg',
          )}
          {list(
            t.versions.changed,
            diff.changed.map((c) => `${c.name}: ${c.field} (${c.from} ← ${c.to})`.replace(' ← ', ' → ')),
            'text-warning-fg',
          )}
          {list(t.versions.edgesAdded, diff.edgesAdded, 'text-success-fg')}
          {list(t.versions.edgesRemoved, diff.edgesRemoved, 'text-danger-fg')}
        </div>
      )}
    </section>
  )
}

export function VersionsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const currentId = useArchitectureStore((s) => s.currentId)
  const rec = useArchitectureStore((s) => (s.currentId ? s.saved[s.currentId] : undefined))
  const nodes = useArchitectureStore((s) => s.nodes)
  const edges = useArchitectureStore((s) => s.edges)
  const st = useArchitectureStore.getState
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const [cmp, setCmp] = useState<{ a: string; b: string } | null>(null)
  const versions = useMemo(() => [...(rec?.versions ?? [])].sort((x, y) => y.at - x.at), [rec])
  const graphs = useMemo<Record<string, ArchitectureGraph>>(
    () => ({ [CURRENT]: cleanGraph({ nodes, edges }), ...Object.fromEntries(versions.map((v) => [v.id, { nodes: v.nodes, edges: v.edges }])) }),
    [nodes, edges, versions],
  )
  const options = [{ id: CURRENT, name: t.versions.current }, ...versions.map((v) => ({ id: v.id, name: v.name }))]

  const save = () => {
    st().saveVersion(name)
    setName('')
    toast(t.versions.saved)
  }
  const restore = async (id: string, vName: string) => {
    if ((await ask({ title: t.versions.restoreTitle, message: t.versions.restoreText(vName), confirmLabel: t.versions.restore })) !== 'confirm') return
    if (st().restoreVersion(id)) toast(t.versions.restored)
  }
  const remove = async (id: string, vName: string) => {
    if ((await ask({ title: t.versions.deleteTitle, message: t.versions.deleteText(vName), confirmLabel: t.versions.delete, danger: true })) !== 'confirm') return
    st().deleteVersion(id)
    if (cmp && (cmp.a === id || cmp.b === id)) setCmp(null)
  }
  const svcCount = (g: ArchitectureGraph) => g.nodes.filter((n) => n.type === 'service' && serviceById[n.data.serviceId]?.category !== 'general').length

  return (
    <Modal open={open} onClose={onClose} size="xl" title={t.versions.title} description={t.versions.subtitle}>
      <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[300px_1fr]" data-versions>
        <div className="space-y-4">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              save()
            }}
          >
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.versions.namePlaceholder}
              className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-bg px-2.5 text-[0.82rem] outline-none focus:border-accent"
              data-version-name
            />
            <Button type="submit" variant="primary" size="sm" icon={<Save className="size-4" />} disabled={nodes.length === 0} data-version-save>
              {t.versions.save}
            </Button>
          </form>
          <p className="text-[0.7rem] text-subtle">{t.versions.limit(MAX_VERSIONS)}</p>
          {!currentId || versions.length === 0 ? (
            <p className="flex items-start gap-2 rounded-xl border border-dashed border-line-strong p-4 text-[0.8rem] text-muted">
              <History className="mt-0.5 size-4 shrink-0" />
              {t.versions.empty}
            </p>
          ) : (
            <ul className="space-y-1.5" data-version-list>
              {versions.map((v) => (
                <li key={v.id} className={cn('rounded-xl border p-2.5', cmp && (cmp.a === v.id || cmp.b === v.id) ? 'border-accent/50 bg-accent/[0.05]' : 'border-line')} data-version={v.id}>
                  {editing?.id === v.id ? (
                    <form
                      className="flex gap-1"
                      onSubmit={(e) => {
                        e.preventDefault()
                        st().renameVersion(v.id, editing.name)
                        setEditing(null)
                      }}
                    >
                      <input autoFocus value={editing.name} onChange={(e) => setEditing({ id: v.id, name: e.target.value })} className="h-8 min-w-0 flex-1 rounded-lg border border-accent bg-bg px-2 text-[0.8rem]" />
                      <IconButton label={t.common.save} type="submit">
                        <Check className="size-4" />
                      </IconButton>
                      <IconButton label={t.common.cancel} onClick={() => setEditing(null)}>
                        <X className="size-4" />
                      </IconButton>
                    </form>
                  ) : (
                    <>
                      <div className="flex items-center gap-1.5">
                        <span className="min-w-0 flex-1 truncate text-[0.84rem] font-medium">{v.name}</span>
                        {v.auto && <Badge>{t.versions.auto}</Badge>}
                      </div>
                      <div className="mt-0.5 text-[0.7rem] text-subtle">
                        {timeAgo(v.at)} · {t.versions.services(svcCount(v))}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-0.5">
                        <Button size="sm" variant="ghost" onClick={() => setCmp({ a: v.id, b: CURRENT })} icon={<ArrowLeftRight className="size-3.5" />} data-version-compare>
                          {t.versions.compare}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => restore(v.id, v.name)} icon={<RotateCcw className="size-3.5" />} data-version-restore>
                          {t.versions.restore}
                        </Button>
                        <IconButton label={t.versions.rename} onClick={() => setEditing({ id: v.id, name: v.name })}>
                          <Pencil className="size-3.5" />
                        </IconButton>
                        <IconButton label={t.versions.delete} onClick={() => remove(v.id, v.name)}>
                          <Trash2 className="size-3.5" />
                        </IconButton>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="min-w-0">
          {cmp && graphs[cmp.a] && graphs[cmp.b] ? (
            <>
              <h3 className="mb-3 font-semibold">{t.versions.compareTitle}</h3>
              <Compare graphs={graphs} options={options} a={cmp.a} b={cmp.b} setA={(a) => setCmp({ ...cmp, a })} setB={(b) => setCmp({ ...cmp, b })} />
            </>
          ) : (
            <div className="flex h-full min-h-48 flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong p-6 text-center text-sm text-muted">
              <ArrowLeftRight className="mb-2 size-6 text-subtle" />
              {versions.length ? t.versions.compareWith : t.versions.empty}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
