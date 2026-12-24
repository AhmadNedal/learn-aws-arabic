/**
 * Cloudflare Workflow adapter for scans.
 *
 * One class, two kinds of instance:
 *   - the scan instance (id = scan id) plans, then fans the collect stages out, then reconciles, analyzes and finalizes;
 *   - a stage instance (id = `<scan id>-<index>`, params.mode = 'stage') runs exactly one collect stage.
 * Cloudflare limits subrequests per Workflow instance (50 on Workers Free, 10,000 by default on Paid), so giving each stage
 * its own instance keeps every instance far below the limit. Set CLOUD_FANOUT=false to run every stage in the scan instance.
 */
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import type { CloudEnv } from './core.ts'
import { fanOutStages, runScan, runStageInstance, type DurableStep, type Plan } from './scan.ts'

interface Params {
  scanId: string
  mode?: 'scan' | 'stage'
  region?: string
  collector?: string
  plan?: Plan
}

const STEP_CONFIG = { retries: { limit: 2, delay: '10 seconds', backoff: 'exponential' as const }, timeout: '5 minutes' }

export class ScanWorkflow extends WorkflowEntrypoint<CloudEnv, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    const p = event.payload
    const durable: DurableStep = {
      do: (name, fn) => step.do(name, STEP_CONFIG, fn as () => Promise<never>),
      sleep: (name, ms) => step.sleep(name, ms),
    }
    if (p.mode === 'stage' && p.plan && p.region && p.collector) {
      await runStageInstance(this.env, p.scanId, p.plan, p.region, p.collector, durable)
      return
    }
    const binding = this.env.SCAN_WORKFLOW
    const fanOut = binding && this.env.CLOUD_FANOUT !== 'false' ? (plan: Plan) => fanOutStages(this.env, p.scanId, plan, durable, binding) : undefined
    await runScan(this.env, p.scanId, { do: durable.do, fanOut })
  }
}
