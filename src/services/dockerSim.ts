/**
 * A small Docker simulator for the Docker lab. It parses a command line and answers in the shape the real Docker CLI
 * prints, against an in-memory state (images, containers, volumes, networks and a tiny project folder). It never runs
 * anything. Output text is English, like the real CLI; learner-facing explanations are returned as `note` keys that the
 * page maps to Arabic strings in src/localization/ar.ts. The `aws` commands (ECR, ECS on Fargate) live in dockerAwsSim.ts.
 */
import { hex, pad, tokenize, type SimLine as Line } from './labShell'
import { TASKDEF_JSON, awsCmd, ecrLoginPipeline, ecrPush, initialAwsState, parseEcrRef, type AwsState } from './dockerAwsSim'

export { tokenize }

export type NoteKey =
  | 'attached'
  | 'noPort'
  | 'postgresPassword'
  | 'cacheUsed'
  | 'cacheMissed'
  | 'tagForEcr'
  | 'execShell'
  | 'edited'
  | 'unknown'
  | 'notDocker'
  | 'defaultNetwork'
  | 'pipeOnly'
  | 'ecrLogin'
  | 'ecrNoAuth'
  | 'ecrRepo'
  | 'ecrPushed'
  | 'taskDef'
  | 'launchType'
  | 'tasksPending'
  | 'tasksRunning'
  | 'pullFailed'
  | 'noLogs'
  | 'tempCreds'
  | 'noLongKeys'
  | 'awsUnknown'

export type SimLine = Line<NoteKey>

export interface DImage {
  repo: string
  tag: string
  id: string
  size: string
  created: number
}

export interface DContainer {
  id: string
  name: string
  image: string
  command: string
  status: 'running' | 'exited'
  exitCode: number
  ports: { host: number; container: number }[]
  env: Record<string, string>
  mounts: { source: string; target: string }[]
  network: string
  created: number
  logs: string[]
}

export interface DockerState {
  images: DImage[]
  containers: DContainer[]
  volumes: string[]
  networks: string[]
  files: Record<string, string>
  /** Files changed since the last successful build, used to show which layers the cache can reuse. */
  dirty: string[]
  lastBuild: string | null
  clock: number
  seq: number
  /** What the learner has done, used by the lab missions. */
  events: string[]
  /** The simulated AWS account used by the "Docker on AWS" missions. */
  aws: AwsState
}

export const PROJECT_FILES: Record<string, string> = {
  Dockerfile: `# Start from a small official Node.js image
FROM node:22-alpine

# All the next commands run inside /app
WORKDIR /app

# Copy the dependency list first, so this layer is cached until it changes
COPY package.json ./
RUN npm install --omit=dev

# Then copy the source code
COPY . .

# Do not run as root
USER node

EXPOSE 3000
CMD ["node", "server.js"]`,
  '.dockerignore': `node_modules
.git
.env
*.log`,
  'package.json': `{
  "name": "my-app",
  "version": "1.0.0",
  "main": "server.js",
  "dependencies": {
    "express": "^5.1.0"
  }
}`,
  'server.js': `const express = require('express')
const app = express()
const port = process.env.PORT || 3000

app.get('/', (req, res) => res.json({ message: 'Hello from Docker', env: process.env.APP_ENV || 'dev' }))

app.listen(port, () => console.log(\`Server listening on port \${port}\`))`,
  'taskdef.json': TASKDEF_JSON,
  'compose.yaml': `services:
  web:
    build: .
    ports:
      - "3000:3000"
    environment:
      APP_ENV: production
      DATABASE_URL: postgres://app:secret@db:5432/app
    depends_on:
      - db

  db:
    image: postgres:17
    environment:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: secret
      POSTGRES_DB: app
    volumes:
      - db-data:/var/lib/postgresql/data

volumes:
  db-data:`,
}

/** Images the simulated Docker Hub can pull. Sizes are rounded and only illustrate the difference between variants. */
const HUB: Record<string, { size: string; logs: string[]; command: string; port?: number; server: boolean }> = {
  'hello-world:latest': {
    size: '20kB',
    command: '"/hello"',
    server: false,
    logs: [
      '',
      'Hello from Docker!',
      'This message shows that your installation appears to be working correctly.',
      '',
      'To generate this message, Docker took the following steps:',
      ' 1. The Docker client contacted the Docker daemon.',
      ' 2. The Docker daemon pulled the "hello-world" image from the Docker Hub.',
      ' 3. The Docker daemon created a new container from that image which runs the',
      '    executable that produces the output you are currently reading.',
      ' 4. The Docker daemon streamed that output to the Docker client, which sent it',
      '    to your terminal.',
    ],
  },
  'nginx:latest': {
    size: '192MB',
    command: '"/docker-entrypoint.…"',
    port: 80,
    server: true,
    logs: ['/docker-entrypoint.sh: Configuration complete; ready for start up', 'nginx/1.27 start worker processes'],
  },
  'nginx:alpine': {
    size: '48MB',
    command: '"/docker-entrypoint.…"',
    port: 80,
    server: true,
    logs: ['/docker-entrypoint.sh: Configuration complete; ready for start up', 'nginx/1.27 start worker processes'],
  },
  'node:22-alpine': { size: '160MB', command: '"docker-entrypoint.s…"', server: false, logs: [] },
  'node:22': { size: '1.1GB', command: '"docker-entrypoint.s…"', server: false, logs: [] },
  'postgres:17': {
    size: '435MB',
    command: '"docker-entrypoint.s…"',
    port: 5432,
    server: true,
    logs: ['PostgreSQL init process complete; ready for start up.', 'LOG:  database system is ready to accept connections'],
  },
  'redis:7': { size: '117MB', command: '"docker-entrypoint.s…"', port: 6379, server: true, logs: ['* Ready to accept connections tcp'] },
  'alpine:latest': { size: '8MB', command: '"/bin/sh"', server: false, logs: [] },
}

