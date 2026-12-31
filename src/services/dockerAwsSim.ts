/**
 * The AWS part of the Docker lab: a small simulated AWS CLI for Amazon ECR, Amazon ECS on AWS Fargate and CloudWatch
 * Logs, in the shape the real CLI prints. It works on a fake account (the AWS docs placeholder 123456789012) held in
 * memory; it never calls AWS, never needs credentials and never creates anything that costs money.
 */
import { ECR_REGISTRY, LAB_ACCOUNT, LAB_REGION, flag, hex, jsonLines, type SimLine } from './labShell'
import type { DImage, NoteKey } from './dockerSim'

export interface EcrImage {
  tag: string
  digest: string
  pushedAt: number
  sizeMb: number
}

export interface EcsService {
  cluster: string
  name: string
  taskDefinition: string
  desired: number
  running: number
  /** When the desired count last changed; tasks settle two commands later. */
  updatedAt: number
  seq: number
}

export interface AwsState {
  loggedIn: boolean
  repos: Record<string, { images: EcrImage[]; scanOnPush: boolean; created: number }>
  clusters: string[]
  taskDefs: { family: string; revision: number; image: string; cpu: string; memory: string }[]
  services: EcsService[]
  logGroups: string[]
}

export function initialAwsState(): AwsState {
  return { loggedIn: false, repos: {}, clusters: [], taskDefs: [], services: [], logGroups: [] }
}

/** The part of the Docker lab state this module reads and changes. */
interface Host {
  aws: AwsState
  images: DImage[]
  files: Record<string, string>
  clock: number
  seq: number
  events: string[]
}

type Line = SimLine<NoteKey>
const out = (...text: string[]): Line[] => text.map((t) => ({ kind: 'out', text: t }))
const fail = (text: string): Line[] => [{ kind: 'err', text }]
const note = (key: NoteKey, arg?: string): Line => ({ kind: 'note', key, arg })
const awsErr = (code: string, op: string, message: string): Line[] => fail(`An error occurred (${code}) when calling the ${op} operation: ${message}`)
const iso = (ms: number) => new Date(ms).toISOString().replace('Z', '+00:00')
const SETTLE_MS = 120_000

export const TASKDEF_JSON = `{
  "family": "my-app",
  "networkMode": "awsvpc",
  "requiresCompatibilities": ["FARGATE"],
  "cpu": "256",
  "memory": "512",
  "executionRoleArn": "arn:aws:iam::${LAB_ACCOUNT}:role/ecsTaskExecutionRole",
  "containerDefinitions": [
    {
      "name": "web",
      "image": "${ECR_REGISTRY}/my-app:latest",
      "essential": true,
      "portMappings": [{ "containerPort": 3000, "protocol": "tcp" }],
      "environment": [{ "name": "APP_ENV", "value": "production" }],
      "logConfiguration": {
        "logDriver": "awslogs",
        "options": {
          "awslogs-group": "/ecs/my-app",
          "awslogs-region": "${LAB_REGION}",
          "awslogs-stream-prefix": "ecs",
          "awslogs-create-group": "true"
        }
      }
    }
  ]
}`

const repoUri = (name: string) => `${ECR_REGISTRY}/${name}`
const taskDefArn = (fam: string, rev: number) => `arn:aws:ecs:${LAB_REGION}:${LAB_ACCOUNT}:task-definition/${fam}:${rev}`
const clusterArn = (name: string) => `arn:aws:ecs:${LAB_REGION}:${LAB_ACCOUNT}:cluster/${name}`

/** Splits an ECR image URI into repository and tag, or returns null for any other registry. */
export function parseEcrRef(ref: string) {
  if (!ref.startsWith(`${ECR_REGISTRY}/`)) return null
  const rest = ref.slice(ECR_REGISTRY.length + 1)
  const i = rest.lastIndexOf(':')
  return i > 0 ? { repo: rest.slice(0, i), tag: rest.slice(i + 1) } : { repo: rest, tag: 'latest' }
}

