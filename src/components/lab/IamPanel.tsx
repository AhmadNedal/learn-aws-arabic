/**
 * IAM in the lab: the root user, the password policy, users with or without administrator access, and access keys.
 */
import { useState } from 'react'
import { KeyRound, Plus, Trash2, UserPlus } from 'lucide-react'
import { simDate, type SimAccessKey, type SimState, type SimUser } from '@/cloud/sandbox'
import { Button } from '@/components/common/Button'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { Badge, Card, Ltr, SectionTitle, Toggle } from '@/components/common/ui'
import { ask } from '@/store/uiStore'
import { t } from '@/localization'
import { cn } from '@/utils/cn'
import { LearnLink, Setting } from './LabControls'
import type { Act } from './labUtils'

const L = t.cloud.lab
const I = L.iam
const DAY = 86_400_000
const ageDays = (ts: number, at: number) => Math.floor((at - simDate(ts, at).getTime()) / DAY)

export function IamPanel({ state, at, busy, act }: { state: SimState; at: number; busy: boolean; act: Act }) {
  const iam = state.iam
  const [name, setName] = useState('')
  const [admin, setAdmin] = useState(false)
  if (!iam) return null
  const valid = /^[A-Za-z0-9+=,.@_-]{1,40}$/.test(name)
  return (
    <div className="space-y-8">
      <LearnLink serviceId="iam" name="IAM" />
      <section>
        <SectionTitle icon={<ServiceIcon serviceId="iam" size={22} />}>{I.rootTitle}</SectionTitle>
        <p className="mb-3 text-sm text-muted">{I.rootText}</p>
        <Card className="divide-y divide-line">
          <Setting label={I.rootMfa} hint={I.rootMfaHint} checked={iam.rootMfa} onChange={(v) => act({ action: 'iam_set_root_mfa', enabled: v })} />
          <div className="flex flex-wrap items-center justify-between gap-4 p-4">
            <span>
              <span className={cn('block text-sm font-medium', iam.rootAccessKeys && 'text-danger')}>{iam.rootAccessKeys ? I.rootKeysPresent : I.rootKeysNone}</span>
              <span className="block text-xs text-muted">{I.rootKeysHint}</span>
            </span>
            {iam.rootAccessKeys && (
              <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} disabled={busy} onClick={() => act({ action: 'iam_delete_root_keys' }, I.rootKeysDeleted)}>
                {I.deleteRootKeys}
              </Button>
            )}
          </div>
          <label className="flex flex-wrap items-center justify-between gap-4 p-4">
            <span>
              <span className="block text-sm font-medium">{I.passwordPolicy}</span>
              <span className="block text-xs text-muted">{I.passwordPolicyHints[iam.passwordPolicy]}</span>
            </span>
            <select className="field h-9 w-auto py-0 text-sm" value={iam.passwordPolicy} disabled={busy} aria-label={I.passwordPolicy} onChange={(e) => act({ action: 'iam_set_password_policy', policy: e.target.value as 'none' | 'weak' | 'strong' })}>
              {(['none', 'weak', 'strong'] as const).map((p) => (
                <option key={p} value={p}>
                  {I.passwordPolicies[p]}
                </option>
              ))}
            </select>
          </label>
        </Card>
      </section>
      <section>
        <SectionTitle>{I.usersTitle}</SectionTitle>
        <p className="mb-3 text-sm text-muted">{I.usersText}</p>
        <div className="grid gap-3 md:grid-cols-2">
          {iam.users.map((u) => (
            <UserCard key={u.name} user={u} at={at} busy={busy} act={act} />
          ))}
          <Card className="flex flex-col justify-center gap-3 p-4">
            <label className="text-sm font-medium" htmlFor="lab-user-name">
              {I.createName}
            </label>
            <input id="lab-user-name" dir="ltr" className="field h-9 font-mono text-sm" value={name} maxLength={40} placeholder="ci-deployer" onChange={(e) => setName(e.target.value.trim())} />
            <label className="flex items-center justify-between gap-3 text-sm">
              <span className={cn(admin && 'text-warning')}>{I.adminLabel}</span>
              <Toggle checked={admin} onChange={setAdmin} label={I.adminLabel} />
            </label>
            <Button size="sm" icon={<UserPlus className="size-3.5" />} disabled={busy || !valid} onClick={async () => (await act({ action: 'iam_create_user', name, admin }, I.created)) && setName('')}>
              {I.create}
            </Button>
          </Card>
        </div>
      </section>
    </div>
  )
}