const APP_SIZE = '172MB'
const HELP = [
  'Usage: docker COMMAND',
  '',
  'Common commands:',
  '  run         Create and run a new container from an image',
  '  ps          List containers (-a for all)',
  '  images      List images',
  '  pull        Download an image from a registry',
  '  build       Build an image from a Dockerfile (docker build -t name .)',
  '  logs        Fetch the logs of a container',
  '  stop/start  Stop or start containers',
  '  rm / rmi    Remove containers / images',
  '  exec        Execute a command in a running container',
  '  tag / push  Tag and push an image',
  '  volume      Manage volumes (create, ls, rm)',
  '  network     Manage networks (create, ls)',
  '  compose     Run multi-container apps (up -d, ps, down)',
  '  login       Log in to a registry (see the Amazon ECR missions)',
  '',
  'AWS (simulated): aws sts get-caller-identity, aws ecr ..., aws ecs ..., aws logs tail',
  'Lab helpers: ls, cat <file>, edit server.js, curl localhost:<port>, clear',
]

export function initialDockerState(): DockerState {
  return {
    images: [],
    containers: [],
    volumes: [],
    networks: ['bridge', 'host', 'none'],
    files: { ...PROJECT_FILES },
    dirty: [],
    lastBuild: null,
    clock: 1_767_000_000_000,
    seq: 0,
    events: [],
    aws: initialAwsState(),
  }
}

/** Brings a state saved by an older version of the lab up to date (new project files, the AWS account). */
export function restoreDockerState(s: DockerState): DockerState {
  return { ...s, files: { ...PROJECT_FILES, ...s.files }, aws: s.aws ?? initialAwsState() }
}

const out = (...text: string[]): SimLine[] => text.map((t) => ({ kind: 'out', text: t }))
const fail = (text: string): SimLine[] => [{ kind: 'err', text }]
const note = (key: NoteKey, arg?: string): SimLine => ({ kind: 'note', key, arg })

const ADJ = ['brave', 'calm', 'eager', 'happy', 'jolly', 'kind', 'lucid', 'quirky', 'sharp', 'zen']
const NOUN = ['turing', 'hopper', 'lovelace', 'khwarizmi', 'ibnsina', 'curie', 'tesla', 'haytham', 'babbage', 'ritchie']

function normalizeRef(ref: string) {
  const [repo, tag] = ref.includes(':') ? [ref.slice(0, ref.lastIndexOf(':')), ref.slice(ref.lastIndexOf(':') + 1)] : [ref, 'latest']
  return { repo, tag, key: `${repo}:${tag}` }
}

function findImage(s: DockerState, ref: string) {
  const { repo, tag } = normalizeRef(ref)
  return s.images.find((i) => (i.repo === repo && i.tag === tag) || i.id.startsWith(ref))
}

function findContainer(s: DockerState, ref: string) {
  return s.containers.find((c) => c.name === ref || c.id.startsWith(ref))
}

function ago(now: number, then: number) {
  const m = Math.max(1, Math.round((now - then) / 60000))
  return m < 60 ? `${m} minute${m > 1 ? 's' : ''} ago` : `${Math.round(m / 60)} hours ago`
}

function pullLines(s: DockerState, ref: string): SimLine[] | null {
  const { repo, tag, key } = normalizeRef(ref)
  const hub = HUB[key]
  if (!hub) return null
  if (!s.images.some((i) => i.repo === repo && i.tag === tag)) s.images.push({ repo, tag, id: hex(s.images.length + repo.length * 7 + tag.length, 12), size: hub.size, created: s.clock - 86_400_000 * 9 })
  return out(`${tag}: Pulling from library/${repo}`, `Digest: sha256:${hex(repo.length * 13 + tag.length, 64)}`, `Status: Downloaded newer image for ${repo}:${tag}`, `docker.io/library/${repo}:${tag}`)
}

interface RunOptions {
  detach: boolean
  rm: boolean
  name: string
  ports: string[]
  env: string[]
  volumes: string[]
  network: string
}
interface RunParsed {
  opts: RunOptions
  image?: string
  cmd: string[]
}

