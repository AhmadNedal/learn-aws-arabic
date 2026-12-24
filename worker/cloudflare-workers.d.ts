/**
 * Minimal type declarations for the Cloudflare Workflows runtime module, so the project does not need @cloudflare/workers-types.
 */
declare module 'cloudflare:workers' {
  export interface WorkflowEvent<T> {
    payload: T
    timestamp: Date
    instanceId: string
  }
  export interface WorkflowStepConfig {
    retries?: { limit: number; delay: string | number; backoff?: 'constant' | 'linear' | 'exponential' }
    timeout?: string | number
  }
  export interface WorkflowStep {
    do<T>(name: string, config: WorkflowStepConfig, callback: () => Promise<T>): Promise<T>
    do<T>(name: string, callback: () => Promise<T>): Promise<T>
    sleep(name: string, duration: string | number): Promise<void>
  }
  export abstract class WorkflowEntrypoint<Env = unknown, T = unknown> {
    protected env: Env
    protected ctx: unknown
    constructor(ctx: unknown, env: Env)
    abstract run(event: WorkflowEvent<T>, step: WorkflowStep): Promise<unknown>
  }
}
