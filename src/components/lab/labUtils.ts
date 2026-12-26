/**
 * Non-component helpers shared by the lab panels.
 */
import { RULE_PRESETS, type RulePreset, type SandboxActionInput, type SimRule } from '@/cloud/sandbox'
import { usd } from '@/components/cloud/helpers'
import { t } from '@/localization'

const L = t.cloud.lab

/** Sends one action to the server; resolves to true when it was applied. */
export type Act = (a: SandboxActionInput, ok?: string) => Promise<boolean>

export const PRESETS = Object.keys(RULE_PRESETS) as RulePreset[]
/** Small amounts need more digits: the meter starts at fractions of a cent. */
export const money = (v: number) => (v < 1 ? `$${v.toFixed(4)}` : usd(v))

export function ruleLabel(r: SimRule) {
  const port = r.protocol === '-1' ? L.groups.allTraffic : r.fromPort === r.toPort ? `${r.protocol.toUpperCase()} ${r.fromPort}` : `${r.protocol.toUpperCase()} ${r.fromPort}-${r.toPort}`
  const from = r.source === 'self' ? L.groups.self : r.source === '0.0.0.0/0' || r.source === '::/0' ? L.groups.world : r.source
  return { port, from, risky: r.source === '0.0.0.0/0' || r.source === '::/0' }
}
