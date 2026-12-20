import type { LoadStatus } from '@/services/loadSimulator'

/** ألوان حالات الضغط، مشتركة بين اللوحة والمخطط */
export const LOAD_COLOR: Record<LoadStatus, { bar: string; text: string; dot: string }> = {
  idle: { bar: 'bg-tint/20', text: 'text-subtle', dot: 'bg-tint/30' },
  ok: { bar: 'bg-success', text: 'text-success-fg', dot: 'bg-success' },
  busy: { bar: 'bg-aws', text: 'text-aws-fg', dot: 'bg-aws' },
  hot: { bar: 'bg-warning', text: 'text-warning-fg', dot: 'bg-warning' },
  overloaded: { bar: 'bg-danger', text: 'text-danger-fg', dot: 'bg-danger' },
  backlog: { bar: 'bg-accent', text: 'text-accent-fg', dot: 'bg-accent' },
}