/** Parses `docker run` style options: flags that take a value, boolean flags, then the image and its command. */
function parseRun(words: string[]): RunParsed | { error: string } {
  const opts: RunOptions = { detach: false, rm: false, name: '', ports: [], env: [], volumes: [], network: '' }
  let i = 0
  for (; i < words.length; i++) {
    const w = words[i]
    if (!w.startsWith('-')) break
    if (w === '-d' || w === '--detach') opts.detach = true
    else if (w === '--rm') opts.rm = true
    else if (w === '-it' || w === '-ti' || w === '-i' || w === '-t') continue
    else if (w === '-dit' || w === '-itd') opts.detach = true
    else if (['-p', '--publish', '-e', '--env', '-v', '--volume', '--name', '--network'].includes(w)) {
      const v = words[++i]
      if (v === undefined) return { error: `flag needs an argument: ${w}` }
      if (w === '-p' || w === '--publish') opts.ports.push(v)
      else if (w === '-e' || w === '--env') opts.env.push(v)
      else if (w === '-v' || w === '--volume') opts.volumes.push(v)
      else if (w === '--name') opts.name = v
      else opts.network = v
    } else return { error: `unknown flag: ${w}` }
  }
  return { opts, image: words[i], cmd: words.slice(i + 1) }
}

function appLogs(env: Record<string, string>) {
  return [`Server listening on port ${env.PORT ?? '3000'}`]
}

function createContainer(s: DockerState, image: DImage, o: RunParsed, lines: SimLine[]): DContainer | SimLine[] {
  const opts = o.opts
  const ports: DContainer['ports'] = []
  for (const p of opts.ports) {
    const m = /^(\d+):(\d+)$/.exec(p)
    if (!m) return fail(`docker: invalid publish spec "${p}". Use HOST_PORT:CONTAINER_PORT, for example -p 8080:80.`)
    const host = Number(m[1])
    const busy = s.containers.find((c) => c.status === 'running' && c.ports.some((x) => x.host === host))
    if (busy) return fail(`docker: Error response from daemon: Bind for 0.0.0.0:${host} failed: port is already allocated (used by ${busy.name}).`)
    ports.push({ host, container: Number(m[2]) })
  }
  const env: Record<string, string> = {}
  for (const e of opts.env) {
    const at = e.indexOf('=')
    if (at < 1) return fail(`docker: invalid environment variable "${e}". Use KEY=value.`)
    env[e.slice(0, at)] = e.slice(at + 1)
  }
  const mounts: DContainer['mounts'] = []
  for (const v of opts.volumes) {
    const at = v.indexOf(':')
    if (at < 1) return fail(`docker: invalid volume spec "${v}". Use NAME:/path or ./dir:/path.`)
    const source = v.slice(0, at)
    if (!source.startsWith('.') && !source.startsWith('/') && !s.volumes.includes(source)) s.volumes.push(source)
    mounts.push({ source, target: v.slice(at + 1) })
  }
  const network = opts.network || 'bridge'
  if (!s.networks.includes(network)) return fail(`docker: Error response from daemon: network ${network} not found.`)
  if (opts.name && s.containers.some((c) => c.name === opts.name))
    return fail(`docker: Error response from daemon: Conflict. The container name "/${opts.name}" is already in use. Remove it first (docker rm ${opts.name}) or choose another name.`)
  s.seq += 1
  const id = hex(s.seq * 31 + 7, 64)
  const name = opts.name || `${ADJ[s.seq % ADJ.length]}_${NOUN[(s.seq * 3) % NOUN.length]}`
  const key = `${image.repo}:${image.tag}`
  const hub = HUB[key]
  const isApp = !hub
  const c: DContainer = {
    id,
    name,
    image: key.endsWith(':latest') ? image.repo : key,
    command: isApp ? '"docker-entrypoint.s…"' : hub.command,
    status: 'running',
    exitCode: 0,
    ports,
    env,
    mounts,
    network,
    created: s.clock,
    logs: [],
  }
  if (o.cmd.length) c.command = `"${o.cmd.join(' ').slice(0, 18)}…"`
  // How each known image behaves when it starts
  if (image.repo === 'hello-world') {
    c.status = 'exited'
    c.logs = hub.logs
  } else if (image.repo === 'postgres' && !env.POSTGRES_PASSWORD) {
    c.status = 'exited'
    c.exitCode = 1
    c.logs = [
      'Error: Database is uninitialized and superuser password is not specified.',
      '       You must specify POSTGRES_PASSWORD to a non-empty value for the',
      '       superuser. For example, "-e POSTGRES_PASSWORD=password" on "docker run".',
    ]
    lines.push(note('postgresPassword'))
  } else if (isApp) {
    c.logs = appLogs(env)
  } else if (!hub.server && !o.cmd.length) {
    c.status = 'exited'
  } else c.logs = hub.logs
  s.containers.push(c)
  return c
}