function findTaskDef(a: AwsState, ref: string) {
  const [fam, rev] = ref.replace(/^arn:aws:ecs:[^/]+\//, '').split(':')
  const list = a.taskDefs.filter((t) => t.family === fam)
  return rev ? list.find((t) => t.revision === Number(rev)) : list.at(-1)
}

function imageAvailable(a: AwsState, image: string) {
  const ref = parseEcrRef(image)
  return !!ref && !!a.repos[ref.repo]?.images.some((i) => i.tag === ref.tag)
}

/** Moves tasks towards the desired count once enough time has passed, as ECS does in the background. */
function settle(h: Host, svc: EcsService) {
  const td = findTaskDef(h.aws, svc.taskDefinition)
  if (!td || !imageAvailable(h.aws, td.image)) {
    svc.running = 0
    return 'pullFailed' as const
  }
  if (h.clock - svc.updatedAt >= SETTLE_MS) svc.running = svc.desired
  return svc.running === svc.desired ? ('steady' as const) : ('pending' as const)
}

function taskIds(svc: EcsService) {
  return Array.from({ length: svc.running }, (_, i) => hex(svc.seq * 31 + i * 7 + 3, 32))
}

/** `aws ecr get-login-password ... | docker login --username AWS --password-stdin REGISTRY` */
export function ecrLoginPipeline(h: Host, left: string[], right: string[]): Line[] {
  const isLogin = left[0] === 'aws' && left[1] === 'ecr' && left[2] === 'get-login-password'
  const isDocker = right[0] === 'docker' && right[1] === 'login'
  if (!isLogin || !isDocker) return [note('pipeOnly')]
  if (flag(right, '--username', '-u') !== 'AWS' || !right.includes('--password-stdin')) return fail('Error: for Amazon ECR use: docker login --username AWS --password-stdin <registry>')
  const registry = right.filter((w) => !w.startsWith('-') && w !== 'AWS').slice(2)[0]
  if (!registry) return fail('Error: Cannot perform an interactive login from a non TTY device')
  if (registry.replace(/^https:\/\//, '') !== ECR_REGISTRY) return fail(`Error response from daemon: login attempt to https://${registry}/v2/ failed with status: 400 Bad Request`)
  const region = flag(left, '--region')
  if (region && region !== LAB_REGION)
    return fail(`Error response from daemon: login attempt to https://${ECR_REGISTRY}/v2/ failed with status: 400 Bad Request (the token is for ${region}, the registry is in ${LAB_REGION})`)
  h.aws.loggedIn = true
  h.events.push('ecr-login')
  return [...out('Login Succeeded'), note('ecrLogin')]
}

/** `docker push` to the lab's ECR registry. */
export function ecrPush(h: Host, ref: string, img: DImage): Line[] {
  const r = parseEcrRef(ref)
  if (!r) return []
  if (!h.aws.loggedIn) return [...fail('no basic auth credentials'), note('ecrNoAuth')]
  const repo = h.aws.repos[r.repo]
  if (!repo) return fail(`name unknown: The repository with name '${r.repo}' does not exist in the registry with id '${LAB_ACCOUNT}'`)
  const digest = `sha256:${hex(img.id.length * 97 + img.id.charCodeAt(0) + img.id.charCodeAt(5), 64)}`
  const same = repo.images.some((i) => i.digest === digest)
  const layers = [hex(img.id.charCodeAt(1) + 11, 12), hex(img.id.charCodeAt(2) + 23, 12), hex(41, 12), hex(57, 12), hex(73, 12)]
  repo.images = repo.images.filter((i) => i.tag !== r.tag)
  repo.images.push({ tag: r.tag, digest, pushedAt: h.clock, sizeMb: img.repo.endsWith('my-app') ? 61 : 40 })
  h.events.push('ecr-push')
  return [
    ...out(`The push refers to repository [${repoUri(r.repo)}]`, ...layers.map((l, i) => `${l}: ${same || i >= 3 ? 'Layer already exists' : 'Pushed'}`), `${r.tag}: digest: ${digest} size: 1786`),
    note('ecrPushed', r.repo),
  ]
}

function ecr(h: Host, op: string | undefined, w: string[]): Line[] {
  const a = h.aws
  const name = flag(w, '--repository-name')
  switch (op) {
    case 'get-login-password':
      return out(`eyJwYXlsb2FkIjoi${hex(h.clock % 9973, 40)}${hex(17, 24)}...`)
    case 'create-repository': {
      if (!name) return fail('aws: error: the following arguments are required: --repository-name')
      if (a.repos[name]) return awsErr('RepositoryAlreadyExistsException', 'CreateRepository', `The repository with name '${name}' already exists in the registry with id '${LAB_ACCOUNT}'`)
      const scan = (flag(w, '--image-scanning-configuration') ?? '').includes('scanOnPush=true')
      a.repos[name] = { images: [], scanOnPush: scan, created: h.clock }
      h.events.push('ecr-repo')
      return [
        ...jsonLines({
          repository: {
            repositoryArn: `arn:aws:ecr:${LAB_REGION}:${LAB_ACCOUNT}:repository/${name}`,
            registryId: LAB_ACCOUNT,
            repositoryName: name,
            repositoryUri: repoUri(name),
            createdAt: iso(h.clock),
            imageTagMutability: 'MUTABLE',
            imageScanningConfiguration: { scanOnPush: scan },
            encryptionConfiguration: { encryptionType: 'AES256' },
          },
        }).map((t) => ({ kind: 'out' as const, text: t })),
        note('ecrRepo', repoUri(name)),
      ]
    }
    case 'describe-repositories':
      return jsonLines({ repositories: Object.keys(a.repos).map((n) => ({ repositoryName: n, repositoryUri: repoUri(n), registryId: LAB_ACCOUNT })) }).map((t) => ({ kind: 'out', text: t }))
    case 'describe-images':
    case 'list-images': {
      if (!name) return fail('aws: error: the following arguments are required: --repository-name')
      const repo = a.repos[name]
      if (!repo) return awsErr('RepositoryNotFoundException', op === 'list-images' ? 'ListImages' : 'DescribeImages', `The repository with name '${name}' does not exist in the registry with id '${LAB_ACCOUNT}'`)
      if (op === 'list-images') return jsonLines({ imageIds: repo.images.map((i) => ({ imageDigest: i.digest, imageTag: i.tag })) }).map((t) => ({ kind: 'out', text: t }))
      return jsonLines({
        imageDetails: repo.images.map((i) => ({ repositoryName: name, imageDigest: i.digest, imageTags: [i.tag], imageSizeInBytes: i.sizeMb * 1_048_576, imagePushedAt: iso(i.pushedAt) })),
      }).map((t) => ({ kind: 'out', text: t }))
    }
    case 'delete-repository': {
      if (!name) return fail('aws: error: the following arguments are required: --repository-name')
      const repo = a.repos[name]
      if (!repo) return awsErr('RepositoryNotFoundException', 'DeleteRepository', `The repository with name '${name}' does not exist in the registry with id '${LAB_ACCOUNT}'`)
      if (repo.images.length && !w.includes('--force'))
        return awsErr('RepositoryNotEmptyException', 'DeleteRepository', `The repository with name '${name}' in registry with id '${LAB_ACCOUNT}' cannot be deleted because it still contains images`)
      delete a.repos[name]
      h.events.push('ecr-delete')
      return jsonLines({ repository: { repositoryName: name, repositoryUri: repoUri(name), registryId: LAB_ACCOUNT } }).map((t) => ({ kind: 'out', text: t }))
    }
  }
  return [note('awsUnknown', `aws ecr ${op ?? ''}`.trim())]
}

function serviceJson(h: Host, svc: EcsService, state: ReturnType<typeof settle>) {
  const events = [{ createdAt: iso(svc.updatedAt), message: `(service ${svc.name}) has started ${svc.desired} tasks.` }]
  if (state === 'pullFailed') {
    const td = findTaskDef(h.aws, svc.taskDefinition)
    events.unshift({ createdAt: iso(h.clock), message: `(service ${svc.name}) task failed to start: CannotPullContainerError: failed to resolve ref ${td?.image}: not found` })
  }
  if (state === 'steady') events.unshift({ createdAt: iso(h.clock), message: `(service ${svc.name}) has reached a steady state.` })
  return {
    serviceName: svc.name,
    clusterArn: clusterArn(svc.cluster),
    status: 'ACTIVE',
    desiredCount: svc.desired,
    runningCount: svc.running,
    pendingCount: state === 'pullFailed' ? 0 : svc.desired - svc.running,
    launchType: 'FARGATE',
    taskDefinition: (() => {
      const td = findTaskDef(h.aws, svc.taskDefinition)
      return td ? taskDefArn(td.family, td.revision) : svc.taskDefinition
    })(),
    events,
  }
}

function ecs(h: Host, op: string | undefined, w: string[]): Line[] {
  const a = h.aws
  const cluster = flag(w, '--cluster') ?? 'default'
  const json = (v: unknown) => jsonLines(v).map((t): Line => ({ kind: 'out', text: t }))
  const findSvc = (name?: string) => a.services.find((s) => s.cluster === cluster && s.name === name)
  switch (op) {
    case 'create-cluster': {
      const name = flag(w, '--cluster-name') ?? 'default'
      if (!a.clusters.includes(name)) a.clusters.push(name)
      h.events.push('ecs-cluster')
      return json({ cluster: { clusterArn: clusterArn(name), clusterName: name, status: 'ACTIVE', runningTasksCount: 0, activeServicesCount: 0 } })
    }
    case 'list-clusters':
      return json({ clusterArns: a.clusters.map(clusterArn) })
    case 'register-task-definition': {
      const input = flag(w, '--cli-input-json')
      if (!input) return fail('aws: error: in this lab register the task definition from the project file: --cli-input-json file://taskdef.json')
      const file = input.replace(/^file:\/\//, '')
      if (!(file in h.files)) return fail(`Error parsing parameter '--cli-input-json': Unable to load paramfile ${input}: [Errno 2] No such file or directory: '${file}'`)
      let def: { family: string; cpu: string; memory: string; containerDefinitions: { image: string }[] }
      try {
        def = JSON.parse(h.files[file])
      } catch {
        return fail(`Error parsing parameter '--cli-input-json': Invalid JSON`)
      }
      const revision = a.taskDefs.filter((t) => t.family === def.family).length + 1
      a.taskDefs.push({ family: def.family, revision, image: def.containerDefinitions[0].image, cpu: def.cpu, memory: def.memory })
      h.events.push('ecs-taskdef')
      return [
        ...json({
          taskDefinition: {
            taskDefinitionArn: taskDefArn(def.family, revision),
            family: def.family,
            revision,
            status: 'ACTIVE',
            cpu: def.cpu,
            memory: def.memory,
            networkMode: 'awsvpc',
            requiresCompatibilities: ['FARGATE'],
          },
        }),
        note('taskDef', `${def.family}:${revision}`),
      ]
    }
    case 'create-service': {
      const name = flag(w, '--service-name')
      const tdRef = flag(w, '--task-definition')
      if (!name || !tdRef) return fail('aws: error: the following arguments are required: --service-name, --task-definition')
      if (!a.clusters.includes(cluster)) return awsErr('ClusterNotFoundException', 'CreateService', 'Cluster not found.')
      const td = findTaskDef(a, tdRef)
      if (!td) return awsErr('ClientException', 'CreateService', 'Unable to describe task definition.')
      const launch = flag(w, '--launch-type') ?? 'EC2'
      if (launch !== 'FARGATE') return [...awsErr('InvalidParameterException', 'CreateService', `Task definition does not support launch_type ${launch}.`), note('launchType')]
      if (!flag(w, '--network-configuration')) return awsErr('InvalidParameterException', 'CreateService', "Network Configuration must be provided when networkMode 'awsvpc' is specified.")
      if (findSvc(name)) return awsErr('InvalidParameterException', 'CreateService', 'Creation of service was not idempotent.')
      const desired = Math.max(0, Number(flag(w, '--desired-count') ?? 1) || 0)
      const svc: EcsService = { cluster, name, taskDefinition: `${td.family}:${td.revision}`, desired, running: 0, updatedAt: h.clock, seq: ++h.seq }
      a.services.push(svc)
      if (!a.logGroups.includes('/ecs/my-app')) a.logGroups.push('/ecs/my-app')
      h.events.push('ecs-service')
      return [...json({ service: serviceJson(h, svc, 'pending') }), note('tasksPending')]
    }
    case 'describe-services': {
      const names = w.slice(w.indexOf('--services') + 1).filter((x) => !x.startsWith('-'))
      if (!w.includes('--services') || !names.length) return fail('aws: error: the following arguments are required: --services')
      if (!a.clusters.includes(cluster)) return awsErr('ClusterNotFoundException', 'DescribeServices', 'Cluster not found.')
      const lines: Line[] = []
      const found = names.map((n) => findSvc(n)).filter((x): x is EcsService => !!x)
      const states = found.map((svc) => settle(h, svc))
      lines.push(...json({ services: found.map((svc, i) => serviceJson(h, svc, states[i])), failures: names.filter((n) => !findSvc(n)).map((n) => ({ arn: n, reason: 'MISSING' })) }))
      found.forEach((svc, i) => {
        if (states[i] === 'pullFailed') lines.push(note('pullFailed'))
        else if (states[i] === 'pending') lines.push(note('tasksPending'))
        else {
          h.events.push(`ecs-running:${svc.running}`)
          lines.push(note('tasksRunning', String(svc.running)))
        }
      })
      return lines
    }
    case 'list-services':
      return json({ serviceArns: a.services.filter((s) => s.cluster === cluster).map((s) => `arn:aws:ecs:${LAB_REGION}:${LAB_ACCOUNT}:service/${cluster}/${s.name}`) })
    case 'list-tasks': {
      const svc = findSvc(flag(w, '--service-name'))
      const list = svc ? (settle(h, svc), taskIds(svc)) : a.services.filter((s) => s.cluster === cluster).flatMap((s) => (settle(h, s), taskIds(s)))
      return json({ taskArns: list.map((id) => `arn:aws:ecs:${LAB_REGION}:${LAB_ACCOUNT}:task/${cluster}/${id}`) })
    }
    case 'update-service': {
      const svc = findSvc(flag(w, '--service'))
      if (!svc) return awsErr('ServiceNotFoundException', 'UpdateService', 'Service not found.')
      const count = flag(w, '--desired-count')
      if (count !== undefined) {
        settle(h, svc)
        svc.desired = Math.max(0, Number(count) || 0)
        svc.updatedAt = h.clock
        if (svc.running > svc.desired) svc.running = svc.desired
        h.events.push(`ecs-scaled:${svc.desired}`)
      }
      if (w.includes('--force-new-deployment')) svc.updatedAt = h.clock
      return [...json({ service: serviceJson(h, svc, 'pending') }), note('tasksPending')]
    }
    case 'delete-service': {
      const svc = findSvc(flag(w, '--service'))
      if (!svc) return awsErr('ServiceNotFoundException', 'DeleteService', 'Service not found.')
      settle(h, svc)
      if (svc.desired > 0 && !w.includes('--force')) return awsErr('InvalidParameterException', 'DeleteService', 'The service cannot be stopped while it is scaled above 0.')
      a.services = a.services.filter((s) => s !== svc)
      h.events.push('ecs-delete-service')
      return json({ service: { serviceName: svc.name, status: 'DRAINING', desiredCount: 0, runningCount: svc.running } })
    }
    case 'delete-cluster': {
      if (!a.clusters.includes(cluster)) return awsErr('ClusterNotFoundException', 'DeleteCluster', 'Cluster not found.')
      if (a.services.some((s) => s.cluster === cluster)) return awsErr('ClusterContainsServicesException', 'DeleteCluster', 'The Cluster cannot be deleted while Services are active.')
      a.clusters = a.clusters.filter((c) => c !== cluster)
      h.events.push('ecs-delete-cluster')
      return json({ cluster: { clusterArn: clusterArn(cluster), clusterName: cluster, status: 'INACTIVE' } })
    }
  }
  return [note('awsUnknown', `aws ecs ${op ?? ''}`.trim())]
}

function logs(h: Host, op: string | undefined, w: string[]): Line[] {
  if (op !== 'tail') return [note('awsUnknown', `aws logs ${op ?? ''}`.trim())]
  const group = w.find((x) => x.startsWith('/'))
  if (!group) return fail('aws: error: the following arguments are required: group_name')
  if (!h.aws.logGroups.includes(group)) return awsErr('ResourceNotFoundException', 'FilterLogEvents', 'The specified log group does not exist.')
  const lines = h.aws.services.flatMap((svc) => {
    settle(h, svc)
    return taskIds(svc).map((id, i) => `${iso(h.clock - 50_000 + i * 900)} ecs/web/${id} Server listening on port 3000`)
  })
  h.events.push('logs-tail')
  return lines.length ? out(...lines) : [note('noLogs')]
}

/** Handles one `aws ...` command line. */
export function awsCmd(h: Host, words: string[]): Line[] {
  const [, svc, op, ...rest] = words
  const w = [op ?? '', ...rest]
  switch (svc) {
    case undefined:
    case 'help':
      return out('usage: aws <command> <subcommand> [parameters]', '', 'In this lab: sts get-caller-identity, ecr, ecs, logs tail', 'Every call is simulated against a practice account. Nothing is created on AWS.')
    case '--version':
      return out('aws-cli/2.27.0 Python/3.13 (simulated lab)')
    case 'configure':
      return [note('noLongKeys')]
    case 'sts':
      if (op !== 'get-caller-identity') return [note('awsUnknown', `aws sts ${op ?? ''}`.trim())]
      h.events.push('sts')
      return [
        ...jsonLines({ UserId: `AROA${hex(5, 16).toUpperCase()}:learner`, Account: LAB_ACCOUNT, Arn: `arn:aws:sts::${LAB_ACCOUNT}:assumed-role/SahabaLabRole/learner` }).map((t): Line => ({ kind: 'out', text: t })),
        note('tempCreds'),
      ]
    case 'ecr':
      return ecr(h, op, w)
    case 'ecs':
      return ecs(h, op, w)
    case 'logs':
      return logs(h, op, w)
  }
  return [note('awsUnknown', `aws ${svc}`)]
}
