import { describe, expect, it } from 'vitest'
import { ar } from '../src/localization/ar.ts'
import { DOCKER_MISSIONS, initialDockerState, runDocker } from '../src/services/dockerSim.ts'
import { K8S_MISSIONS, initialK8sState, runK8s } from '../src/services/k8sSim.ts'
import { trimRun, type LabMission, type LabState, type SimLine } from '../src/services/labShell.ts'

/**
 * Plays every mission's suggested commands in order, the way a learner clicks them in the lab, and checks that each
 * mission completes (allowing the learner to click through a mission's commands a second time, for steps that wait).
 */
function playAll<S extends LabState>(state: S, missions: readonly LabMission<S>[], hints: Record<string, { hints: readonly string[] }>, run: (s: S, line: string) => SimLine[] | 'clear') {
  const unexpected: string[] = []
  for (const m of missions) {
    for (let pass = 0; pass < 2 && !m.check(state); pass++) {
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
