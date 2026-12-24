import { useState } from 'react'
import { Bot, Loader2, Send } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Badge, Card, Spinner } from '@/components/common/ui'
import { ErrorNote, FindingCard, Notice } from '@/components/cloud/common'
import { cloudError, useCloudData } from '@/components/cloud/helpers'
import { cloudApi, type AdvisorAnswerView } from '@/services/cloudApi'
import { t } from '@/localization'
import { useWorkspace } from './workspaceContext'

const c = t.cloud
const k = c.advisor

export default function CloudAdvisor() {
  const { connection, lastScan, version } = useWorkspace()
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [history, setHistory] = useState<{ q: string; a: AdvisorAnswerView }[]>([])
  const status = useCloudData(() => cloudApi.status(), [])
  const findings = useCloudData(() => cloudApi.findings(connection.id), [connection.id, version])
  const byId = new Map((findings.data?.findings ?? []).map((f) => [f.id, f]))

  const ask = async (q: string) => {
    const text = q.trim()
    if (text.length < 3) return
    setBusy(true)
    setError(null)
    try {
      const { answer } = await cloudApi.advisor(connection.id, text)
      setHistory((h) => [{ q: text, a: answer }, ...h])
      setQuestion('')
    } catch (err) {
      setError(cloudError(err))
    } finally {
      setBusy(false)
    }
  }

  if (!lastScan) return <Notice>{k.noScan}</Notice>

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Bot className="size-5 text-accent" />
          {k.title}
        </h2>
        <p className="mt-1 text-sm text-muted">{k.subtitle}</p>
        <p className="mt-1 text-xs text-subtle">{k.privacy}</p>
      </div>
      {status.data && !status.data.aiConfigured && <Notice tone="warning">{c.status.aiMissing}</Notice>}
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          void ask(question)
        }}
      >
        <textarea className="field min-h-24 py-3" maxLength={1000} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={k.placeholder} aria-label={k.title} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {k.suggestions.map((s) => (
              <button key={s} type="button" className="rounded-lg border border-line px-2.5 py-1 text-xs text-muted hover:border-line-strong hover:text-fg" onClick={() => void ask(s)} disabled={busy}>
                {s}
              </button>
            ))}
          </div>
          <Button type="submit" variant="accent" disabled={busy || question.trim().length < 3} icon={busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}>
            {busy ? k.asking : k.ask}
          </Button>
        </div>
      </form>
      {error && <ErrorNote text={error} />}
      {busy && (
        <div className="flex justify-center">
          <Spinner />
        </div>
      )}
      {history.map(({ q, a }, i) => (
        <Card key={i} className="space-y-4 p-5">
          <div className="text-sm font-semibold">{q}</div>
          {a.outOfScope && <Notice tone="warning">{k.outOfScope}</Notice>}
          <div className="text-sm leading-loose whitespace-pre-wrap">{a.answer}</div>
          {a.actions.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-semibold text-subtle">{k.actions}</div>
              <ul className="space-y-1.5 text-sm">
                {a.actions.map((x, j) => (
                  <li key={j} className="flex items-start gap-2">
                    <Badge tone={x.priority === 'now' ? 'danger' : x.priority === 'soon' ? 'warning' : 'neutral'}>{k.priority[x.priority]}</Badge>
                    <span>{x.title}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {a.references.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-semibold text-subtle">{k.references}</div>
              <div className="space-y-2">
                {a.references.map((r) => {
                  const f = byId.get(r.findingId)
                  return f ? <FindingCard key={r.findingId} f={f} /> : null
                })}
              </div>
            </div>
          )}
          {a.droppedReferences > 0 && <p className="text-xs text-subtle">{k.dropped}</p>}
          <p className="text-xs text-subtle">
            {c.confidence[a.confidence]} · {k.disclaimer}
          </p>
        </Card>
      ))}
    </div>
  )
}
