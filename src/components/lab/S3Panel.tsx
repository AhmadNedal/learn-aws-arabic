/**
 * S3 in the lab: buckets, Block Public Access, a public-read policy, versioning, access logs and lifecycle.
 */
import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { bucketMonthly, type SimBucket, type SimState } from '@/cloud/sandbox'
import { Button } from '@/components/common/Button'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { Badge, Card, Ltr, SectionTitle, Toggle } from '@/components/common/ui'
import { usd } from '@/components/cloud/helpers'
import { ask } from '@/store/uiStore'
import { t } from '@/localization'
import { cn } from '@/utils/cn'
import { LearnLink, Setting } from './LabControls'
import type { Act } from './labUtils'

const L = t.cloud.lab
const S = L.s3
const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/

export function S3Panel({ state, busy, act }: { state: SimState; busy: boolean; act: Act }) {
  const [name, setName] = useState('')
  const buckets = state.buckets ?? []
  const valid = BUCKET.test(name) && !name.includes('..')
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <LearnLink serviceId="s3" name="S3" />
      </div>
      <section>
        <SectionTitle icon={<ServiceIcon serviceId="s3" size={22} />}>{S.title}</SectionTitle>
        <p className="mb-3 text-sm text-muted">{S.text}</p>
        <div className="grid gap-3 md:grid-cols-2">
          {buckets.map((b) => (
            <BucketCard key={b.name} bucket={b} state={state} busy={busy} act={act} />
          ))}
          <Card className="flex flex-col justify-center gap-2 p-4">
            <label className="text-sm font-medium" htmlFor="lab-bucket-name">
              {S.createName}
            </label>
            <div className="flex gap-2">
              <input id="lab-bucket-name" dir="ltr" className="field h-9 font-mono text-sm" value={name} maxLength={63} placeholder="my-lab-bucket" onChange={(e) => setName(e.target.value.trim())} />
              <Button size="sm" icon={<Plus className="size-3.5" />} disabled={busy || !valid} onClick={async () => (await act({ action: 's3_create', name, blockPublic: true, versioning: false, encryption: 'AES256' }, S.created)) && setName('')}>
                {S.create}
              </Button>
            </div>
            <p className="text-xs text-muted">{S.createHint}</p>
          </Card>
        </div>
      </section>
      <section>
        <SectionTitle>{L.account.title}</SectionTitle>
        <Card>
          <Setting label={S.accountBlock} hint={S.accountBlockHint} checked={Boolean(state.s3AccountBlock)} onChange={(v) => act({ action: 's3_set_account_block', enabled: v })} />
        </Card>
      </section>
    </div>
  )
}

function BucketCard({ bucket: b, state, busy, act }: { bucket: SimBucket; state: SimState; busy: boolean; act: Act }) {
  const blocked = b.blockPublic || Boolean(state.s3AccountBlock)
  const isPublic = b.publicRead && !state.s3AccountBlock
  const others = (state.buckets ?? []).filter((x) => x.name !== b.name)
  const remove = async () => {
    if ((await ask({ title: S.deleteTitle, message: S.deleteText, confirmLabel: S.delete, danger: true })) === 'confirm') await act({ action: 's3_delete', name: b.name })
  }
  const toggle = (label: string, hint: string, checked: boolean, onChange: (v: boolean) => void, danger = false) => (
    <label className="flex items-start justify-between gap-3 py-2">
      <span>
        <span className={cn('block text-sm', danger && checked && 'text-danger')}>{label}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
      <Toggle checked={checked} onChange={(v) => !busy && onChange(v)} label={label} />
    </label>
  )
  return (
    <Card className={cn('p-4', isPublic && 'border-danger/40')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Ltr className="font-mono text-sm font-semibold break-all">{b.name}</Ltr>
        <div className="flex flex-wrap gap-1.5">
          <Badge tone={isPublic ? 'danger' : 'success'}>{isPublic ? S.public : S.private}</Badge>
          <Badge>
            <Ltr>{`${b.sizeGiB} GiB · ${usd(bucketMonthly(b))}`}</Ltr>
          </Badge>
        </div>
      </div>
      <div className="mt-1 text-xs text-muted">
        {S.encryption}: <Ltr className="font-mono">{b.encryption === 'AES256' ? 'SSE-S3' : 'SSE-KMS'}</Ltr> · {S.versioning}: {S.versioningStates[b.versioning]}
      </div>
      <div className="mt-3 divide-y divide-line border-t border-line">
        {toggle(S.blockPublic, S.blockPublicHint, b.blockPublic, (v) => act({ action: 's3_set_block_public', name: b.name, enabled: v }))}
        {toggle(S.publicRead, blocked && !b.publicRead ? S.publicReadBlocked : S.publicReadHint, b.publicRead, (v) => act({ action: 's3_set_public_read', name: b.name, enabled: v }), true)}
        {toggle(S.versioningLabel, S.versioningHint, b.versioning === 'Enabled', (v) => act({ action: 's3_set_versioning', name: b.name, enabled: v }))}
        {toggle(S.lifecycle, S.lifecycleHint, b.lifecycle, (v) => act({ action: 's3_set_lifecycle', name: b.name, enabled: v }))}
        <label className="flex items-center justify-between gap-3 py-2">
          <span>
            <span className="block text-sm">{S.logging}</span>
            <span className="block text-xs text-muted">{S.loggingHint}</span>
          </span>
          <select dir="ltr" className="field h-8 w-40 py-0 text-xs" value={b.logTarget ?? ''} disabled={busy} aria-label={S.logging} onChange={(e) => act({ action: 's3_set_logging', name: b.name, target: e.target.value || null })}>
            <option value="">{S.loggingOff}</option>
            {others.map((o) => (
              <option key={o.name} value={o.name}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mt-3 flex justify-end">
        <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} disabled={busy} onClick={remove}>
          {S.delete}
        </Button>
      </div>
    </Card>
  )
}
