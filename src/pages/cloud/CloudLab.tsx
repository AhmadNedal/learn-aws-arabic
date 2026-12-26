/**
 * The lab: a simulated AWS account to practise on. Every change goes through the server, which owns the state; the browser
 * only renders it and ticks the cost meter between refreshes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { FlaskConical, Loader2, RotateCcw, ScanSearch, SquareTerminal } from 'lucide-react'
import { costSummary, type SandboxActionInput } from '@/cloud/sandbox'
import { Button } from '@/components/common/Button'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { Badge, Card, Ltr, PageHeader, SectionTitle, Spinner } from '@/components/common/ui'
import { ErrorNote, Notice, Stat } from '@/components/cloud/common'
import { cloudError, useCloudData, usd } from '@/components/cloud/helpers'
import { Ec2Panel, LaunchWizard } from '@/components/lab/Ec2Panel'
import { IamPanel } from '@/components/lab/IamPanel'
import { Mission } from '@/components/lab/LabControls'
import { LabTerminal } from '@/components/lab/LabTerminal'
import { money } from '@/components/lab/labUtils'
import { RdsPanel } from '@/components/lab/RdsPanel'
import { S3Panel } from '@/components/lab/S3Panel'
import { cloudApi, type SandboxView, type ScanView } from '@/services/cloudApi'
import { ask, toast } from '@/store/uiStore'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const L = t.cloud.lab
const TABS = ['ec2', 's3', 'rds', 'iam', 'terminal'] as const
type Tab = (typeof TABS)[number]
const TAB_ICON: Record<Exclude<Tab, 'terminal'>, string> = { ec2: 'ec2', s3: 's3', rds: 'rds', iam: 'iam' }

export default function CloudLab() {
  const { data, error, loading, reload, setData } = useCloudData(() => cloudApi.sandbox(), [])
  // Server clock at the last response and the local time it arrived, so the meter ticks in server time.
  const clock = useRef<{ server: number; local: number } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const [wizard, setWizard] = useState(false)
  const [scan, setScan] = useState<ScanView | null>(null)
  const [params, setParams] = useSearchParams()
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'ec2'

  useEffect(() => {
    if (data) clock.current = { server: data.now, local: Date.now() }
  }, [data])
  useEffect(() => {
    const timer = setInterval(() => setNow(clock.current ? clock.current.server + (Date.now() - clock.current.local) : Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  // Pending and stopping finish on the server; refresh until they settle.
  const transitioning = data && (data.state.instances.some((i) => i.state === 'pending' || i.state === 'stopping') || (data.state.databases ?? []).some((d) => d.state === 'creating' || d.state === 'stopping' || d.state === 'starting'))
  useEffect(() => {
    if (!transitioning) return
    const timer = setInterval(() => void reload(), 2000)
    return () => clearInterval(timer)
  }, [transitioning, reload])

  const scanning = scan && (scan.status === 'queued' || scan.status === 'running')
  useEffect(() => {
    if (!scanning || !scan) return
    const timer = setInterval(async () => {
      try {
        const r = await cloudApi.scan(scan.id)
        setScan(r.scan)
        if (r.scan.status !== 'queued' && r.scan.status !== 'running') void reload()
      } catch {
        /* keep polling */
      }
    }, 1500)
    return () => clearInterval(timer)
  }, [scanning, scan, reload])

  const act = useCallback(
    async (action: SandboxActionInput, ok?: string) => {
      setBusy(true)
      try {
        setData(await cloudApi.sandboxAction(action))
        if (ok) toast(ok, 'success')
        return true
      } catch (err) {
        toast(cloudError(err), 'error')
        return false
      } finally {
        setBusy(false)
      }
    },
    [setData],
  )

  /** For the terminal: the new view, or the Arabic error text. */
  const run = useCallback(
    async (action: SandboxActionInput): Promise<SandboxView | string> => {
      try {
        const v = await cloudApi.sandboxAction(action)
        setData(v)
        return v
      } catch (err) {
        return cloudError(err)
      }
    },
    [setData],
  )

  const startScan = async () => {
    if (!data) return
    try {
      const { scanId } = await cloudApi.startScan(data.connectionId)
      setScan((await cloudApi.scan(scanId)).scan)
    } catch (err) {
      toast(cloudError(err), 'error')
    }
  }

  const reset = async () => {
    if ((await ask({ title: L.resetTitle, message: L.resetText, confirmLabel: L.reset, danger: true })) !== 'confirm') return
    await act({ action: 'reset' }, L.resetDone)
  }

  const at = Math.max(now, data?.now ?? 0)
  const cost = useMemo(() => (data ? costSummary(data.state, at) : null), [data, at])

  return (
    <div>
      <PageHeader
        eyebrow={
          <Badge tone="aws" icon={<FlaskConical className="size-3.5" />}>
            {L.badge}
          </Badge>
        }
        title={L.title}
        subtitle={L.subtitle}
        actions={
          <Button variant="secondary" icon={<RotateCcw className="size-4" />} onClick={reset} disabled={busy || !data}>
            {L.reset}
          </Button>
        }
      />
      <div className="mb-6">
        <Notice tone="warning">{L.disclaimer}</Notice>
      </div>
      {error && <ErrorNote text={error} onRetry={reload} />}
      {loading && !data && (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      )}
      {data && cost && (
        <div className="space-y-8">
          <section>
            <SectionTitle>{L.cost.title}</SectionTitle>
            <div className="grid gap-3 sm:grid-cols-3">
              <Stat label={L.cost.total} value={<Ltr>{money(cost.totalUsd)}</Ltr>} hint={L.cost.hours(cost.simulatedHours)} />
              <Stat label={L.cost.perHour} value={<Ltr>{money(cost.perHourUsd)}</Ltr>} />
              <Stat label={L.cost.perMonth} value={<Ltr>{usd(cost.perMonthUsd)}</Ltr>} tone={cost.perMonthUsd > 0 ? 'danger' : 'success'} />
            </div>
            <p className="mt-2 text-xs text-subtle">{L.cost.note}</p>
          </section>

          <section>
            <SectionTitle>{L.missions.title}</SectionTitle>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <Mission title={L.missions.webServer.title} text={L.missions.webServer.text} done={data.missions.webServer.done} steps={data.missions.webServer.steps.map((s) => ({ ...s, label: (L.missions.webServer.steps as Record<string, string>)[s.id] }))} />
              <Mission title={L.missions.privateDb.title} text={L.missions.privateDb.text} done={data.missions.privateDb.done} steps={data.missions.privateDb.steps.map((s) => ({ ...s, label: (L.missions.privateDb.steps as Record<string, string>)[s.id] }))} />
              <Mission
                title={L.missions.cleanup.title}
                text={L.missions.cleanup.text}
                done={data.missions.cleanup.done}
                steps={data.missions.cleanup.steps.map((s) => ({ ...s, label: (L.missions.cleanup.steps as Record<string, string>)[s.id] }))}
                footer={data.missions.cleanup.failing ? <span className="text-xs text-danger">{L.missions.cleanup.failing(data.missions.cleanup.failing)}</span> : null}
              />
              <ScanCard view={data} scan={scan} scanning={Boolean(scanning)} onStart={startScan} />
            </div>
          </section>

          <section>
            <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-line" aria-label={L.title}>
              {TABS.map((x) => (
                <button
                  key={x}
                  type="button"
                  aria-current={tab === x ? 'page' : undefined}
                  aria-label={L.tabs[x]}
                  onClick={() => setParams(x === 'ec2' ? {} : { tab: x }, { replace: true })}
                  className={cn('-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors', tab === x ? 'border-aws text-fg' : 'border-transparent text-muted hover:text-fg')}
                >
                  {x === 'terminal' ? <SquareTerminal className="size-4" /> : <ServiceIcon serviceId={TAB_ICON[x]} size={18} />}
                  {L.tabs[x]}
                </button>
              ))}
            </nav>
            {tab === 'ec2' && <Ec2Panel view={data} at={at} busy={busy} act={act} onLaunch={() => setWizard(true)} />}
            {tab === 's3' && <S3Panel state={data.state} busy={busy} act={act} />}
            {tab === 'rds' && <RdsPanel state={data.state} at={at} busy={busy} act={act} />}
            {tab === 'iam' && <IamPanel state={data.state} at={at} busy={busy} act={act} />}
            {tab === 'terminal' && <LabTerminal state={data.state} at={at} run={run} />}
          </section>
        </div>
      )}
      {data && wizard && <LaunchWizard state={data.state} onClose={() => setWizard(false)} onLaunch={async (a) => (await act(a, L.wizard.launched)) && setWizard(false)} />}
    </div>
  )
}

