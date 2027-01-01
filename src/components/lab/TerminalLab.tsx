/**
 * The shared page of the terminal labs (Docker, Kubernetes): a simulated terminal with history, guided missions grouped
 * in tabs, and the project files. Each lab passes its simulator, missions and Arabic text. Nothing runs for real.
 * The session (simulator state and terminal history) is saved in the lab store, which syncs to the account when the
 * user is signed in; completed missions are recorded in the learning store for the badges.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowRight, ArrowRightToLine, Check, FileCode2, FlaskConical, ListChecks, RotateCcw, SquareTerminal, Wand2 } from 'lucide-react'
import { completeLine, suggestLine, trimRun, type LabMission, type LabState, type SimLine } from '@/services/labShell'
import { Card, PageHeader } from '@/components/common/ui'
import { Button } from '@/components/common/Button'
import { ask } from '@/store/uiStore'
import { useLabStore, type LabId, type LabLine } from '@/store/labStore'
import { useLearningStore } from '@/store/learningStore'
import { learningPaths } from '@/data/learningPaths'
import { LAB_ROUTES } from '@/data/labs'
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

/** Text shared by every lab (tabs on small screens, the current mission above the terminal) */
export interface LabChrome {
  paneMissions: string
  paneTerminal: string
  currentMission: string
  didYouMean: string
  complete: string
}

interface Props<S extends LabState> {
  labId: LabId
  backTo: string
  text: LabText
  chrome: LabChrome
  groups: readonly string[]
  missions: readonly LabMission<S>[]
  initial: () => S
  /** Updates a state saved by an older version of the lab. */
  restore?: (s: S) => S
  run: (s: S, line: string) => SimLine[] | 'clear'
  defaultFile: string
  /** Commands the lab understands, for Tab completion and suggestions (mission hints and files are added here) */
  commands: readonly string[]
}

type Line = LabLine

/** Latin runs inside Arabic text (commands, addresses, ids). Trailing punctuation stays outside the run. */
const LATIN_RUN = /[A-Za-z0-9$<\u200E-][^\u0600-\u06FF«»،؛؟]*/g