function runCmd(s: DockerState, words: string[]): SimLine[] {
  const parsed = parseRun(words)
  if ('error' in parsed) return fail(`docker: ${parsed.error}`)
  if (!parsed.image) return fail('docker: "docker run" requires at least 1 argument. Usage: docker run [OPTIONS] IMAGE [COMMAND]')
  const lines: SimLine[] = []
  let image = findImage(s, parsed.image)
  if (!image) {
    const pulled = pullLines(s, parsed.image)
    if (!pulled) {
      const { repo } = normalizeRef(parsed.image)
      if (repo === 'my-app') return fail(`docker: Error response from daemon: pull access denied for ${repo}, repository does not exist. Build it first: docker build -t my-app .`)
      return fail(`docker: Error response from daemon: pull access denied for ${repo}, repository does not exist or may require 'docker login'.`)
    }
    lines.push({ kind: 'out', text: `Unable to find image '${normalizeRef(parsed.image).key}' locally` }, ...pulled)
    image = findImage(s, parsed.image)!
  }
  const c = createContainer(s, image, parsed, lines)
  if (Array.isArray(c)) return [...lines, ...c]
  s.events.push(`run:${image.repo}`)
  if (c.ports.length) s.events.push(`run-port:${image.repo}:${c.ports.map((p) => `${p.host}:${p.container}`).join(',')}`)
  if (c.mounts.length) s.events.push(`run-volume:${image.repo}`)
  if (Object.keys(c.env).length) s.events.push(`run-env:${image.repo}`)
  const hub = HUB[`${image.repo}:${image.tag}`]
  if (c.status === 'exited') {
    lines.push(...out(...c.logs))
    if (parsed.opts.rm) s.containers = s.containers.filter((x) => x.id !== c.id)
    return lines
  }
  if (parsed.opts.detach) lines.push({ kind: 'out', text: c.id })
  else {
    lines.push(...out(...c.logs))
    lines.push(note('attached', c.name))
  }
  const serves = !hub || hub.server
  if (serves && c.ports.length === 0) lines.push(note('noPort', String(hub?.port ?? 3000)))
  return lines
}

function psCmd(s: DockerState, all: boolean): SimLine[] {
  const rows = s.containers.filter((c) => all || c.status === 'running')
  const w = [14, 15, 23, 16, 26, 22]
  const lines = [pad(['CONTAINER ID', 'IMAGE', 'COMMAND', 'CREATED', 'STATUS', 'PORTS', 'NAMES'], [...w, 0])]
  for (const c of rows) {
    const status = c.status === 'running' ? `Up ${ago(s.clock, c.created).replace(' ago', '')}` : `Exited (${c.exitCode}) ${ago(s.clock, c.created)}`
    const ports = c.ports.map((p) => `0.0.0.0:${p.host}->${p.container}/tcp`).join(', ')
    lines.push(pad([c.id.slice(0, 12), c.image, c.command, ago(s.clock, c.created), status, ports, c.name], [...w, 0]))
  }
  return out(...lines)
}

function imagesCmd(s: DockerState): SimLine[] {
  const w = [24, 12, 15, 16]
  return out(pad(['REPOSITORY', 'TAG', 'IMAGE ID', 'CREATED', 'SIZE'], [...w, 0]), ...s.images.map((i) => pad([i.repo, i.tag, i.id, ago(s.clock, i.created), i.size], [...w, 0])))
}

/** Builds the project image. Steps after the first changed input are rebuilt; earlier ones come from the cache. */
function buildCmd(s: DockerState, words: string[]): SimLine[] {
  let tag = ''
  const rest: string[] = []
  for (let i = 0; i < words.length; i++) {
    if (words[i] === '-t' || words[i] === '--tag') tag = words[++i] ?? ''
    else rest.push(words[i])
  }
  if (rest.length !== 1) return fail('ERROR: "docker build" requires exactly 1 argument: the build context, usually "." (docker build -t my-app .)')
  if (rest[0] !== '.') return fail(`ERROR: unable to prepare context: path "${rest[0]}" not found. Run the build from the project folder with "."`)
  const df = s.files.Dockerfile
  if (!df) return fail('ERROR: failed to read dockerfile: open Dockerfile: no such file or directory')
  const steps = df
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
  const first = !s.lastBuild
  const pkgChanged = s.dirty.includes('package.json')
  const srcChanged = s.dirty.length > 0
  const lines: SimLine[] = [
    { kind: 'out', text: '[+] Building 4.2s (10/10) FINISHED' },
    { kind: 'out', text: ` => [internal] load build definition from Dockerfile` },
    { kind: 'out', text: ` => [internal] load .dockerignore` },
  ]
  let base = findImage(s, 'node:22-alpine')
  if (!base) {
    pullLines(s, 'node:22-alpine')
    base = findImage(s, 'node:22-alpine')
    lines.push({ kind: 'out', text: ' => [internal] load metadata for docker.io/library/node:22-alpine' })
  }
  let invalidated = first
  let cached = 0
  steps.forEach((step, n) => {
    const op = step.split(/\s+/)[0].toUpperCase()
    if (op === 'COPY' && step.includes('package.json') && pkgChanged) invalidated = true
    if (op === 'COPY' && /\.\s+\.$/.test(step) && srcChanged) invalidated = true
    const isLayer = ['FROM', 'WORKDIR', 'COPY', 'RUN', 'USER'].includes(op)
    if (!isLayer) return
    const reuse = !invalidated && op !== 'FROM'
    if (reuse) cached += 1
    const label = op === 'FROM' ? ` => [1/${steps.length}] ${step}` : ` => ${reuse ? 'CACHED ' : ''}[${n + 1}/${steps.length}] ${step}`
    lines.push({ kind: 'out', text: label + (reuse || op === 'FROM' ? '' : `   ${op === 'RUN' ? '6.8s' : '0.1s'}`) })
  })
  const name = tag || '<none>'
  const ref = normalizeRef(tag || 'none:none')
  lines.push({ kind: 'out', text: ' => exporting to image' }, { kind: 'out', text: ` => => naming to docker.io/library/${tag ? ref.key : '<none>'}` })
  s.images = s.images.filter((i) => !(tag && i.repo === ref.repo && i.tag === ref.tag))
  s.images.unshift({ repo: tag ? ref.repo : '<none>', tag: tag ? ref.tag : '<none>', id: hex(s.seq * 17 + s.events.length + 3, 12), size: APP_SIZE, created: s.clock })
  s.events.push(`build:${tag ? ref.repo : 'none'}`)
  if (!first && cached > 0) {
    s.events.push('build-cached')
    lines.push(note('cacheUsed', String(cached)))
  } else if (!first) lines.push(note('cacheMissed'))
  s.lastBuild = name
  s.dirty = []
  return lines
}

