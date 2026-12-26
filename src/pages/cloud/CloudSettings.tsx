import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Download, FileJson, Printer, ShieldCheck, Trash2 } from 'lucide-react'
import { Button, ButtonLink } from '@/components/common/Button'
import { Card, Ltr, SectionTitle, Toggle } from '@/components/common/ui'
import { Notice } from '@/components/cloud/common'
import { cloudError, saveTemplate } from '@/components/cloud/helpers'
import { cloudApi } from '@/services/cloudApi'
import { ask, toast } from '@/store/uiStore'
import { t } from '@/localization'
import { cn } from '@/utils/cn'
import { useWorkspace } from './workspaceContext'

const c = t.cloud
const k = c.settings

export default function CloudSettings() {
  const { connection, reloadConnection } = useWorkspace()
  const navigate = useNavigate()
  const [label, setLabel] = useState(connection.label)
  const [regions, setRegions] = useState(connection.regions)
  const [cost, setCost] = useState(connection.costEnabled)
  const [metrics, setMetrics] = useState(connection.metricsEnabled)
  const [arn, setArn] = useState(connection.roleArn ?? '')
  const [busy, setBusy] = useState(false)

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true)
    try {
      await fn()
      toast(ok, 'success')
      await reloadConnection()
    } catch (err) {
      toast(cloudError(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const save = () => run(() => cloudApi.update(connection.id, { label: label.trim(), regions, costEnabled: cost, metricsEnabled: metrics }), k.saved)

  const exportJson = async () => {
    try {
      const report = await cloudApi.report(connection.id)
      const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }))
      const a = document.createElement('a')
      a.href = url
      a.download = `sahaba-report-${connection.awsAccountId ?? connection.id}.json`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) {
      toast(cloudError(err), 'error')
    }
  }

  const disconnect = async () => {
    const r = await ask({ title: k.disconnectTitle, message: k.disconnectText, confirmLabel: k.disconnect, danger: true })
    if (r !== 'confirm') return
    try {
      await cloudApi.remove(connection.id)
      toast(k.disconnected, 'success')
      navigate('/cloud')
    } catch (err) {
      toast(cloudError(err), 'error')
    }
  }

  if (connection.kind === 'sandbox')
    return (
      <div className="max-w-3xl space-y-4">
        <Notice tone="warning">{c.lab.workspaceNote}</Notice>
        <ButtonLink variant="primary" to="/cloud/lab">
          {c.lab.backToLab}
        </ButtonLink>
      </div>
    )

  return (
    <div className="max-w-3xl space-y-8">
      <section>
        <SectionTitle>{k.title}</SectionTitle>
        <Card className="space-y-5 p-5">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">{k.label}</span>
            <input className="field h-10" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <div>
            <div className="mb-2 text-sm font-medium">{k.regions}</div>
            <div className="flex flex-wrap gap-2">
              {connection.availableRegions.map((r) => {
                const on = regions.includes(r)
                return (
                  <button
                    key={r}
                    type="button"
                    dir="ltr"
                    aria-pressed={on}
                    onClick={() => setRegions((cur) => (on ? cur.filter((x) => x !== r) : [...cur, r]))}
                    className={cn('rounded-lg border px-3 py-1.5 font-mono text-xs', on ? 'border-aws/50 bg-aws-soft text-aws' : 'border-line text-muted')}
                  >
                    {r}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="space-y-3">
            <div className="text-sm font-medium">{k.options}</div>
            <label className={cn('flex items-center justify-between gap-3 text-sm', !connection.profiles.includes('cost') && 'opacity-50')}>
              <span>{c.wizard.enableCost}</span>
              <Toggle checked={cost} onChange={(v) => connection.profiles.includes('cost') && setCost(v)} label={c.wizard.enableCost} />
            </label>
            <label className={cn('flex items-center justify-between gap-3 text-sm', !connection.profiles.includes('performance') && 'opacity-50')}>
              <span>{c.wizard.enableMetrics}</span>
              <Toggle checked={metrics} onChange={(v) => connection.profiles.includes('performance') && setMetrics(v)} label={c.wizard.enableMetrics} />
            </label>
          </div>
          <div className="flex justify-end">
            <Button variant="primary" onClick={save} disabled={busy || !label.trim() || !regions.length}>
              {k.save}
            </Button>
          </div>
        </Card>
      </section>

      <section>
        <SectionTitle>{k.role}</SectionTitle>
        <Card className="space-y-4 p-5">
          <input dir="ltr" className="field h-10 font-mono text-sm" value={arn} onChange={(e) => setArn(e.target.value)} spellCheck={false} aria-label={c.wizard.arnLabel} />
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={<ShieldCheck className="size-4" />} disabled={busy} onClick={() => run(() => cloudApi.validate(connection.id, arn.trim()), c.wizard.validated)}>
              {k.revalidate}
            </Button>
            <Button variant="secondary" icon={<Download className="size-4" />} disabled={busy} onClick={() => saveTemplate(connection.id, connection.templateVersion).catch((err) => toast(cloudError(err), 'error'))}>
              {k.downloadAgain}
            </Button>
          </div>
          {connection.templateOutdated && <Notice tone="warning">{k.templateOutdated}</Notice>}
          {connection.externalId && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted">{k.externalIdShow}</summary>
              <Ltr className="mt-2 block font-mono text-xs">{connection.externalId}</Ltr>
            </details>
          )}
        </Card>
      </section>

      <section>
        <SectionTitle>{k.report}</SectionTitle>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" icon={<FileJson className="size-4" />} onClick={exportJson}>
            {k.exportJson}
          </Button>
          <ButtonLink variant="secondary" icon={<Printer className="size-4" />} to={`/cloud/${connection.id}/report`}>
            {k.exportPdf}
          </ButtonLink>
        </div>
      </section>

      <section>
        <SectionTitle>{k.danger}</SectionTitle>
        <Card className="flex flex-col gap-3 border-danger/30 p-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted">{k.disconnectText}</p>
          <Button variant="danger" icon={<Trash2 className="size-4" />} onClick={disconnect}>
            {k.disconnect}
          </Button>
        </Card>
      </section>
    </div>
  )
}
