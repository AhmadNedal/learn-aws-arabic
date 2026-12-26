import { useCallback, useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useNavigate, useParams } from 'react-router'
import { Loader2, Play, Square } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Badge, Ltr, ProgressBar, Spinner } from '@/components/common/ui'
import { ErrorNote, Notice } from '@/components/cloud/common'
import { cloudError } from '@/components/cloud/helpers'
import { cloudApi, type CloudConnectionView, type ScanView } from '@/services/cloudApi'
import { toast } from '@/store/uiStore'
import { t } from '@/localization'
import { cn } from '@/utils/cn'
import type { WorkspaceContext } from './workspaceContext'

const c = t.cloud

const TABS = ['overview', 'resources', 'findings', 'costs', 'architecture', 'assessment', 'changes', 'advisor', 'scans', 'settings'] as const

export default function CloudWorkspace() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [connection, setConnection] = useState<CloudConnectionView | null>(null)
  const [scan, setScan] = useState<ScanView | null>(null)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [{ connection: conn }, { scans }] = await Promise.all([cloudApi.get(id), cloudApi.scans(id)])
      if (conn.status === 'pending') {
        navigate(`/cloud/connect?id=${conn.id}`, { replace: true })
        return
      }
      setConnection(conn)
      setScan(scans[0] ?? null)
      setError(null)
    } catch (err) {
      setError(cloudError(err))
    }
  }, [id, navigate])

  useEffect(() => {
    // Deferred so the initial load never sets state synchronously inside the effect.
    const timer = setTimeout(() => void load(), 0)
    return () => clearTimeout(timer)
  }, [load])

  const active = scan && (scan.status === 'queued' || scan.status === 'running')
  useEffect(() => {
    if (!active || !scan) return
    const timer = setInterval(async () => {
      try {
        const r = await cloudApi.scan(scan.id)
        setScan(r.scan)
        if (r.scan.status !== 'queued' && r.scan.status !== 'running') {
          setVersion((v) => v + 1)
          toast(`${c.scan.done}: ${c.scan.status[r.scan.status]}`, r.scan.status === 'failed' ? 'error' : 'success')
          void load()
        }
      } catch {
        /* keep polling */
      }
    }, 3000)
    return () => clearInterval(timer)
  }, [active, scan, load])

  const start = async () => {
    setBusy(true)
    try {
      const { scanId } = await cloudApi.startScan(id)
      const r = await cloudApi.scan(scanId)
      setScan(r.scan)
    } catch (err) {
      toast(cloudError(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const cancel = async () => {
    if (!scan) return
    try {
      await cloudApi.cancelScan(scan.id)
      toast(c.scan.cancel)
    } catch (err) {
      toast(cloudError(err), 'error')
    }
  }

  if (error) return <ErrorNote text={error} onRetry={load} />
  if (!connection)
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    )

  const pct = scan && scan.collectorsTotal ? (scan.collectorsDone / scan.collectorsTotal) * 100 : 0
  const lab = connection.kind === 'sandbox'
  // The lab has no Cost Explorer data to show.
  const tabs = lab ? TABS.filter((x) => x !== 'costs') : TABS

  return (
    <div>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">{lab ? c.lab.accountName : connection.label}</h1>
            {lab ? <Badge tone="aws">{c.lab.badge}</Badge> : <Badge tone={connection.status === 'active' ? 'success' : 'danger'}>{c.connStatus[connection.status]}</Badge>}
          </div>
          <div className="mt-1 text-sm text-muted">
            {c.home.account}: <Ltr className="font-mono">{connection.awsAccountId}</Ltr> · <Ltr>{connection.regions.join(', ')}</Ltr>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {active ? (
            <Button variant="secondary" icon={<Square className="size-4" />} onClick={cancel} disabled={scan?.cancelRequested}>
              {c.scan.cancel}
            </Button>
          ) : (
            <Button variant="primary" icon={busy ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />} onClick={start} disabled={busy}>
              {busy ? c.scan.starting : c.scan.start}
            </Button>
          )}
        </div>
      </div>

      {lab && (
        <div className="mb-4">
          <Notice tone="warning">
            {c.lab.workspaceNote}{' '}
            <Link to="/cloud/lab" className="font-medium underline">
              {c.lab.backToLab}
            </Link>
          </Notice>
        </div>
      )}
      {connection.status === 'error' && connection.lastError && (
        <div className="mb-4">
          <ErrorNote text={(c.errors as Record<string, string>)[connection.lastError] ?? c.errors.generic} />
        </div>
      )}
      {active && scan && (
        <div className="card mb-6 p-4" aria-live="polite">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="flex items-center gap-2 font-medium">
              <Loader2 className="size-4 animate-spin text-aws" />
              {c.scan.running}: {c.scan.phase[scan.phase as keyof typeof c.scan.phase] ?? scan.phase}
            </span>
            <span className="text-muted tabular-nums">{c.scan.progress(scan.collectorsDone, scan.collectorsTotal)}</span>
          </div>
          <ProgressBar value={pct} />
        </div>
      )}
      {!active && scan?.status === 'partial' && version === 0 && (
        <div className="mb-4">
          <Notice tone="warning">{c.scan.partialNote}</Notice>
        </div>
      )}

      <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-line" aria-label={c.brand}>
        {tabs.map((tab) => (
          <NavLink
            key={tab}
            to={tab === 'overview' ? `/cloud/${id}` : `/cloud/${id}/${tab}`}
            end={tab === 'overview'}
            className={({ isActive }) => cn('-mb-px border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors', isActive ? 'border-aws text-fg' : 'border-transparent text-muted hover:text-fg')}
          >
            {c.tabs[tab]}
          </NavLink>
        ))}
      </nav>
      <Outlet context={{ connection, lastScan: scan, version, reloadConnection: load } satisfies WorkspaceContext} />
    </div>
  )
}