function curlCmd(s: DockerState, target: string | undefined): SimLine[] {
  const m = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1):(\d+)\/?$/.exec(target ?? '')
  if (!m) return fail('curl: usage in this lab: curl localhost:<port>')
  const port = Number(m[1])
  const c = s.containers.find((x) => x.status === 'running' && x.ports.some((p) => p.host === port))
  if (!c) return fail(`curl: (7) Failed to connect to localhost port ${port}: Connection refused`)
  s.events.push(`curl:${c.image.split(':')[0]}:${port}`)
  if (c.image.startsWith('nginx')) return out('<!DOCTYPE html>', '<html>', '<head><title>Welcome to nginx!</title></head>', '<body><h1>Welcome to nginx!</h1> ...</body>', '</html>')
  if (c.image.startsWith('postgres') || c.image.startsWith('redis')) return fail(`curl: (52) Empty reply from server (${c.image.split(':')[0]} does not speak HTTP)`)
  return out(JSON.stringify({ message: 'Hello from Docker', env: c.env.APP_ENV ?? 'dev' }))
}

function composeCmd(s: DockerState, words: string[]): SimLine[] {
  const sub = words[0]
  const project = 'my-app'
  const names = { web: `${project}-web-1`, db: `${project}-db-1` }
  if (sub === 'up') {
    if (!s.files['compose.yaml']) return fail('no configuration file provided: not found')
    const lines: SimLine[] = []
    if (!s.networks.includes(`${project}_default`)) {
      s.networks.push(`${project}_default`)
      lines.push({ kind: 'out', text: ` ✔ Network ${project}_default  Created` })
    }
    if (!s.volumes.includes(`${project}_db-data`)) {
      s.volumes.push(`${project}_db-data`)
      lines.push({ kind: 'out', text: ` ✔ Volume "${project}_db-data"  Created` })
    }
    if (!findImage(s, 'postgres:17')) pullLines(s, 'postgres:17')
    if (!findImage(s, 'my-app-web')) {
      s.images.unshift({ repo: 'my-app-web', tag: 'latest', id: hex(s.seq + 99, 12), size: APP_SIZE, created: s.clock })
      lines.push({ kind: 'out', text: ' ✔ web  Built' })
    }
    for (const svc of ['db', 'web'] as const) {
      const existing = findContainer(s, names[svc])
      if (existing) {
        existing.status = 'running'
        continue
      }
      s.seq += 1
      const isWeb = svc === 'web'
      s.containers.push({
        id: hex(s.seq * 31 + 7, 64),
        name: names[svc],
        image: isWeb ? 'my-app-web' : 'postgres:17',
        command: '"docker-entrypoint.s…"',
        status: 'running',
        exitCode: 0,
        ports: isWeb ? [{ host: 3000, container: 3000 }] : [],
        env: isWeb ? { APP_ENV: 'production', DATABASE_URL: 'postgres://app:secret@db:5432/app' } : { POSTGRES_USER: 'app', POSTGRES_PASSWORD: 'secret', POSTGRES_DB: 'app' },
        mounts: isWeb ? [] : [{ source: `${project}_db-data`, target: '/var/lib/postgresql/data' }],
        network: `${project}_default`,
        created: s.clock,
        logs: isWeb ? appLogs({}) : HUB['postgres:17'].logs,
      })
    }
    const busy = s.containers.find((c) => c.status === 'running' && c.name !== names.web && c.ports.some((p) => p.host === 3000))
    if (busy) {
      s.containers = s.containers.filter((c) => c.name !== names.web)
      return [...lines, ...fail(`Error response from daemon: Bind for 0.0.0.0:3000 failed: port is already allocated (used by ${busy.name}). Stop it first: docker stop ${busy.name}`)]
    }
    lines.push({ kind: 'out', text: ` ✔ Container ${names.db}   Started` }, { kind: 'out', text: ` ✔ Container ${names.web}  Started` })
    if (!words.includes('-d')) lines.push(note('attached', names.web))
    s.events.push('compose-up')
    return lines
  }
  if (sub === 'ps') return psCmd({ ...s, containers: s.containers.filter((c) => c.name.startsWith(`${project}-`)) }, true)
  if (sub === 'down') {
    const had = s.containers.filter((c) => c.name.startsWith(`${project}-`))
    s.containers = s.containers.filter((c) => !c.name.startsWith(`${project}-`))
    s.networks = s.networks.filter((n) => n !== `${project}_default`)
    s.events.push('compose-down')
    return out(...had.map((c) => ` ✔ Container ${c.name}  Removed`), ` ✔ Network ${project}_default  Removed`)
  }
  return fail('Usage: docker compose up -d | docker compose ps | docker compose down')
}

