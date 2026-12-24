import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { Modal } from '@/components/common/overlays'
import { Badge, Ltr, Spinner } from '@/components/common/ui'
import { Button } from '@/components/common/Button'
import { ErrorNote, FindingCard, ResourceIcon } from '@/components/cloud/common'
import { typeLabel, useCloudData } from '@/components/cloud/helpers'
import { cloudApi, type ResourceRow } from '@/services/cloudApi'
import { t } from '@/localization'
import { useWorkspace } from './workspaceContext'

const c = t.cloud
const r = c.resources
const PAGE = 100

function ResourceDetail({ connectionId, uid, onClose }: { connectionId: string; uid: string; onClose: () => void }) {
  const { data, error } = useCloudData(() => cloudApi.resource(connectionId, uid), [connectionId, uid])
  const d = r.detail
  return (
    <Modal open onClose={onClose} size="xl" title={data ? <Ltr>{data.resource.name ?? data.resource.nativeId}</Ltr> : c.common.loading} description={data ? typeLabel(data.resource.type) : undefined}>
      {error && <ErrorNote text={error} />}
      {!data && !error && (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      )}
      {data && (
        <div className="space-y-6 text-sm">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <div className="text-xs text-muted">{r.region}</div>
              <Ltr>{data.resource.region}</Ltr>
            </div>
            <div>
              <div className="text-xs text-muted">{d.source}</div>
              <Ltr className="font-mono text-xs">{data.resource.sourceApi}</Ltr>
            </div>
            <div>
              <div className="text-xs text-muted">{d.firstSeen}</div>
              {new Date(data.resource.firstSeenAt).toLocaleString('ar')}
            </div>
          </div>
          {data.resource.arn && (
            <div>
              <div className="text-xs text-muted">ARN</div>
              <Ltr className="font-mono text-xs break-all">{data.resource.arn}</Ltr>
            </div>
          )}
          <div>
            <div className="mb-2 text-xs font-semibold text-subtle">{d.tags}</div>
            {Object.keys(data.resource.tags).length === 0 ? (
              <span className="text-muted">{d.noTags}</span>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(data.resource.tags).map(([k, v]) => (
                  <Badge key={k}>
                    <Ltr>{`${k}=${v}`}</Ltr>
                  </Badge>
                ))}
              </div>
            )}
          </div>
          {data.findings.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-semibold text-subtle">{d.findings}</div>
              <div className="space-y-2">
                {data.findings.map((f) => (
                  <FindingCard
                    key={f.id}
                    f={{
                      ...f,
                      resource_uid: uid,
                      resource_name: null,
                      resource_type: data.resource.type,
                      resource_region: data.resource.region,
                      resource_native_id: data.resource.nativeId,
                      state: 'open',
                      rule_version: 1,
                      last_detected_at: f.first_detected_at,
                      resolved_at: null,
                    }}
                    showResource={false}
                  />
                ))}
              </div>
            </div>
          )}
          {data.metrics.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-semibold text-subtle">{d.metrics}</div>
              <table className="w-full text-xs" dir="ltr">
                <thead className="text-subtle">
                  <tr>
                    <th className="py-1 text-left font-medium">Metric</th>
                    <th className="py-1 text-left font-medium">{d.average}</th>
                    <th className="py-1 text-left font-medium">{d.p95}</th>
                    <th className="py-1 text-left font-medium">{d.maximum}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.metrics.map((m) => (
                    <tr key={`${m.metric}${m.stat}`} className="border-t border-line">
                      <td className="py-1 font-mono">{`${m.metric} (${m.stat})`}</td>
                      <td className="py-1 tabular-nums">{m.average ?? '—'}</td>
                      <td className="py-1 tabular-nums">{m.p95 ?? '—'}</td>
                      <td className="py-1 tabular-nums">{m.maximum ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div>
            <div className="mb-2 text-xs font-semibold text-subtle">{d.relationships}</div>
            {data.relationships.length === 0 ? (
              <span className="text-muted">{d.none}</span>
            ) : (
              <ul className="space-y-1 text-xs">
                {data.relationships.map((x, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2">
                    <Badge tone={x.confidence === 'confirmed' ? 'success' : 'warning'}>{x.confidence === 'confirmed' ? d.confirmed : d.inferred}</Badge>
                    <span>{(c.architecture.edge as Record<string, string>)[x.kind] ?? x.kind}</span>
                    <Ltr className="font-mono">{(x.from_uid === uid ? x.to_uid : x.from_uid).split(':').slice(2).join(':')}</Ltr>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {data.changes.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-semibold text-subtle">{d.changes}</div>
              <ul className="space-y-1 text-xs">
                {data.changes.map((ch, i) => (
                  <li key={i}>
                    {new Date(ch.at).toLocaleString('ar')} · {c.changes.kind[ch.change_kind]} · <Ltr className="font-mono">{ch.paths.slice(0, 4).join(', ')}</Ltr>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <details>
            <summary className="cursor-pointer text-xs font-semibold text-subtle">{d.config}</summary>
            <pre dir="ltr" className="mt-2 max-h-96 overflow-auto rounded-lg border border-line bg-bg-2 p-3 text-xs">
              {JSON.stringify(data.resource.config, null, 2)}
            </pre>
          </details>
        </div>
      )}
    </Modal>
  )
}

export default function CloudResources() {
  const { connection, version } = useWorkspace()
  const [type, setType] = useState('')
  const [region, setRegion] = useState('')
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<ResourceRow[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const { data, error, loading, reload } = useCloudData(async () => {
    const res = await cloudApi.resources(connection.id, { type: type || undefined, region: region || undefined, q: query || undefined, limit: PAGE })
    setRows(res.resources)
    return res
  }, [connection.id, type, region, query, version])

  const facets = useMemo(() => {
    const types = new Map<string, number>()
    const regions = new Map<string, number>()
    for (const f of data?.facets ?? []) {
      types.set(f.type, (types.get(f.type) ?? 0) + f.n)
      regions.set(f.region, (regions.get(f.region) ?? 0) + f.n)
    }
    return { types: [...types.entries()].sort((a, b) => b[1] - a[1]), regions: [...regions.entries()].sort() }
  }, [data?.facets])

  const more = async () => {
    const res = await cloudApi.resources(connection.id, { type: type || undefined, region: region || undefined, q: query || undefined, limit: PAGE, offset: rows?.length ?? 0 })
    setRows((cur) => [...(cur ?? []), ...res.resources])
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <form
          className="relative min-w-60 flex-1"
          onSubmit={(e) => {
            e.preventDefault()
            setQuery(q.trim())
          }}
        >
          <Search className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-subtle" />
          <input className="field h-10 pr-10" value={q} onChange={(e) => setQ(e.target.value)} placeholder={r.search} aria-label={r.search} />
        </form>
        <select className="field h-10 w-auto" value={type} onChange={(e) => setType(e.target.value)} aria-label={r.type}>
          <option value="">{r.allTypes}</option>
          {facets.types.map(([k, n]) => (
            <option key={k} value={k}>{`${typeLabel(k)} (${n})`}</option>
          ))}
        </select>
        <select className="field h-10 w-auto" value={region} onChange={(e) => setRegion(e.target.value)} aria-label={r.region}>
          <option value="">{r.allRegions}</option>
          {facets.regions.map(([k, n]) => (
            <option key={k} value={k}>{`${k === 'global' ? c.common.global : k} (${n})`}</option>
          ))}
        </select>
        {data && <span className="text-sm text-muted">{r.count(data.total)}</span>}
      </div>
      {error && <ErrorNote text={error} onRetry={reload} />}
      {loading && !rows && (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      )}
      {rows && rows.length === 0 && <p className="py-12 text-center text-muted">{r.empty}</p>}
      {rows && rows.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-line text-xs text-subtle">
              <tr>
                <th className="px-4 py-2.5 text-start font-medium">{r.name}</th>
                <th className="px-4 py-2.5 text-start font-medium">{r.type}</th>
                <th className="px-4 py-2.5 text-start font-medium">{r.region}</th>
                <th className="px-4 py-2.5 text-start font-medium">{r.issues}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.uid} className="cursor-pointer border-b border-line last:border-0 hover:bg-tint/[0.03]" onClick={() => setOpen(row.uid)}>
                  <td className="px-4 py-2.5">
                    <span className="flex items-center gap-2.5">
                      <ResourceIcon type={row.type} size={24} />
                      <Ltr className="truncate">{row.name ?? row.native_id}</Ltr>
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-muted">{typeLabel(row.type)}</td>
                  <td className="px-4 py-2.5 text-muted">{row.region === 'global' ? c.common.global : <Ltr>{row.region}</Ltr>}</td>
                  <td className="px-4 py-2.5">{row.open_findings > 0 ? <Badge tone="warning">{row.open_findings}</Badge> : <span className="text-subtle">0</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows && data && rows.length < data.total && (
        <div className="mt-4 flex justify-center">
          <Button variant="secondary" onClick={more}>
            {r.more}
          </Button>
        </div>
      )}
      {open && <ResourceDetail connectionId={connection.id} uid={open} onClose={() => setOpen(null)} />}
    </div>
  )
}
