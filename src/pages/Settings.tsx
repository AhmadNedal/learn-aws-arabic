import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Bot, Check, Database, Download, Languages, MonitorSmartphone, Palette, RefreshCw, Trash2, Upload, User } from 'lucide-react'
import type { GoalId, Level } from '@/types'
import { useUserStore, type AiMode } from '@/store/userStore'
import { ask, toast } from '@/store/uiStore'
import { checkAiStatus } from '@/services/aiAnalyzer'
import { clearAllData, exportAllData, importAllData } from '@/services/storageService'
import { Card, PageHeader, Spinner } from '@/components/common/ui'
import { Button } from '@/components/common/Button'
import { t } from '@/localization'
import { cn } from '@/utils/cn'
import { setThemePref, useThemePref, type ThemePref } from '@/utils/theme'
import { isIos, promptInstall, usePwaStore } from '@/pwa/pwaStore'
import { AccountCard } from '@/components/account/AccountCard'

const GOALS = Object.keys(t.goals) as GoalId[]
const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced']

function Row({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="grid gap-3 border-b border-line py-5 last:border-b-0 md:grid-cols-[220px_1fr]">
      <div>
        <div className="text-sm font-medium">{label}</div>
        {hint && <div className="mt-1 text-xs leading-relaxed text-subtle">{hint}</div>}
      </div>
      <div>{children}</div>
    </div>
  )
}