/** Runs one command line against the state. The state is changed in place; the caller re-renders. */
export function runDocker(s: DockerState, line: string): SimLine[] | 'clear' {
  if (line.includes('|')) {
    const parts = line.split('|')
    if (parts.length !== 2) return [note('pipeOnly')]
    s.clock += 60_000
    return ecrLoginPipeline(s, tokenize(parts[0].trim()), tokenize(parts[1].trim()))
  }
  const words = tokenize(line.trim())
  if (!words.length) return []
  s.clock += 60_000
  const [cmd, ...args] = words
  if (cmd === 'clear') return 'clear'
  if (cmd === 'help') return out(...HELP)
  if (cmd === 'ls') return out(Object.keys(s.files).join('  '))
  if (cmd === 'cat') {
    const f = args[0]
    if (!f) return fail('cat: missing file name')
    if (!(f in s.files)) return fail(`cat: ${f}: No such file or directory`)
    return out(...s.files[f].split('\n'))
  }
  if (cmd === 'edit') {
    const f = args[0]
    if (f !== 'server.js' && f !== 'package.json') return fail('edit: in this lab you can edit server.js or package.json')
    if (!s.dirty.includes(f)) s.dirty.push(f)
    s.events.push(`edit:${f}`)
    return [note('edited', f)]
  }
  if (cmd === 'curl')
    return curlCmd(
      s,
      args.find((a) => !a.startsWith('-')),
    )
  if (cmd === 'aws') return awsCmd(s, words)
  if (cmd !== 'docker') return [note('notDocker', cmd)]

  const [sub, ...rest] = args
  switch (sub) {
    case undefined:
    case 'help':
    case '--help':
      return out(...HELP)
    case 'version':
    case '--version':
    case '-v':
      return out('Docker version 28.0.0 (simulated lab)')
    case 'pull': {
      if (!rest[0]) return fail('"docker pull" requires exactly 1 argument.')
      const r = pullLines(s, rest[0])
      if (!r)
        return fail(
          `Error response from daemon: pull access denied for ${normalizeRef(rest[0]).repo}, repository does not exist or may require 'docker login'. Images in this lab: nginx, nginx:alpine, node:22-alpine, node:22, postgres:17, redis:7, alpine, hello-world`,
        )
      s.events.push(`pull:${normalizeRef(rest[0]).repo}`)
      return r
    }
    case 'run':
      return runCmd(s, rest)
    case 'ps':
      return psCmd(s, rest.includes('-a') || rest.includes('--all'))
    case 'container':
      if (rest[0] === 'ls') return psCmd(s, rest.includes('-a') || rest.includes('--all'))
      break
    case 'images':
      return imagesCmd(s)
    case 'image':
      if (rest[0] === 'ls') return imagesCmd(s)
      break
    case 'build':
      return buildCmd(s, rest)
    case 'logs': {
      const ref = rest.filter((x) => !x.startsWith('-'))[0]
      if (!ref) return fail('"docker logs" requires exactly 1 argument.')
      const c = findContainer(s, ref)
      if (!c) return fail(`Error response from daemon: No such container: ${ref}`)
      s.events.push(`logs:${c.image.split(':')[0]}`)
      return c.logs.length ? out(...c.logs) : out('')
    }
    case 'stop':
    case 'start':
    case 'restart': {
      if (!rest.length) return fail(`"docker ${sub}" requires at least 1 argument.`)
      const lines: SimLine[] = []
      for (const ref of rest) {
        const c = findContainer(s, ref)
        if (!c) {
          lines.push(...fail(`Error response from daemon: No such container: ${ref}`))
          continue
        }
        if (sub === 'stop') {
          c.status = 'exited'
          c.exitCode = 0
        } else {
          const busy = s.containers.find((x) => x !== c && x.status === 'running' && x.ports.some((p) => c.ports.some((q) => q.host === p.host)))
          if (busy) {
            lines.push(...fail(`Error response from daemon: port is already allocated (used by ${busy.name})`))
            continue
          }
          c.status = 'running'
        }
        s.events.push(`${sub}:${c.image.split(':')[0]}`)
        lines.push({ kind: 'out', text: ref })
      }
      return lines
    }
    case 'rm': {
      const force = rest.includes('-f') || rest.includes('--force')
      const refs = rest.filter((x) => !x.startsWith('-'))
      if (!refs.length) return fail('"docker rm" requires at least 1 argument.')
      const lines: SimLine[] = []
      for (const ref of refs) {
        const c = findContainer(s, ref)
        if (!c) lines.push(...fail(`Error response from daemon: No such container: ${ref}`))
        else if (c.status === 'running' && !force)
          lines.push(...fail(`Error response from daemon: cannot remove container "/${c.name}": container is running: stop the container before removing or force remove (docker rm -f ${c.name})`))
        else {
          s.containers = s.containers.filter((x) => x !== c)
          s.events.push(`rm:${c.image.split(':')[0]}`)
          lines.push({ kind: 'out', text: ref })
        }
      }
      return lines
    }
    case 'rmi': {
      const ref = rest.filter((x) => !x.startsWith('-'))[0]
      if (!ref) return fail('"docker rmi" requires at least 1 argument.')
      const img = findImage(s, ref)
      if (!img) return fail(`Error response from daemon: No such image: ${ref}`)
      const key = `${img.repo}:${img.tag}`
      const user = s.containers.find((c) => c.image === key || c.image === img.repo)
      if (user && !rest.includes('-f'))
        return fail(`Error response from daemon: conflict: unable to remove repository reference "${key}" - container ${user.id.slice(0, 12)} is using its referenced image ${img.id}. Remove the container first.`)
      s.images = s.images.filter((i) => i !== img)
      return out(`Untagged: ${key}`, `Deleted: sha256:${img.id}${hex(img.id.length, 52)}`)
    }
    case 'exec': {
      const words2 = rest.filter((x) => !['-it', '-ti', '-i', '-t'].includes(x))
      const [ref, ...command] = words2
      if (!ref || !command.length) return fail('"docker exec" requires at least 2 arguments. Example: docker exec -it my-container sh')
      const c = findContainer(s, ref)
      if (!c) return fail(`Error response from daemon: No such container: ${ref}`)
      if (c.status !== 'running') return fail(`Error response from daemon: container ${c.id.slice(0, 12)} is not running`)
      s.events.push(`exec:${command[0]}`)
      if (command[0] === 'env' || command[0] === 'printenv')
        return out('PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', `HOSTNAME=${c.id.slice(0, 12)}`, ...Object.entries(c.env).map(([k, v]) => `${k}=${v}`))
      if (command[0] === 'ls') return out(c.image.includes('my-app') ? 'node_modules  package.json  server.js' : 'bin  dev  etc  home  lib  proc  root  run  sys  tmp  usr  var')
      if (command[0] === 'whoami') return out(c.image.includes('my-app') ? 'node' : 'root')
      if (command[0] === 'sh' || command[0] === 'bash') return [note('execShell', c.name)]
      return fail(`OCI runtime exec failed: exec: "${command[0]}": not available in this lab (try env, ls, whoami)`)
    }
    case 'tag': {
      if (rest.length !== 2) return fail('"docker tag" requires exactly 2 arguments. Example: docker tag my-app my-app:1.0')
      const img = findImage(s, rest[0])
      if (!img) return fail(`Error response from daemon: No such image: ${rest[0]}`)
      const ref = normalizeRef(rest[1])
      if (!s.images.some((i) => i.repo === ref.repo && i.tag === ref.tag)) s.images.push({ ...img, repo: ref.repo, tag: ref.tag })
      s.events.push('tag')
      return []
    }
    case 'push': {
      if (!rest[0]) return fail('"docker push" requires exactly 1 argument.')
      const img = findImage(s, rest[0])
      if (!img) return fail(`An image does not exist locally with the tag: ${rest[0]}`)
      if (parseEcrRef(rest[0])) return ecrPush(s, rest[0], img)
      return [...out(`The push refers to repository [docker.io/library/${normalizeRef(rest[0]).repo}]`), ...fail('denied: requested access to the resource is denied'), note('tagForEcr')]
    }
    case 'login':
      return [note('pipeOnly')]
    case 'volume':
      if (rest[0] === 'create' && rest[1]) {
        if (!s.volumes.includes(rest[1])) s.volumes.push(rest[1])
        s.events.push('volume-create')
        return out(rest[1])
      }
      if (rest[0] === 'ls') return out('DRIVER    VOLUME NAME', ...s.volumes.map((v) => `local     ${v}`))
      if (rest[0] === 'rm' && rest[1]) {
        if (s.containers.some((c) => c.mounts.some((m) => m.source === rest[1]))) return fail(`Error response from daemon: remove ${rest[1]}: volume is in use`)
        s.volumes = s.volumes.filter((v) => v !== rest[1])
        return out(rest[1])
      }
      return fail('Usage: docker volume create NAME | docker volume ls | docker volume rm NAME')
    case 'network':
      if (rest[0] === 'create' && rest[1]) {
        if (s.networks.includes(rest[1])) return fail(`Error response from daemon: network with name ${rest[1]} already exists`)
        s.networks.push(rest[1])
        s.events.push('network-create')
        return [{ kind: 'out', text: hex(s.networks.length * 11, 64) }, note('defaultNetwork')]
      }
      if (rest[0] === 'ls')
        return out('NETWORK ID     NAME              DRIVER    SCOPE', ...s.networks.map((n, i) => `${hex(i + 5, 12)}   ${n.padEnd(18)}${n === 'host' ? 'host' : n === 'none' ? 'null' : 'bridge'}    local`))
      return fail('Usage: docker network create NAME | docker network ls')
    case 'compose':
      return composeCmd(s, rest)
  }
  return [note('unknown', `docker ${sub}`)]
}

