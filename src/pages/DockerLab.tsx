/**
 * The Docker lab: a simulated Docker terminal (and a simulated AWS CLI for ECR and ECS on Fargate) with guided missions.
 * Nothing runs for real; the simulators live in src/services/dockerSim.ts and src/services/dockerAwsSim.ts.
 */
import { TerminalLab } from '@/components/lab/TerminalLab'
import { DOCKER_COMMANDS, DOCKER_MISSIONS, initialDockerState, restoreDockerState, runDocker } from '@/services/dockerSim'
import { t } from '@/localization'

const GROUPS = ['first', 'build', 'data', 'aws'] as const

export default function DockerLab() {
  return (
    <TerminalLab
      labId="docker"
      backTo="/paths/docker"
      text={t.dockerLab}
      chrome={t.labChrome}
      groups={GROUPS}
      missions={DOCKER_MISSIONS}
      initial={initialDockerState}
      restore={restoreDockerState}
      run={runDocker}
      commands={DOCKER_COMMANDS}
      defaultFile="Dockerfile"
    />
  )
}
