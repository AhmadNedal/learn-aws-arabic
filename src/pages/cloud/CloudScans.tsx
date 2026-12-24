import { useState } from 'react'
import { Badge, Card, Ltr, Spinner } from '@/components/common/ui'
import { ErrorNote } from '@/components/cloud/common'
import { useCloudData } from '@/components/cloud/helpers'
import { cloudApi, type ScanView } from '@/services/cloudApi'
import { t } from '@/localization'
import { cn } from '@/utils/cn'
import { useWorkspace } from './workspaceContext'

const c = t.cloud
const k = c.scan

/** Known codes are explained in Arabic with the code kept for support; unknown codes (AWS error names) are shown as is. */
function StageReason({ code }: { code: string }) {
  const text = (c.errors as Record<string, string>)[code]
  return text ? <span title={code}>{text}</span> : <Ltr className="font-mono">{code}</Ltr>
}

const tone = (s: string) =>
  (s === 'succeeded' ? 'success' : s === 'partial' || s === 'skipped' ? 'warning' : s === 'failed' || s === 'insufficient_permission' ? 'danger' : 'neutral') as 'success' | 'warning' | 'danger' | 'neutral'

function Stages({ scan }: { scan: ScanView }) {
  const { data, error } = useCloudData(() => cloudApi.scan(scan.id), [scan.id])
  if (error) return <ErrorNote text={error} />
  if (!data)
    return (
      <div className="flex justify-center py-4">
        <Spinner />
      </div>
    )
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="text-subtle">
          <tr>
            <th className="px-3 py-2 text-start font-medium">{k.collector}</th>
            <th className="px-3 py-2 text-start font-medium">{k.region}</th>
            <th className="px-3 py-2 text-start font-medium" />
            <th className="px-3 py-2 text-start font-medium">{k.items}</th>
            <th className="px-3 py-2 text-start font-medium">{k.error}</th>
            <th className="px-3 py-2 text-start font-medium">{k.duration}</th>
          </tr>
        </thead>
        <tbody>
          {data.stages.map((s) => (
            <tr key={`${s.region}${s.collector}`} className="border-t border-line">
              <td className="px-3 py-1.5">{(c.collectors as Record<string, string>)[s.collector] ?? s.collector}</td>
              <td className="px-3 py-1.5">{s.region === 'global' ? c.common.global : <Ltr>{s.region}</Ltr>}</td>
              <td className="px-3 py-1.5">
                <Badge tone={tone(s.status)}>{k.stage[s.status]}</Badge>
              </td>
              <td className="px-3 py-1.5 tabular-nums">{s.itemCount}</td>
              <td className="px-3 py-1.5">{s.errorCode ? <StageReason code={s.errorCode} /> : '—'}</td>
              <td className="px-3 py-1.5 tabular-nums">
                <Ltr>{`${((s.finishedAt - s.startedAt) / 1000).toFixed(1)}s`}</Ltr>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function CloudScans() {
  const { connection, version } = useWorkspace()
  const [open, setOpen] = useState<string | null>(null)
  const { data, error, loading, reload } = useCloudData(() => cloudApi.scans(connection.id), [connection.id, version])
  if (error) return <ErrorNote text={error} onRetry={reload} />
  if (loading && !data)
    return (
      <div className="flex justify-center py-12">
        <Spinner />
      </div>
    )
  if (!data?.scans.length) return <p className="py-12 text-center text-muted">{k.noScan}</p>
  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold">{k.history}</h2>
      {data.scans.map((s) => (
        <Card key={s.id} className="overflow-hidden">
          <button
            type="button"
            className={cn('flex w-full flex-wrap items-center gap-3 p-4 text-start', open === s.id && 'border-b border-line')}
            onClick={() => setOpen(open === s.id ? null : s.id)}
            aria-expanded={open === s.id}
          >
            <Badge tone={tone(s.status)}>{k.status[s.status]}</Badge>
            <span className="text-sm">{new Date(s.createdAt).toLocaleString('ar')}</span>
            <span className="text-xs text-muted">
              {k.resources}: {s.resourceCount} · {k.findings}: {s.findingCount} · <Ltr>{s.regions.join(', ')}</Ltr>
            </span>
            {s.error && <span className="text-xs text-danger">{(c.errors as Record<string, string>)[s.error] ?? s.error}</span>}
            <span className="ms-auto text-xs text-accent">{k.stages}</span>
          </button>
          {open === s.id && <Stages scan={s} />}
        </Card>
      ))}
    </div>
  )
}
