import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Connection, EdgeChangeset, NodeChangeset } from '@xyflow/react'
import type { ArchEdge, ArchNode, ArchitectureGraph, ArchVersion, ConfigValue, NoteNodeData, SavedArchitecture, ServiceNodeData, ZoneKind, ZoneNodeData } from '@/types'
import { persistStorage, STORAGE_KEYS } from '@/services/storageService'
import { autoLayout, cleanGraph, cloneGraph, createEdge, createNoteNode, createServiceNode, createZoneNode, findFreeSpot, NODE_H, NODE_W, nodeDisplayName } from '@/utils/graph'
import { getRelation } from '@/data/relations'
import { uid } from '@/utils/id'
import { t } from '@/localization'
import { useLearningStore } from './learningStore'

type Snapshot = ArchitectureGraph

const HISTORY_LIMIT = 80

interface ArchitectureState {
  currentId: string | null
  name: string
  nodes: ArchNode[]
  edges: ArchEdge[]
  dirty: boolean
  templateId: string | null
  challengeId: string | null
  saved: Record<string, SavedArchitecture>
  /** تصاميم محذوفة مع وقت الحذف، حتى لا تعود من جهاز آخر أثناء المزامنة */
  deleted: Record<string, number>
  lastOpenedAt: number

  past: Snapshot[]
  future: Snapshot[]
  lastSnapshotKey: string | null
  lastSnapshotAt: number

  /* أحداث React Flow */
  onNodesChange: (changes: NodeChangeset<ArchNode>) => void
  onEdgesChange: (changes: EdgeChangeset<ArchEdge>) => void
  onConnect: (c: Connection) => void
  /** يضيف خدمة جديدة بجانب عقدة موجودة ويربطهما مع وصف العلاقة */
  addConnectedService: (anchorId: string, serviceId: string, direction: 'out' | 'in') => string | null
  reverseEdge: (id: string) => void
  /** وصف العلاقة التلقائي بين عقدتين */
  relationLabel: (source: string, target: string) => string

  /* التاريخ */
  takeSnapshot: (key?: string) => void
  undo: () => void
  redo: () => void

  /* تعديل التصميم */
  addService: (serviceId: string, position?: { x: number; y: number }) => string
  addNote: (position: { x: number; y: number }) => void
  addZone: (kind: ZoneKind, position: { x: number; y: number }) => void
  updateServiceData: (id: string, patch: Partial<ServiceNodeData>) => void
  updateServiceConfig: (id: string, key: string, value: ConfigValue) => void
  updateNoteText: (id: string, text: string) => void
  updateZoneLabel: (id: string, label: string) => void
  updateEdgeLabel: (id: string, label: string) => void
  deleteElements: (nodeIds: string[], edgeIds: string[]) => void
  deleteSelected: () => number
  duplicateSelected: () => number
  selectOnly: (nodeId: string | null) => void
  clearCanvas: () => void
  arrange: () => void
  replaceGraph: (g: ArchitectureGraph, snapshot?: boolean) => void

  /* إدارة التصاميم */
  setName: (name: string) => void
  loadGraph: (g: ArchitectureGraph, meta: { name: string; templateId?: string | null; challengeId?: string | null }) => void
  newArchitecture: () => void
  save: () => SavedArchitecture
  openSaved: (id: string) => boolean
  renameSaved: (id: string, name: string) => void
  duplicateSaved: (id: string) => string | null
  deleteSaved: (id: string) => void
  /** يحفظ التصميم ثم يأخذ نسخة منه */
  saveVersion: (name?: string, auto?: boolean) => ArchVersion | null
  restoreVersion: (versionId: string) => boolean
  renameVersion: (versionId: string, name: string) => void
  deleteVersion: (versionId: string) => void
}

const snapshotOf = (s: { nodes: ArchNode[]; edges: ArchEdge[] }): Snapshot => cloneGraph(cleanGraph({ nodes: s.nodes, edges: s.edges }))