export default function Settings() {
  const themePref = useThemePref()
  const installed = usePwaStore((s) => s.installed)
  const installEvent = usePwaStore((s) => s.installEvent)
  const navigate = useNavigate()
  const user = useUserStore()
  const [name, setName] = useState(user.name)
  const [ai, setAi] = useState<boolean | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    checkAiStatus().then(setAi)
  }, [])

  const toggleGoal = (g: GoalId) => user.update({ goals: user.goals.includes(g) ? user.goals.filter((x) => x !== g) : [...user.goals, g] })

  const onExport = () => {
    const blob = new Blob([exportAllData()], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `sahaba-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const onImport = async (file: File) => {
    const ok = importAllData(await file.text())
    if (ok) {
      toast(t.settings.imported)
      window.setTimeout(() => window.location.reload(), 600)
    } else toast(t.settings.importFailed, 'error')
  }

  const onReset = async () => {
    const r = await ask({ title: t.settings.resetTitle, message: t.settings.resetText, confirmLabel: t.settings.reset, danger: true })
    if (r === 'confirm') {
      clearAllData()
      window.location.href = '/welcome'
    }
  }

  return (
    <div className="max-w-4xl">
      <PageHeader title={t.settings.title} subtitle={t.settings.subtitle} />

      <AccountCard />

      <Card className="mb-6 px-6">
        <h2 className="flex items-center gap-2 pt-5 font-semibold">
          <User className="size-4.5 text-muted" />
          {t.settings.profile}
        </h2>
        <Row label={t.settings.name}>
          <div className="flex max-w-md gap-2">
            <input className="field h-10" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
            <Button
              variant="secondary"
              disabled={name.trim() === user.name}
              onClick={() => {
                user.update({ name: name.trim() })
                toast(t.settings.saved)
              }}
            >
              {t.common.save}
            </Button>
          </div>
        </Row>
        <Row label={t.settings.level}>
          <div className="flex flex-wrap gap-2">
            {LEVELS.map((l) => (
              <button
                key={l}
                onClick={() => user.update({ level: l })}
                className={cn('h-9 rounded-xl border px-4 text-sm transition-colors', user.level === l ? 'border-aws/50 bg-aws-soft' : 'border-line text-muted hover:text-fg')}
              >
                {t.levels[l]}
              </button>
            ))}
          </div>
        </Row>
        <Row label={t.settings.goals}>
          <div className="flex flex-wrap gap-2">
            {GOALS.map((g) => (
              <button
                key={g}
                onClick={() => toggleGoal(g)}
                className={cn('flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-start text-sm leading-relaxed transition-colors', user.goals.includes(g) ? 'border-aws/50 bg-aws-soft' : 'border-line text-muted hover:text-fg')}
              >
                {user.goals.includes(g) && <Check className="size-3.5 text-aws" />}
                {t.goals[g]}
              </button>
            ))}
          </div>
        </Row>
        <Row label={t.settings.services}>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-muted">{t.settings.servicesSummary(user.services.length, user.allServices)}</span>
            <Button
              size="sm"
              variant="secondary"
              icon={<RefreshCw className="size-4" />}
              onClick={() => {
                user.restartOnboarding()
                navigate('/welcome')
              }}
            >
              {t.settings.redoOnboarding}
            </Button>
          </div>
        </Row>
        <Row label={t.settings.language}>
          <span className="inline-flex items-center gap-2 text-sm text-muted">
            <Languages className="size-4" />
            {t.settings.languageValue}
          </span>
        </Row>
      </Card>

      <Card className="mb-6 px-6">
        <h2 className="flex items-center gap-2 pt-5 font-semibold">
          <Palette className="size-4.5 text-muted" />
          {t.settings.appearance}
        </h2>
        <Row label={t.settings.theme} hint={t.settings.themeHint}>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t.settings.theme}>
            {(['dark', 'light', 'system'] as ThemePref[]).map((m) => (
              <button
                key={m}
                role="radio"
                aria-checked={themePref === m}
                onClick={() => setThemePref(m)}
                className={cn('h-9 rounded-xl border px-4 text-sm transition-colors', themePref === m ? 'border-accent/50 bg-accent-soft' : 'border-line text-muted hover:text-fg')}
              >
                {t.settings.themes[m]}
              </button>
            ))}
          </div>
        </Row>
      </Card>

      <Card className="mb-6 px-6">
        <h2 className="flex items-center gap-2 pt-5 font-semibold">
          <MonitorSmartphone className="size-4.5 text-muted" />
          {t.pwa.app}
        </h2>
        <Row label={t.pwa.install} hint={`${t.pwa.installHint} ${t.pwa.offlineNote}`}>
          {installed ? (
            <span className="inline-flex items-center gap-2 rounded-xl border border-success/30 bg-success/[0.06] px-3 py-1.5 text-sm text-success">
              <Check className="size-4" />
              {t.pwa.installed}
            </span>
          ) : installEvent ? (
            <Button variant="primary" icon={<Download className="size-4" />} onClick={() => promptInstall()} data-install-app>
              {t.pwa.installButton}
            </Button>
          ) : (
            <p className="max-w-sm text-sm leading-relaxed text-muted">{isIos() ? t.pwa.iosHint : t.pwa.unavailable}</p>
          )}
        </Row>
      </Card>

      <Card className="mb-6 px-6">
        <h2 className="flex items-center gap-2 pt-5 font-semibold">
          <Bot className="size-4.5 text-muted" />
          {t.settings.ai}
        </h2>
        <Row label={t.settings.aiStatus} hint={t.settings.aiHowTo}>
          {ai === null ? (
            <span className="flex items-center gap-2 text-sm text-muted">
              <Spinner className="size-4" />
              {t.settings.aiChecking}
            </span>
          ) : (
            <span className={cn('inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-sm', ai ? 'border-success/30 bg-success/[0.06] text-success' : 'border-warning/30 bg-warning/[0.06] text-warning')}>
              <span className={cn('size-2 rounded-full', ai ? 'bg-success' : 'bg-warning')} />
              {ai ? t.settings.aiConnected : t.settings.aiDemo}
            </span>
          )}
        </Row>
        <Row label={t.settings.aiMode}>
          <div className="flex flex-wrap gap-2">
            {(['auto', 'demo'] as AiMode[]).map((m) => (
              <button
                key={m}
                onClick={() => user.update({ aiMode: m })}
                className={cn('h-9 rounded-xl border px-4 text-sm transition-colors', user.aiMode === m ? 'border-accent/50 bg-accent-soft' : 'border-line text-muted hover:text-fg')}
              >
                {t.settings.aiModes[m]}
              </button>
            ))}
          </div>
        </Row>
      </Card>

      <Card className="px-6">
        <h2 className="flex items-center gap-2 pt-5 font-semibold">
          <Database className="size-4.5 text-muted" />
          {t.settings.data}
        </h2>
        <Row label={t.settings.data} hint={t.settings.dataText}>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={<Download className="size-4" />} onClick={onExport}>
              {t.settings.export}
            </Button>
            <Button variant="secondary" icon={<Upload className="size-4" />} onClick={() => fileRef.current?.click()}>
              {t.settings.import}
            </Button>
            <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={(e) => e.target.files?.[0] && onImport(e.target.files[0])} />
            <Button variant="ghost" className="text-danger hover:bg-danger/10 hover:text-danger" icon={<Trash2 className="size-4" />} onClick={onReset}>
              {t.settings.reset}
            </Button>
          </div>
        </Row>
      </Card>
    </div>
  )
}
