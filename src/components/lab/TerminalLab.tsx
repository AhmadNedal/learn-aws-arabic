/**
 * The shared page of the terminal labs (Docker, Kubernetes): a simulated terminal with history, guided missions grouped
 * in tabs, and the project files. Each lab passes its simulator, missions and Arabic text. Nothing runs for real.
 * Progress (state and terminal history) is kept in this browser only.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowRight, Check, FileCode2, FlaskConical, RotateCcw, SquareTerminal } from 'lucide-react'
import type { LabMission, LabState, SimLine } from '@/services/labShell'
import { Card, PageHeader } from '@/components/common/ui'
import { Button } from '@/components/common/Button'
import { ask } from '@/store/uiStore'
import { cn } from '@/utils/cn'

export interface LabText {
  title: string
  subtitle: string
  backToPath: string
  terminal: string
  welcome: string
  placeholder: string
  files: string
  filesHint: string
  missionsTitle: string
  progress: (done: number, total: number) => string
  tryThis: string
  missionDone: string
  allDone: string
  reset: string
  resetConfirm: string
  groups: Record<string, string>
  missions: Record<string, { title: string; task: string; hints: readonly string[] }>
  notes: Record<string, (arg: string) => string>
}

interface Props<S extends LabState> {
  storageKey: string
  backTo: string
  text: LabText
  groups: readonly string[]
  missions: readonly LabMission<S>[]
  initial: () => S
  /** Updates a state saved by an older version of the lab. */
  restore?: (s: S) => S
  run: (s: S, line: string) => SimLine[] | 'clear'
  defaultFile: string
}

type Line = { kind: 'in' | 'out' | 'err' | 'note' | 'info'; text: string }

/** Latin runs inside Arabic text (commands, addresses, ids). Trailing punctuation stays outside the run. */
const LATIN_RUN = /[A-Za-z0-9$<\u200E-][^\u0600-\u06FF«»،؛؟]*/g

/** Wraps each Latin run in an isolated left-to-right span, so an address that starts with digits keeps its order. */
function Mixed({ text }: { text: string }) {
  const parts: (string | { ltr: string })[] = []
  let last = 0
  for (const m of text.matchAll(LATIN_RUN)) {
    const run = m[0].replace(/[\s.,،:;)]+$/, '')
    if (!run) continue
    parts.push(text.slice(last, m.index), { ltr: run })
    last = m.index + run.length
  }
  parts.push(text.slice(last))
  return (
    <>
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          p
        ) : (
          <bdi key={i} dir="ltr">
            {p.ltr}
          </bdi>
        ),
      )}
    </>
  )
}

function load<S extends LabState>(key: string, restore?: (s: S) => S): { state: S; lines: Line[] } | null {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    const v = JSON.parse(raw) as { state: S; lines: Line[] }
    if (!v?.state?.events || !Array.isArray(v.lines)) return null
    return { state: restore ? restore(v.state) : v.state, lines: v.lines }
  } catch {
    return null
  }
}

function save(key: string, state: LabState, lines: Line[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify({ state, lines: lines.slice(-300) }))
  } catch {
    // Storage can be full or blocked; the lab still works for this visit
  }
}