/** الحد الأقصى للنسخ لكل تصميم: نحذف أقدم النسخ التلقائية أولاً ثم الأقدم */
export const MAX_VERSIONS = 15
export function trimVersions(list: ArchVersion[]): ArchVersion[] {
  const sorted = [...list].sort((a, b) => a.at - b.at)
  while (sorted.length > MAX_VERSIONS) {
    const i = sorted.findIndex((x) => x.auto)
    sorted.splice(i === -1 ? 0 : i, 1)
  }
  return sorted
}

export const useArchitectureStore = create<ArchitectureState>()(
  persist(
    (set, get) => ({
      currentId: null,
      name: t.builder.untitled,
      nodes: [],
      edges: [],
      dirty: false,
      templateId: null,
      challengeId: null,
      saved: {},
      deleted: {},
      lastOpenedAt: 0,
      past: [],
      future: [],
      lastSnapshotKey: null,
      lastSnapshotAt: 0,

      onNodesChange: (changes) => {
        const removes = changes.getByType('remove')
        if (removes.length > 0) get().takeSnapshot()
        const meaningful = changes.toArray().some((c) => c.type === 'position' || c.type === 'remove' || c.type === 'add' || (c.type === 'dimensions' && c.resizing))
        set({ nodes: changes.applyTo(get().nodes), ...(meaningful ? { dirty: true } : {}) })
      },

      onEdgesChange: (changes) => {
        const removes = changes.getByType('remove')
        if (removes.length > 0) get().takeSnapshot()
        set({ edges: changes.applyTo(get().edges), ...(removes.length ? { dirty: true } : {}) })
      },

      onConnect: (c) => {
        if (!c.source || !c.target || c.source === c.target) return
        if (get().edges.some((e) => (e.source === c.source && e.target === c.target) || (e.source === c.target && e.target === c.source))) return
        get().takeSnapshot()
        const edge = createEdge(c.source, c.target, get().relationLabel(c.source, c.target))
        set({ edges: [...get().edges, { ...edge, sourceHandle: c.sourceHandle, targetHandle: c.targetHandle }], dirty: true })
      },

      relationLabel: (source, target) => {
        const a = get().nodes.find((n) => n.id === source)
        const b = get().nodes.find((n) => n.id === target)
        if (a?.type !== 'service' || b?.type !== 'service') return ''
        const r = getRelation(a.data.serviceId, b.data.serviceId, nodeDisplayName(a), nodeDisplayName(b))
        return r.known ? r.label : ''
      },

      addConnectedService: (anchorId, serviceId, direction) => {
        const anchor = get().nodes.find((n) => n.id === anchorId)
        if (!anchor) return null
        get().takeSnapshot()
        // في اتجاه RTL: ما يأتي بعد الخدمة يوضع على يسارها، وما يسبقها على يمينها
        const dx = direction === 'out' ? -(NODE_W + 80) : NODE_W + 80
        const others = get().nodes
        let pos = { x: anchor.position.x + dx, y: anchor.position.y }
        const taken = (p: { x: number; y: number }) =>
          others.some((n) => n.type !== 'zone' && Math.abs(n.position.x - p.x) < NODE_W + 20 && Math.abs(n.position.y - p.y) < NODE_H + 30)
        for (const dy of [0, 130, -130, 260, -260]) {
          const p = { x: anchor.position.x + dx, y: anchor.position.y + dy }
          if (!taken(p)) {
            pos = p
            break
          }
          pos = findFreeSpot(others, anchor)
        }
        const node = createServiceNode(serviceId, pos)
        node.selected = true
        const nodes = [...others.map((n) => (n.selected ? { ...n, selected: false } : n)), node]
        set({ nodes })
        const [src, tgt] = direction === 'out' ? [anchorId, node.id] : [node.id, anchorId]
        const edge = createEdge(src, tgt, get().relationLabel(src, tgt))
        set({ edges: [...get().edges.map((e) => (e.selected ? { ...e, selected: false } : e)), edge], dirty: true })
        return node.id
      },

      reverseEdge: (id) => {
        const e = get().edges.find((x) => x.id === id)
        if (!e) return
        get().takeSnapshot()
        const label = get().relationLabel(e.target, e.source)
        set({ edges: get().edges.map((x) => (x.id === id ? { ...x, source: e.target, target: e.source, sourceHandle: null, targetHandle: null, data: { ...x.data, label: label || x.data?.label } } : x)), dirty: true })
      },

      takeSnapshot: (key) => {
        const now = Date.now()
        // تجميع التعديلات المتتالية على الحقل نفسه (مثل الكتابة) في خطوة تراجع واحدة
        if (key && key === get().lastSnapshotKey && now - get().lastSnapshotAt < 1200) {
          set({ lastSnapshotAt: now })
          return
        }
        set({
          past: [...get().past, snapshotOf(get())].slice(-HISTORY_LIMIT),
          future: [],
          lastSnapshotKey: key ?? null,
          lastSnapshotAt: now,
        })
      },

      undo: () => {
        const past = get().past
        if (past.length === 0) return
        const prev = past[past.length - 1]
        set({ past: past.slice(0, -1), future: [snapshotOf(get()), ...get().future].slice(0, HISTORY_LIMIT), nodes: prev.nodes, edges: prev.edges, dirty: true, lastSnapshotKey: null })
      },

      redo: () => {
        const future = get().future
        if (future.length === 0) return
        const next = future[0]
        set({ future: future.slice(1), past: [...get().past, snapshotOf(get())].slice(-HISTORY_LIMIT), nodes: next.nodes, edges: next.edges, dirty: true, lastSnapshotKey: null })
      },

      addService: (serviceId, position) => {
        get().takeSnapshot()
        const pos = position ?? { x: 200 + Math.random() * 120, y: 120 + Math.random() * 120 }
        let at = { x: pos.x - NODE_W / 2, y: pos.y - NODE_H / 2 }
        // لا نضع الخدمة فوق خدمة أخرى: نبحث عن أقرب مكان فارغ
        const busy = (p: { x: number; y: number }) =>
          get().nodes.some((n) => n.type !== 'zone' && Math.abs(n.position.x - p.x) < NODE_W + 16 && Math.abs(n.position.y - p.y) < NODE_H + 24)
        if (busy(at)) {
          const steps = [[0, 120], [0, -120], [0, 240], [0, -240], [-260, 0], [260, 0], [-260, 120], [260, 120], [0, 360], [0, -360]]
          const free = steps.map(([dx, dy]) => ({ x: at.x + dx, y: at.y + dy })).find((p) => !busy(p))
          if (free) at = free
        }
        const node = createServiceNode(serviceId, at)
        node.selected = true
        set({
          nodes: [...get().nodes.map((n) => (n.selected ? { ...n, selected: false } : n)), node],
          edges: get().edges.map((e) => (e.selected ? { ...e, selected: false } : e)),
          dirty: true,
        })
        return node.id
      },

      addNote: (position) => {
        get().takeSnapshot()
        set({ nodes: [...get().nodes, createNoteNode({ x: position.x - 100, y: position.y - 40 })], dirty: true })
      },

      addZone: (kind, position) => {
        get().takeSnapshot()
        const zone = createZoneNode(kind, { x: position.x - 230, y: position.y - 130 })
        // الحاويات تُرسم خلف الخدمات
        set({ nodes: [zone, ...get().nodes], dirty: true })
      },

      updateServiceData: (id, patch) => {
        get().takeSnapshot(`data:${id}:${Object.keys(patch).join(',')}`)
        set({ nodes: get().nodes.map((n) => (n.id === id && n.type === 'service' ? { ...n, data: { ...n.data, ...patch } } : n)), dirty: true })
      },

      updateServiceConfig: (id, key, value) => {
        get().takeSnapshot(`config:${id}:${key}`)
        set({
          nodes: get().nodes.map((n) => (n.id === id && n.type === 'service' ? { ...n, data: { ...n.data, config: { ...n.data.config, [key]: value } } } : n)),
          dirty: true,
        })
      },

      updateNoteText: (id, text) => {
        get().takeSnapshot(`note:${id}`)
        set({ nodes: get().nodes.map((n) => (n.id === id && n.type === 'note' ? { ...n, data: { ...(n.data as NoteNodeData), text } } : n)), dirty: true })
      },

      updateZoneLabel: (id, label) => {
        get().takeSnapshot(`zone:${id}`)
        set({ nodes: get().nodes.map((n) => (n.id === id && n.type === 'zone' ? { ...n, data: { ...(n.data as ZoneNodeData), label } } : n)), dirty: true })
      },

      updateEdgeLabel: (id, label) => {
        get().takeSnapshot(`edge:${id}`)
        set({ edges: get().edges.map((e) => (e.id === id ? { ...e, data: { ...e.data, label } } : e)), dirty: true })
      },

      deleteElements: (nodeIds, edgeIds) => {
        if (nodeIds.length === 0 && edgeIds.length === 0) return
        get().takeSnapshot()
        const nodeSet = new Set(nodeIds)
        const edgeSet = new Set(edgeIds)
        set({
          nodes: get().nodes.filter((n) => !nodeSet.has(n.id)),
          edges: get().edges.filter((e) => !edgeSet.has(e.id) && !nodeSet.has(e.source) && !nodeSet.has(e.target)),
          dirty: true,
        })
      },

      deleteSelected: () => {
        const nodeIds = get().nodes.filter((n) => n.selected).map((n) => n.id)
        const edgeIds = get().edges.filter((e) => e.selected).map((e) => e.id)
        get().deleteElements(nodeIds, edgeIds)
        return nodeIds.length + edgeIds.length
      },

      duplicateSelected: () => {
        const selected = get().nodes.filter((n) => n.selected)
        if (selected.length === 0) return 0
        get().takeSnapshot()
        const idMap = new Map<string, string>()
        const copies = selected.map((n) => {
          const id = uid(n.type === 'service' ? n.data.serviceId : n.type)
          idMap.set(n.id, id)
          return { ...structuredClone(cleanGraph({ nodes: [n], edges: [] }).nodes[0]), id, selected: true, position: { x: n.position.x - 40, y: n.position.y + 40 } } as ArchNode
        })
        const edgeCopies = get()
          .edges.filter((e) => idMap.has(e.source) && idMap.has(e.target))
          .map((e) => createEdge(idMap.get(e.source)!, idMap.get(e.target)!, e.data?.label))
        set({
          nodes: [...get().nodes.map((n) => (n.selected ? { ...n, selected: false } : n)), ...copies],
          edges: [...get().edges, ...edgeCopies],
          dirty: true,
        })
        return copies.length
      },

      selectOnly: (nodeId) => {
        set({
          nodes: get().nodes.map((n) => ({ ...n, selected: n.id === nodeId })),
          edges: get().edges.map((e) => (e.selected ? { ...e, selected: false } : e)),
        })
      },

      clearCanvas: () => {
        get().takeSnapshot()
        set({ nodes: [], edges: [], dirty: true })
      },

      arrange: () => {
        get().takeSnapshot()
        const g = autoLayout({ nodes: get().nodes, edges: get().edges })
        set({ nodes: g.nodes, edges: g.edges, dirty: true })
      },

      replaceGraph: (g, snapshot = true) => {
        if (snapshot) get().takeSnapshot()
        set({ nodes: g.nodes, edges: g.edges, dirty: true })
      },

      setName: (name) => set({ name, dirty: true }),

      loadGraph: (g, meta) =>
        set({
          currentId: null,
          name: meta.name,
          nodes: g.nodes,
          edges: g.edges,
          templateId: meta.templateId ?? null,
          challengeId: meta.challengeId ?? null,
          dirty: g.nodes.length > 0,
          past: [],
          future: [],
          lastOpenedAt: Date.now(),
        }),

      newArchitecture: () =>
        set({ currentId: null, name: t.builder.untitled, nodes: [], edges: [], templateId: null, challengeId: null, dirty: false, past: [], future: [], lastOpenedAt: Date.now() }),

      save: () => {
        const s = get()
        const id = s.currentId ?? uid('arch')
        const now = Date.now()
        const clean = cleanGraph({ nodes: s.nodes, edges: s.edges })
        const record: SavedArchitecture = {
          id,
          name: s.name.trim() || t.builder.untitled,
          nodes: clean.nodes,
          edges: clean.edges,
          createdAt: s.saved[id]?.createdAt ?? now,
          updatedAt: now,
          templateId: s.templateId ?? undefined,
          challengeId: s.challengeId ?? undefined,
          versions: s.saved[id]?.versions,
          removedVersions: s.saved[id]?.removedVersions,
        }
        set({ saved: { ...s.saved, [id]: record }, currentId: id, dirty: false, lastOpenedAt: now })
        useLearningStore.getState().recordActivity('architecture')
        return record
      },

      openSaved: (id) => {
        const rec = get().saved[id]
        if (!rec) return false
        const g = cloneGraph(rec)
        set({
          currentId: id,
          name: rec.name,
          nodes: g.nodes,
          edges: g.edges,
          templateId: rec.templateId ?? null,
          challengeId: rec.challengeId ?? null,
          dirty: false,
          past: [],
          future: [],
          lastOpenedAt: Date.now(),
        })
        return true
      },

      renameSaved: (id, name) => {
        const rec = get().saved[id]
        if (!rec) return
        set({ saved: { ...get().saved, [id]: { ...rec, name, updatedAt: Date.now() } }, ...(get().currentId === id ? { name } : {}) })
      },

      duplicateSaved: (id) => {
        const rec = get().saved[id]
        if (!rec) return null
        const copyId = uid('arch')
        const now = Date.now()
        set({ saved: { ...get().saved, [copyId]: { ...structuredClone(rec), id: copyId, name: rec.name + t.myArchitectures.copySuffix, createdAt: now, updatedAt: now } } })
        return copyId
      },

      saveVersion: (name, auto = false) => {
        const rec = get().save()
        const list = rec.versions ?? []
        const v: ArchVersion = { id: uid('ver'), name: name?.trim() || t.versions.defaultName(list.filter((x) => !x.auto).length + 1), at: Date.now(), nodes: rec.nodes, edges: rec.edges, ...(auto ? { auto: true } : {}) }
        const versions = trimVersions([...list, v])
        set({ saved: { ...get().saved, [rec.id]: { ...rec, versions, updatedAt: Date.now() } } })
        return v
      },

      restoreVersion: (versionId) => {
        const s = get()
        const rec = s.currentId ? s.saved[s.currentId] : undefined
        const v = rec?.versions?.find((x) => x.id === versionId)
        if (!rec || !v) return false
        // نحفظ الحالة الحالية أولاً حتى يقدر المستخدم يرجع لها
        get().saveVersion(t.versions.beforeRestore, true)
        get().replaceGraph(cloneGraph(v))
        get().save()
        return true
      },

      renameVersion: (versionId, name) => {
        const s = get()
        const rec = s.currentId ? s.saved[s.currentId] : undefined
        if (!rec?.versions) return
        set({ saved: { ...s.saved, [rec.id]: { ...rec, versions: rec.versions.map((x) => (x.id === versionId ? { ...x, name: name.trim() || x.name, auto: false } : x)), updatedAt: Date.now() } } })
      },

      deleteVersion: (versionId) => {
        const s = get()
        const rec = s.currentId ? s.saved[s.currentId] : undefined
        if (!rec?.versions) return
        set({ saved: { ...s.saved, [rec.id]: { ...rec, versions: rec.versions.filter((x) => x.id !== versionId), removedVersions: { ...(rec.removedVersions ?? {}), [versionId]: Date.now() }, updatedAt: Date.now() } } })
      },

      deleteSaved: (id) => {
        const next = { ...get().saved }
        delete next[id]
        set({ saved: next, deleted: { ...get().deleted, [id]: Date.now() }, ...(get().currentId === id ? { currentId: null, dirty: get().nodes.length > 0 } : {}) })
      },
    }),
    {
      name: STORAGE_KEYS.architecture,
      storage: persistStorage,
      version: 1,
      partialize: (s) => {
        const g = cleanGraph({ nodes: s.nodes, edges: s.edges })
        return {
          currentId: s.currentId,
          name: s.name,
          nodes: g.nodes,
          edges: g.edges,
          dirty: s.dirty,
          templateId: s.templateId,
          challengeId: s.challengeId,
          saved: s.saved,
          deleted: s.deleted,
          lastOpenedAt: s.lastOpenedAt,
        }
      },
    },
  ),
)
