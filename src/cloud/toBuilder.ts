/**
 * Converts a discovered CloudGraph into the builder's ArchitectureGraph with nested zones:
 * global services on top, then each region with its regional services and VPCs, AZ columns and subnet boxes.
 */
import type { ArchEdge, ArchNode, ArchitectureGraph, ZoneKind } from '@/types'
import { createEdge, createServiceNode, createZoneNode, NODE_H, NODE_W } from '@/utils/graph'
import type { CloudGraph, GraphNode } from './architecture'

const GAP = 36
const PAD = 40
const HEADER = 30
const COLS = 2

interface Box {
  w: number
  h: number
}

const gridBox = (count: number, cols = COLS): Box => {
  if (!count) return { w: 0, h: 0 }
  const c = Math.min(cols, count)
  const r = Math.ceil(count / c)
  return { w: c * NODE_W + (c - 1) * GAP, h: r * NODE_H + (r - 1) * GAP }
}

export interface BuilderLabels {
  zone: (kind: ZoneKind, label: string) => string
  edge: (kind: string, inferred: boolean) => string
}

export function cloudGraphToBuilder(g: CloudGraph, labels: BuilderLabels): { graph: ArchitectureGraph; idMap: Map<string, string> } {
  const nodes: ArchNode[] = []
  const idMap = new Map<string, string>()
  let seq = 0
  const place = (list: GraphNode[], x: number, y: number, cols = COLS) => {
    list.forEach((n, i) => {
      const id = `c${seq++}`
      idMap.set(n.id, id)
      nodes.push(createServiceNode(n.serviceId, { x: x + (i % cols) * (NODE_W + GAP), y: y + Math.floor(i / cols) * (NODE_H + GAP) }, { id, label: n.memberCount ? `${n.label} (${n.memberCount})` : n.label }))
    })
  }
  const zone = (kind: ZoneKind, x: number, y: number, box: Box, label: string) => nodes.push(createZoneNode(kind, { x, y }, { w: box.w, h: box.h }, labels.zone(kind, label)))

  let y = 0
  const globals = g.nodes.filter((n) => n.region === 'global')
  if (globals.length) {
    place(globals, 0, 0, 6)
    y += gridBox(globals.length, 6).h + GAP * 2
  }

  const regionZones = g.zones.filter((z) => z.kind === 'region')
  for (const rz of regionZones) {
    const region = rz.label
    const regional = g.nodes.filter((n) => n.region === region && !n.vpcId)
    const vpcZones = g.zones.filter((z) => z.kind === 'vpc' && z.parent === rz.id)
    const regionX = 0
    const regionY = y
    let cursorY = regionY + PAD + HEADER
    let maxW = 0
    if (regional.length) {
      place(regional, regionX + PAD, cursorY, 6)
      const b = gridBox(regional.length, 6)
      cursorY += b.h + GAP
      maxW = Math.max(maxW, b.w)
    }
    for (const vz of vpcZones) {
      const vpcId = vz.id.slice(4)
      const vpcX = regionX + PAD
      const vpcY = cursorY
      const vpcLevel = g.nodes.filter((n) => n.vpcId === vpcId && !n.subnetId)
      let innerY = vpcY + PAD + HEADER
      let vpcW = 0
      if (vpcLevel.length) {
        place(vpcLevel, vpcX + PAD, innerY, 4)
        const b = gridBox(vpcLevel.length, 4)
        innerY += b.h + GAP
        vpcW = Math.max(vpcW, b.w)
      }
      const azZones = g.zones.filter((z) => z.kind === 'az' && z.parent === vz.id).sort((a, b) => a.label.localeCompare(b.label))
      let azX = vpcX + PAD
      let azMaxH = 0
      for (const az of azZones) {
        const subnetZones = g.zones
          .filter((z) => (z.kind === 'public-subnet' || z.kind === 'private-subnet') && z.parent === az.id)
          .sort((a, b) => (a.kind === b.kind ? a.label.localeCompare(b.label) : a.kind === 'public-subnet' ? -1 : 1))
        let sy = innerY + PAD + HEADER
        let azW = NODE_W + PAD * 2
        for (const sz of subnetZones) {
          const members = g.nodes.filter((n) => n.subnetId === sz.id.slice(7))
          const b = gridBox(Math.max(1, members.length))
          const box = { w: b.w + PAD * 2, h: b.h + PAD * 2 + HEADER }
          zone(sz.kind, azX + PAD, sy, box, sz.label)
          place(members, azX + PAD * 2, sy + PAD + HEADER)
          sy += box.h + GAP
          azW = Math.max(azW, box.w + PAD * 2)
        }
        const azBox = { w: azW, h: sy - innerY + PAD - GAP }
        zone('az', azX, innerY, azBox, az.label)
        azX += azW + GAP
        azMaxH = Math.max(azMaxH, azBox.h)
      }
      vpcW = Math.max(vpcW + PAD * 2, azX - vpcX - GAP + PAD)
      const vpcBox = { w: Math.max(vpcW, NODE_W + PAD * 2), h: innerY - vpcY + azMaxH + PAD }
      zone('vpc', vpcX, vpcY, vpcBox, vz.label)
      cursorY += vpcBox.h + GAP
      maxW = Math.max(maxW, vpcBox.w)
    }
    const regionBox = { w: Math.max(maxW + PAD * 2, NODE_W + PAD * 2), h: cursorY - regionY + PAD - GAP }
    zone('region', regionX, regionY, regionBox, region)
    y += regionBox.h + GAP * 2
  }

  const edges: ArchEdge[] = []
  for (const e of g.edges) {
    const s = idMap.get(e.from)
    const t = idMap.get(e.to)
    if (!s || !t) continue
    const edge = createEdge(s, t, labels.edge(e.kind, e.confidence === 'inferred'))
    // Inferred relationships are drawn dashed so they are never mistaken for confirmed wiring.
    edges.push(e.confidence === 'inferred' ? { ...edge, style: { strokeDasharray: '6 5' } } : edge)
  }
  // Zones first so they render behind services.
  nodes.sort((a, b) => (a.type === 'zone' ? 0 : 1) - (b.type === 'zone' ? 0 : 1))
  return { graph: { nodes, edges }, idMap }
}
