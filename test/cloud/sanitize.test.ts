import { describe, expect, it } from 'vitest'
import { clean } from '../../worker/cloud/collectors/common.ts'
import { Commented, toYaml } from '../../src/services/iac/yaml.ts'

describe('untrusted AWS strings', () => {
  it('drops line and paragraph separators from names and tags', () => {
    expect(clean('web\u2028  Evil: {Type: AWS::IAM::User} #')).toBe('web  Evil: {Type: AWS::IAM::User} #')
    expect(clean('a\u2029b\u0085c\nd')).toBe('abcd')
  })

  it('keeps an exported YAML comment on one line', () => {
    const out = toYaml({ Resources: { Web: new Commented('web\u2028  Evil: {Type: AWS::IAM::User} #', { Type: 'AWS::EC2::Instance' }) } })
    const lines = out.split(/\r\n|\r|\n|\u0085|\u2028|\u2029/)
    expect(lines.some((l) => /^\s*Evil:/.test(l))).toBe(false)
    expect(lines.filter((l) => l.includes('Evil'))).toHaveLength(1)
  })
})