function UserCard({ user: u, at, busy, act }: { user: SimUser; at: number; busy: boolean; act: Act }) {
  const remove = async () => {
    if ((await ask({ title: I.deleteUserTitle, message: I.deleteUserText, confirmLabel: I.deleteUser, danger: true })) === 'confirm') await act({ action: 'iam_delete_user', name: u.name })
  }
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Ltr className="font-mono font-semibold">{u.name}</Ltr>
          <Badge tone={u.admin ? 'warning' : 'neutral'}>{u.admin ? 'AdministratorAccess' : 'ReadOnlyAccess'}</Badge>
          {u.preexisting && <Badge>{L.instances.preexisting}</Badge>}
        </div>
        <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} disabled={busy} onClick={remove}>
          {I.deleteUser}
        </Button>
      </div>
      <label className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3 text-sm">
        <span>
          <span className="block">{I.adminLabel}</span>
          <span className="block text-xs text-muted">{I.adminHint}</span>
        </span>
        <Toggle checked={u.admin} onChange={(v) => !busy && act({ action: 'iam_set_admin', name: u.name, admin: v })} label={I.adminLabel} />
      </label>
      <div className="mt-3 border-t border-line pt-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted">{I.keys}</span>
          {u.keys.length < 2 && (
            <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} disabled={busy} onClick={() => act({ action: 'iam_create_key', name: u.name }, I.keyCreated)}>
              {I.createKey}
            </Button>
          )}
        </div>
        {u.keys.length === 0 ? (
          <p className="text-xs text-subtle">{I.noKeys}</p>
        ) : (
          <ul className="space-y-2">
            {u.keys.map((k) => (
              <KeyRow key={k.id} user={u.name} k={k} at={at} busy={busy} act={act} />
            ))}
          </ul>
        )}
      </div>
    </Card>
  )
}

function KeyRow({ user, k, at, busy, act }: { user: string; k: SimAccessKey; at: number; busy: boolean; act: Act }) {
  const age = ageDays(k.createdAt, at)
  const used = k.lastUsedAt === null ? null : ageDays(k.lastUsedAt, at)
  const old = k.active && age > 90
  const unused = k.active && ((used === null && age > 30) || (used !== null && used > 90))
  return (
    <li className={cn('rounded-lg border p-2.5 text-xs', old || unused ? 'border-danger/40' : 'border-line')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5">
          <KeyRound className="size-3.5 text-subtle" />
          <Ltr className="font-mono">{k.id}</Ltr>
          <Badge tone={k.active ? 'success' : 'neutral'}>{k.active ? I.active : I.inactive}</Badge>
        </span>
        <span className="flex gap-1">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => act({ action: 'iam_set_key_active', name: user, keyId: k.id, active: !k.active })}>
            {k.active ? I.deactivate : I.activate}
          </Button>
          <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} disabled={busy} onClick={() => act({ action: 'iam_delete_key', name: user, keyId: k.id })}>
            {I.deleteKey}
          </Button>
        </span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 text-muted">
        <span className={cn(old && 'text-danger')}>{I.keyAge(age)}</span>
        <span className={cn(unused && 'text-danger')}>{used === null ? I.neverUsed : I.lastUsed(used)}</span>
      </div>
    </li>
  )
}
