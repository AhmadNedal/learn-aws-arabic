import { describe, expect, it } from 'vitest'
import { serviceById } from '../src/data/awsServices.ts'
import { templateById, templates } from '../src/data/templates.ts'
import { analyzeWithRules } from '../src/services/architectureValidator.ts'
import { templateToGraph } from '../src/utils/graph.ts'

describe('Architecture templates', () => {
  it('have unique ids and the required content', () => {
    const ids = templates.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const t of templates) {
      expect(templateById[t.id], t.id).toBe(t)
      expect(t.name.trim(), t.id).not.toBe('')
      expect(t.description.trim(), t.id).not.toBe('')
      expect(t.goals.length, t.id).toBeGreaterThan(0)
      expect(t.tags.length, t.id).toBeGreaterThan(0)
    }
  })

  it('use real services with valid config keys and values', () => {
    for (const t of templates) {
      const nodeIds = t.nodes.map((n) => n.id)
      expect(new Set(nodeIds).size, `${t.id} duplicate node ids`).toBe(nodeIds.length)
      for (const n of t.nodes) {
        const svc = serviceById[n.serviceId]
        expect(svc, `${t.id}/${n.serviceId}`).toBeDefined()
        for (const [key, value] of Object.entries(n.config ?? {})) {
          const field = svc.configs.find((f) => f.key === key)
          expect(field, `${t.id}/${n.id}.${key}`).toBeDefined()
          if (field?.type === 'select')
            expect(
              field.options.map((o) => o.value),
              `${t.id}/${n.id}.${key}`,
            ).toContain(value)
          if (field?.type === 'toggle') expect(typeof value, `${t.id}/${n.id}.${key}`).toBe('boolean')
          if (field?.type === 'number') {
            expect(typeof value, `${t.id}/${n.id}.${key}`).toBe('number')
            if (field.min !== undefined) expect(value as number, `${t.id}/${n.id}.${key}`).toBeGreaterThanOrEqual(field.min)
            if (field.max !== undefined) expect(value as number, `${t.id}/${n.id}.${key}`).toBeLessThanOrEqual(field.max)
          }
        }
      }
    }
  })

  it('connect every edge to existing nodes and leave no service unconnected', () => {
    for (const t of templates) {
      const ids = new Set(t.nodes.map((n) => n.id))
      const linked = new Set<string>()
      for (const e of t.edges) {
        expect(ids.has(e.source) && ids.has(e.target), `${t.id} ${e.source}->${e.target}`).toBe(true)
        linked.add(e.source).add(e.target)
      }
      for (const n of t.nodes) expect(linked.has(n.id), `${t.id}/${n.id} is not connected`).toBe(true)
    }
  })

  it('keep advanced templates free of critical and high findings, since learners copy them', () => {
    for (const t of templates.filter((x) => x.difficulty === 'advanced')) {
      const { issues } = analyzeWithRules(templateToGraph(t), t.difficulty, t.tags)
      const serious = issues.filter((i) => i.severity === 'critical' || i.severity === 'high').map((i) => i.title)
      expect(serious, t.id).toEqual([])
    }
  })
})
