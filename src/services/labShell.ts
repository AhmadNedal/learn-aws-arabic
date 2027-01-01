/**
 * Shared pieces of the in-browser terminal labs (Docker and Kubernetes). A lab simulator parses a command line, changes
 * an in-memory state and answers with output lines shaped like the real CLI. Learner-facing explanations are returned
 * as `note` keys that the page maps to Arabic strings in src/localization/ar.ts. Nothing ever runs for real.
 */

export type SimLine<K extends string = string> = { kind: 'out' | 'err'; text: string } | { kind: 'note'; key: K; arg?: string }

/** The parts of a lab state that the lab page reads directly. */
export interface LabState {
  files: Record<string, string>
  dirty?: string[]
  /** What the learner has done, used by the lab missions. */
  events: string[]
}

export interface LabMission<S, G extends string = string, M extends string = string> {
  id: M
  group: G
  check: (s: S) => boolean
}

/** The simulated AWS account and Region. 123456789012 is the placeholder account id used across the AWS docs. */
export const LAB_ACCOUNT = '123456789012'
export const LAB_REGION = 'us-east-1'
export const ECR_REGISTRY = `${LAB_ACCOUNT}.dkr.ecr.${LAB_REGION}.amazonaws.com`

/** Splits a command line into words, keeping quoted parts together. */
export function tokenize(line: string): string[] {
  const words: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(line))) words.push(m[1] ?? m[2] ?? m[3])
  return words
}

/** A deterministic hex string, so ids and digests look real but stay stable across runs and tests. */
export function hex(seed: number, len: number) {
  let x = (seed * 2654435761) >>> 0
  let s = ''
  while (s.length < len) {
    x = (x * 1103515245 + 12345) >>> 0
    s += x.toString(16).padStart(8, '0')
  }
  return s.slice(0, len)
}

/** A deterministic lowercase alphanumeric suffix, like the ones Kubernetes adds to pod names. */
export function suffix(seed: number, len: number) {
  const abc = 'bcdfghjklmnpqrstvwxz2456789'
  let x = (seed * 2246822519 + 3266489917) >>> 0
  let s = ''
  for (let i = 0; i < len; i++) {
    x = (x * 1103515245 + 12345) >>> 0
    s += abc[(x >>> 8) % abc.length]
  }
  return s
}

/** Reads `--name value` or `--name=value` from CLI words. */
export function flag(words: string[], ...names: string[]): string | undefined {
  for (let i = 0; i < words.length; i++) {
    for (const n of names) {
      if (words[i] === n) return words[i + 1]
      if (words[i].startsWith(`${n}=`)) return words[i].slice(n.length + 1)
    }
  }
  return undefined
}

export function pad(cols: string[], widths: number[]) {
  return cols.map((c, i) => (i < cols.length - 1 ? c.padEnd(widths[i]) : c)).join('')
}

/** Pretty JSON split into output lines, the way the AWS CLI prints with its default json output. */
export function jsonLines(value: unknown): string[] {
  return JSON.stringify(value, null, 4).split('\n')
}

/** Drops punctuation that belongs to the Arabic sentence around a run, but keeps an ellipsis and balanced brackets. */
export function trimRun(raw: string) {
  let run = raw.trimEnd()
  const count = (c: string) => run.split(c).length - 1
  for (;;) {
    const last = run.at(-1)
    const sentenceStop = (last === '.' || last === ',') && !run.endsWith('...')
    const openBracket = last === '(' || last === '،' || last === ':' || last === ';'
    const strayClose = last === ')' && count('(') < count(')')
    if (!sentenceStop && !openBracket && !strayClose) return run
    run = run.slice(0, -1).trimEnd()
  }
}

/** Edit distance between two strings (insert, delete, replace, swap of neighbours count 1 each) */
export function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  return d[a.length][b.length]
}

/**
 * Tab completion against the commands a lab knows. Completes as far as all matches agree, like a shell; when nothing
 * more can be added and several commands match, returns them as options to show.
 */
export function completeLine(input: string, vocab: readonly string[]): { value: string; options: string[] } {
  if (!input.trim()) return { value: input, options: [] }
  const hits = [...new Set(vocab.filter((v) => v.startsWith(input) && v !== input))]
  if (!hits.length) return { value: input, options: [] }
  let common = hits[0]
  for (const h of hits) while (!h.startsWith(common)) common = common.slice(0, -1)
  if (common.length > input.length) return { value: common, options: [] }
  return { value: input, options: hits.slice(0, 12) }
}

/** For a command the lab did not understand: the known command it most likely meant, keeping the learner's arguments */
export function suggestLine(input: string, vocab: readonly string[]): string | null {
  const words = input.trim().split(/\s+/)
  let best: { d: number; n: number; s: string } | null = null
  for (const v of vocab) {
    const vw = v.split(' ').filter(Boolean)
    const n = Math.min(words.length, vw.length, 3)
    const typed = words.slice(0, n).join(' '),
      known = vw.slice(0, n).join(' ')
    const d = editDistance(typed, known)
    if (d === 0 || d > Math.max(1, Math.floor(known.length / 6))) continue
    const s = [...vw.slice(0, n), ...words.slice(n)].join(' ')
    if (!best || d < best.d || (d === best.d && n > best.n)) best = { d, n, s }
  }
  return best && best.s !== input.trim() ? best.s : null
}
