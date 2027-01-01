/**
 * The Kubernetes lab: a simulated kubectl terminal (with eksctl and aws eks for the Amazon EKS missions) and guided
 * missions. Nothing runs for real; the simulator lives in src/services/k8sSim.ts.
 */
import { TerminalLab } from '@/components/lab/TerminalLab'
import { K8S_COMMANDS, K8S_MISSIONS, initialK8sState, restoreK8sState, runK8s } from '@/services/k8sSim'
import { t } from '@/localization'

const GROUPS = ['basics', 'ops', 'eks'] as const

export default function K8sLab() {
  return (
    <TerminalLab
      labId="k8s"
      backTo="/paths/kubernetes"
      text={t.k8sLab}
      chrome={t.labChrome}
      groups={GROUPS}
      missions={K8S_MISSIONS}
      initial={initialK8sState}
      restore={restoreK8sState}
      run={runK8s}
      commands={K8S_COMMANDS}
      defaultFile="deployment.yaml"
    />
  )
}