/** Commands this lab understands, for Tab completion and "did you mean" (mission hints are added by the page) */
export const DOCKER_COMMANDS = [
  'help',
  'ls',
  'clear',
  'edit server.js',
  'edit package.json',
  'curl localhost:',
  'docker version',
  'docker pull ',
  'docker run ',
  'docker run -d -p ',
  'docker ps',
  'docker ps -a',
  'docker images',
  'docker build -t ',
  'docker logs ',
  'docker stop ',
  'docker start ',
  'docker restart ',
  'docker rm ',
  'docker rm -f ',
  'docker rmi ',
  'docker exec -it ',
  'docker tag ',
  'docker push ',
  'docker volume ls',
  'docker volume create ',
  'docker volume rm ',
  'docker network ls',
  'docker network create ',
  'docker compose up -d',
  'docker compose ps',
  'docker compose down',
  'aws sts get-caller-identity',
  'aws ecr create-repository --repository-name ',
  'aws ecr describe-repositories',
  'aws ecr describe-images --repository-name ',
  'aws ecr list-images --repository-name ',
  'aws ecr delete-repository --repository-name ',
  'aws ecr get-login-password --region us-east-1',
  'aws ecs create-cluster --cluster-name ',
  'aws ecs list-clusters',
  'aws ecs register-task-definition --cli-input-json file://taskdef.json',
  'aws ecs create-service ',
  'aws ecs describe-services --cluster ',
  'aws ecs list-services --cluster ',
  'aws ecs list-tasks --cluster ',
  'aws ecs update-service --cluster ',
  'aws ecs delete-service --cluster ',
  'aws ecs delete-cluster --cluster ',
  'aws logs tail ',
]

