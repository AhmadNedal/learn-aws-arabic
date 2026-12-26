import { Link, useNavigate } from 'react-router'
import { Activity, CheckCircle2, CloudCog, Eye, FlaskConical, Lightbulb, Plus, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Badge, EmptyState, Ltr, PageHeader, Spinner } from '@/components/common/ui'
import { ErrorNote, Notice } from '@/components/cloud/common'
import { useCloudData } from '@/components/cloud/helpers'
import { cloudApi } from '@/services/cloudApi'
import { t } from '@/localization'

const c = t.cloud

export default function CloudHome() {
  const navigate = useNavigate()
  const { data, error, loading, reload } = useCloudData(async () => {
    const [list, status] = await Promise.all([cloudApi.list(), cloudApi.status()])
    return { ...list, status }
  }, [])

  const add = () => navigate('/cloud/connect')

  return (
    <div>
      <PageHeader
        eyebrow={<Badge tone="aws">{c.brand}</Badge>}
        title={c.home.title}
        subtitle={c.home.subtitle}
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={add} disabled={data ? !data.status.platformConfigured : false}>
            {c.home.add}
          </Button>
        }
      />
      <div className="mb-6 space-y-3">
        <Notice>
          <span className="inline-flex items-center gap-2">
            <ShieldCheck className="size-4 text-success" />
            {c.readOnlyNote}
          </span>
        </Notice>
        {data && !data.status.platformConfigured && <Notice tone="warning">{c.status.platformMissing}</Notice>}
        {data && data.status.platformConfigured && !data.status.scansAvailable && <Notice tone="warning">{c.status.scansMissing}</Notice>}
        <Link to="/cloud/lab" className="card flex items-center gap-3 border-aws/30 p-4 transition-colors hover:border-aws/60">
          <FlaskConical className="size-5 shrink-0 text-aws" />
          <span className="min-w-0">
            <span className="block font-semibold">{c.links.lab}</span>
            <span className="block text-sm text-muted">{c.lab.subtitle}</span>
          </span>
        </Link>
        <div className="flex flex-wrap gap-4 text-sm">
          <Link to="/cloud/examples" className="inline-flex items-center gap-1.5 text-accent hover:underline">
            <Lightbulb className="size-4" />
            {c.links.examples}
          </Link>
          <Link to="/cloud/data" className="inline-flex items-center gap-1.5 text-accent hover:underline">
            <Eye className="size-4" />
            {c.links.data}
          </Link>
          {data?.status.operator && (
            <Link to="/cloud/admin" className="inline-flex items-center gap-1.5 text-accent hover:underline">
              <Activity className="size-4" />
              {c.links.admin}
            </Link>
          )}
        </div>
      </div>
      {error && <ErrorNote text={error} onRetry={reload} />}
      {loading && !data && (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      )}
      {data && data.connections.length === 0 && (
        <EmptyState
          icon={<CloudCog className="size-5" />}
          title={c.home.emptyTitle}
          text={c.home.emptyText}
          action={
            <div className="flex flex-col items-center gap-4">
              <ul className="grid gap-1.5 text-start text-sm text-muted">
                {c.home.features.map((f) => (
                  <li key={f} className="flex items-center gap-2">
                    <CheckCircle2 className="size-4 text-success" />
                    {f}
                  </li>
                ))}
              </ul>
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={add} disabled={data ? !data.status.platformConfigured : false}>
                {c.home.add}
              </Button>
            </div>
          }
        />
      )}
      {data && data.connections.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.connections.map((conn) => {
            const lab = conn.kind === 'sandbox'
            const href = lab ? '/cloud/lab' : conn.status === 'pending' ? `/cloud/connect?id=${conn.id}` : `/cloud/${conn.id}`
            return (
              <Link key={conn.id} to={href} className="card flex flex-col gap-3 p-5 transition-colors hover:border-aws/40">
                <div className="flex items-center justify-between gap-2">
                  <div className="truncate font-semibold">{lab ? c.lab.accountName : conn.label}</div>
                  {lab ? <Badge tone="aws">{c.lab.badge}</Badge> : <Badge tone={conn.status === 'active' ? 'success' : conn.status === 'error' ? 'danger' : 'warning'}>{c.connStatus[conn.status]}</Badge>}
                </div>
                <div className="text-sm text-muted">
                  {c.home.account}: {conn.awsAccountId ? <Ltr className="font-mono">{conn.awsAccountId}</Ltr> : '—'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {conn.profiles.map((p) => (
                    <Badge key={p}>{c.profiles[p].name}</Badge>
                  ))}
                </div>
                <div className="mt-auto text-sm font-medium text-aws">{conn.status === 'pending' ? c.home.continueSetup : c.home.open}</div>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
