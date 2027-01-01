import { describe, expect, it } from 'vitest'
import { ar } from '../src/localization/ar.ts'
import { DOCKER_COMMANDS, DOCKER_MISSIONS, initialDockerState, runDocker } from '../src/services/dockerSim.ts'
import { K8S_COMMANDS, K8S_MISSIONS, initialK8sState, runK8s } from '../src/services/k8sSim.ts'
import { completeLine, suggestLine, trimRun, type LabMission, type LabState, type SimLine } from '../src/services/labShell.ts'

/**
 * Plays every mission's suggested commands in order, the way a learner clicks them in the lab, and checks that each
 * mission completes (a second pass is allowed only for the ECS missions, where the learner checks the service again).
 */
function playAll<S extends LabState>(state: S, missions: readonly LabMission<S>[], hints: Record<string, { hints: readonly string[] }>, run: (s: S, line: string) => SimLine[] | 'clear') {
  const unexpected: string[] = []
  for (const m of missions) {
    // most missions must complete in one pass through their commands; the ones that wait for AWS may need a second
    const passes = ['fargate', 'scale'].includes(m.id) ? 2 : 1
    for (let pass = 0; pass < passes && !m.check(state); pass++) {
      for (const h of hints[m.id].hints) {
        const r = run(state, h)
        if (r !== 'clear') for (const l of r) if (l.kind === 'note' && ['unknown', 'notDocker', 'notKubectl', 'awsUnknown', 'pipeOnly'].includes(l.key)) unexpected.push(`${h} -> ${l.key}`)
      }
    }
    expect(m.check(state), `mission ${m.id}`).toBe(true)
  }
  expect(unexpected).toEqual([])
}

describe('lab missions', () => {
  it('completes every Docker mission from its suggested commands', () => {
    playAll(initialDockerState(), DOCKER_MISSIONS, ar.dockerLab.missions, runDocker)
  })

  it('completes every Kubernetes mission from its suggested commands', () => {
    playAll(initialK8sState(), K8S_MISSIONS, ar.k8sLab.missions, runK8s)
  })

  it('has text for every mission and group', () => {
    for (const m of DOCKER_MISSIONS) {
      expect(ar.dockerLab.missions[m.id].title).toBeTruthy()
      expect(ar.dockerLab.groups[m.group]).toBeTruthy()
    }
    for (const m of K8S_MISSIONS) {
      expect(ar.k8sLab.missions[m.id].title).toBeTruthy()
      expect(ar.k8sLab.groups[m.group]).toBeTruthy()
    }
  })
})

describe('trimRun', () => {
  it('keeps code intact and leaves sentence punctuation to the Arabic text', () => {
    expect(trimRun('server.js (')).toBe('server.js')
    expect(trimRun('\u200E-e POSTGRES_PASSWORD=... ')).toBe('\u200E-e POSTGRES_PASSWORD=...')
    expect(trimRun('8080:80.')).toBe('8080:80')
    expect(trimRun('docker login)')).toBe('docker login')
    expect(trimRun('(CannotPullContainerError)')).toBe('(CannotPullContainerError)')
  })
})

describe('terminal helpers', () => {
  const vocab = [...DOCKER_COMMANDS, ...K8S_COMMANDS]
  it('completes as far as the known commands agree, then lists the choices', () => {
    expect(completeLine('kubectl get no', vocab).value).toBe('kubectl get nodes')
    expect(completeLine('docker comp', vocab).value).toBe('docker compose ')
    const many = completeLine('docker compose ', vocab)
    expect(many.value).toBe('docker compose ')
    expect(many.options).toEqual(['docker compose up -d', 'docker compose ps', 'docker compose down'])
    expect(completeLine('zzz', vocab)).toEqual({ value: 'zzz', options: [] })
  })

  it('suggests the command a typo most likely meant, keeping the arguments', () => {
    expect(suggestLine('kubetcl get pods', vocab)).toBe('kubectl get pods')
    expect(suggestLine('docker imagess', vocab)).toBe('docker images')
    expect(suggestLine('helm instal aws-load-balancer-controller eks/aws-load-balancer-controller', vocab)).toBe('helm install aws-load-balancer-controller eks/aws-load-balancer-controller')
    expect(suggestLine('docker ps', vocab)).toBeNull()
    expect(suggestLine('make coffee', vocab)).toBeNull()
  })

  it('every command in the vocabularies is understood by its lab', () => {
    const unknown = (lines: SimLine[] | 'clear') => (lines === 'clear' ? [] : lines.filter((l) => l.kind === 'note' && ['unknown', 'notDocker', 'notKubectl', 'awsUnknown'].includes(l.key)))
    for (const c of DOCKER_COMMANDS.filter((x) => !x.endsWith(' ') && !x.endsWith(':'))) expect(unknown(runDocker(initialDockerState(), c)), c).toEqual([])
    for (const c of K8S_COMMANDS.filter((x) => !x.endsWith(' ') && !x.endsWith(':') && !x.endsWith('/') && !x.endsWith('='))) expect(unknown(runK8s(initialK8sState(), c)), c).toEqual([])
  })
})
