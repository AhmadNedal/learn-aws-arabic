import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ArrowLeft, ArrowRight, Check, Copy, Download, KeyRound, Loader2, ShieldCheck } from 'lucide-react'
import { PERMISSION_PROFILES, RoleArn, type PermissionProfile } from '@/cloud/model'
import { Button } from '@/components/common/Button'
import { Badge, Card, Ltr, PageHeader, Spinner, Toggle } from '@/components/common/ui'
import { ErrorNote, Notice } from '@/components/cloud/common'
import { cloudError, saveTemplate } from '@/components/cloud/helpers'
import { cloudApi, type CloudConnectionView } from '@/services/cloudApi'
import { toast } from '@/store/uiStore'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const c = t.cloud
const w = c.wizard

function CopyField({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-muted">{label}</div>
      <div className="flex items-center gap-2 rounded-xl border border-line-strong bg-bg-2 px-3 py-2">
        <Ltr className="flex-1 font-mono text-xs break-all">{value}</Ltr>
        <button
          type="button"
          className="text-muted hover:text-fg"
          aria-label={c.common.copy}
          onClick={async () => {
            await navigator.clipboard.writeText(value)
            setDone(true)
            setTimeout(() => setDone(false), 1500)
          }}
        >
          {done ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
        </button>
      </div>
    </div>
  )
}

export default function CloudConnect() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [step, setStep] = useState(0)
  const [conn, setConn] = useState<CloudConnectionView | null>(null)
  const [label, setLabel] = useState('')
  const [profiles, setProfiles] = useState<PermissionProfile[]>(['basic', 'security', 'reliability'])
  const [arn, setArn] = useState('')
  const [regions, setRegions] = useState<string[]>([])
  const [cost, setCost] = useState(false)
  const [metrics, setMetrics] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [actions, setActions] = useState<number | null>(null)
  const [platformReady, setPlatformReady] = useState<boolean | null>(null)
  const [downloading, setDownloading] = useState(false)
  const existing = params.get('id')

  // Without the platform identity the server can build no template and validate no role, so the wizard stops early.
  useEffect(() => {
    cloudApi
      .status()
      .then((s) => setPlatformReady(s.platformConfigured))
      .catch(() => setPlatformReady(null))
  }, [])

  useEffect(() => {
    if (!existing) return
    cloudApi
      .get(existing)
      .then(({ connection }) => {
        setConn(connection)
        setLabel(connection.label)
        setProfiles(connection.profiles)
        setStep(connection.status === 'active' ? 3 : 1)
        setRegions(connection.regions)
        setArn(connection.roleArn ?? '')
      })
      .catch((err) => setError(cloudError(err)))
  }, [existing])

  useEffect(() => {
    if (!conn || step !== 1 || platformReady === false) return
    cloudApi
      .template(conn.id)
      .then((tpl) => {
        const stmt = (tpl as { Resources?: { SahabaReadOnlyRole?: { Properties?: { Policies?: { PolicyDocument?: { Statement?: { Action?: string[] }[] } }[] } } } }).Resources?.SahabaReadOnlyRole?.Properties
          ?.Policies?.[0]?.PolicyDocument?.Statement?.[0]
        setActions(stmt?.Action?.length ?? null)
      })
      .catch((err) => setError(cloudError(err)))
  }, [conn, step, platformReady])

  const download = async () => {
    if (!conn) return
    setDownloading(true)
    setError(null)
    try {
      await saveTemplate(conn.id, conn.templateVersion)
    } catch (err) {
      setError(cloudError(err))
    } finally {
      setDownloading(false)
    }
  }

  const arnValid = useMemo(() => RoleArn.safeParse(arn.trim()).success, [arn])

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError(cloudError(err))
    } finally {
      setBusy(false)
    }
  }

  const create = () =>
    run(async () => {
      const { connection } = await cloudApi.create(label.trim(), profiles)
      setConn(connection)
      setParams({ id: connection.id }, { replace: true })
      setStep(1)
    })

  const validate = () =>
    run(async () => {
      const { connection } = await cloudApi.validate(conn!.id, arn.trim())
      setConn(connection)
      setRegions(connection.regions)
      setCost(connection.profiles.includes('cost'))
      setMetrics(connection.profiles.includes('performance'))
      toast(w.validated, 'success')
      setStep(3)
    })

  const finish = (scan: boolean) =>
    run(async () => {
      await cloudApi.update(conn!.id, { regions, costEnabled: cost && conn!.profiles.includes('cost'), metricsEnabled: metrics && conn!.profiles.includes('performance') })
      if (scan) await cloudApi.startScan(conn!.id)
      navigate(`/cloud/${conn!.id}`)
    })

  const toggleProfile = (p: PermissionProfile) => {
    if (p === 'basic') return
    setProfiles((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]))
  }

  const cli = `aws cloudformation deploy --template-file sahaba-readonly-role-v${conn?.templateVersion ?? 1}.json --stack-name SahabaReadOnly --capabilities CAPABILITY_NAMED_IAM\naws cloudformation describe-stacks --stack-name SahabaReadOnly --query "Stacks[0].Outputs[?OutputKey=='RoleArn'].OutputValue" --output text`

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={w.title} subtitle={c.readOnlyNote} />
      <ol className="mb-8 grid grid-cols-4 gap-2">
        {w.steps.map((s, i) => (
          <li
            key={s}
            className={cn('rounded-xl border px-3 py-2 text-center text-xs font-medium', i === step ? 'border-aws/50 bg-aws-soft text-aws' : i < step ? 'border-success/30 text-success' : 'border-line text-muted')}
          >
            <span className="tabular-nums">{i + 1}. </span>
            {s}
          </li>
        ))}
      </ol>
      {platformReady === false && (
        <div className="mb-4">
          <Notice tone="warning">{c.status.connectUnavailable}</Notice>
        </div>
      )}
      {error && platformReady !== false && (
        <div className="mb-4">
          <ErrorNote text={error} />
        </div>
      )}
      {existing && !conn && !error && (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      )}

      {step === 0 && !existing && platformReady !== false && (
        <Card className="space-y-6 p-6">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">{w.nameLabel}</span>
            <input className="field h-11" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder={w.namePlaceholder} />
          </label>
          <div>
            <div className="mb-1.5 text-sm font-medium">{w.profilesLabel}</div>
            <p className="mb-3 text-xs text-muted">{w.profilesHelp}</p>
            <div className="grid gap-2">
              {PERMISSION_PROFILES.map((p) => {
                const on = profiles.includes(p)
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => toggleProfile(p)}
                    className={cn('flex items-start gap-3 rounded-xl border p-3 text-start transition-colors', on ? 'border-aws/40 bg-aws-soft/40' : 'border-line hover:border-line-strong')}
                    aria-pressed={on}
                  >
                    <span className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border', on ? 'border-aws bg-aws text-[#151005]' : 'border-line-strong')}>
                      {on && <Check className="size-3.5" />}
                    </span>
                    <span>
                      <span className="flex items-center gap-2 font-medium">
                        {c.profiles[p].name}
                        {p === 'basic' && <Badge>{c.profiles.basic.required}</Badge>}
                      </span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted">{c.profiles[p].text}</span>
                      {p === 'workload' && <span className="mt-1 block text-xs leading-relaxed text-warning">{c.profiles.workload.warning}</span>}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
          <div className="flex justify-end">
            <Button variant="primary" disabled={!label.trim() || busy} onClick={create} iconEnd={busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowLeft className="size-4" />}>
              {w.create}
            </Button>
          </div>
        </Card>
      )}

      {step === 1 && conn && platformReady !== false && (
        <Card className="space-y-6 p-6">
          <div>
            <h2 className="text-lg font-semibold">{w.roleTitle}</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">{w.roleText}</p>
          </div>
          <button type="button" onClick={download} disabled={downloading} className="inline-flex h-10 items-center gap-2 rounded-xl bg-aws px-4 text-sm font-medium text-[#151005] hover:bg-[#ffad33] disabled:opacity-60">
            {downloading ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
            {w.download}
          </button>
          <ol className="list-decimal space-y-1.5 ps-5 text-sm leading-relaxed">
            {w.consoleSteps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <div>
            <div className="mb-1 text-xs font-medium text-muted">{w.cliTitle}</div>
            <pre dir="ltr" className="overflow-x-auto rounded-xl border border-line bg-bg-2 p-3 text-xs leading-relaxed">
              {cli}
            </pre>
          </div>
          {conn.externalId && <CopyField value={conn.externalId} label={w.externalId} />}
          <p className="flex items-start gap-2 text-xs leading-relaxed text-muted">
            <KeyRound className="mt-0.5 size-3.5 shrink-0" />
            {w.externalIdHelp}
          </p>
          <Notice>
            <span className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
              <span>
                {actions !== null && <strong>{w.permissionsCount(actions)}. </strong>}
                {w.denyNote}
              </span>
            </span>
          </Notice>
          <div className="flex justify-end">
            <Button variant="primary" onClick={() => setStep(2)} iconEnd={<ArrowLeft className="size-4" />}>
              {w.next}
            </Button>
          </div>
        </Card>
      )}

      {step === 2 && conn && (
        <Card className="space-y-5 p-6">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">{w.arnLabel}</span>
            <input dir="ltr" className="field h-11 font-mono text-sm" value={arn} onChange={(e) => setArn(e.target.value)} placeholder={w.arnPlaceholder} spellCheck={false} autoComplete="off" />
            {arn && !arnValid && <span className="mt-1.5 block text-xs text-danger">{w.arnInvalid}</span>}
          </label>
          <div className="flex justify-between">
            <Button variant="ghost" onClick={() => setStep(1)} icon={<ArrowRight className="size-4" />}>
              {w.back}
            </Button>
            <Button variant="primary" disabled={!arnValid || busy} onClick={validate} icon={busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}>
              {busy ? w.validating : w.validate}
            </Button>
          </div>
        </Card>
      )}

      {step === 3 && conn && (
        <Card className="space-y-6 p-6">
          <div>
            <h2 className="text-lg font-semibold">{w.regionsTitle}</h2>
            <p className="mt-1 text-sm text-muted">{w.regionsHelp}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {conn.availableRegions.map((r) => {
                const on = regions.includes(r)
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRegions((cur) => (on ? cur.filter((x) => x !== r) : [...cur, r]))}
                    className={cn('rounded-lg border px-3 py-1.5 font-mono text-xs', on ? 'border-aws/50 bg-aws-soft text-aws' : 'border-line text-muted hover:border-line-strong')}
                    aria-pressed={on}
                    dir="ltr"
                  >
                    {r}
                  </button>
                )
              })}
            </div>
            {regions.length > 1 && (
              <div className="mt-3">
                <Notice tone="warning">{w.firstScanOneRegion}</Notice>
              </div>
            )}
          </div>
          {(conn.profiles.includes('cost') || conn.profiles.includes('performance')) && (
            <div className="space-y-3">
              <div className="text-sm font-medium">{w.options}</div>
              {conn.profiles.includes('cost') && (
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span>{w.enableCost}</span>
                  <Toggle checked={cost} onChange={setCost} label={w.enableCost} />
                </label>
              )}
              {conn.profiles.includes('performance') && (
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span>{w.enableMetrics}</span>
                  <Toggle checked={metrics} onChange={setMetrics} label={w.enableMetrics} />
                </label>
              )}
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" disabled={!regions.length || busy} onClick={() => finish(false)}>
              {w.saveOnly}
            </Button>
            <Button variant="primary" disabled={!regions.length || busy} onClick={() => finish(true)} icon={busy ? <Loader2 className="size-4 animate-spin" /> : undefined}>
              {w.startScan}
            </Button>
          </div>
        </Card>
      )}
    </div>
  )
}