export function TerminalLab<S extends LabState>({ storageKey, backTo, text: L, groups, missions, initial, restore, run, defaultFile }: Props<S>) {
  const [params] = useSearchParams()
  const saved = useMemo(() => load<S>(storageKey, restore), [storageKey, restore])
  const [state, setState] = useState<S>(() => saved?.state ?? initial())
  const [lines, setLines] = useState<Line[]>(() => saved?.lines ?? [{ kind: 'info', text: L.welcome }])
  const [input, setInput] = useState('')
  const [history, setHistory] = useState<string[]>([])
  const [cursor, setCursor] = useState(-1)
  const [group, setGroup] = useState(() => {
    const g = params.get('group')
    return g && groups.includes(g) ? g : groups[0]
  })
  const [file, setFile] = useState(defaultFile)
  const end = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [lines])

  useEffect(() => save(storageKey, state, lines), [storageKey, state, lines])

  const done = useMemo(() => new Set(missions.filter((m) => m.check(state)).map((m) => m.id)), [missions, state])
  const groupMissions = missions.filter((m) => m.group === group)
  const current = groupMissions.find((m) => !done.has(m.id))?.id

  const noteText = (l: Extract<SimLine, { kind: 'note' }>) => L.notes[l.key]?.(l.arg ?? '') ?? l.key

  const exec = (line: string) => {
    const cmd = line.trim()
    if (!cmd) return
    setHistory((h) => [...h.filter((x) => x !== cmd), cmd].slice(-50))
    setCursor(-1)
    setInput('')
    const next = structuredClone(state)
    const r = run(next, cmd)
    if (r === 'clear') {
      setLines([])
      setState(next)
      return
    }
    const add: Line[] = [{ kind: 'in', text: cmd }, ...r.map((l): Line => (l.kind === 'note' ? { kind: 'note', text: noteText(l) } : l))]
    setLines((cur) => [...cur, ...add].slice(-400))
    setState(next)
    field.current?.focus()
  }

  const reset = async () => {
    const r = await ask({ title: L.reset, message: L.resetConfirm, danger: true })
    if (r !== 'confirm') return
    setState(initial())
    setLines([{ kind: 'info', text: L.welcome }])
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') exec(input)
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
    <div>
      <PageHeader
        eyebrow={
          <Link to={backTo} className="inline-flex items-center gap-1 text-accent hover:underline">
            <ArrowRight className="size-3.5" />
            {L.backToPath}
          </Link>
        }
        title={L.title}
        subtitle={L.subtitle}
        actions={
          <Button icon={<RotateCcw className="size-4" />} onClick={() => void reset()}>
            {L.reset}
          </Button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
        <aside className="min-w-0 space-y-4">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <FlaskConical className="size-4 text-aws" />
                {L.missionsTitle}
              </h2>
              <span className="text-xs text-muted">{L.progress(done.size, missions.length)}</span>
            </div>
            <div className="mb-4 flex gap-1 rounded-xl border border-line p-1" role="tablist">
              {groups.map((g) => (
                <button
                  key={g}
                  role="tab"
                  aria-selected={g === group}
                  onClick={() => setGroup(g)}
                  className={cn('flex-1 rounded-lg px-1.5 py-1.5 text-xs transition-colors', g === group ? 'bg-aws-soft text-fg' : 'text-muted hover:text-fg')}
                >
                  {L.groups[g]}
                </button>
              ))}
            </div>
            <ol className="space-y-3">
              {groupMissions.map((m) => {
                const text = L.missions[m.id]
                const isDone = done.has(m.id)
                const active = m.id === current
                return (
                  <li key={m.id} className={cn('rounded-xl border p-3', active ? 'border-aws/50 bg-aws-soft/30' : 'border-line', isDone && 'opacity-70')}>
                    <div className="flex items-center gap-2 text-sm font-medium">
                      <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full border', isDone ? 'border-success bg-success text-[#052e16]' : 'border-line-strong')}>
                        {isDone && <Check className="size-3" strokeWidth={3} />}
                      </span>
                      {text.title}
                      {isDone && <span className="ms-auto text-xs text-success">{L.missionDone}</span>}
                    </div>
                    {(active || !isDone) && <p className="mt-2 text-[0.85rem] leading-relaxed text-fg/85">{text.task}</p>}
                    {active && (
                      <div className="mt-2 space-y-1.5">
                        <div className="text-xs text-subtle">{L.tryThis}</div>
                        {text.hints.map((h) => (
                          <button
                            key={h}
                            type="button"
                            dir="ltr"
                            onClick={() => exec(h)}
                            className="block w-full rounded-lg border border-line px-2 py-1 text-start font-mono text-[0.72rem] break-all text-muted hover:border-aws/50 hover:text-fg"
                          >
                            {h}
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                )
              })}
            </ol>
            {done.size === missions.length && <p className="mt-4 rounded-xl border border-success/40 bg-success/10 p-3 text-sm text-success">{L.allDone}</p>}
          </Card>

          <Card className="p-4">
            <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold">
              <FileCode2 className="size-4 text-accent" />
              {L.files}
            </h2>
            <p className="mb-3 text-xs text-muted">{L.filesHint}</p>
            <div className="mb-2 flex flex-wrap gap-1" dir="ltr">
              {Object.keys(state.files).map((f) => (
                <button key={f} onClick={() => setFile(f)} className={cn('rounded-lg border px-2 py-0.5 font-mono text-[0.72rem]', f === file ? 'border-accent/60 text-fg' : 'border-line text-muted hover:text-fg')}>
                  {f}
                  {state.dirty?.includes(f) && ' •'}
                </button>
              ))}
            </div>
            <pre dir="ltr" className="max-h-72 overflow-auto rounded-xl border border-line bg-[#0b0e14] p-3 text-start font-mono text-[0.72rem] leading-relaxed text-fg/90">
              {state.files[file] ?? ''}
            </pre>
          </Card>
        </aside>

        <Card className="flex min-w-0 flex-col overflow-hidden bg-[#0b0e14] p-0">
          <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-xs text-muted">
            <SquareTerminal className="size-4" />
            {L.terminal}
          </div>
          <div dir="ltr" className="h-[34rem] overflow-auto px-4 py-3 text-start font-mono text-[0.8rem] leading-relaxed" onClick={() => field.current?.focus()} role="log" aria-live="polite">
            {lines.map((l, i) => (
              <pre
                key={i}
                dir={l.kind === 'note' || l.kind === 'info' ? 'rtl' : 'ltr'}
                className={cn(
                  l.kind === 'out' ? 'whitespace-pre' : 'break-words whitespace-pre-wrap',
                  l.kind === 'in' && 'text-aws',
                  l.kind === 'err' && 'text-danger',
                  l.kind === 'info' && 'font-sans text-muted',
                  l.kind === 'note' && 'my-1 rounded-lg border border-accent/30 bg-accent-soft/30 px-2 py-1 font-sans text-accent',
                  l.kind === 'out' && 'text-fg',
                )}
              >
                {l.kind === 'in' ? `$ ${l.text}` : l.kind === 'note' || l.kind === 'info' ? <Mixed text={l.text} /> : l.text}
              </pre>
            ))}
            <div className="flex items-center gap-2" ref={end}>
              <span className="text-aws">$</span>
              <input
                ref={field}
                dir="ltr"
                className="flex-1 bg-transparent text-fg outline-none placeholder:text-subtle"
                value={input}
                placeholder={L.placeholder}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                aria-label={L.terminal}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onKey}
              />
            </div>
          </div>
        </Card>
      </div>
    </div>
  )
}
