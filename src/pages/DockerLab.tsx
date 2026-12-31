/**
 * The Docker lab: a simulated Docker terminal with guided missions and the project files. Nothing runs for real; the
 * simulator lives in src/services/dockerSim.ts. Progress (state and history) is kept in this browser only.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowRight, Check, FileCode2, FlaskConical, RotateCcw, SquareTerminal } from 'lucide-react'
import { DOCKER_MISSIONS, initialDockerState, runDocker, type DockerState, type MissionGroup, type MissionId, type SimLine } from '@/services/dockerSim'
import { Card, PageHeader } from '@/components/common/ui'
import { Button } from '@/components/common/Button'
import { ask } from '@/store/uiStore'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const L = t.dockerLab
const STORAGE_KEY = 'sahaba:docker-lab'
const GROUPS: MissionGroup[] = ['first', 'build', 'data']
type Line = { kind: 'in' | 'out' | 'err' | 'note' | 'info'; text: string }

interface Saved {
  state: DockerState
  lines: Line[]
}

function load(): Saved | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Saved
    return v?.state?.events && Array.isArray(v.lines) ? v : null
  } catch {
    return null
  }
}

function save(v: Saved) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: v.state, lines: v.lines.slice(-300) }))
  } catch {
    // Storage can be full or blocked; the lab still works for this visit
  }
}

function noteText(l: Extract<SimLine, { kind: 'note' }>) {
  const fn = L.notes[l.key] as (arg: string) => string
  return fn(l.arg ?? '')
}

export default function DockerLab() {
  const [params] = useSearchParams()
  const initial = useMemo(() => load(), [])
  const [state, setState] = useState<DockerState>(() => initial?.state ?? initialDockerState())
  const [lines, setLines] = useState<Line[]>(() => initial?.lines ?? [{ kind: 'info', text: L.welcome }])
  const [input, setInput] = useState('')
  const [history, setHistory] = useState<string[]>([])
  const [cursor, setCursor] = useState(-1)
  const [group, setGroup] = useState<MissionGroup>(() => {
    const g = params.get('group')
    return GROUPS.includes(g as MissionGroup) ? (g as MissionGroup) : 'first'
  })
  const [file, setFile] = useState('Dockerfile')
  const end = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [lines])

  useEffect(() => save({ state, lines }), [state, lines])

  const done = useMemo(() => new Set(DOCKER_MISSIONS.filter((m) => m.check(state)).map((m) => m.id)), [state])
  const groupMissions = DOCKER_MISSIONS.filter((m) => m.group === group)
  const current = groupMissions.find((m) => !done.has(m.id))?.id

  const exec = (line: string) => {
    const cmd = line.trim()
    if (!cmd) return
    setHistory((h) => [...h.filter((x) => x !== cmd), cmd].slice(-50))
    setCursor(-1)
    setInput('')
    const next = structuredClone(state)
    const r = runDocker(next, cmd)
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
    setState(initialDockerState())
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
          <Link to="/paths/docker" className="inline-flex items-center gap-1 text-accent hover:underline">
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
        <aside className="space-y-4">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <FlaskConical className="size-4 text-aws" />
                {L.missionsTitle}
              </h2>
              <span className="text-xs text-muted">{L.progress(done.size, DOCKER_MISSIONS.length)}</span>
            </div>
            <div className="mb-4 flex gap-1 rounded-xl border border-line p-1" role="tablist">
              {GROUPS.map((g) => (
                <button
                  key={g}
                  role="tab"
                  aria-selected={g === group}
                  onClick={() => setGroup(g)}
                  className={cn('flex-1 rounded-lg px-2 py-1.5 text-xs transition-colors', g === group ? 'bg-aws-soft text-fg' : 'text-muted hover:text-fg')}
                >
                  {L.groups[g]}
                </button>
              ))}
            </div>
            <ol className="space-y-3">
              {groupMissions.map((m) => {
                const text = L.missions[m.id as MissionId]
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
                            className="block w-full rounded-lg border border-line px-2 py-1 text-start font-mono text-[0.72rem] text-muted hover:border-aws/50 hover:text-fg"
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
            {done.size === DOCKER_MISSIONS.length && <p className="mt-4 rounded-xl border border-success/40 bg-success/10 p-3 text-sm text-success">{L.allDone}</p>}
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
                  {state.dirty.includes(f) && ' •'}
                </button>
              ))}
            </div>
            <pre dir="ltr" className="max-h-72 overflow-auto rounded-xl border border-line bg-[#0b0e14] p-3 text-start font-mono text-[0.72rem] leading-relaxed text-fg/90">
              {state.files[file]}
            </pre>
          </Card>
        </aside>

        <Card className="flex flex-col overflow-hidden bg-[#0b0e14] p-0">
          <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-xs text-muted">
            <SquareTerminal className="size-4" />
            {L.terminal}
          </div>
          <div dir="ltr" className="h-[34rem] overflow-y-auto px-4 py-3 text-start font-mono text-[0.8rem] leading-relaxed" onClick={() => field.current?.focus()} role="log" aria-live="polite">
            {lines.map((l, i) => (
              <pre
                key={i}
                dir={l.kind === 'note' || l.kind === 'info' ? 'rtl' : 'ltr'}
                className={cn(
                  'break-words whitespace-pre-wrap',
                  l.kind === 'in' && 'text-aws',
                  l.kind === 'err' && 'text-danger',
                  l.kind === 'info' && 'font-sans text-muted',
                  l.kind === 'note' && 'my-1 rounded-lg border border-accent/30 bg-accent-soft/30 px-2 py-1 font-sans text-accent',
                  l.kind === 'out' && 'text-fg',
                )}
              >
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
