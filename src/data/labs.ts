/**
 * Mission ids of each terminal lab, without the simulators, so the badges can count completed missions without
 * loading the lab code. A test checks that these lists match the simulators.
 */
export const LAB_MISSIONS = {
  docker: ['hello', 'nginx', 'cleanup', 'build', 'runApp', 'cache', 'database', 'compose', 'ecrPush', 'fargate', 'scale', 'awsCleanup'],
  k8s: ['deploy', 'expose', 'heal', 'scale', 'rollout', 'rollback', 'probes', 'secret', 'eksCluster', 'eksDeploy', 'lbController', 'ingress', 'eksCleanup'],
} as const

export type LabKey = keyof typeof LAB_MISSIONS

/** How many missions of a lab were completed at least once */
export const labDone = (lab: LabKey, done: Record<string, number> | undefined) => LAB_MISSIONS[lab].filter((id) => done?.[`${lab}:${id}`]).length