function ScanCard({ view, scan, scanning, onStart }: { view: SandboxView; scan: ScanView | null; scanning: boolean; onStart: () => void }) {
  const last = view.missions.cleanup.lastScanAt
  const stale = last !== null && last < view.state.changedAt
  return (
    <Card className="flex flex-col p-5">
      <div className="mb-1 flex items-center gap-2">
        <ScanSearch className="size-4 text-aws" />
        <h3 className="font-semibold">{L.scan.title}</h3>
      </div>
      <p className="mb-3 text-sm text-muted">{L.scan.text}</p>
      <div className="mb-4 text-sm" aria-live="polite">
        {scanning ? (
          <span className="flex items-center gap-2 text-muted">
            <Loader2 className="size-4 animate-spin text-aws" />
            {L.scan.running}
          </span>
        ) : scan && scan.status !== 'queued' ? (
          <span>
            {L.scan.last}: {t.cloud.scan.status[scan.status]} · {L.scan.findings(scan.findingCount)}
          </span>
        ) : last === null ? (
          <span className="text-muted">{L.scan.never}</span>
        ) : stale ? (
          <span className="text-warning">{L.scan.stale}</span>
        ) : null}
      </div>
      <div className="mt-auto flex flex-wrap gap-2">
        <Button variant="primary" icon={<ScanSearch className="size-4" />} onClick={onStart} disabled={scanning}>
          {L.scan.start}
        </Button>
        {last !== null && (
          <Link to={`/cloud/${view.connectionId}/findings`} className="inline-flex h-10 items-center px-2 text-sm font-medium text-accent hover:underline">
            {L.scan.open}
          </Link>
        )}
      </div>
    </Card>
  )
}

