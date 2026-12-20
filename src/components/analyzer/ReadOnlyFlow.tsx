import { useMemo } from 'react'
import { Background, BackgroundVariant, ConnectionMode, ReactFlow, ReactFlowProvider } from '@xyflow/react'
import type { ArchEdge, ArchNode, ArchitectureGraph } from '@/types'
import { CanvasContext } from '../architecture/canvas/CanvasContext'
import { useTheme } from '@/utils/theme'
import { edgeTypes, nodeTypes } from '../architecture/canvas/BuilderCanvas'

/** عرض تصميم للقراءة فقط (يُستخدم في المقارنة) */
export function ReadOnlyFlow({ graph, highlight }: { graph: ArchitectureGraph; highlight?: Set<string> }) {
  const theme = useTheme()
  const ctx = useMemo(() => ({ readOnly: true, highlight: highlight ?? new Set<string>(), editingEdgeId: null, setEditingEdgeId: () => {} }), [highlight])
  const nodes = useMemo(() => graph.nodes.map((n) => ({ ...n, selected: false })), [graph.nodes])
  return (
    <ReactFlowProvider>
      <CanvasContext.Provider value={ctx}>
        <div dir="ltr" className="size-full">
          <ReactFlow<ArchNode, ArchEdge>
            nodes={nodes}
            edges={graph.edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            connectionMode={ConnectionMode.Loose}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            fitView
            fitViewOptions={{ padding: 0.15 }}
            minZoom={0.1}
            forceColorMode={theme}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="rgb(148 163 184 / 0.16)" />
          </ReactFlow>
        </div>
      </CanvasContext.Provider>
    </ReactFlowProvider>
  )
}
