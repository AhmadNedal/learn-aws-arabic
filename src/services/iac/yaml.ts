/** كاتب YAML صغير يدعم وسوم CloudFormation المختصرة (!Ref و !GetAtt و !Sub ...) */

export class Tag {
  tag: string
  value: unknown
  constructor(tag: string, value: unknown) {
    this.tag = tag
    this.value = value
  }
}

export class Commented {
  comment: string
  value: unknown
  constructor(comment: string, value: unknown) {
    // A comment ends at the line; any line terminator inside it would start a new YAML line.
    this.comment = comment.replace(/[\r\n\u0085\u2028\u2029]+/g, ' ')
    this.value = value
  }
}

export class Block {
  text: string
  constructor(text: string) {
    this.text = text
  }
}

export const Ref = (name: string) => new Tag('!Ref', name)
export const GetAtt = (res: string, attr: string) => new Tag('!GetAtt', `${res}.${attr}`)
export const Sub = (s: string) => new Tag('!Sub', s)
export const Select = (i: number, list: unknown) => new Tag('!Select', [i, list])
export const GetAZs = () => new Tag('!GetAZs', '')
export const Join = (sep: string, list: unknown[]) => new Tag('!Join', [sep, list])

const SAFE = /^[A-Za-z_/][A-Za-z0-9_./:@-]*$/
const RESERVED = /^(true|false|yes|no|on|off|null|~|y|n)$/i

function scalar(v: unknown): string {
  if (v === null || v === undefined) return "''"
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  const s = String(v)
  if (s === '') return "''"
  if (SAFE.test(s) && !RESERVED.test(s)) return s
  return JSON.stringify(s)
}

const isCollection = (v: unknown) => (Array.isArray(v) && v.length > 0) || (v !== null && typeof v === 'object' && !(v instanceof Tag) && !(v instanceof Block) && !(v instanceof Commented) && Object.keys(v as object).length > 0)

/** يكتب القيمة بعد "key:" أو "-" */
function inline(v: unknown, indent: number): string {
  if (v instanceof Tag) {
    if (isCollection(v.value)) return ` ${v.tag}\n${body(v.value, indent + 2)}`
    return ` ${v.tag} ${scalar(v.value)}`
  }
  if (v instanceof Block) {
    const pad = ' '.repeat(indent + 2)
    return ` |\n${v.text.replace(/\n$/, '').split('\n').map((l) => pad + l).join('\n')}`
  }
  if (Array.isArray(v) && v.length === 0) return ' []'
  if (v !== null && typeof v === 'object' && Object.keys(v).length === 0) return ' {}'
  if (isCollection(v)) return `\n${body(v, indent + 2)}`
  return ` ${scalar(v)}`
}

function body(v: unknown, indent: number): string {
  const pad = ' '.repeat(indent)
  if (Array.isArray(v)) {
    return v
      .map((item) => {
        if (item !== null && typeof item === 'object' && !Array.isArray(item) && !(item instanceof Tag) && !(item instanceof Block)) {
          // عنصر قائمة من نوع كائن: المفتاح الأول على نفس سطر "-"
          const text = body(item, indent + 2)
          return `${pad}- ${text.slice(indent + 2)}`
        }
        return `${pad}-${inline(item, indent)}`
      })
      .join('\n')
  }
  const lines: string[] = []
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (raw === undefined) continue
    let val: unknown = raw
    if (val instanceof Commented) {
      lines.push(`${pad}# ${val.comment}`)
      val = val.value
    }
    lines.push(`${pad}${scalar(k)}:${inline(val, indent)}`)
  }
  return lines.join('\n')
}

export function toYaml(doc: Record<string, unknown>): string {
  return body(doc, 0) + '\n'
}
