import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { getNodesBounds } from '@xyflow/react'
import { Code2, ExternalLink, ImageDown, Network, Search } from 'lucide-react'
import { cloudGraphToBuilder } from '@/cloud/toBuilder'
import { ReadOnlyFlow } from '@/components/analyzer/ReadOnlyFlow'
import { Button } from '@/components/common/Button'
import { Badge, Card, EmptyState, Ltr, SectionTitle, Spinner } from '@/components/common/ui'
import { ErrorNote, Notice } from '@/components/cloud/common'
import { typeLabel, useCloudData } from '@/components/cloud/helpers'
import { buildProject, projectZip } from '@/services/iac/project'
import { cloudApi, type CloudConnectionView } from '@/services/cloudApi'
import { useArchitectureStore } from '@/store/architectureStore'
import { toast } from '@/store/uiStore'
import { exportCanvasPng } from '@/utils/exportImage'
import { slugFile } from '@/utils/format'
import type { ArchitectureGraph, ZoneKind } from '@/types'
import { t } from '@/localization'
import { useWorkspace } from './workspaceContext'

const c = t.cloud
const a = c.architecture

const labels = {
  zone: (kind: ZoneKind, label: string) => `${(a.zone as Record<string, string>)[kind] ?? kind}: ${label}`,
  edge: (kind: string, inferred: boolean) => `${(a.edge as Record<string, string>)[kind] ?? kind}${inferred ? a.inferredSuffix : ''}`,
}

