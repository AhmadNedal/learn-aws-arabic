import { createContext, useContext } from 'react'
import type { NodeStatus } from '@/services/failureSimulator'
import type { NodeLoad } from '@/services/loadSimulator'

export type CanvasMode = 'edit' | 'simulate' | 'failure' | 'load'

/** حالة محاكاة الطلب كما تظهر على المخطط */
export interface SimOverlay {
  activeEdge: string | null
  activeNode: string | null
  startNodes: Set<string>
  visitedNodes: Set<string>
  visitedEdges: Set<string>
  /** مدة حركة النقطة على السهم بالمللي ثانية */
  stepMs: number
  /** يتغير مع كل خطوة لإعادة تشغيل الحركة */
  tick: number
}

/** حالة محاكاة الأعطال كما تظهر على المخطط */
export interface FailureOverlay {
  status: Map<string, NodeStatus>
  reasons: Map<string, string>
  failedNodes: Set<string>
  failedZones: Set<string>
  spof: Set<string>
  failableZones: Set<string>
}

/** حالة محاكاة ضغط الزيارات في اللحظة الحالية */
export interface LoadOverlay {
  nodes: Map<string, NodeLoad>
  edges: Map<string, number>
  maxEdge: number
  onPath: Set<string>
}

export interface CanvasContextValue {
  readOnly: boolean
  /** وضع الشرح: يُظهر وظيفة كل خدمة ونوع كل علاقة */
  explain?: boolean
  /** عقد واتصالات مميزة (مثلاً الإضافات المقترحة في المقارنة) */
  highlight: Set<string>
  editingEdgeId: string | null
  setEditingEdgeId: (id: string | null) => void
  mode?: CanvasMode
  sim?: SimOverlay | null
  failure?: FailureOverlay | null
  load?: LoadOverlay | null
  /** خدمات مُعلَّمة كمواضع مشاكل (مثلاً في تحديات «صلّح التصميم») */
  flagged?: Map<string, string>
}

export const CanvasContext = createContext<CanvasContextValue>({
  readOnly: false,
  highlight: new Set(),
  editingEdgeId: null,
  setEditingEdgeId: () => {},
})

export const useCanvas = () => useContext(CanvasContext)
