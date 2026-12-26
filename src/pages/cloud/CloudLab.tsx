/**
 * The lab: a simulated AWS account to practise on. Every change goes through the server, which owns the state; the browser
 * only renders it and ticks the cost meter between refreshes.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { CheckCircle2, Circle, FlaskConical, Loader2, Play, Plus, RotateCcw, ScanSearch, Square, Trash2, X } from 'lucide-react'
import {
  costSummary,
  INSTANCE_TYPES,
  OS_OPTIONS,
  RULE_PRESETS,
  hourlyOf,
  instanceCost,
  volumeMonthly,
  worldOpen,
  type InstanceTypeName,
  type OsName,
  type RulePreset,
  type SandboxActionInput,
  type SimInstance,
  type SimRule,
  type SimSecurityGroup,
  type SimState,
} from '@/cloud/sandbox'
import { HOURS_PER_MONTH } from '@/cloud/pricing'
import { Button } from '@/components/common/Button'
import { Modal } from '@/components/common/overlays'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { Badge, Card, Ltr, PageHeader, SectionTitle, Spinner, Toggle } from '@/components/common/ui'
import { ErrorNote, Notice, Stat } from '@/components/cloud/common'
import { cloudError, useCloudData, usd } from '@/components/cloud/helpers'
import { cloudApi, type SandboxView, type ScanView } from '@/services/cloudApi'
import { ask, toast } from '@/store/uiStore'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const L = t.cloud.lab
const PRESETS = Object.keys(RULE_PRESETS) as RulePreset[]
const money = (v: number) => (v < 1 ? `$${v.toFixed(4)}` : usd(v))

export default function CloudLab() {
  const { data, error, loading, reload, setData } = useCloudData(() => cloudApi.sandbox(), [])
  // Server clock at the last response and the local time it arrived, so the meter ticks in server time.
  const clock = useRef<{ server: number; local: number } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const [wizard, setWizard] = useState(false)
  const [scan, setScan] = useState<ScanView | null>(null)

  useEffect(() => {
    if (data) clock.current = { server: data.now, local: Date.now() }
  }, [data])
  useEffect(() => {
    const timer = setInterval(() => setNow(clock.current ? clock.current.server + (Date.now() - clock.current.local) : Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  // Pending and stopping finish on the server; refresh until they settle.
  const transitioning = data?.state.instances.some((i) => i.state === 'pending' || i.state === 'stopping')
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
          <div className="flex gap-2">
            <Button variant="secondary" icon={<RotateCcw className="size-4" />} onClick={reset} disabled={busy || !data}>
              {L.reset}
            </Button>
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setWizard(true)} disabled={busy || !data}>
              {L.instances.launch}
            </Button>
          </div>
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

          <section className="grid gap-4 lg:grid-cols-3">
            <Mission title={L.missions.webServer.title} text={L.missions.webServer.text} done={data.missions.webServer.done} steps={data.missions.webServer.steps.map((s) => ({ ...s, label: (L.missions.webServer.steps as Record<string, string>)[s.id] }))} />
            <Mission
              title={L.missions.cleanup.title}
              text={L.missions.cleanup.text}
              done={data.missions.cleanup.done}
              steps={data.missions.cleanup.steps.map((s) => ({ ...s, label: (L.missions.cleanup.steps as Record<string, string>)[s.id] }))}
              footer={data.missions.cleanup.failing ? <span className="text-xs text-danger">{L.missions.cleanup.failing(data.missions.cleanup.failing)}</span> : null}
            />
            <ScanCard view={data} scan={scan} scanning={Boolean(scanning)} onStart={startScan} />
          </section>

          <Instances view={data} at={at} busy={busy} act={act} />
          <Volumes state={data.state} busy={busy} act={act} />
          <Groups state={data.state} busy={busy} act={act} />

          <section>
            <SectionTitle>{L.account.title}</SectionTitle>
            <Card className="divide-y divide-line">
              <Setting label={L.account.ebsDefault} hint={L.account.ebsDefaultHint} checked={data.state.ebsDefaultEncryption} onChange={(v) => act({ action: 'set_ebs_default_encryption', enabled: v })} />
              <Setting label={L.account.flowLogs} hint={L.account.flowLogsHint} checked={Boolean(data.state.flowLogs)} onChange={(v) => act({ action: 'set_flow_logs', enabled: v })} />
            </Card>
          </section>
        </div>
      )}
      {data && wizard && <LaunchWizard state={data.state} onClose={() => setWizard(false)} onLaunch={async (a) => (await act(a, L.wizard.launched)) && setWizard(false)} />}
    </div>
  )
}

function Mission({ title, text, done, steps, footer }: { title: string; text: string; done: boolean; steps: { id: string; done: boolean; label: string }[]; footer?: ReactNode }) {
  return (
    <Card className={cn('p-5', done && 'border-success/40')}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="font-semibold">{title}</h3>
        {done && <Badge tone="success">{L.missions.done}</Badge>}
      </div>
      <p className="mb-3 text-sm text-muted">{text}</p>
      <ul className="space-y-1.5 text-sm">
        {steps.map((s) => (
          <li key={s.id} className={cn('flex items-center gap-2', s.done ? 'text-fg' : 'text-muted')}>
            {s.done ? <CheckCircle2 className="size-4 shrink-0 text-success" /> : <Circle className="size-4 shrink-0 text-subtle" />}
            {s.label}
          </li>
        ))}
      </ul>
      {footer && <div className="mt-3">{footer}</div>}
    </Card>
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

function Setting({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-4 p-4">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </label>
  )
}

type Act = (a: SandboxActionInput, ok?: string) => Promise<boolean>

const stateTone = { pending: 'accent', running: 'success', stopping: 'warning', stopped: 'neutral', terminated: 'danger' } as const

function Instances({ view, at, busy, act }: { view: SandboxView; at: number; busy: boolean; act: Act }) {
  const s = view.state
  const terminate = async (i: SimInstance) => {
    const keeps = s.volumes.some((v) => v.attachedTo === i.id && !v.deleteOnTermination)
    const r = await ask({ title: L.instances.terminateTitle, message: keeps ? `${L.instances.terminateText} ${L.instances.terminateKeepsDisk}` : L.instances.terminateText, confirmLabel: L.instances.terminate, danger: true })
    if (r === 'confirm') await act({ action: 'terminate', instanceId: i.id })
  }
  return (
    <section>
      <SectionTitle icon={<ServiceIcon serviceId="ec2" size={22} />}>{L.instances.title}</SectionTitle>
      {s.instances.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted">{L.instances.empty}</Card>
      ) : (
        <div className="grid gap-3">
          {s.instances.map((i) => {
            const live = i.state !== 'terminated'
            const stopped = i.state === 'stopped'
            return (
              <Card key={i.id} className={cn('p-4', !live && 'opacity-60')}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{i.name}</span>
                      <Badge tone={stateTone[i.state]}>{L.instances.states[i.state]}</Badge>
                      {i.preexisting && <Badge>{L.instances.preexisting}</Badge>}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                      <Ltr className="font-mono">{i.id}</Ltr>
                      <Ltr className="font-mono">{i.type}</Ltr>
                      <span>{L.wizard.osNames[i.os]}</span>
                      <span>
                        {L.instances.ip}: <Ltr className="font-mono">{i.publicIp ?? '—'}</Ltr>
                      </span>
                      <span>
                        {L.instances.spent}: <Ltr>{money(instanceCost(i, at))}</Ltr>
                      </span>
                    </div>
                  </div>
                  {live && (
                    <div className="flex flex-wrap gap-2">
                      {stopped && (
                        <Button size="sm" icon={<Play className="size-3.5" />} disabled={busy} onClick={() => act({ action: 'start', instanceId: i.id })}>
                          {L.instances.start}
                        </Button>
                      )}
                      {i.state === 'running' && (
                        <Button size="sm" icon={<Square className="size-3.5" />} disabled={busy} onClick={() => act({ action: 'stop', instanceId: i.id })}>
                          {L.instances.stop}
                        </Button>
                      )}
                      <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} disabled={busy} onClick={() => terminate(i)}>
                        {L.instances.terminate}
                      </Button>
                    </div>
                  )}
                </div>
                {live && (
                  <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line pt-3 text-sm">
                    <label className="flex items-center gap-2">
                      <span className="text-muted">{L.instances.changeType}</span>
                      <select
                        dir="ltr"
                        className="field h-8 w-auto py-0 font-mono text-xs"
                        value={i.type}
                        disabled={busy || !stopped}
                        title={stopped ? undefined : L.instances.stoppedOnly}
                        onChange={(e) => act({ action: 'change_type', instanceId: i.id, instanceType: e.target.value as InstanceTypeName })}
                      >
                        {INSTANCE_TYPES.map((x) => (
                          <option key={x} value={x}>
                            {x}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex items-center gap-2">
                      <Toggle checked={i.imdsv2} onChange={(v) => act({ action: 'set_imds', instanceId: i.id, required: v })} label={L.instances.imdsv2} />
                      <span>{L.instances.imdsv2}</span>
                    </label>
                    <label className={cn('flex items-center gap-2', !stopped && 'opacity-50')} title={stopped ? undefined : L.instances.stoppedOnly}>
                      <Toggle checked={i.publicIpEnabled} onChange={(v) => stopped && act({ action: 'set_public_ip', instanceId: i.id, enabled: v })} label={L.instances.publicIp} />
                      <span>{L.instances.publicIp}</span>
                    </label>
                    <GroupPicker state={s} instance={i} busy={busy} act={act} />
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}
    </section>
  )
}

function GroupPicker({ state, instance, busy, act }: { state: SimState; instance: SimInstance; busy: boolean; act: Act }) {
  const others = state.securityGroups.filter((g) => !instance.sgIds.includes(g.id))
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-muted">{L.instances.groups}:</span>
      {instance.sgIds.map((id) => {
        const g = state.securityGroups.find((x) => x.id === id)
        return (
          <span key={id} className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs">
            <Ltr>{g?.name ?? id}</Ltr>
            {instance.sgIds.length > 1 && (
              <button type="button" aria-label={L.groups.remove} disabled={busy} onClick={() => act({ action: 'set_groups', instanceId: instance.id, securityGroupIds: instance.sgIds.filter((x) => x !== id) })}>
                <X className="size-3" />
              </button>
            )}
          </span>
        )
      })}
      {others.length > 0 && (
        <select
          className="field h-7 w-16 py-0 text-xs"
          value=""
          disabled={busy}
          aria-label={L.instances.groups}
          onChange={(e) => e.target.value && act({ action: 'set_groups', instanceId: instance.id, securityGroupIds: [...instance.sgIds, e.target.value] })}
        >
          <option value="">+</option>
          {others.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

function Volumes({ state, busy, act }: { state: SimState; busy: boolean; act: Act }) {
  const remove = async (id: string) => {
    if ((await ask({ title: L.volumes.deleteTitle, message: L.volumes.deleteText, confirmLabel: L.volumes.delete, danger: true })) === 'confirm') await act({ action: 'volume_delete', volumeId: id })
  }
  return (
    <section>
      <SectionTitle icon={<ServiceIcon serviceId="ebs" size={22} />}>{L.volumes.title}</SectionTitle>
      {state.volumes.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted">{L.volumes.empty}</Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {state.volumes.map((v) => {
            const owner = v.attachedTo ? state.instances.find((i) => i.id === v.attachedTo) : null
            const canEncrypt = !v.encrypted && (!owner || owner.state === 'stopped')
            return (
              <Card key={v.id} className={cn('p-4', !owner && 'border-warning/40')}>
                <div className="flex flex-wrap items-center gap-2">
                  <Ltr className="font-mono text-sm">{v.name ?? v.id}</Ltr>
                  <Badge>
                    <Ltr>{`${v.type} · ${v.sizeGiB} GiB`}</Ltr>
                  </Badge>
                  <Badge tone={v.encrypted ? 'success' : 'danger'}>{v.encrypted ? L.volumes.encrypted : L.volumes.unencrypted}</Badge>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-3 text-xs text-muted">
                  <span className={cn(!owner && 'text-warning')}>{owner ? L.volumes.attached(owner.name) : L.volumes.unattached}</span>
                  <span>
                    <Ltr>{usd(volumeMonthly(v))}</Ltr> {L.volumes.monthly}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {v.type === 'gp2' && (
                    <Button size="sm" disabled={busy} onClick={() => act({ action: 'volume_modify', volumeId: v.id, type: 'gp3' })}>
                      {L.volumes.toGp3}
                    </Button>
                  )}
                  {!v.encrypted && (
                    <Button size="sm" disabled={busy || !canEncrypt} title={canEncrypt ? L.volumes.encryptHint : L.instances.stoppedOnly} onClick={() => act({ action: 'volume_encrypt', volumeId: v.id })}>
                      {L.volumes.encrypt}
                    </Button>
                  )}
                  {!owner && (
                    <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} disabled={busy} onClick={() => remove(v.id)}>
                      {L.volumes.delete}
                    </Button>
                  )}
                </div>
              </Card>
            )
          })}
        </div>
      )}
    </section>
  )
}

function ruleLabel(r: SimRule) {
  const port = r.protocol === '-1' ? L.groups.allTraffic : r.fromPort === r.toPort ? `${r.protocol.toUpperCase()} ${r.fromPort}` : `${r.protocol.toUpperCase()} ${r.fromPort}-${r.toPort}`
  const from = r.source === 'self' ? L.groups.self : r.source === '0.0.0.0/0' || r.source === '::/0' ? L.groups.world : r.source
  return { port, from, risky: r.source === '0.0.0.0/0' || r.source === '::/0' }
}

function Groups({ state, busy, act }: { state: SimState; busy: boolean; act: Act }) {
  const [name, setName] = useState('')
  return (
    <section>
      <SectionTitle icon={<ServiceIcon serviceId="vpc" size={22} />}>{L.groups.title}</SectionTitle>
      <p className="mb-3 text-sm text-muted">{L.groups.text}</p>
      <div className="grid gap-3 md:grid-cols-2">
        {state.securityGroups.map((g) => (
          <GroupCard key={g.id} group={g} state={state} busy={busy} act={act} />
        ))}
        <Card className="flex flex-col justify-center gap-2 p-4">
          <label className="text-sm font-medium" htmlFor="lab-sg-name">
            {L.groups.createName}
          </label>
          <div className="flex gap-2">
            <input id="lab-sg-name" dir="ltr" className="field h-9" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
            <Button size="sm" icon={<Plus className="size-3.5" />} disabled={busy || !name.trim()} onClick={async () => (await act({ action: 'sg_create', name: name.trim() })) && setName('')}>
              {L.groups.create}
            </Button>
          </div>
        </Card>
      </div>
    </section>
  )
}

function GroupCard({ group: g, state, busy, act }: { group: SimSecurityGroup; state: SimState; busy: boolean; act: Act }) {
  const [preset, setPreset] = useState<RulePreset | 'custom'>('https')
  const [protocol, setProtocol] = useState<'tcp' | 'udp' | '-1'>('tcp')
  const [port, setPort] = useState('8080')
  const [source, setSource] = useState('0.0.0.0/0')
  const users = state.instances.filter((i) => i.state !== 'terminated' && i.sgIds.includes(g.id))
  const add = () => {
    if (preset !== 'custom') {
      const r = RULE_PRESETS[preset]
      return act({ action: 'sg_add_rule', securityGroupId: g.id, direction: 'ingress', protocol: r.protocol, fromPort: r.fromPort, toPort: r.toPort, source: r.source })
    }
    const [a, b] = port.split('-').map((x) => Number(x.trim()))
    return act({ action: 'sg_add_rule', securityGroupId: g.id, direction: 'ingress', protocol, fromPort: protocol === '-1' ? 0 : a, toPort: protocol === '-1' ? 65535 : Number.isFinite(b) ? b : a, source: source.trim() })
  }
  const rules = (dir: 'ingress' | 'egress') =>
    g[dir].length === 0 ? (
      <li className="text-xs text-subtle">{L.groups.none}</li>
    ) : (
      g[dir].map((r, idx) => {
        const l = ruleLabel(r)
        return (
          <li key={`${dir}-${idx}`} className="flex items-center justify-between gap-2 text-sm">
            <span className={cn('flex flex-wrap items-center gap-2', dir === 'ingress' && l.risky && r.protocol !== '-1' && [22, 3389, 3306].some((p) => p >= r.fromPort && p <= r.toPort) && 'text-danger')}>
              {r.protocol === '-1' ? <span className="text-xs">{l.port}</span> : <Ltr className="font-mono text-xs">{l.port}</Ltr>}
              <span className="text-muted" aria-hidden>
                →
              </span>
              <span>{l.from}</span>
              {r.source !== 'self' && <Ltr className="font-mono text-xs text-subtle">{r.source}</Ltr>}
            </span>
            <button type="button" className="text-subtle hover:text-danger" aria-label={L.groups.remove} disabled={busy} onClick={() => act({ action: 'sg_remove_rule', securityGroupId: g.id, direction: dir, index: idx })}>
              <X className="size-4" />
            </button>
          </li>
        )
      })
    )
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Ltr className="font-semibold">{g.name}</Ltr>
          {g.isDefault && <Badge>{L.groups.defaultTag}</Badge>}
          <Ltr className="font-mono text-xs text-subtle">{g.id}</Ltr>
        </div>
        {!g.isDefault && (
          <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} disabled={busy || users.length > 0} title={users.length ? t.cloud.errors.sandbox_in_use : undefined} onClick={() => act({ action: 'sg_delete', securityGroupId: g.id })}>
            {L.groups.delete}
          </Button>
        )}
      </div>
      <div className="mb-1 text-xs font-medium text-muted">{L.groups.inbound}</div>
      <ul className="mb-3 space-y-1">{rules('ingress')}</ul>
      <div className="mb-1 text-xs font-medium text-muted">{L.groups.outbound}</div>
      <ul className="mb-3 space-y-1">{rules('egress')}</ul>
      <div className="space-y-2 border-t border-line pt-3">
        <div className="flex flex-wrap gap-2">
          <select className="field h-8 w-auto flex-1 py-0 text-xs" value={preset} aria-label={L.groups.addRule} onChange={(e) => setPreset(e.target.value as RulePreset | 'custom')}>
            {PRESETS.map((p) => (
              <option key={p} value={p}>
                {L.presets[p]}
              </option>
            ))}
            <option value="custom">{L.groups.custom}</option>
          </select>
          <Button size="sm" icon={<Plus className="size-3.5" />} disabled={busy} onClick={add}>
            {L.groups.add}
          </Button>
        </div>
        {preset === 'custom' ? (
          <div className="flex flex-wrap gap-2">
            <select dir="ltr" className="field h-8 w-auto py-0 text-xs" value={protocol} aria-label={L.groups.protocol} onChange={(e) => setProtocol(e.target.value as 'tcp' | 'udp' | '-1')}>
              <option value="tcp">TCP</option>
              <option value="udp">UDP</option>
              <option value="-1">{L.groups.allTraffic}</option>
            </select>
            {protocol !== '-1' && <input dir="ltr" className="field h-8 w-24 text-xs" value={port} aria-label={L.groups.port} onChange={(e) => setPort(e.target.value)} />}
            <input dir="ltr" className="field h-8 flex-1 font-mono text-xs" value={source} aria-label={L.groups.source} title={L.groups.sourceHint} onChange={(e) => setSource(e.target.value)} />
          </div>
        ) : (
          <p className={cn('text-xs', preset.endsWith('_world') ? 'text-danger' : 'text-muted')}>{L.presetHints[preset]}</p>
        )}
      </div>
    </Card>
  )
}

interface Draft {
  name: string
  os: OsName
  instanceType: InstanceTypeName
  publicIp: boolean
  sgMode: 'new' | 'existing'
  securityGroupId: string
  rules: RulePreset[]
  volumeType: 'gp2' | 'gp3'
  volumeSizeGiB: number
  encrypted: boolean
  deleteOnTermination: boolean
  imdsv2: boolean
  monitoring: boolean
}

function Choice({ on, onClick, title, hint, aside }: { on: boolean; onClick: () => void; title: ReactNode; hint?: ReactNode; aside?: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn('flex w-full items-start justify-between gap-3 rounded-xl border p-3 text-start transition-colors', on ? 'border-aws/60 bg-aws-soft' : 'border-line hover:border-line-strong')}>
      <span>
        <span className="block text-sm font-medium">{title}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
      </span>
      {aside}
    </button>
  )
}

function Check({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={cn('flex items-start justify-between gap-4 rounded-xl border border-line p-3', disabled && 'opacity-60')}>
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
      </span>
      <Toggle checked={checked} onChange={(v) => !disabled && onChange(v)} label={label} />
    </label>
  )
}

function LaunchWizard({ state, onClose, onLaunch }: { state: SimState; onClose: () => void; onLaunch: (a: SandboxActionInput) => Promise<unknown> }) {
  const W = L.wizard
  const [step, setStep] = useState(0)
  const [sending, setSending] = useState(false)
  const [d, setD] = useState<Draft>({
    name: '',
    os: 'al2023',
    instanceType: 't3.micro',
    publicIp: true,
    sgMode: 'new',
    securityGroupId: state.securityGroups[0]?.id ?? '',
    rules: ['ssh_world'],
    volumeType: 'gp3',
    volumeSizeGiB: 8,
    encrypted: false,
    deleteOnTermination: true,
    imdsv2: true,
    monitoring: false,
  })
  const set = (patch: Partial<Draft>) => setD((cur) => ({ ...cur, ...patch }))
  const encrypted = d.encrypted || state.ebsDefaultEncryption
  const monthly = hourlyOf(d.instanceType) * HOURS_PER_MONTH + volumeMonthly({ type: d.volumeType, sizeGiB: d.volumeSizeGiB })
  const nameOk = /^[\p{L}\p{N} ._:/@+=-]{1,40}$/u.test(d.name.trim())

  const sshOpen = useMemo(() => {
    if (d.sgMode === 'new') return d.rules.includes('ssh_world') || d.rules.includes('rdp_world')
    const probe = { ...({} as SimInstance), sgIds: [d.securityGroupId] }
    return worldOpen(state, probe, 22) || worldOpen(state, probe, 3389)
  }, [d.sgMode, d.rules, d.securityGroupId, state])
  const warnings = [sshOpen && W.warnSsh, !encrypted && W.warnUnencrypted, !d.imdsv2 && W.warnImds, !d.deleteOnTermination && W.warnKeepDisk].filter(Boolean) as string[]

  const launch = async () => {
    setSending(true)
    await onLaunch({
      action: 'launch',
      name: d.name.trim(),
      os: d.os,
      instanceType: d.instanceType,
      publicIp: d.publicIp,
      securityGroupId: d.sgMode === 'existing' ? d.securityGroupId : undefined,
      newGroupRules: d.sgMode === 'new' ? d.rules : undefined,
      volumeType: d.volumeType,
      volumeSizeGiB: d.volumeSizeGiB,
      encrypted: d.encrypted,
      deleteOnTermination: d.deleteOnTermination,
      imdsv2: d.imdsv2,
      monitoring: d.monitoring,
    })
    setSending(false)
  }

  const last = W.steps.length - 1
  const body = [
    <div key="os" className="space-y-4">
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium">{W.name}</span>
        <input dir="ltr" className="field h-10" value={d.name} maxLength={40} placeholder={W.namePlaceholder} onChange={(e) => set({ name: e.target.value })} autoFocus />
        <span className="mt-1 block text-xs text-muted">{W.nameHint}</span>
      </label>
      <div>
        <div className="mb-1 text-sm font-medium">{W.os}</div>
        <p className="mb-2 text-xs text-muted">{W.osHint}</p>
        <div className="grid gap-2">
          {OS_OPTIONS.map((o) => (
            <Choice key={o} on={d.os === o} onClick={() => set({ os: o })} title={W.osNames[o]} hint={W.osHints[o]} />
          ))}
        </div>
      </div>
    </div>,
    <div key="type">
      <p className="mb-3 text-sm text-muted">{W.typeHint}</p>
      <div className="grid gap-2">
        {INSTANCE_TYPES.map((x) => (
          <Choice
            key={x}
            on={d.instanceType === x}
            onClick={() => set({ instanceType: x })}
            title={<Ltr className="font-mono">{x}</Ltr>}
            hint={W.typeInfo[x]}
            aside={
              <span className="shrink-0 text-end text-xs text-muted">
                <Ltr className="block font-mono text-fg">{`$${hourlyOf(x).toFixed(4)}`}</Ltr>
                {W.perHour}
              </span>
            }
          />
        ))}
      </div>
    </div>,
    <div key="net" className="space-y-4">
      <Check checked={d.publicIp} onChange={(v) => set({ publicIp: v })} label={W.publicIp} hint={W.publicIpHint} />
      <div>
        <div className="mb-2 text-sm font-medium">{W.sg}</div>
        <div className="mb-3 grid grid-cols-2 gap-2">
          <Choice on={d.sgMode === 'new'} onClick={() => set({ sgMode: 'new' })} title={W.sgNew} />
          <Choice on={d.sgMode === 'existing'} onClick={() => set({ sgMode: 'existing' })} title={W.sgExisting} />
        </div>
        {d.sgMode === 'new' ? (
          <div className="space-y-2">
            <div className="text-xs text-muted">{W.sgRules}</div>
            {PRESETS.map((p) => {
              const on = d.rules.includes(p)
              return (
                <Choice
                  key={p}
                  on={on}
                  onClick={() => set({ rules: on ? d.rules.filter((x) => x !== p) : [...d.rules, p] })}
                  title={L.presets[p]}
                  hint={<span className={cn(p.endsWith('_world') && 'text-danger')}>{L.presetHints[p]}</span>}
                  aside={on ? <CheckCircle2 className="size-4 shrink-0 text-aws" /> : <Circle className="size-4 shrink-0 text-subtle" />}
                />
              )
            })}
          </div>
        ) : (
          <select dir="ltr" className="field h-10" value={d.securityGroupId} aria-label={W.sgExisting} onChange={(e) => set({ securityGroupId: e.target.value })}>
            {state.securityGroups.map((g) => (
              <option key={g.id} value={g.id}>
                {`${g.name} (${g.ingress.map((r) => ruleLabel(r).port).join(', ') || '—'})`}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>,
    <div key="disk" className="space-y-4">
      <div>
        <div className="mb-2 text-sm font-medium">{W.volumeType}</div>
        <div className="grid gap-2">
          <Choice on={d.volumeType === 'gp3'} onClick={() => set({ volumeType: 'gp3' })} title="gp3" hint={W.gp3} />
          <Choice on={d.volumeType === 'gp2'} onClick={() => set({ volumeType: 'gp2' })} title="gp2" hint={W.gp2} />
        </div>
      </div>
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium">{W.size}</span>
        <input dir="ltr" type="number" min={8} max={100} className="field h-10 w-32" value={d.volumeSizeGiB} onChange={(e) => set({ volumeSizeGiB: Math.min(100, Math.max(8, Math.round(Number(e.target.value) || 8))) })} />
        <span className="mt-1 block text-xs text-muted">{W.sizeHint}</span>
      </label>
      <Check checked={encrypted} onChange={(v) => set({ encrypted: v })} label={W.encrypted} hint={state.ebsDefaultEncryption ? W.encryptedForced : W.encryptedHint} disabled={state.ebsDefaultEncryption} />
      <Check checked={d.deleteOnTermination} onChange={(v) => set({ deleteOnTermination: v })} label={W.deleteOnTermination} hint={W.deleteOnTerminationHint} />
    </div>,
    <div key="adv" className="space-y-4">
      <Check checked={d.imdsv2} onChange={(v) => set({ imdsv2: v })} label={W.imdsv2} hint={W.imdsv2Hint} />
      <Check checked={d.monitoring} onChange={(v) => set({ monitoring: v })} label={W.monitoring} hint={W.monitoringHint} />
    </div>,
    <div key="review" className="space-y-4">
      <div>
        <div className="mb-2 text-sm font-medium">{W.review}</div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted">{W.name}</dt>
          <dd>
            <Ltr>{d.name.trim()}</Ltr>
          </dd>
          <dt className="text-muted">{W.os}</dt>
          <dd>{W.osNames[d.os]}</dd>
          <dt className="text-muted">{L.instances.type}</dt>
          <dd>
            <Ltr className="font-mono">{d.instanceType}</Ltr>
          </dd>
          <dt className="text-muted">{W.volumeType}</dt>
          <dd>
            <Ltr>{`${d.volumeType} · ${d.volumeSizeGiB} GiB`}</Ltr>
          </dd>
        </dl>
      </div>
      <div className="rounded-xl border border-line p-3">
        <div className="text-xs text-muted">{W.estimate}</div>
        <div className="text-xl font-bold">
          <Ltr>{usd(monthly)}</Ltr>
        </div>
      </div>
      <div>
        <div className="mb-1.5 text-sm font-medium">{W.warnings}</div>
        {warnings.length ? (
          <ul className="space-y-1 text-sm text-warning">
            {warnings.map((w) => (
              <li key={w}>• {w}</li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-success">{W.noWarnings}</p>
        )}
      </div>
    </div>,
  ]

  return (
    <Modal
      open
      onClose={onClose}
      title={W.title}
      description={`${step + 1}/${W.steps.length} · ${W.steps[step]}`}
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button variant="ghost" onClick={() => (step === 0 ? onClose() : setStep(step - 1))}>
            {step === 0 ? t.cloud.common.close : W.back}
          </Button>
          {step < last ? (
            <Button variant="primary" onClick={() => setStep(step + 1)} disabled={step === 0 && !nameOk}>
              {W.next}
            </Button>
          ) : (
            <Button variant="primary" icon={sending ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />} onClick={launch} disabled={sending || !nameOk}>
              {W.launch}
            </Button>
          )}
        </div>
      }
    >
      <ol className="mb-5 flex gap-1" aria-hidden>
        {W.steps.map((s, i) => (
          <li key={s} className={cn('h-1 flex-1 rounded-full', i <= step ? 'bg-aws' : 'bg-line')} />
        ))}
      </ol>
      {body[step]}
    </Modal>
  )
}
