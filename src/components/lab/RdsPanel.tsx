/**
 * RDS in the lab: databases with public access, encryption, Multi-AZ, backups and deletion protection.
 */
import { useState } from 'react'
import { Loader2, Lock, Play, Plus, Square, Trash2 } from 'lucide-react'
import { DB_CLASSES, DB_ENGINES, DB_PORT, dbCost, dbHourly, dbStorageMonthly, worldOpen, type DbClass, type DbEngine, type SimDatabase, type SimState } from '@/cloud/sandbox'
import { HOURS_PER_MONTH } from '@/cloud/pricing'
import { Button } from '@/components/common/Button'
import { Modal } from '@/components/common/overlays'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { Badge, Card, Ltr, SectionTitle, Toggle } from '@/components/common/ui'
import { usd } from '@/components/cloud/helpers'
import { ask } from '@/store/uiStore'
import { t } from '@/localization'
import { cn } from '@/utils/cn'
import { Check, Choice, LearnLink } from './LabControls'
import { money, type Act } from './labUtils'

const L = t.cloud.lab
const R = L.rds
const BACKUP_DAYS = [0, 1, 7, 14, 35]
const stateTone = { creating: 'accent', available: 'success', stopping: 'warning', stopped: 'neutral', starting: 'accent' } as const

export function RdsPanel({ state, at, busy, act }: { state: SimState; at: number; busy: boolean; act: Act }) {
  const [create, setCreate] = useState(false)
  const dbs = state.databases ?? []
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <LearnLink serviceId="rds" name="RDS" />
        <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreate(true)} disabled={busy}>
          {R.create}
        </Button>
      </div>
      <section>
        <SectionTitle icon={<ServiceIcon serviceId="rds" size={22} />}>{R.title}</SectionTitle>
        <p className="mb-3 text-sm text-muted">{R.text}</p>
        {dbs.length === 0 ? (
          <Card className="p-6 text-center text-sm text-muted">{R.empty}</Card>
        ) : (
          <div className="grid gap-3">
            {dbs.map((d) => (
              <DbCard key={d.id} db={d} state={state} at={at} busy={busy} act={act} />
            ))}
          </div>
        )}
      </section>
      {create && <CreateDb state={state} onClose={() => setCreate(false)} act={act} />}
    </div>
  )
}

