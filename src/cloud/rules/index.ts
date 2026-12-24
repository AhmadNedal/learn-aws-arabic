import { costRules } from './cost.ts'
import { operationsRules, performanceRules, reliabilityRules } from './resilience.ts'
import { securityRules } from './security.ts'
import type { Rule } from './types.ts'

export const ALL_RULES: Rule[] = [...securityRules, ...costRules, ...reliabilityRules, ...performanceRules, ...operationsRules]

export const ruleById = (id: string) => ALL_RULES.find((r) => r.id === id)