/** Wraps each Latin run in an isolated left-to-right span, so an address that starts with digits keeps its order. */
function Mixed({ text }: { text: string }) {
  const parts: (string | { ltr: string })[] = []
  let last = 0
  for (const m of text.matchAll(LATIN_RUN)) {
    const run = trimRun(m[0])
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

const UNKNOWN_NOTES = ['unknown', 'notDocker', 'notKubectl', 'awsUnknown']

export function TerminalLab<S extends LabState>({ labId, backTo, text: L, chrome, groups, missions, initial, restore, run, defaultFile, commands }: Props<S>) {
  const [params] = useSearchParams()
  const fromStore = () => {
    const sv = useLabStore.getState().sessions[labId]
    if (!sv?.state) return null
    return { state: restore ? restore(sv.state as S) : (sv.state as S), lines: sv.lines, at: sv.at }
  }
  const [saved] = useState(fromStore)
  const [state, setState] = useState<S>(() => saved?.state ?? initial())
  const [lines, setLines] = useState<Line[]>(() => (saved?.lines.length ? saved.lines : [{ kind: 'info', text: L.welcome }]))
  const [input, setInput] = useState('')
  const [history, setHistory] = useState<string[]>([])
  const [cursor, setCursor] = useState(-1)
  const [group, setGroup] = useState(() => {
    const g = params.get('group')
    return g && groups.includes(g) ? g : groups[0]
  })
  const [file, setFile] = useState(defaultFile)
  const [pane, setPane] = useState<'missions' | 'terminal'>('missions')
  const log = useRef<HTMLDivElement>(null)
  const panes = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  /** The session time this page last wrote or loaded; a newer one in the store came from another device */
  const seen = useRef(saved?.at ?? 0)
  const touched = useRef(false)
  const completeLabMissions = useLearningStore((s) => s.completeLabMissions)

  useEffect(() => {
    const el = log.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines, pane])

  // save after each change made on this page
  useEffect(() => {
    if (!touched.current) return
    const at = Math.max(Date.now(), seen.current + 1)
    seen.current = at
    useLabStore.getState().saveSession(labId, state, lines, at)
  }, [labId, state, lines])

  // a session synced from another device replaces this one, unless this page changed it more recently
  useEffect(
    () =>
      useLabStore.subscribe((st) => {
        const sv = st.sessions[labId]
        if (!sv || sv.at <= seen.current) return
        seen.current = sv.at
        touched.current = false
        setState(sv.state ? (restore ? restore(sv.state as S) : (sv.state as S)) : initial())
        setLines(sv.lines.length ? sv.lines : [{ kind: 'info', text: L.welcome }])
      }),
    [labId, restore, initial, L.welcome],
  )

  const done = useMemo(() => new Set(missions.filter((m) => m.check(state)).map((m) => m.id)), [missions, state])
  useEffect(() => {
    if (!done.size) return
    completeLabMissions(labId, [...done])
    // a lab lesson in a path is done once every mission of its group has been completed
    const owned = useLearningStore.getState().labMissions
    const fullGroups = groups.filter((g) => missions.filter((m) => m.group === g).every((m) => owned[`${labId}:${m.id}`]))
    const lessons = learningPaths.flatMap((p) => p.modules.flatMap((m) => m.lessons)).filter((l) => l.lab?.route === LAB_ROUTES[labId] && fullGroups.includes(l.lab.group))
    if (lessons.length) useLearningStore.getState().completeLessons(lessons.map((l) => l.id))
  }, [done, labId, completeLabMissions, groups, missions])
  const groupMissions = missions.filter((m) => m.group === group)
  const current = groupMissions.find((m) => !done.has(m.id))?.id
  const currentText = current ? L.missions[current] : null

  const noteText = (l: Extract<SimLine, { kind: 'note' }>) => L.notes[l.key]?.(l.arg ?? '') ?? l.key
  const fileNames = Object.keys(state.files).join('|')
  const vocab = useMemo(() => [...new Set([...commands, ...Object.values(L.missions).flatMap((m) => m.hints), ...fileNames.split('|').map((f) => `cat ${f}`)])], [commands, L.missions, fileNames])

  /** Tab: complete as far as the known commands agree, or list the choices like a shell */
  const complete = () => {
    const r = completeLine(input, vocab)
    if (r.value !== input) setInput(r.value)
    else if (r.options.length) {
      const shown: Line[] = [
        { kind: 'in', text: input },
        { kind: 'out', text: r.options.join('   ') },
      ]
      setLines((cur) => [...cur, ...shown].slice(-400))
    }
    field.current?.focus({ preventScroll: true })
  }

  const exec = (line: string) => {
    const cmd = line.trim()
    if (!cmd) return
    touched.current = true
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
    const lost = r.some((l) => (l.kind === 'note' && UNKNOWN_NOTES.includes(l.key)) || (l.kind === 'err' && /unknown (command|flag)|doesn't have a resource type/.test(l.text)))
    const meant = lost ? suggestLine(cmd, vocab) : null
    if (meant) add.push({ kind: 'suggest', text: meant })
    setLines((cur) => [...cur, ...add].slice(-400))
    setState(next)
    field.current?.focus({ preventScroll: true })
  }

  /** A suggested command: run it and, on small screens, show the terminal */
  const tryHint = (h: string) => {
    exec(h)
    if (pane === 'terminal' || window.matchMedia('(min-width: 1024px)').matches) return
    setPane('terminal')
    // bring the terminal to the top of the screen, under the sticky tabs
    requestAnimationFrame(() => {
      const top = (panes.current?.getBoundingClientRect().top ?? 0) + window.scrollY - 140
      window.scrollTo({ top: Math.max(0, top) })
    })
  }

  const reset = async () => {
    const r = await ask({ title: L.reset, message: L.resetConfirm, danger: true })
    if (r !== 'confirm') return
    touched.current = true
    setState(initial())
    setLines([{ kind: 'info', text: L.welcome }])
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') exec(input)
    else if (e.key === 'Tab') {
      e.preventDefault()
      complete()
    } else if (e.key === 'ArrowUp' && history.length) {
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

  const hintButton = (h: string, hi: number, compact = false) => (
    <button
      key={`${hi}-${h}`}
      type="button"
      dir="ltr"
      onClick={() => tryHint(h)}
      className={cn(
        'rounded-lg border border-line text-start font-mono text-muted hover:border-aws/50 hover:text-fg',
        compact ? 'max-w-[85vw] shrink-0 truncate px-2 py-1 text-[0.7rem]' : 'block w-full px-2 py-1 text-[0.72rem] break-all',
      )}
    >
      {h}
    </button>
  )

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

      {/* small screens: one pane at a time */}
      <div className="sticky top-16 z-10 mb-4 flex gap-1 rounded-xl border border-line bg-bg/90 p-1 backdrop-blur lg:hidden" role="tablist" data-lab-panes>
        {(['missions', 'terminal'] as const).map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={pane === k}
            onClick={() => setPane(k)}
            className={cn('flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-sm transition-colors', pane === k ? 'bg-aws-soft text-fg' : 'text-muted')}
          >
            {k === 'missions' ? <ListChecks className="size-4" /> : <SquareTerminal className="size-4" />}
            {k === 'missions' ? chrome.paneMissions : chrome.paneTerminal}
            {k === 'missions' && <span className="text-xs text-subtle">{L.progress(done.size, missions.length)}</span>}
          </button>
        ))}
      </div>

      <div ref={panes} className="grid gap-6 lg:grid-cols-[22rem_1fr]">
        <aside className={cn('min-w-0 space-y-4 lg:block', pane === 'missions' ? 'block' : 'hidden')}>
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
                  <li key={m.id} className={cn('rounded-xl border p-3', active ? 'border-aws/50 bg-aws-soft/30' : 'border-line', isDone && 'opacity-70')} data-mission={m.id} data-done={isDone}>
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
                        {text.hints.map((h, hi) => hintButton(h, hi))}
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

        <div className={cn('min-w-0 space-y-3 lg:block', pane === 'terminal' ? 'block' : 'hidden')}>
          {/* small screens: the current mission's commands stay one tap away */}
          {currentText && (
            <div className="rounded-xl border border-aws/40 bg-aws-soft/20 p-3 lg:hidden" data-current-mission>
              <div className="mb-2 text-xs text-muted">
                {chrome.currentMission}: <span className="font-semibold text-fg">{currentText.title}</span>
              </div>
              <div className="flex gap-1.5 overflow-x-auto pb-1">{currentText.hints.map((h, hi) => hintButton(h, hi, true))}</div>
            </div>
          )}
          <Card className="flex flex-col overflow-hidden bg-[#0b0e14] p-0">
            <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-xs text-muted">
              <SquareTerminal className="size-4" />
              {L.terminal}
            </div>
            <div
              ref={log}
              dir="ltr"
              className="h-[62vh] overflow-auto px-3 py-3 text-start font-mono text-[0.72rem] leading-relaxed sm:px-4 lg:h-[34rem] lg:text-[0.8rem]"
              onClick={() => field.current?.focus({ preventScroll: true })}
              role="log"
              aria-live="polite"
            >
              {lines.map((l, i) =>
                l.kind === 'suggest' ? (
                  <div key={i} dir="rtl" className="my-1 font-sans">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        exec(l.text)
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-aws/40 bg-aws-soft/30 px-2 py-1 text-aws hover:bg-aws-soft/60"
                      data-suggest
                    >
                      <Wand2 className="size-3.5" />
                      {chrome.didYouMean}:{' '}
                      <bdi dir="ltr" className="font-mono">
                        {l.text}
                      </bdi>
                      ؟
                    </button>
                  </div>
                ) : (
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
                ),
              )}
              <div className="flex items-center gap-2">
                <span className="text-aws">$</span>
                <input
                  ref={field}
                  dir="ltr"
                  className="min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-subtle"
                  value={input}
                  placeholder={L.placeholder}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoComplete="off"
                  autoCorrect="off"
                  enterKeyHint="send"
                  aria-label={L.terminal}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={onKey}
                />
                {/* phones have no Tab key */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    complete()
                  }}
                  className="flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 font-sans text-[0.68rem] text-muted lg:hidden"
                  aria-label={chrome.complete}
                  data-complete
                >
                  <ArrowRightToLine className="size-3.5" />
                  Tab
                </button>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