/** Lab missions: each checks the state and the learner's actions. Text lives in ar.ts under dockerLab.missions. */
export const DOCKER_MISSIONS = [
  { id: 'hello', group: 'first', check: (s: DockerState) => s.events.includes('run:hello-world') },
  { id: 'nginx', group: 'first', check: (s: DockerState) => s.events.some((e) => /^curl:nginx:\d+$/.test(e)) },
  { id: 'cleanup', group: 'first', check: (s: DockerState) => s.events.includes('logs:nginx') && s.events.includes('stop:nginx') && s.events.includes('rm:nginx') },
  { id: 'build', group: 'build', check: (s: DockerState) => s.events.includes('build:my-app') },
  { id: 'runApp', group: 'build', check: (s: DockerState) => s.events.some((e) => e.startsWith('curl:my-app:')) },
  { id: 'cache', group: 'build', check: (s: DockerState) => s.events.includes('edit:server.js') && s.events.includes('build-cached') },
  { id: 'database', group: 'data', check: (s: DockerState) => s.containers.some((c) => c.image.startsWith('postgres') && c.status === 'running' && c.mounts.length > 0) },
  { id: 'compose', group: 'data', check: (s: DockerState) => s.events.includes('compose-up') && s.events.some((e) => e.startsWith('curl:my-app-web:')) },
  { id: 'ecrPush', group: 'aws', check: (s: DockerState) => s.events.includes('ecr-push') },
  { id: 'fargate', group: 'aws', check: (s: DockerState) => s.events.some((e) => /^ecs-running:[1-9]/.test(e)) && s.events.includes('logs-tail') },
  {
    id: 'scale',
    group: 'aws',
    check: (s: DockerState) => {
      const at = s.events.findIndex((e) => e.startsWith('ecs-scaled:'))
      return at >= 0 && s.events.slice(at).some((e) => /^ecs-running:([3-9]|\d\d)/.test(e))
    },
  },
  {
    id: 'awsCleanup',
    group: 'aws',
    check: (s: DockerState) => s.events.includes('ecs-delete-service') && !s.aws.services.length && !s.aws.clusters.length && !Object.keys(s.aws.repos).length,
  },
] as const

export type MissionId = (typeof DOCKER_MISSIONS)[number]['id']
export type MissionGroup = (typeof DOCKER_MISSIONS)[number]['group']
