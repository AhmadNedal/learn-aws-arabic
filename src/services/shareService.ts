/**
 * مشاركة التصميم برابط: التصميم كله يُضغط ويوضع داخل الرابط نفسه (بعد علامة #)،
 * فلا يُرسل إلى أي خادم ولا يُحفظ في أي مكان. من يفتح الرابط يرى نسخة للقراءة فقط.
 */
import { z } from 'zod'
import type { ArchitectureGraph, ArchNode, ConfigValue, ZoneKind } from '@/types'
import { defaultConfig, serviceById } from '@/data/awsServices'
import { createEdge, createNoteNode, createServiceNode, createZoneNode, nodeSize } from '@/utils/graph'

const ZONE_KINDS = ['region', 'vpc', 'az', 'public-subnet', 'private-subnet', 'asg', 'security-group', 'datacenter'] as const

/* الصيغة المختصرة داخل الرابط */
const Scalar = z.union([z.string().max(200), z.number(), z.boolean()])
const Packed = z.object({
  v: z.literal(1),
  n: z.string().max(120),
  s: z.array(z.tuple([z.string().max(64), z.string().max(40), z.number(), z.number(), z.string().max(80), z.record(z.string().max(40), Scalar)])).max(300),
  z: z.array(z.tuple([z.string().max(64), z.enum(ZONE_KINDS), z.string().max(80), z.number(), z.number(), z.number(), z.number()])).max(100),
  t: z.array(z.tuple([z.string().max(64), z.string().max(1000), z.number(), z.number()])).max(100),
  e: z.array(z.tuple([z.string().max(64), z.string().max(64), z.string().max(80)])).max(600),
})
type PackedT = z.infer<typeof Packed>

const round = (n: number) => Math.round(n)

function pack(name: string, g: ArchitectureGraph): PackedT {
  const ids = new Map<string, string>()
  const short = (id: string) => {
    if (!ids.has(id)) ids.set(id, ids.size.toString(36))
    return ids.get(id)!
  }
  const s: PackedT['s'] = []
  const zz: PackedT['z'] = []
  const t: PackedT['t'] = []
  for (const n of g.nodes) {
    if (n.type === 'service') {
      const defs = defaultConfig(n.data.serviceId)
      const diff: Record<string, ConfigValue> = {}
      for (const [k, v] of Object.entries(n.data.config ?? {})) if (defs[k] !== v) diff[k] = v
      s.push([short(n.id), n.data.serviceId, round(n.position.x), round(n.position.y), n.data.label ?? '', diff])
    } else if (n.type === 'zone') {
      const { w, h } = nodeSize(n)
      zz.push([short(n.id), n.data.kind, n.data.label, round(n.position.x), round(n.position.y), round(w), round(h)])
    } else if (n.type === 'note') {
      t.push([short(n.id), n.data.text, round(n.position.x), round(n.position.y)])
    }
  }
  const e: PackedT['e'] = g.edges.filter((x) => ids.has(x.source) && ids.has(x.target)).map((x) => [short(x.source), short(x.target), x.data?.label ?? ''])
  return { v: 1, n: name, s, z: zz, t, e }
}

function unpack(p: PackedT): { name: string; graph: ArchitectureGraph } {
  const nodes: ArchNode[] = []
  const map = new Map<string, string>()
  for (const [id, kind, label, x, y, w, h] of p.z) {
    const z = createZoneNode(kind as ZoneKind, { x, y }, { w: Math.max(180, w), h: Math.max(120, h) }, label)
    map.set(id, z.id)
    nodes.push(z)
  }
  for (const [id, sid, x, y, label, cfg] of p.s) {
    const svc = serviceById[sid]
    if (!svc) continue
    // نقبل فقط الإعدادات المعروفة للخدمة وبنفس النوع
    const clean: Record<string, ConfigValue> = {}
    for (const f of svc.configs) {
      const v = cfg[f.key]
      if (v === undefined) continue
      if (f.type === 'toggle' && typeof v === 'boolean') clean[f.key] = v
      if (f.type === 'number' && typeof v === 'number' && Number.isFinite(v)) clean[f.key] = Math.min(f.max ?? v, Math.max(f.min ?? v, v))
      if (f.type === 'select' && typeof v === 'string' && f.options.some((o) => o.value === v)) clean[f.key] = v
    }
    const n = createServiceNode(sid, { x, y }, { label: label || undefined, config: clean })
    map.set(id, n.id)
    nodes.push(n)
  }
  for (const [id, text, x, y] of p.t) {
    const n = createNoteNode({ x, y }, text)
    map.set(id, n.id)
    nodes.push(n)
  }
  const edges = p.e.filter(([a, b]) => map.has(a) && map.has(b) && a !== b).map(([a, b, l]) => createEdge(map.get(a)!, map.get(b)!, l))
  return { name: p.n, graph: { nodes, edges } }
}

/* ---------------------------------------------------------- الضغط والترميز */

function toB64Url(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromB64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const res = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream))
  return new Uint8Array(await res.arrayBuffer())
}

const canCompress = () => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined'

export async function encodeDesign(name: string, graph: ArchitectureGraph): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(pack(name, graph)))
  if (canCompress()) return 'z' + toB64Url(await pipe(json, new CompressionStream('deflate-raw')))
  return 'j' + toB64Url(json)
}

export async function decodeDesign(token: string): Promise<{ name: string; graph: ArchitectureGraph }> {
  if (token.length > 200_000) throw new Error('too-large')
  const kind = token[0]
  let bytes = fromB64Url(token.slice(1))
  if (kind === 'z') {
    if (!canCompress()) throw new Error('unsupported')
    bytes = await pipe(bytes, new DecompressionStream('deflate-raw'))
  } else if (kind !== 'j') {
    throw new Error('bad-format')
  }
  if (bytes.length > 1_000_000) throw new Error('too-large')
  const data = Packed.parse(JSON.parse(new TextDecoder().decode(bytes)))
  return unpack(data)
}

export function shareUrl(token: string): string {
  return `${window.location.origin}/share#d=${token}`
}

export function tokenFromHash(hash: string): string | null {
  const m = /[#&]d=([A-Za-z0-9_-]+)/.exec(hash)
  return m ? m[1] : null
}
