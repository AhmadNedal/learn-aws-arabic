/** تحويل التصميم إلى بنية ككود (Terraform و CloudFormation) */
import type { ArchitectureGraph } from '@/types'
import { buildModel } from './common'
import { generateTerraform } from './terraform'
import { generateCloudFormation } from './cloudformation'

export interface IacResult {
  terraform: string
  cloudformation: string
  /** عدد الخدمات التي تحولت إلى موارد في كل صيغة */
  covered: { terraform: number; cloudformation: number }
  total: number
  notes: { terraform: string[]; cloudformation: string[] }
}

export function generateIac(graph: ArchitectureGraph, designName: string): IacResult {
  const m = buildModel(graph, designName)
  const tf = generateTerraform(m, designName)
  const cfn = generateCloudFormation(m, designName)
  const total = m.nodes.filter((n) => n.sid !== 'users' && n.sid !== 'internet').length
  return {
    terraform: tf.code,
    cloudformation: cfn.code,
    covered: { terraform: tf.covered, cloudformation: cfn.covered },
    total,
    notes: { terraform: tf.noted, cloudformation: cfn.noted },
  }
}