function SnapshotCompare({ connection }: { connection: CloudConnectionView }) {
  const { data } = useCloudData(() => cloudApi.snapshots(connection.id), [connection.id])
  const [base, setBase] = useState('')
  const [target, setTarget] = useState('')
  const [diff, setDiff] = useState<Awaited<ReturnType<typeof cloudApi.compare>>['diff'] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const snaps = data?.snapshots ?? []
  if (snaps.length < 2) return null
  const run = async () => {
    try {
      setError(null)
      setDiff((await cloudApi.compare(connection.id, base || snaps[1].id, target || snaps[0].id)).diff)
    } catch {
      setError(c.errors.generic)
    }
  }
  const opt = (s: (typeof snaps)[number]) => (
    <option key={s.id} value={s.id}>
      {new Date(s.created_at).toLocaleString('ar')}
    </option>
  )
  return (
    <section>
      <SectionTitle>{a.snapshots}</SectionTitle>
      <Card className="space-y-4 p-4 text-sm">
        <div className="flex flex-wrap items-end gap-2">
          <label>
            <span className="mb-1 block text-xs text-muted">{a.base}</span>
            <select className="field h-9 w-auto" value={base || snaps[1].id} onChange={(e) => setBase(e.target.value)}>
              {snaps.map(opt)}
            </select>
          </label>
          <label>
            <span className="mb-1 block text-xs text-muted">{a.target}</span>
            <select className="field h-9 w-auto" value={target || snaps[0].id} onChange={(e) => setTarget(e.target.value)}>
              {snaps.map(opt)}
            </select>
          </label>
          <Button variant="secondary" size="sm" onClick={run}>
            {a.compare}
          </Button>
        </div>
        {error && <ErrorNote text={error} />}
        {diff && (
          <div className="grid gap-3 sm:grid-cols-2">
            {diff.addedNodes.length + diff.removedNodes.length + diff.addedEdges.length + diff.removedEdges.length === 0 && <p className="text-muted">{a.noDiff}</p>}
            {(
              [
                [a.added, diff.addedNodes.map((n) => `${typeLabel(n.type)}: ${n.label}`)],
                [a.removed, diff.removedNodes.map((n) => `${typeLabel(n.type)}: ${n.label}`)],
                [a.addedEdges, diff.addedEdges.map((e) => `${e.from.split(':').pop()} → ${e.to.split(':').pop()}`)],
                [a.removedEdges, diff.removedEdges.map((e) => `${e.from.split(':').pop()} → ${e.to.split(':').pop()}`)],
              ] as const
            )
              .filter(([, list]) => list.length)
              .map(([title, list]) => (
                <div key={title}>
                  <div className="mb-1 text-xs font-semibold text-subtle">{`${title} (${list.length})`}</div>
                  <ul className="space-y-0.5 text-xs">
                    {list.slice(0, 30).map((x) => (
                      <li key={x}>
                        <Ltr>{x}</Ltr>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </div>
        )}
      </Card>
    </section>
  )
}

export default function CloudArchitecture() {
  const { connection, version } = useWorkspace()
  const navigate = useNavigate()
  const loadGraph = useArchitectureStore((s) => s.loadGraph)
  const [region, setRegion] = useState('')
  const [vpc, setVpc] = useState('')
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const { data, error, loading, reload } = useCloudData(
    () => cloudApi.architecture(connection.id, { region: region ? [region] : undefined, vpc: vpc || undefined, q: query || undefined }),
    [connection.id, region, vpc, query, version],
  )

  const graph: ArchitectureGraph | null = useMemo(() => (data ? cloudGraphToBuilder(data.graph, labels).graph : null), [data])
  const name = a.designName(connection.label)

  const openInBuilder = () => {
    if (!graph) return
    loadGraph(graph, { name })
    toast(a.opened, 'success')
    navigate('/builder')
  }
  const exportPng = async () => {
    if (!graph) return
    try {
      await exportCanvasPng(getNodesBounds(graph.nodes), name)
    } catch {
      toast(c.errors.generic, 'error')
    }
  }
  const exportIac = () => {
    if (!graph) return
    const blob = projectZip(buildProject(graph, name))
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${slugFile(name)}.zip`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast(a.iacDone, 'success')
  }

  const regions = [...new Set((data?.vpcs ?? []).map((v) => v.region).concat(connection.regions))].sort()

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">{a.title}</h2>
        <p className="mt-1 text-sm text-muted">{a.subtitle}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <form
          className="relative min-w-52 flex-1"
          onSubmit={(e) => {
            e.preventDefault()
            setQuery(q.trim())
          }}
        >
          <Search className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-subtle" />
          <input className="field h-10 pr-10" value={q} onChange={(e) => setQ(e.target.value)} placeholder={a.search} aria-label={a.search} />
        </form>
        <select className="field h-10 w-auto" value={region} onChange={(e) => setRegion(e.target.value)} aria-label={a.allRegions}>
          <option value="">{a.allRegions}</option>
          {regions.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <select className="field h-10 w-auto" value={vpc} onChange={(e) => setVpc(e.target.value)} aria-label={a.allVpcs}>
          <option value="">{a.allVpcs}</option>
          {(data?.vpcs ?? []).map((v) => (
            <option key={v.id} value={v.id}>
              {v.name ? `${v.name} (${v.id})` : v.id}
            </option>
          ))}
        </select>
        <Button variant="primary" size="md" icon={<ExternalLink className="size-4" />} onClick={openInBuilder} disabled={!graph?.nodes.length}>
          {a.openInBuilder}
        </Button>
        <Button variant="secondary" icon={<ImageDown className="size-4" />} onClick={exportPng} disabled={!graph?.nodes.length}>
          {a.exportPng}
        </Button>
        <Button variant="secondary" icon={<Code2 className="size-4" />} onClick={exportIac} disabled={!graph?.nodes.length}>
          {a.exportIac}
        </Button>
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        <Badge tone="success">{a.legendConfirmed}</Badge>
        <Badge tone="warning">{a.legendInferred}</Badge>
      </div>
      {error && <ErrorNote text={error} onRetry={reload} />}
      {loading && !data && (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      )}
      {data?.graph.truncated && <Notice tone="warning">{a.truncated}</Notice>}
      {graph && graph.nodes.length === 0 && <EmptyState icon={<Network className="size-5" />} title={a.empty} />}
      {graph && graph.nodes.length > 0 && (
        <div className="grid-bg h-[640px] overflow-hidden rounded-2xl border border-line bg-bg-2">
          <ReadOnlyFlow graph={graph} />
        </div>
      )}
      <p className="text-xs text-subtle">{a.iacNote}</p>
      <SnapshotCompare connection={connection} />
    </div>
  )
}
