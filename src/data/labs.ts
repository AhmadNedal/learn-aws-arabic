/**
 * Mission ids of each terminal lab by mission group, without the simulators, so the badges, the dashboard and the path
 * pages can show lab progress without loading the lab code. A test checks that these lists match the simulators.
 */
export const LAB_GROUPS = {
  docker: {
    first: ['hello', 'nginx', 'cleanup'],
    build: ['build', 'runApp', 'cache'],
    data: ['database', 'compose'],
    aws: ['ecrPush', 'fargate', 'scale', 'awsCleanup'],
  },
  k8s: {
    basics: ['deploy', 'expose', 'heal'],
    ops: ['scale', 'rollout', 'rollback', 'probes', 'secret'],
    eks: ['eksCluster', 'eksDeploy', 'lbController', 'ingress', 'eksCleanup'],
  },
} as const

export type LabKey = keyof typeof LAB_GROUPS

export const LAB_MISSIONS: Record<LabKey, readonly string[]> = {
  docker: Object.values(LAB_GROUPS.docker).flat(),
  k8s: Object.values(LAB_GROUPS.k8s).flat(),
}

export const LAB_ROUTES: Record<LabKey, '/docker-lab' | '/k8s-lab'> = { docker: '/docker-lab', k8s: '/k8s-lab' }

/** How many missions of a lab (or of one of its groups) were completed at least once */
export function labDone(lab: LabKey, done: Record<string, number> | undefined, group?: string) {
  const ids: readonly string[] = group ? ((LAB_GROUPS[lab] as Record<string, readonly string[]>)[group] ?? []) : LAB_MISSIONS[lab]
  return { done: ids.filter((id) => done?.[`${lab}:${id}`]).length, total: ids.length }
}
