import { useOutletContext } from 'react-router'
import type { CloudConnectionView, ScanView } from '@/services/cloudApi'

export interface WorkspaceContext {
  connection: CloudConnectionView
  lastScan: ScanView | null
  /** Changes whenever a scan finishes, so pages can reload. */
  version: number
  reloadConnection: () => Promise<void>
}

export const useWorkspace = () => useOutletContext<WorkspaceContext>()
