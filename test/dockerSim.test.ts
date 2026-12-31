import { describe, expect, it } from 'vitest'
import { DOCKER_MISSIONS, initialDockerState, runDocker, type DockerState, type SimLine } from '../src/services/dockerSim.ts'

const run = (s: DockerState, line: string) => {
  const r = runDocker(s, line)
  return r === 'clear' ? [] : r
}
const text = (lines: SimLine[]) => lines.map((l) => ('text' in l ? l.text : `note:${l.key}`)).join('\n')
const done = (s: DockerState) => DOCKER_MISSIONS.filter((m) => m.check(s)).map((m) => m.id)

describe('Docker lab simulator', () => {
  it('runs hello-world after pulling it automatically', () => {
    const s = initialDockerState()
    const out = text(run(s, 'docker run hello-world'))
    expect(out).toContain("Unable to find image 'hello-world:latest' locally")
    expect(out).toContain('Hello from Docker!')
    expect(s.containers[0].status).toBe('exited')
    expect(done(s)).toContain('hello')
  })

  it('publishes ports, answers curl, and refuses a second container on the same host port', () => {
    const s = initialDockerState()
    expect(text(run(s, 'curl localhost:8080'))).toContain('Connection refused')
    run(s, 'docker run -d -p 8080:80 --name web nginx')
    expect(text(run(s, 'docker ps'))).toContain('0.0.0.0:8080->80/tcp')
    expect(text(run(s, 'curl localhost:8080'))).toContain('Welcome to nginx!')
    expect(text(run(s, 'docker run -d -p 8080:80 nginx'))).toContain('port is already allocated')
    expect(done(s)).toContain('nginx')
  })

  it('warns when a server runs without a published port', () => {
    const s = initialDockerState()
    expect(text(run(s, 'docker run -d nginx'))).toContain('note:noPort')
  })

  it('needs stop before rm, unless forced, and completes the cleanup mission', () => {
    const s = initialDockerState()
    run(s, 'docker run -d -p 8080:80 --name web nginx')
    run(s, 'docker logs web')
    expect(text(run(s, 'docker rm web'))).toContain('container is running')
    run(s, 'docker stop web')
    run(s, 'docker rm web')
    expect(s.containers).toHaveLength(0)
    expect(done(s)).toContain('cleanup')
  })

  it('builds the project, then reuses cached layers after a code change', () => {
    const s = initialDockerState()
    expect(text(run(s, 'docker run my-app'))).toContain('Build it first')
    const first = text(run(s, 'docker build -t my-app .'))
    expect(first).not.toContain('CACHED')
    run(s, 'edit server.js')
    const second = text(run(s, 'docker build -t my-app .'))
    expect(second).toContain('CACHED [4/8] RUN npm install --omit=dev')
    expect(second).not.toContain('CACHED [5/8] COPY . .')
    run(s, 'docker run -d -p 3000:3000 my-app')
    expect(text(run(s, 'curl localhost:3000'))).toContain('Hello from Docker')
    expect(done(s)).toEqual(expect.arrayContaining(['build', 'runApp', 'cache']))
  })

  it('rebuilds npm install when package.json changes', () => {
    const s = initialDockerState()
    run(s, 'docker build -t my-app .')
    run(s, 'edit package.json')
    expect(text(run(s, 'docker build -t my-app .'))).not.toContain('CACHED [4/8]')
  })

  it('stops postgres without a password and keeps it running with one and a volume', () => {
    const s = initialDockerState()
    expect(text(run(s, 'docker run -d postgres:17'))).toContain('note:postgresPassword')
    run(s, 'docker run -d --name db -e POSTGRES_PASSWORD=secret -v pgdata:/var/lib/postgresql/data postgres:17')
    expect(s.volumes).toContain('pgdata')
    expect(done(s)).toContain('database')
  })

  it('starts the compose project and serves the web app on port 3000', () => {
    const s = initialDockerState()
    const up = text(run(s, 'docker compose up -d'))
    expect(up).toContain('Container my-app-db-1')
    expect(text(run(s, 'curl localhost:3000'))).toContain('production')
    expect(done(s)).toContain('compose')
    run(s, 'docker compose down')
    expect(s.containers.filter((c) => c.name.startsWith('my-app-'))).toHaveLength(0)
  })

  it('explains unknown commands instead of failing silently', () => {
    const s = initialDockerState()
    expect(text(run(s, 'kubectl get pods'))).toContain('note:notDocker')
    expect(text(run(s, 'docker swarm init'))).toContain('note:unknown')
    expect(runDocker(s, 'clear')).toBe('clear')
  })
})
