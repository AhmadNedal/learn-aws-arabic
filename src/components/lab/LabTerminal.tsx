/**
 * The lab terminal: a subset of the AWS CLI that reads and changes the simulated account.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { SquareTerminal } from 'lucide-react'
import { CLI_COMMANDS, runCli } from '@/cloud/labCli'
import type { SandboxActionInput, SimState } from '@/cloud/sandbox'
import { Card } from '@/components/common/ui'
import type { SandboxView } from '@/services/cloudApi'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const L = t.cloud.lab
const T = L.terminal
type Line = { kind: 'in' | 'out' | 'err' | 'info'; text: string }
const EXAMPLES = ['aws sts get-caller-identity', 'aws ec2 describe-instances', 'aws ec2 describe-security-groups', 'aws s3 ls', 'aws rds describe-db-instances', 'aws iam list-users']

export function LabTerminal({ state, at, run }: { state: SimState; at: number; run: (a: SandboxActionInput) => Promise<SandboxView | string> }) {
  const [lines, setLines] = useState<Line[]>([{ kind: 'info', text: T.welcome }])
  const [input, setInput] = useState('')
  const [history, setHistory] = useState<string[]>([])
  const [cursor, setCursor] = useState(-1)
  const [running, setRunning] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [lines])

  const print = (...add: Line[]) => setLines((cur) => [...cur, ...add].slice(-400))

  const exec = async (line: string) => {
    const cmd = line.trim()
    if (!cmd) return
    setHistory((h) => [...h.filter((x) => x !== cmd), cmd].slice(-50))
    setCursor(-1)
    setInput('')
    const r = runCli(cmd, state, at)
    if (r.kind === 'clear') return setLines([])
    print({ kind: 'in', text: cmd })
    if (r.kind === 'help') return print({ kind: 'info', text: T.help }, ...CLI_COMMANDS.map((c) => ({ kind: 'out' as const, text: c })))
    if (r.kind === 'output') return print({ kind: 'out', text: r.text })
    if (r.kind === 'error') return print({ kind: 'err', text: T.errors[r.code](r.detail ?? '') })
    setRunning(true)
    const v = await run(r.action)
    setRunning(false)
    if (typeof v === 'string') return print({ kind: 'err', text: v })
    print({ kind: 'out', text: r.after ? r.after(v.state) : T.done })
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') void exec(input)
    else if (e.key === 'ArrowUp' && history.length) {
      e.preventDefault()
      const next = cursor < 0 ? history.length - 1 : Math.max(0, cursor - 1)
      setCursor(next)
      setInput(history[next])
    } else if (e.key === 'ArrowDown' && cursor >= 0) {
      e.preventDefault()
      const next = cursor + 1
      setCursor(next >= history.length ? -1 : next)
      setInput(next >= history.length ? '' : history[next])
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{T.text}</p>
      <div className="flex flex-wrap gap-2">
        {EXAMPLES.map((x) => (
          <button key={x} type="button" dir="ltr" className="rounded-lg border border-line px-2 py-1 font-mono text-xs text-muted hover:border-aws/50 hover:text-fg" disabled={running} onClick={() => void exec(x)}>
            {x}
          </button>
        ))}
      </div>
      <Card className="overflow-hidden bg-[#0b0e14] p-0">
        <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-xs text-muted">
          <SquareTerminal className="size-4" />
          {T.title}
        </div>
        <div dir="ltr" className="h-[26rem] overflow-y-auto px-4 py-3 text-start font-mono text-[0.8rem] leading-relaxed" onClick={() => field.current?.focus()} role="log" aria-live="polite">
          {lines.map((l, i) => (
            <pre key={i} dir={l.kind === 'err' || l.kind === 'info' ? 'auto' : 'ltr'} className={cn('break-words whitespace-pre-wrap', l.kind === 'in' && 'text-aws', l.kind === 'err' && 'font-sans text-danger', l.kind === 'info' && 'font-sans text-muted', l.kind === 'out' && 'text-fg')}>
              {l.kind === 'in' ? `$ ${l.text}` : l.text}
            </pre>
          ))}
          <div className="flex items-center gap-2" ref={end}>
            <span className="text-aws">$</span>
            <input
              ref={field}
              dir="ltr"
              className="flex-1 bg-transparent text-fg outline-none placeholder:text-subtle"
              value={input}
              disabled={running}
              placeholder="aws help"
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              aria-label={T.title}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKey}
            />
          </div>
        </div>
      </Card>
    </div>
  )
}