function DbCard({ db: d, state, at, busy, act }: { db: SimDatabase; state: SimState; at: number; busy: boolean; act: Act }) {
  const portOpen = worldOpen(state, d, DB_PORT[d.engine])
  const settled = d.state === 'available' || d.state === 'stopped'
  const remove = async () => {
    if ((await ask({ title: R.deleteTitle, message: R.deleteText, confirmLabel: R.delete, danger: true })) === 'confirm') await act({ action: 'rds_delete', id: d.id })
  }
  const modify = (patch: Omit<Extract<Parameters<Act>[0], { action: 'rds_modify' }>, 'action' | 'id'>) => act({ action: 'rds_modify', id: d.id, ...patch })
  const toggle = (label: string, hint: string, checked: boolean, onChange: (v: boolean) => void, danger = false) => (
    <label className={cn('flex items-start justify-between gap-3 rounded-xl border border-line p-3', !settled && 'opacity-60')}>
      <span>
        <span className={cn('block text-sm font-medium', danger && checked && 'text-danger')}>{label}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
      <Toggle checked={checked} onChange={(v) => settled && !busy && onChange(v)} label={label} />
    </label>
  )
  return (
    <Card className={cn('p-4', (d.public || portOpen) && 'border-danger/40')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Ltr className="font-mono font-semibold">{d.id}</Ltr>
            <Badge tone={stateTone[d.state]}>{R.states[d.state]}</Badge>
            <Badge tone={d.encrypted ? 'success' : 'danger'}>{d.encrypted ? L.volumes.encrypted : L.volumes.unencrypted}</Badge>
            {d.preexisting && <Badge>{L.instances.preexisting}</Badge>}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
            <Ltr className="font-mono">{`${d.engine} · ${d.cls} · ${d.storageGiB} GiB`}</Ltr>
            <span>
              {L.instances.spent}: <Ltr>{money(dbCost(d, at))}</Ltr>
            </span>
            <span>
              <Ltr>{usd(dbHourly(d) * HOURS_PER_MONTH + dbStorageMonthly(d))}</Ltr> {L.volumes.monthly}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {d.state === 'available' && (
            <Button size="sm" icon={<Square className="size-3.5" />} disabled={busy} onClick={() => act({ action: 'rds_stop', id: d.id })}>
              {L.instances.stop}
            </Button>
          )}
          {d.state === 'stopped' && (
            <Button size="sm" icon={<Play className="size-3.5" />} disabled={busy} onClick={() => act({ action: 'rds_start', id: d.id })}>
              {L.instances.start}
            </Button>
          )}
          {!settled && <Loader2 className="size-4 animate-spin self-center text-aws" />}
          {!d.encrypted && (
            <Button size="sm" icon={<Lock className="size-3.5" />} disabled={busy || !settled} title={R.encryptHint} onClick={() => act({ action: 'rds_encrypt', id: d.id })}>
              {L.volumes.encrypt}
            </Button>
          )}
          <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} disabled={busy} onClick={remove}>
            {R.delete}
          </Button>
        </div>
      </div>
      {d.state === 'stopped' && <p className="mt-2 text-xs text-warning">{R.stoppedNote}</p>}
      {portOpen && <p className="mt-2 text-xs text-danger">{R.portOpen(DB_PORT[d.engine])}</p>}
      <div className="mt-3 grid gap-2 border-t border-line pt-3 md:grid-cols-2">
        {toggle(R.public, R.publicHint, d.public, (v) => modify({ public: v }), true)}
        {toggle(R.multiAz, R.multiAzHint, d.multiAz, (v) => modify({ multiAz: v }))}
        {toggle(R.deletionProtection, R.deletionProtectionHint, d.deletionProtection, (v) => modify({ deletionProtection: v }))}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-3">
          <label className="flex items-center gap-2 text-sm">
            <span className="font-medium">{R.backups}</span>
            <select dir="ltr" className="field h-8 w-20 py-0 text-xs" value={d.backupDays} disabled={busy || !settled} aria-label={R.backups} onChange={(e) => modify({ backupDays: Number(e.target.value) })}>
              {BACKUP_DAYS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <span className="font-medium">{L.instances.type}</span>
            <select dir="ltr" className="field h-8 w-32 py-0 font-mono text-xs" value={d.cls} disabled={busy || !settled} aria-label={L.instances.type} onChange={(e) => modify({ cls: e.target.value as DbClass })}>
              {DB_CLASSES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <span className="w-full text-xs text-muted">{R.backupsHint}</span>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">{L.instances.groups}:</span>
        <select
          dir="ltr"
          className="field h-8 w-auto py-0 text-xs"
          value={d.sgIds[0]}
          disabled={busy || !settled}
          aria-label={L.instances.groups}
          onChange={(e) => modify({ securityGroupIds: [e.target.value] })}
        >
          {state.securityGroups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </div>
    </Card>
  )
}

function CreateDb({ state, onClose, act }: { state: SimState; onClose: () => void; act: Act }) {
  const [id, setId] = useState('')
  const [engine, setEngine] = useState<DbEngine>('postgres')
  const [cls, setCls] = useState<DbClass>('db.t4g.micro')
  const [storage, setStorage] = useState(20)
  const [encrypted, setEncrypted] = useState(true)
  const [isPublic, setPublic] = useState(false)
  const [multiAz, setMultiAz] = useState(false)
  const [backupDays, setBackupDays] = useState(7)
  const [protection, setProtection] = useState(false)
  const [sg, setSg] = useState(state.securityGroups.find((g) => g.isDefault)?.id ?? state.securityGroups[0]?.id ?? '')
  const [sending, setSending] = useState(false)
  const valid = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(id) && id.length <= 40
  const monthly = dbHourly({ cls, multiAz }) * HOURS_PER_MONTH + dbStorageMonthly({ storageGiB: storage, multiAz })
  const submit = async () => {
    setSending(true)
    const ok = await act({ action: 'rds_create', id, engine, cls, storageGiB: storage, encrypted, public: isPublic, multiAz, backupDays, deletionProtection: protection, securityGroupId: sg }, R.created)
    setSending(false)
    if (ok) onClose()
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={R.createTitle}
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-sm">
            {L.wizard.estimate}: <Ltr className="font-semibold">{usd(monthly)}</Ltr>
          </span>
          <Button variant="primary" icon={sending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} disabled={!valid || sending} onClick={submit}>
            {R.create}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">{R.id}</span>
          <input dir="ltr" className="field h-10 font-mono" value={id} maxLength={40} placeholder="orders-db" onChange={(e) => setId(e.target.value.trim())} autoFocus />
          <span className="mt-1 block text-xs text-muted">{R.idHint}</span>
        </label>
        <div>
          <div className="mb-2 text-sm font-medium">{R.engine}</div>
          <div className="grid grid-cols-2 gap-2">
            {DB_ENGINES.map((e) => (
              <Choice key={e} on={engine === e} onClick={() => setEngine(e)} title={R.engines[e]} />
            ))}
          </div>
        </div>
        <div>
          <div className="mb-2 text-sm font-medium">{L.instances.type}</div>
          <div className="grid gap-2 sm:grid-cols-2">
            {DB_CLASSES.map((c) => (
              <Choice key={c} on={cls === c} onClick={() => setCls(c)} title={<Ltr className="font-mono">{c}</Ltr>} hint={R.classInfo[c]} aside={<Ltr className="shrink-0 font-mono text-xs text-muted">{`$${dbHourly({ cls: c, multiAz: false }).toFixed(3)}/h`}</Ltr>} />
            ))}
          </div>
        </div>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">{R.storage}</span>
          <input dir="ltr" type="number" min={20} max={200} className="field h-10 w-32" value={storage} onChange={(e) => setStorage(Math.min(200, Math.max(20, Math.round(Number(e.target.value) || 20))))} />
        </label>
        <Check checked={encrypted} onChange={setEncrypted} label={R.encrypted} hint={R.encryptedHint} />
        <Check checked={isPublic} onChange={setPublic} label={R.public} hint={R.publicHint} />
        <Check checked={multiAz} onChange={setMultiAz} label={R.multiAz} hint={R.multiAzHint} />
        <Check checked={protection} onChange={setProtection} label={R.deletionProtection} hint={R.deletionProtectionHint} />
        <label className="flex items-center justify-between gap-3 rounded-xl border border-line p-3">
          <span>
            <span className="block text-sm font-medium">{R.backups}</span>
            <span className="block text-xs text-muted">{R.backupsHint}</span>
          </span>
          <select dir="ltr" className="field h-9 w-20 py-0" value={backupDays} onChange={(e) => setBackupDays(Number(e.target.value))} aria-label={R.backups}>
            {BACKUP_DAYS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">{L.wizard.sg}</span>
          <select dir="ltr" className="field h-10" value={sg} onChange={(e) => setSg(e.target.value)}>
            {state.securityGroups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-muted">{R.sgHint}</span>
        </label>
      </div>
    </Modal>
  )
}
