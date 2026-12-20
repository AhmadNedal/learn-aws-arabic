import { useCallback, useMemo, useState, type DragEvent, type ReactNode } from 'react'
import { Background, BackgroundVariant, ConnectionMode, MiniMap, ReactFlow, useReactFlow } from '@xyflow/react'
import { LayoutTemplate, MousePointerClick } from 'lucide-react'
import type { ArchEdge, ArchNode, ServiceNode as ServiceNodeT, ZoneKind } from '@/types'
import { useArchitectureStore } from '@/store/architectureStore'
import { serviceById } from '@/data/awsServices'
import { categoryColor } from '@/data/categories'
import { ServiceNode } from '../nodes/ServiceNode'
import { NoteNode } from '../nodes/NoteNode'
import { ZoneNode } from '../nodes/ZoneNode'
import { LabeledEdge } from '../edges/LabeledEdge'
import { CanvasContext, type CanvasMode, type FailureOverlay, type LoadOverlay, type SimOverlay } from './CanvasContext'
import { DND_ELEMENT, DND_SERVICE } from '../sidebar/ServiceLibrary'
import { ButtonLink } from '@/components/common/Button'
import { edgeMarker } from '@/utils/graph'
import { useTheme } from '@/utils/theme'
import { t } from '@/localization'

export const nodeTypes = { service: ServiceNode, note: NoteNode, zone: ZoneNode }
export const edgeTypes = { labeled: LabeledEdge }
const defaultEdgeOptions = { type: 'labeled', markerEnd: edgeMarker }

function minimapColor(n: ArchNode) {
  if (n.type === 'service') return categoryColor[serviceById[(n as ServiceNodeT).data.serviceId]?.category ?? 'general']
  if (n.type === 'note') return '#a16207'
  return 'transparent'
}

interface Props {
  showMinimap: boolean
  explain?: boolean
  mode?: CanvasMode
  sim?: SimOverlay | null
  failure?: FailureOverlay | null
  load?: LoadOverlay | null
  flagged?: Map<string, string>
  /** الضغط على عنصر أثناء المحاكاة */
  onModeNodeClick?: (node: ArchNode) => void
  /** لوحات تظهر فوق مساحة التصميم */
  children?: ReactNode
}

export function BuilderCanvas({ showMinimap, explain = false, mode = 'edit', sim = null, failure = null, load = null, flagged, onModeNodeClick, children }: Props) {
  const nodes = useArchitectureStore((s) => s.nodes)
  const edges = useArchitectureStore((s) => s.edges)
  const onNodesChange = useArchitectureStore((s) => s.onNodesChange)
  const onEdgesChange = useArchitectureStore((s) => s.onEdgesChange)
  const onConnect = useArchitectureStore((s) => s.onConnect)
  const takeSnapshot = useArchitectureStore((s) => s.takeSnapshot)
  const addService = useArchitectureStore((s) => s.addService)
  const addNote = useArchitectureStore((s) => s.addNote)
  const addZone = useArchitectureStore((s) => s.addZone)
  const { screenToFlowPosition } = useReactFlow()
  const theme = useTheme()
  const [editingEdgeId, setEditingEdgeId] = useState<string | null>(null)

  const editing = mode === 'edit'
  const ctx = useMemo(
    () => ({ readOnly: !editing, explain, highlight: new Set<string>(), editingEdgeId: editing ? editingEdgeId : null, setEditingEdgeId, mode, sim, failure, load, flagged }),
    [editingEdgeId, explain, editing, mode, sim, failure, load, flagged],
  )

  const onDragOver = useCallback((e: DragEvent) => {
    if (e.dataTransfer.types.includes(DND_SERVICE) || e.dataTransfer.types.includes(DND_ELEMENT)) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
    }
  }, [])

  const onDrop = useCallback(
    (e: DragEvent) => {
      e.preventDefault()
      if (!editing) return
      const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY })
      const serviceId = e.dataTransfer.getData(DND_SERVICE)
      if (serviceId && serviceById[serviceId]) {
        addService(serviceId, pos)
        return
      }
      const el = e.dataTransfer.getData(DND_ELEMENT)
      if (el === 'note') addNote(pos)
      else if (el) addZone(el as ZoneKind, pos)
    },
    [screenToFlowPosition, addService, addNote, addZone, editing],
  )

  return (
    <CanvasContext.Provider value={ctx}>
      <div dir="ltr" className="relative min-h-0 flex-1" onDrop={onDrop} onDragOver={onDragOver} data-tour="canvas">
        <ReactFlow<ArchNode, ArchEdge>
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onConnectEnd={(event, state) => {
            // الإفلات على أي جزء من الخدمة (وليس على نقطة الاتصال فقط) يُنشئ الاتصال
            if (state.isValid || !('fromNode' in state) || !state.fromNode) return
            const pt = 'changedTouches' in event ? event.changedTouches[0] : event
            const p = screenToFlowPosition({ x: pt.clientX, y: pt.clientY })
            const hit = useArchitectureStore
              .getState()
              .nodes.filter((n) => n.type === 'service' && n.id !== state.fromNode!.id)
              .find((n) => {
                const w = n.measured?.width ?? 216
                const h = n.measured?.height ?? 84
                return p.x >= n.position.x && p.x <= n.position.x + w && p.y >= n.position.y && p.y <= n.position.y + h
              })
            if (hit) onConnect({ source: state.fromNode.id, target: hit.id, sourceHandle: null, targetHandle: null })
          }}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          defaultEdgeOptions={defaultEdgeOptions}
          connectionMode={ConnectionMode.Loose}
          connectionLineStyle={{ stroke: '#FF9900', strokeWidth: 2 }}
          deleteKeyCode={null}
          multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
          elevateNodesOnSelect={false}
          nodesDraggable={editing}
          nodesConnectable={editing}
          elementsSelectable={editing}
          onNodeClick={(_, node) => {
            if (!editing) onModeNodeClick?.(node)
          }}
          onNodeDragStart={() => takeSnapshot()}
          onSelectionDragStart={() => takeSnapshot()}
          onEdgeDoubleClick={(_, edge) => editing && setEditingEdgeId(edge.id)}
          onPaneClick={() => setEditingEdgeId(null)}
          snapToGrid
          snapGrid={[8, 8]}
          minZoom={0.15}
          maxZoom={2}
          fitView
          fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
          forceColorMode={theme}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.3} color="rgb(148 163 184 / 0.2)" />
          {showMinimap && <MiniMap<ArchNode> position="bottom-left" pannable zoomable nodeColor={minimapColor} nodeStrokeWidth={0} nodeBorderRadius={8} ariaLabel={t.builder.toolbar.minimap} />}
        </ReactFlow>

        {children && (
          <div dir="rtl" className="pointer-events-none absolute inset-0 z-10">
            {children}
          </div>
        )}

        {nodes.length === 0 && (
          <div dir="rtl" className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <div className="pointer-events-auto max-w-sm rounded-2xl border border-dashed border-line-strong bg-bg/70 p-8 text-center backdrop-blur-sm">
              <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-2xl bg-aws-soft">
                <MousePointerClick className="size-5 text-aws" />
              </div>
              <h3 className="font-semibold">{t.builder.emptyTitle}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{t.builder.emptyText}</p>
              <ButtonLink to="/templates" variant="secondary" size="sm" className="mt-5" icon={<LayoutTemplate className="size-4" />}>
                {t.builder.emptyTemplate}
              </ButtonLink>
            </div>
          </div>
        )}
      </div>
    </CanvasContext.Provider>
  )
}
