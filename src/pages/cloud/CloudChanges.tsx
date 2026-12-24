import { useState } from 'react'
import { History } from 'lucide-react'
import { Badge, EmptyState, Ltr, Spinner } from '@/components/common/ui'
import { ErrorNote, ResourceIcon } from '@/components/cloud/common'
import { typeLabel, useCloudData } from '@/components/cloud/helpers'
import { cloudApi, type ChangeView } from '@/services/cloudApi'
import { t } from '@/localization'
import { cn } from '@/utils/cn'
import { useWorkspace } from './workspaceContext'

const c = t.cloud
const k = c.changes

const kindTone = { added: 'success', removed: 'danger', modified: 'accent' } as const

function ChangeRow({ ch }: { ch: ChangeView }) {
  const [open, setOpen] = useState(false)
  const name = ch.uid.split(':').slice(3).join(':')
  return (
    <div className="card">
      <button type="button" className="flex w-full items-center gap-3 p-3 text-start" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <ResourceIcon type={ch.type} size={24} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={kindTone[ch.change_kind]}>{k.kind[ch.change_kind]}</Badge>
            <span className="text-sm text-muted">{typeLabel(ch.type)}</span>
            <Ltr className="truncate font-mono text-xs">{name}</Ltr>
          </div>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {ch.categories.map((x) => (
              <Badge key={x}>{(k.categories as Record<string, string>)[x] ?? x}</Badge>
            ))}
          </div>
        </div>
        <span className="shrink-0 text-xs text-subtle">{new Date(ch.at).toLocaleString('ar')}</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-line p-3 text-xs">
          {ch.paths.length > 0 && (
            <div>
              <div className="mb-1 font-semibold text-subtle">{k.paths}</div>
              <Ltr className="font-mono">{ch.paths.join(', ')}</Ltr>
            </div>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            {(['before', 'after'] as const).map((side) => (
              <div key={side}>
                <div className="mb-1 font-semibold text-subtle">{k[side]}</div>
                <pre dir="ltr" className={cn('max-h-64 overflow-auto rounded-lg border border-line bg-bg-2 p-2', !ch[side] && 'text-subtle')}>
                  {ch[side] ? JSON.stringify(ch[side], null, 2) : '—'}
                </pre>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export default function CloudChanges() {
  const { connection, version } = useWorkspace()
  const [kind, setKind] = useState('')
  const { data, error, loading, reload } = useCloudData(() => cloudApi.changes(connection.id, { kind: kind || undefined }), [connection.id, kind, version])
  return (
    <div>
      <div className="mb-4">
        <h2 className="text-lg font-semibold">{k.title}</h2>
        <p className="mt-1 text-sm text-muted">{k.subtitle}</p>
      </div>
      <div className="mb-4 flex flex-wrap gap-1.5">
        {(['', 'added', 'modified', 'removed'] as const).map((x) => (
          <button key={x} type="button" onClick={() => setKind(x)} className={cn('rounded-lg border px-3 py-1 text-xs', kind === x ? 'border-aws/50 bg-aws-soft text-aws' : 'border-line text-muted')}>
            {x ? k.kind[x] : k.allKinds}
          </button>
        ))}
      </div>
      {error && <ErrorNote text={error} onRetry={reload} />}
      {loading && !data && (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      )}
      {data && data.changes.length === 0 && <EmptyState icon={<History className="size-5" />} title={k.empty} />}
      <div className="space-y-2">
        {data?.changes.map((ch) => (
          <ChangeRow key={ch.id} ch={ch} />
        ))}
      </div>
    </div>
  )
}
