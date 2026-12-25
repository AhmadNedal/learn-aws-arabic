import { describe, expect, it } from 'vitest'
import { serviceById } from '../../src/data/awsServices.ts'
import { cloudExamples, cloudExampleTemplates } from '../../src/data/cloudExamples.ts'
import { templateById, templates } from '../../src/data/templates.ts'
import { ruleById } from '../../src/cloud/rules/index.ts'
import { ar } from '../../src/localization/ar.ts'

describe('Cloud Intelligence before/after examples', () => {
  it('reference real scan rules, with one explained fix per rule', () => {
    const rules = ar.cloud.rules as Record<string, { title: string }>
    for (const x of cloudExamples) {
      const text = ar.cloud.examples.items[x.id]
      expect(text.fixes).toHaveLength(x.rules.length)
      for (const id of x.rules) {
        expect(ruleById(id), id).toBeDefined()
        expect(rules[id]?.title, id).toBeTruthy()
      }
    }
  })

  it('open as valid builder templates without being listed on the templates page', () => {
    const listed = new Set(templates.map((t) => t.id))
    for (const x of cloudExamples) for (const id of [x.weak, x.improved]) expect(templateById[id], id).toBeDefined()
    for (const t of cloudExampleTemplates) {
      expect(listed.has(t.id)).toBe(false)
      const ids = new Set(t.nodes.map((n) => n.id))
      for (const n of t.nodes) {
        const svc = serviceById[n.serviceId]
        expect(svc, `${t.id}/${n.serviceId}`).toBeDefined()
        const keys = new Set(svc.configs.map((f) => f.key))
        for (const k of Object.keys(n.config ?? {})) expect(keys.has(k), `${t.id}/${n.id}.${k}`).toBe(true)
      }
      for (const e of t.edges) expect(ids.has(e.source) && ids.has(e.target), `${t.id} ${e.source}->${e.target}`).toBe(true)
    }
  })
})
