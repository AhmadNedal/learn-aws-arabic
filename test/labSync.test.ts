import { describe, expect, it } from 'vitest'
import { createTestD1 } from './helpers/d1.ts'
import { applySchema } from '../worker/db.ts'
import { handleSync } from '../worker/sync.ts'
import { USER_A, USER_B } from './helpers/env.ts'
import { compactSession, mergeLabSessions, MAX_LINES, type LabSession } from '../src/store/labStore.ts'
import { LAB_GROUPS, LAB_MISSIONS } from '../src/data/labs.ts'
import { learningPaths } from '../src/data/learningPaths.ts'
import { DOCKER_MISSIONS } from '../src/services/dockerSim.ts'
import { K8S_MISSIONS } from '../src/services/k8sSim.ts'

const req = (method: string, body?: unknown) => new Request('https://aws.example.test/api/sync', { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })

describe('lab progress sync', () => {
  it('stores lab sessions per account and keeps accounts apart', async () => {
    const db = createTestD1()
    await applySchema(db)
    const data = { sessions: { docker: { state: { events: ['ecr-push'] }, lines: [{ kind: 'in', text: 'docker ps' }], at: 5 } } }
    const put = await handleSync('/api/sync/labs', req('PUT', { data, base: null }), db, USER_A)
    expect(put.status).toBe(200)
    const mine = (await (await handleSync('/api/sync', req('GET'), db, USER_A)).json()) as { docs: Record<string, { data: unknown }> }
    expect(mine.docs.labs.data).toEqual(data)
    const other = (await (await handleSync('/api/sync', req('GET'), db, USER_B)).json()) as { docs: Record<string, unknown> }
    expect(other.docs.labs).toBeUndefined()
  })

  it('rejects unknown sync kinds', async () => {
    const db = createTestD1()
    await applySchema(db)
    const res = await handleSync('/api/sync/secrets', req('PUT', { data: {}, base: null }), db, USER_A)
    expect(res.status).toBe(404)
  })

  it('keeps the session changed last on each lab, and lets a reset win too', () => {
    const a: Record<string, LabSession> = { docker: { state: { v: 'a' }, lines: [], at: 10 }, k8s: { state: { v: 'a' }, lines: [], at: 30 } }
    const b: Record<string, LabSession> = { docker: { state: null, lines: [], at: 20 }, k8s: { state: { v: 'b' }, lines: [], at: 25 } }
    const m = mergeLabSessions(a, b)
    expect(m.docker?.state).toBeNull()
    expect(m.k8s?.state).toEqual({ v: 'a' })
  })

  it('caps what a synced session can grow to', () => {
    const lines = Array.from({ length: 500 }, (_, i) => ({ kind: 'out' as const, text: String(i) }))
    const s = compactSession({ events: Array.from({ length: 2000 }, (_, i) => `e${i}`) }, lines, 1)
    expect(s.lines).toHaveLength(MAX_LINES)
    expect((s.state as { events: string[] }).events.at(-1)).toBe('e1999')
    expect((s.state as { events: string[] }).events.length).toBeLessThanOrEqual(800)
  })

  it('lists the same missions and groups as the simulators', () => {
    expect(LAB_MISSIONS.docker).toEqual(DOCKER_MISSIONS.map((m) => m.id))
    expect(LAB_MISSIONS.k8s).toEqual(K8S_MISSIONS.map((m) => m.id))
    for (const m of DOCKER_MISSIONS) expect(LAB_GROUPS.docker[m.group] as readonly string[]).toContain(m.id)
    for (const m of K8S_MISSIONS) expect(LAB_GROUPS.k8s[m.group] as readonly string[]).toContain(m.id)
  })

  it('every lab lesson in the paths opens an existing mission group', () => {
    const lessons = learningPaths.flatMap((p) => p.modules.flatMap((m) => m.lessons)).filter((l) => l.lab)
    expect(lessons.length).toBeGreaterThan(0)
    for (const l of lessons) {
      const lab = l.lab!.route === '/docker-lab' ? 'docker' : 'k8s'
      expect(Object.keys(LAB_GROUPS[lab]), l.id).toContain(l.lab!.group)
    }
  })
})
