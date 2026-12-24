/**
 * Cloudflare Workflow adapter for scans. Each runner step maps to a durable Workflow step,
 * so a scan survives Worker restarts and every step gets its own CPU and subrequest budget.
 */
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import type { CloudEnv } from './core.ts'
import { runScan } from './scan.ts'

export class ScanWorkflow extends WorkflowEntrypoint<CloudEnv, { scanId: string }> {
  async run(event: WorkflowEvent<{ scanId: string }>, step: WorkflowStep) {
    await runScan(this.env, event.payload.scanId, {
      do: (name, fn) => step.do(name, { retries: { limit: 2, delay: '10 seconds', backoff: 'exponential' }, timeout: '5 minutes' }, fn as () => Promise<never>),
    })
  }
}
