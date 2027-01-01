/**
 * A small Kubernetes simulator for the Kubernetes lab. It understands a useful subset of kubectl (and eksctl / aws eks
 * for the Amazon EKS missions) and answers in the shape the real tools print, against in-memory clusters: a local
 * practice cluster and, once created, a simulated EKS cluster on a fake AWS account. It never runs anything and never
 * creates anything on AWS. Learner-facing explanations are `note` keys mapped to Arabic strings in ar.ts.
 */
import { ECR_REGISTRY, LAB_ACCOUNT, LAB_REGION, flag, hex, pad, suffix, tokenize, type SimLine as Line } from './labShell'

export type K8sNoteKey =
  | 'created'
  | 'containerCreating'
  | 'podsReady'
  | 'selfHeal'
  | 'portForward'
  | 'lbPending'
  | 'lbLocal'
  | 'scaled'
  | 'rolledOut'
  | 'badImage'
  | 'undone'
  | 'base64'
  | 'decoded'
  | 'ecrLocal'
  | 'eksCreating'
  | 'eksReady'
  | 'eksContext'
  | 'eksCost'
  | 'eksDeleted'
  | 'lbOrphan'
  | 'hpa'
  | 'notKubectl'
  | 'unknown'
  | 'pipeOnly'
  | 'probeFail'
  | 'probeFixed'
  | 'helmRepo'
  | 'lbcInstalled'
  | 'saMissing'
  | 'noOidc'
  | 'saCreated'
  | 'ingressPending'
  | 'ingressNoController'
  | 'ingressReady'

export type SimLine = Line<K8sNoteKey>

export interface Pod {
  name: string
  owner: string
  hash: string
  image: string
  created: number
  node: string
  ip: string
  restarts: number
}

export interface Deployment {
  name: string
  image: string
  replicas: number
  revision: number
  hash: string
  history: { revision: number; image: string; hash: string }[]
  created: number
  env: Record<string, string>
  /** readinessProbe httpGet path, if the deployment has one */
  probe?: string
}

export interface Service {
  name: string
  type: 'ClusterIP' | 'NodePort' | 'LoadBalancer'
  port: number
  targetPort: number
  selector: string
  clusterIP: string
  nodePort?: number
  created: number
}

export interface Cluster {
  kind: 'local' | 'eks'
  name: string
  nodes: string[]
  deployments: Deployment[]
  pods: Pod[]
  services: Service[]
  secrets: Record<string, Record<string, string>>
  configmaps: Record<string, Record<string, string>>
  hpas: string[]
  helm: Record<string, { chart: string; namespace: string; revision: number; values: string[]; at: number }>
  serviceAccounts: string[]
  ingresses: { name: string; service: string; created: number }[]
  /** eksctl --with-oidc: needed for IAM roles for service accounts */
  oidc: boolean
}

export interface K8sState {
  files: Record<string, string>
  events: string[]
  clock: number
  seq: number
  clusters: Record<string, Cluster>
  /** kubeconfig contexts: context name -> cluster key */
  contexts: Record<string, string>
  context: string
  forwards: Record<string, { cluster: string; service: string; port: number }>
  helmRepos: string[]
}

const LOCAL = 'kind-lab'
const START_MS = 120_000
const APP_IMAGE = `${ECR_REGISTRY}/my-app:latest`
const GOOD_IMAGES = new Set(['nginx', 'nginx:latest', 'nginx:1.27', 'nginx:1.28', 'nginx:alpine', 'httpd', 'httpd:2.4', APP_IMAGE])

export const K8S_FILES: Record<string, string> = {
  'deployment.yaml': `apiVersion: apps/v1
kind: Deployment
metadata:
  name: my-app
spec:
  replicas: 3
  selector:
    matchLabels:
      app: my-app
  template:
    metadata:
      labels:
        app: my-app
    spec:
      containers:
        - name: web
          # The image you pushed to Amazon ECR in the Docker lab
          image: ${APP_IMAGE}
          ports:
            - containerPort: 3000
          env:
            - name: APP_ENV
              value: production
          resources:
            requests:
              cpu: 250m
              memory: 256Mi
            limits:
              memory: 512Mi
          readinessProbe:
            httpGet:
              path: /
              port: 3000`,
  'service.yaml': `apiVersion: v1
kind: Service
metadata:
  name: my-app
spec:
  # On EKS this asks AWS for a load balancer with a public address
  type: LoadBalancer
  selector:
    app: my-app
  ports:
    - port: 80
      targetPort: 3000`,
  'cluster.yaml': `# eksctl config: the same cluster as "eksctl create cluster --name sahaba --nodes 2 --with-oidc"
apiVersion: eksctl.io/v1alpha5
kind: ClusterConfig
metadata:
  name: sahaba
  region: ${LAB_REGION}
iam:
  withOIDC: true
managedNodeGroups:
  - name: ng-1
    instanceType: t3.medium
    desiredCapacity: 2
    minSize: 2
    maxSize: 4`,
  'ingress.yaml': `apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: my-app
  annotations:
    # Handled by the AWS Load Balancer Controller: one Application Load Balancer
    alb.ingress.kubernetes.io/scheme: internet-facing
    alb.ingress.kubernetes.io/target-type: ip
spec:
  ingressClassName: alb
  rules:
    - http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: my-app
                port:
                  number: 80`,
  'probes/api.yaml': `apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  replicas: 2
  selector:
    matchLabels:
      app: api
  template:
    metadata:
      labels:
        app: api
    spec:
      containers:
        - name: api
          image: nginx:1.28
          readinessProbe:
            httpGet:
              # nginx has no /healthz page, so this check always fails
              path: /healthz
              port: 80
---
apiVersion: v1
kind: Service
metadata:
  name: api
spec:
  selector:
    app: api
  ports:
    - port: 80`,
  'probes/api-fixed.yaml': `apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  replicas: 2
  selector:
    matchLabels:
      app: api
  template:
    metadata:
      labels:
        app: api
    spec:
      containers:
        - name: api
          image: nginx:1.28
          readinessProbe:
            httpGet:
              path: /
              port: 80`,
}

function newCluster(kind: Cluster['kind'], name: string): Cluster {
  const nodes = kind === 'local' ? ['lab-control-plane', 'lab-worker', 'lab-worker2'] : ['ip-192-168-12-34.ec2.internal', 'ip-192-168-71-205.ec2.internal']
  return { kind, name, nodes, deployments: [], pods: [], services: [], secrets: {}, configmaps: {}, hpas: [], helm: {}, serviceAccounts: [], ingresses: [], oidc: false }
}

export function initialK8sState(): K8sState {
  return {
    files: { ...K8S_FILES },
    events: [],
    clock: 1_767_000_000_000,
    seq: 0,
    clusters: { [LOCAL]: newCluster('local', 'lab') },
    contexts: { [LOCAL]: LOCAL },
    context: LOCAL,
    forwards: {},
    helmRepos: [],
  }
}

const out = (...text: string[]): SimLine[] => text.map((t) => ({ kind: 'out', text: t }))
const fail = (text: string): SimLine[] => [{ kind: 'err', text }]
const note = (key: K8sNoteKey, arg?: string): SimLine => ({ kind: 'note', key, arg })

function age(now: number, then: number) {
  const s = Math.max(1, Math.round((now - then) / 1000))
  if (s < 120) return `${s}s`
  const m = Math.round(s / 60)
  return m < 120 ? `${m}m` : `${Math.round(m / 60)}h`
}

function cluster(s: K8sState) {
  return s.clusters[s.contexts[s.context]]
}

/** A local cluster has no AWS credentials, so it cannot pull the private ECR image; EKS nodes can, through their IAM role. */
const pullable = (c: Cluster | undefined, image: string) => GOOD_IMAGES.has(image) && !(image === APP_IMAGE && c?.kind === 'local')

function podStatus(s: K8sState, p: Pod) {
  const a = s.clock - p.created
  const c = Object.values(s.clusters).find((x) => x.pods.includes(p))
  if (!pullable(c, p.image)) return a < 60_000 ? 'ContainerCreating' : a < 180_000 ? 'ErrImagePull' : 'ImagePullBackOff'
  return a < START_MS ? 'ContainerCreating' : 'Running'
}

/** nginx answers 200 only on paths it serves; the lab's apps serve "/" */
const probeOk = (d: Deployment | undefined) => !d?.probe || d.probe === '/'
function ownerOf(s: K8sState, p: Pod) {
  for (const c of Object.values(s.clusters)) if (c.pods.includes(p)) return c.deployments.find((d) => d.name === p.owner)
  return undefined
}
const isReady = (s: K8sState, p: Pod) => podStatus(s, p) === 'Running' && probeOk(ownerOf(s, p))

function makePod(s: K8sState, c: Cluster, d: Deployment, image = d.image, hash = d.hash): Pod {
  const n = ++s.seq
  const workers = c.nodes.filter((x) => !x.endsWith('control-plane'))
  const ip = c.kind === 'local' ? `10.244.${(n % 2) + 1}.${n + 4}` : `192.168.${((n * 37) % 90) + 10}.${((n * 53) % 200) + 20}`
  return { name: `${d.name}-${hash}-${suffix(n * 7 + d.name.length, 5)}`, owner: d.name, hash, image, created: s.clock, node: workers[n % workers.length], ip, restarts: 0 }
}

/** Keeps the pod count of each deployment at its replicas, like the ReplicaSet controller. */
function reconcile(s: K8sState, c: Cluster, d: Deployment) {
  const mine = c.pods.filter((p) => p.owner === d.name && p.hash === d.hash)
  for (let i = mine.length; i < d.replicas; i++) c.pods.push(makePod(s, c, d))
  if (mine.length > d.replicas) {
    const drop = new Set(mine.slice(d.replicas).map((p) => p.name))
    c.pods = c.pods.filter((p) => !drop.has(p.name))
  }
}

function recordReady(s: K8sState, c: Cluster) {
  for (const d of c.deployments) {
    const pods = c.pods.filter((p) => p.owner === d.name)
    if (pods.length === d.replicas && pods.every((p) => p.hash === d.hash && isReady(s, p))) s.events.push(`pods-ready:${d.name}:${c.kind}`)
  }
}

function findPod(c: Cluster, ref: string) {
  return c.pods.find((p) => p.name === ref) ?? c.pods.find((p) => p.name.startsWith(ref))
}

function stripType(ref: string | undefined, ...types: string[]) {
  if (!ref) return undefined
  const i = ref.indexOf('/')
  return i > 0 && types.includes(ref.slice(0, i)) ? ref.slice(i + 1) : ref
}

function lbHost(svc: Service) {
  return `a${hex(svc.name.length * 131 + svc.created / 60_000, 31)}-${((svc.created / 60_000) % 900000000) | 0}.${LAB_REGION}.elb.amazonaws.com`
}

/** The AWS Load Balancer Controller is installed and has its IAM role (IRSA): only then it can create load balancers */
const lbController = (c: Cluster) => Object.values(c.helm).some((r) => r.chart === 'eks/aws-load-balancer-controller')
const lbControllerWorks = (c: Cluster) => lbController(c) && c.serviceAccounts.includes('aws-load-balancer-controller')

function ingressHost(ing: { name: string; created: number }) {
  return `k8s-default-${ing.name.replace(/-/g, '')}-${hex(ing.created / 60_000 + 7, 10)}-${((ing.created / 60_000) % 900000000) | 0}.${LAB_REGION}.elb.amazonaws.com`
}
/** The ALB gets an address once the working controller has seen the Ingress (a little after both exist) */
function ingressAddress(s: K8sState, c: Cluster, ing: { name: string; created: number }) {
  if (c.kind !== 'eks' || !lbControllerWorks(c)) return ''
  const since = Math.max(ing.created, ...Object.values(c.helm).map((r) => r.at ?? 0))
  return s.clock - since >= START_MS ? ingressHost(ing) : ''
}

function lbReady(s: K8sState, svc: Service) {
  return s.clock - svc.created >= START_MS
}

function externalIp(s: K8sState, c: Cluster, svc: Service) {
  if (svc.type !== 'LoadBalancer') return '<none>'
  if (c.kind === 'local' || !lbReady(s, svc)) return '<pending>'
  return lbHost(svc)
}

/* ------------------------------------------------------------------ get ------------------------------------------------------------------ */

function getPods(s: K8sState, c: Cluster, wide: boolean, system: boolean): SimLine[] {
  if (system) {
    const lbc = lbControllerWorks(c) ? ['aws-load-balancer-controller-7d9f8c6b4-k2x8q', 'aws-load-balancer-controller-7d9f8c6b4-v5m3n'] : []
    const sys =
      c.kind === 'eks'
        ? [...lbc, 'aws-node-7xk2p', 'aws-node-m4q9d', 'coredns-6b9575c64c-2hxlw', 'coredns-6b9575c64c-tq8vz', 'kube-proxy-5rj8n', 'kube-proxy-w2c6k']
        : [
            'coredns-668d6bf9bc-4fz2l',
            'coredns-668d6bf9bc-r9x7k',
            'etcd-lab-control-plane',
            'kube-apiserver-lab-control-plane',
            'kube-controller-manager-lab-control-plane',
            'kube-proxy-8hd2m',
            'kube-scheduler-lab-control-plane',
          ]
    return out(pad(['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE'], [44, 8, 10, 11]), ...sys.map((n) => pad([n, '1/1', 'Running', '0', '3h'], [44, 8, 10, 11])))
  }
  if (!c.pods.length) return out('No resources found in default namespace.')
  const w = [Math.max(...c.pods.map((p) => p.name.length)) + 3, 8, 19, 11, 7]
  const head = ['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE', ...(wide ? ['IP', 'NODE'] : [])]
  const ww = wide ? [...w, 7, 16] : w
  const lines = out(
    pad(head, ww),
    ...c.pods.map((p) => {
      const st = podStatus(s, p)
      return pad([p.name, isReady(s, p) ? '1/1' : '0/1', st, String(p.restarts), age(s.clock, p.created), ...(wide ? [st === 'ContainerCreating' ? '<none>' : p.ip, p.node] : [])], ww)
    }),
  )
  recordReady(s, c)
  const states = c.pods.map((p) => podStatus(s, p))
  if (states.includes('ErrImagePull') || states.includes('ImagePullBackOff')) {
    const bad = c.pods.find((p) => ['ErrImagePull', 'ImagePullBackOff'].includes(podStatus(s, p)))
    lines.push(note(bad?.image === APP_IMAGE && c.kind === 'local' ? 'ecrLocal' : 'badImage', bad?.name))
  } else if (states.includes('ContainerCreating')) lines.push(note('containerCreating'))
  else {
    const unready = c.pods.find((p) => podStatus(s, p) === 'Running' && !isReady(s, p))
    if (unready) {
      s.events.push(`probe-fail-seen:${unready.owner}`)
      lines.push(note('probeFail', unready.name))
    }
  }
  return lines
}

function getDeployments(s: K8sState, c: Cluster): SimLine[] {
  if (!c.deployments.length) return out('No resources found in default namespace.')
  return out(
    pad(['NAME', 'READY', 'UP-TO-DATE', 'AVAILABLE', 'AGE'], [12, 8, 13, 12]),
    ...c.deployments.map((d) => {
      const pods = c.pods.filter((p) => p.owner === d.name)
      const ready = pods.filter((p) => isReady(s, p)).length
      const upToDate = pods.filter((p) => p.hash === d.hash).length
      return pad([d.name, `${Math.min(ready, d.replicas)}/${d.replicas}`, String(upToDate), String(Math.min(ready, d.replicas)), age(s.clock, d.created)], [12, 8, 13, 12])
    }),
  )
}

function getServices(s: K8sState, c: Cluster): SimLine[] {
  const kube: Service = { name: 'kubernetes', type: 'ClusterIP', port: 443, targetPort: 443, selector: '', clusterIP: c.kind === 'eks' ? '10.100.0.1' : '10.96.0.1', created: s.clock - 10_800_000 }
  const all = [kube, ...c.services]
  const ips = all.map((v) => externalIp(s, c, v))
  const w = [12, 14, Math.max(13, ...all.map((v) => v.clusterIP.length + 3)), Math.max(13, ...ips.map((x) => x.length + 3)), 14]
  const lines = out(
    pad(['NAME', 'TYPE', 'CLUSTER-IP', 'EXTERNAL-IP', 'PORT(S)', 'AGE'], w),
    ...all.map((v, i) => pad([v.name, v.type, v.clusterIP, ips[i], `${v.port}${v.nodePort ? `:${v.nodePort}` : ''}/TCP`, v.name === 'kubernetes' ? '3h' : age(s.clock, v.created)], w)),
  )
  const lbs = c.services.filter((v) => v.type === 'LoadBalancer')
  if (lbs.length && c.kind === 'local') lines.push(note('lbLocal'))
  else if (lbs.some((v) => !lbReady(s, v))) lines.push(note('lbPending'))
  return lines
}

function getCmd(s: K8sState, c: Cluster, w: string[]): SimLine[] {
  const what = w.find((x) => !x.startsWith('-'))
  const name = w.filter((x) => !x.startsWith('-'))[1]
  const wide = flag(w, '-o', '--output') === 'wide'
  const yaml = flag(w, '-o', '--output') === 'yaml'
  const ns = flag(w, '-n', '--namespace')
  const system = ns === 'kube-system' || w.includes('-A') || w.includes('--all-namespaces')
  switch (what) {
    case 'nodes':
    case 'node':
    case 'no':
      if (c.kind === 'eks') s.events.push('eks-nodes')
      return out(
        pad(['NAME', 'STATUS', 'ROLES', 'AGE', 'VERSION'], [34, 8, 15, 6]),
        ...c.nodes.map((n) => pad([n, 'Ready', n.endsWith('control-plane') ? 'control-plane' : '<none>', c.kind === 'eks' ? '4m' : '3h', c.kind === 'eks' ? 'v1.36.2-eks-3a1f9c2' : 'v1.36.2'], [34, 8, 15, 6])),
      )
    case 'pods':
    case 'pod':
    case 'po':
      return getPods(s, c, wide, system)
    case 'deployments':
    case 'deployment':
    case 'deploy':
      return getDeployments(s, c)
    case 'services':
    case 'service':
    case 'svc': {
      const jp = flag(w, '-o', '--output') ?? ''
      if (name && jp.startsWith('jsonpath')) {
        const svc = c.services.find((v) => v.name === name)
        if (!svc) return fail(`Error from server (NotFound): services "${name}" not found`)
        const ip = externalIp(s, c, svc)
        return out(jp.includes('hostname') && ip.endsWith('.amazonaws.com') ? ip : '')
      }
      return getServices(s, c)
    }
    case 'all':
      return [...getPods(s, c, false, false).filter((l) => l.kind !== 'note'), ...out(''), ...getServices(s, c).filter((l) => l.kind !== 'note'), ...out(''), ...getDeployments(s, c)]
    case 'secrets':
    case 'secret': {
      if (name) {
        const sec = c.secrets[name]
        if (!sec) return fail(`Error from server (NotFound): secrets "${name}" not found`)
        if (!yaml) return out(pad(['NAME', 'TYPE', 'DATA', 'AGE'], [10, 8, 6]), pad([name, 'Opaque', String(Object.keys(sec).length), '1m'], [10, 8, 6]))
        s.events.push('secret-yaml')
        return [
          ...out('apiVersion: v1', 'data:', ...Object.entries(sec).map(([k, v]) => `  ${k}: ${btoa(v)}`), 'kind: Secret', 'metadata:', `  name: ${name}`, '  namespace: default', 'type: Opaque'),
          note('base64', btoa(Object.values(sec)[0] ?? '')),
        ]
      }
      const names = Object.keys(c.secrets)
      return names.length
        ? out(pad(['NAME', 'TYPE', 'DATA', 'AGE'], [10, 8, 6]), ...names.map((n) => pad([n, 'Opaque', String(Object.keys(c.secrets[n]).length), '1m'], [10, 8, 6])))
        : out('No resources found in default namespace.')
    }
    case 'configmaps':
    case 'configmap':
    case 'cm': {
      if (name && yaml) {
        const cm = c.configmaps[name]
        if (!cm) return fail(`Error from server (NotFound): configmaps "${name}" not found`)
        return out('apiVersion: v1', 'data:', ...Object.entries(cm).map(([k, v]) => `  ${k}: ${v}`), 'kind: ConfigMap', 'metadata:', `  name: ${name}`)
      }
      const names = ['kube-root-ca.crt', ...Object.keys(c.configmaps)]
      return out(pad(['NAME', 'DATA', 'AGE'], [18, 6]), ...names.map((n) => pad([n, n === 'kube-root-ca.crt' ? '1' : String(Object.keys(c.configmaps[n]).length), n === 'kube-root-ca.crt' ? '3h' : '1m'], [18, 6])))
    }
    case 'hpa':
      return c.hpas.length
        ? out(
            pad(['NAME', 'REFERENCE', 'TARGETS', 'MINPODS', 'MAXPODS', 'REPLICAS'], [8, 18, 22, 9, 9]),
            ...c.hpas.map((h) => pad([h, `Deployment/${h}`, 'cpu: <unknown>/50%', '2', '10', String(c.deployments.find((d) => d.name === h)?.replicas ?? 0)], [8, 18, 22, 9, 9])),
          )
        : out('No resources found in default namespace.')
    case 'ingress':
    case 'ingresses':
    case 'ing': {
      const jp = flag(w, '-o', '--output') ?? ''
      const list = name ? c.ingresses.filter((x) => x.name === name) : c.ingresses
      if (name && !list.length) return fail(`Error from server (NotFound): ingresses.networking.k8s.io "${name}" not found`)
      if (name && jp.startsWith('jsonpath')) return out(ingressAddress(s, c, list[0]))
      if (!list.length) return out('No resources found in default namespace.')
      const addrs = list.map((x) => ingressAddress(s, c, x))
      const w2 = [10, 7, 7, Math.max(10, ...addrs.map((a) => a.length + 3)), 7]
      const lines = out(pad(['NAME', 'CLASS', 'HOSTS', 'ADDRESS', 'PORTS', 'AGE'], w2), ...list.map((x, i) => pad([x.name, 'alb', '*', addrs[i], '80', age(s.clock, x.created)], w2)))
      if (addrs.every(Boolean)) {
        s.events.push('ingress-address')
        lines.push(note('ingressReady'))
      } else lines.push(note(c.kind === 'eks' && lbController(c) ? (lbControllerWorks(c) ? 'ingressPending' : 'saMissing') : 'ingressNoController'))
      return lines
    }
    case 'endpoints':
    case 'ep': {
      const list = name ? c.services.filter((v) => v.name === name) : c.services
      if (name && !list.length) return fail(`Error from server (NotFound): endpoints "${name}" not found`)
      return out(
        pad(['NAME', 'ENDPOINTS', 'AGE'], [12, 44]),
        ...list.map((v) => {
          const ips = c.pods.filter((p) => p.owner === v.selector && isReady(s, p)).map((p) => `${p.ip}:${v.targetPort}`)
          if (v.name === 'api' && ips.length) s.events.push('endpoints-ok:api')
          return pad([v.name, ips.length ? ips.slice(0, 3).join(',') + (ips.length > 3 ? ` + ${ips.length - 3} more...` : '') : '<none>', age(s.clock, v.created)], [12, 44])
        }),
      )
    }
    case 'namespaces':
    case 'ns':
      return out('NAME              STATUS   AGE', 'default           Active   3h', 'kube-node-lease   Active   3h', 'kube-public       Active   3h', 'kube-system       Active   3h')
  }
  return fail(`error: the server doesn't have a resource type "${what ?? ''}"`)
}

/* ------------------------------------------------------------ create & change ------------------------------------------------------------ */

function createDeployment(s: K8sState, c: Cluster, name: string, image: string, replicas: number, env: Record<string, string> = {}): Deployment {
  const hash = suffix(name.length * 11 + image.length + s.seq, 10)
  const d: Deployment = { name, image, replicas, revision: 1, hash, history: [{ revision: 1, image, hash }], created: s.clock, env }
  c.deployments.push(d)
  reconcile(s, c, d)
  return d
}

function createService(s: K8sState, c: Cluster, name: string, type: Service['type'], port: number, targetPort: number): Service {
  const n = c.services.length + 1
  const svc: Service = {
    name,
    type,
    port,
    targetPort,
    selector: name,
    clusterIP: c.kind === 'eks' ? `10.100.${40 + n}.${(n * 89) % 250}` : `10.96.${120 + n}.${(n * 77) % 250}`,
    nodePort: type === 'ClusterIP' ? undefined : 30000 + ((name.length * 977 + n * 131) % 2767),
    created: s.clock,
  }
  c.services.push(svc)
  return svc
}

function setImage(s: K8sState, c: Cluster, d: Deployment, image: string): SimLine[] {
  if (image === d.image) return out(`deployment.apps/${d.name} image updated`)
  d.revision = Math.max(...d.history.map((h) => h.revision)) + 1
  d.image = image
  d.hash = suffix(d.revision * 17 + image.length + s.seq, 10)
  d.history.push({ revision: d.revision, image, hash: d.hash })
  if (pullable(c, image)) {
    // A rolling update: new pods replace the old ones (the old ones are gone once the new ones are ready)
    c.pods = c.pods.filter((p) => p.owner !== d.name)
    reconcile(s, c, d)
  } else {
    // maxUnavailable rounds down to 0 for 3 replicas: the old pods keep serving while one new pod fails to start
    c.pods.push(makePod(s, c, d))
    s.events.push(`bad-image:${d.name}`)
  }
  return out(`deployment.apps/${d.name} image updated`)
}

function rolloutCmd(s: K8sState, c: Cluster, w: string[]): SimLine[] {
  const [action, ref] = w
  const name = stripType(ref, 'deployment', 'deploy', 'deployments', 'deployment.apps')
  const d = c.deployments.find((x) => x.name === name)
  if (!d) return fail(`Error from server (NotFound): deployments.apps "${name ?? ''}" not found`)
  if (action === 'status') {
    const pods = () => c.pods.filter((p) => p.owner === d.name)
    const broken = pods().some((p) => p.hash === d.hash && !pullable(c, p.image))
    if (broken) {
      s.clock += 120_000
      return [...out(`Waiting for deployment "${d.name}" rollout to finish: 1 out of ${d.replicas} new replicas have been updated...`), note('badImage', pods().find((p) => p.hash === d.hash)?.name)]
    }
    if (!probeOk(d)) {
      s.clock = Math.max(s.clock, ...pods().map((p) => p.created + START_MS))
      s.events.push(`probe-fail-seen:${d.name}`)
      return [...out(`Waiting for deployment "${d.name}" rollout to finish: 0 of ${d.replicas} updated replicas are available...`), note('probeFail', pods()[0]?.name)]
    }
    const lines: SimLine[] = []
    if (pods().some((p) => !isReady(s, p))) {
      for (let i = 0; i < d.replicas; i++) lines.push(...out(`Waiting for deployment "${d.name}" rollout to finish: ${i} of ${d.replicas} updated replicas are available...`))
      s.clock = Math.max(s.clock, ...pods().map((p) => p.created + START_MS))
    }
    lines.push(...out(`deployment "${d.name}" successfully rolled out`))
    recordReady(s, c)
    if (d.revision > 1) s.events.push(`rolled-out:${d.name}`)
    lines.push(note('rolledOut', d.name))
    return lines
  }
  if (action === 'history') return out(`deployment.apps/${d.name}`, 'REVISION  CHANGE-CAUSE', ...d.history.slice(-10).map((h) => `${String(h.revision).padEnd(10)}<none>`), '', `(current image: ${d.image})`)
  if (action === 'undo') {
    if (d.history.length < 2) return fail(`error: no rollout history found for deployment "${d.name}"`)
    const prev = d.history[d.history.length - 2]
    d.history = d.history.filter((h) => h !== prev)
    d.revision = Math.max(...d.history.map((h) => h.revision), prev.revision) + 1
    d.history.push({ revision: d.revision, image: prev.image, hash: prev.hash })
    d.image = prev.image
    d.hash = prev.hash
    c.pods = c.pods.filter((p) => p.owner !== d.name || p.hash === d.hash)
    reconcile(s, c, d)
    s.events.push(`undo:${d.name}`)
    return [...out(`deployment.apps/${d.name} rolled back`), note('undone')]
  }
  if (action === 'restart') {
    c.pods = c.pods.filter((p) => p.owner !== d.name)
    reconcile(s, c, d)
    return out(`deployment.apps/${d.name} restarted`)
  }
  return fail(`error: unknown command "rollout ${action ?? ''}"`)
}

const FILE_OBJECTS: Record<string, 'deployment' | 'service' | 'ingress' | 'probe' | 'probeFix'> = {
  'deployment.yaml': 'deployment',
  'service.yaml': 'service',
  'ingress.yaml': 'ingress',
  'probes/api.yaml': 'probe',
  'probes/api-fixed.yaml': 'probeFix',
}
/** "kubectl apply -f ." reads the top folder only, like kubectl without --recursive */
const TOP_FILES = Object.keys(FILE_OBJECTS).filter((f) => !f.includes('/'))

function applyIngress(s: K8sState, c: Cluster, remove: boolean): SimLine[] {
  const ing = c.ingresses.find((x) => x.name === 'my-app')
  if (remove) {
    if (!ing) return fail('Error from server (NotFound): error when deleting "ingress.yaml": ingresses.networking.k8s.io "my-app" not found')
    c.ingresses = c.ingresses.filter((x) => x !== ing)
    return out('ingress.networking.k8s.io "my-app" deleted')
  }
  if (ing) return out('ingress.networking.k8s.io/my-app unchanged')
  c.ingresses.push({ name: 'my-app', service: 'my-app', created: s.clock })
  return [...out('ingress.networking.k8s.io/my-app created'), note(c.kind === 'eks' && lbController(c) ? (lbControllerWorks(c) ? 'ingressPending' : 'saMissing') : 'ingressNoController')]
}

function applyProbe(s: K8sState, c: Cluster, fixed: boolean, remove: boolean): SimLine[] {
  const d = c.deployments.find((x) => x.name === 'api')
  if (remove) {
    if (!d) return fail('Error from server (NotFound): deployments.apps "api" not found')
    c.deployments = c.deployments.filter((x) => x !== d)
    c.pods = c.pods.filter((p) => p.owner !== 'api')
    if (!fixed) c.services = c.services.filter((v) => v.name !== 'api')
    return out('deployment.apps "api" deleted', ...(fixed ? [] : ['service "api" deleted']))
  }
  if (!d) {
    if (fixed) return fail('Error from server (NotFound): deployments.apps "api" not found. Apply probes/api.yaml first')
    const nd = createDeployment(s, c, 'api', 'nginx:1.28', 2)
    nd.probe = '/healthz'
    if (!c.services.some((v) => v.name === 'api')) createService(s, c, 'api', 'ClusterIP', 80, 80)
    return out('deployment.apps/api created', 'service/api created')
  }
  const probe = fixed ? '/' : '/healthz'
  if (d.probe === probe) return out('deployment.apps/api unchanged')
  // a changed pod template means a new ReplicaSet and fresh pods
  d.probe = probe
  d.revision += 1
  d.hash = suffix(d.revision * 29 + s.seq, 10)
  d.history.push({ revision: d.revision, image: d.image, hash: d.hash })
  c.pods = c.pods.filter((p) => p.owner !== 'api')
  reconcile(s, c, d)
  return [...out('deployment.apps/api configured'), ...(fixed ? [note('probeFixed')] : [])]
}

function applyFile(s: K8sState, c: Cluster, file: string, remove: boolean): SimLine[] {
  const kind = FILE_OBJECTS[file]
  if (!kind) return file in s.files ? fail(`error: ${file} is an eksctl config, use: eksctl create cluster -f ${file}`) : fail(`error: the path "${file}" does not exist`)
  if (kind === 'ingress') return applyIngress(s, c, remove)
  if (kind === 'probe' || kind === 'probeFix') return applyProbe(s, c, kind === 'probeFix', remove)
  if (kind === 'deployment') {
    const d = c.deployments.find((x) => x.name === 'my-app')
    if (remove) {
      if (!d) return fail('Error from server (NotFound): error when deleting "deployment.yaml": deployments.apps "my-app" not found')
      c.deployments = c.deployments.filter((x) => x !== d)
      c.pods = c.pods.filter((p) => p.owner !== 'my-app')
      return out('deployment.apps "my-app" deleted')
    }
    if (d) return out('deployment.apps/my-app unchanged')
    createDeployment(s, c, 'my-app', APP_IMAGE, 3, { APP_ENV: 'production' })
    s.events.push(`apply-deploy:${c.kind}`)
    return out('deployment.apps/my-app created')
  }
  const svc = c.services.find((x) => x.name === 'my-app')
  if (remove) {
    if (!svc) return fail('Error from server (NotFound): error when deleting "service.yaml": services "my-app" not found')
    c.services = c.services.filter((x) => x !== svc)
    if (c.kind === 'eks') s.events.push('eks-lb-svc-deleted')
    return out('service "my-app" deleted')
  }
  if (svc) return out('service/my-app unchanged')
  createService(s, c, 'my-app', 'LoadBalancer', 80, 3000)
  return out('service/my-app created')
}

/* ------------------------------------------------------------------ curl ------------------------------------------------------------------ */

function respond(s: K8sState, c: Cluster, svc: Service, via: string): SimLine[] {
  const d = c.deployments.find((x) => x.name === svc.selector)
  const ready = c.pods.filter((p) => p.owner === svc.selector && isReady(s, p))
  if (!d || !ready.length) return fail(via === 'lb' ? `curl: (52) Empty reply from server` : 'curl: (52) Empty reply from server (no ready pods behind the service)')
  s.events.push(`curl-ok:${svc.name}:${c.kind}`)
  if (ready[0].image === APP_IMAGE) return out(JSON.stringify({ message: 'Hello from Docker', env: d.env.APP_ENV ?? 'dev' }))
  if (ready[0].image.startsWith('httpd')) return out('<html><body><h1>It works!</h1></body></html>')
  return out('<!DOCTYPE html>', '<html>', '<head><title>Welcome to nginx!</title></head>', '<body>', '<h1>Welcome to nginx!</h1>', '</body>', '</html>')
}

function curl(s: K8sState, target: string | undefined): SimLine[] {
  if (!target) return fail('curl: try curl localhost:8080')
  const host = target.replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  if (!host) return fail('curl: (3) URL rejected: No host part in the URL')
  const local = host.match(/^(?:localhost|127\.0\.0\.1):(\d+)$/)
  if (local) {
    const f = s.forwards[local[1]]
    if (!f) return fail(`curl: (7) Failed to connect to localhost port ${local[1]}: Connection refused`)
    const c = s.clusters[f.cluster]
    const svc = c?.services.find((x) => x.name === f.service)
    if (!c || !svc) return fail('error: lost connection to pod')
    return respond(s, c, svc, 'forward')
  }
  for (const c of Object.values(s.clusters)) {
    const ing = host ? c.ingresses.find((x) => ingressAddress(s, c, x) === host) : undefined
    if (ing) {
      const svc = c.services.find((v) => v.name === ing.service)
      if (!svc) return out('<html><head><title>503 Service Temporarily Unavailable</title></head></html>')
      const r = respond(s, c, svc, 'lb')
      if (r.some((l) => l.kind === 'out')) s.events.push(`curl-ingress:${ing.name}`)
      return r
    }
    const svc = c.services.find((v) => v.type === 'LoadBalancer' && c.kind === 'eks' && lbHost(v) === host)
    if (svc) return lbReady(s, svc) ? respond(s, c, svc, 'lb') : fail(`curl: (6) Could not resolve host: ${host}`)
  }
  return fail(`curl: (6) Could not resolve host: ${host}`)
}

/* --------------------------------------------------------------- kubectl --------------------------------------------------------------- */

function kubectl(s: K8sState, w: string[]): SimLine[] {
  const c = cluster(s)
  const [sub, ...rest] = w
  const pos = rest.filter((x) => !x.startsWith('-'))
  switch (sub) {
    case undefined:
    case 'help':
    case '--help':
      return out(
        'kubectl controls the Kubernetes cluster manager.',
        '',
        'Basic: create, expose, run, set, get, explain, edit, delete',
        'Deploy: rollout, scale, autoscale',
        'Troubleshoot: describe, logs, port-forward',
        'Settings: apply -f, config',
        '',
        'Also in this lab: eksctl create cluster|iamserviceaccount, helm, aws eks update-kubeconfig, curl, echo <text> | base64 -d, clear',
      )
    case 'version':
      return out(`Client Version: v1.36.2`, `Server Version: ${c.kind === 'eks' ? 'v1.36.2-eks-3a1f9c2' : 'v1.36.2'}`, '(simulated lab)')
    case 'cluster-info':
      return out(
        c.kind === 'eks' ? `Kubernetes control plane is running at https://${hex(41, 32).toUpperCase()}.gr7.${LAB_REGION}.eks.amazonaws.com` : 'Kubernetes control plane is running at https://127.0.0.1:6443',
        'CoreDNS is running at .../api/v1/namespaces/kube-system/services/kube-dns:dns/proxy',
      )
    case 'config': {
      const [action, arg] = rest
      if (action === 'current-context') return out(s.context)
      if (action === 'get-contexts') return out(pad(['CURRENT', 'NAME', 'CLUSTER'], [10, 60]), ...Object.keys(s.contexts).map((k) => pad([k === s.context ? '*' : '', k, s.clusters[s.contexts[k]]?.name ?? ''], [10, 60])))
      if (action === 'use-context') {
        if (!arg || !s.contexts[arg]) return fail(`error: no context exists with the name: "${arg ?? ''}"`)
        s.context = arg
        return out(`Switched to context "${arg}".`)
      }
      return fail('error: in this lab use: kubectl config current-context | get-contexts | use-context NAME')
    }
    case 'get':
      return getCmd(s, c, rest)
    case 'create': {
      const [kind, name] = pos
      if (kind === 'deployment' || kind === 'deploy') {
        const image = flag(rest, '--image')
        if (!name || !image) return fail('error: required flag(s) "image" not set. Example: kubectl create deployment web --image=nginx --replicas=3')
        if (c.deployments.some((d) => d.name === name)) return fail(`error: failed to create deployment: deployments.apps "${name}" already exists`)
        const replicas = Math.max(1, Number(flag(rest, '--replicas') ?? 1) || 1)
        createDeployment(s, c, name, image, replicas)
        s.events.push(`deploy:${name}`)
        return [...out(`deployment.apps/${name} created`), note('created', name)]
      }
      if (kind === 'secret' || kind === 'configmap' || kind === 'cm') {
        const isSecret = kind === 'secret'
        const n = isSecret ? pos[2] : name
        if (isSecret && name !== 'generic') return fail('error: in this lab create generic secrets: kubectl create secret generic NAME --from-literal=key=value')
        const literals = rest.filter((x, i) => x.startsWith('--from-literal=') || rest[i - 1] === '--from-literal').map((x) => x.replace(/^--from-literal=/, ''))
        if (!n || !literals.length) return fail(`error: example: kubectl create ${isSecret ? 'secret generic db-pass' : 'configmap app-config'} --from-literal=key=value`)
        const data = Object.fromEntries(literals.filter((l) => l !== '--from-literal').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
        if (isSecret) {
          if (c.secrets[n]) return fail(`error: failed to create secret secrets "${n}" already exists`)
          c.secrets[n] = data
          s.events.push('secret-created')
          return out(`secret/${n} created`)
        }
        c.configmaps[n] = data
        return out(`configmap/${n} created`)
      }
      return fail(`error: in this lab create supports: deployment, secret generic, configmap`)
    }
    case 'apply':
    case 'delete': {
      const given = rest.flatMap((x, i) => (x === '-f' || x === '--filename' ? [rest[i + 1]] : x.startsWith('--filename=') ? [x.slice(11)] : [])).filter(Boolean)
      if (given.length) {
        const files = given.flatMap((f) => (f === '.' ? TOP_FILES : f === 'probes' || f === 'probes/' ? ['probes/api.yaml'] : [f]))
        return files.flatMap((f) => applyFile(s, c, f, sub === 'delete'))
      }
      const selector = flag(rest, '-l', '--selector')
      if (sub === 'delete' && selector && ['pod', 'pods', 'po'].includes(pos[0])) {
        const app = selector.replace(/^app=/, '')
        const gone = c.pods.filter((p) => p.owner === app)
        if (!gone.length) return out('No resources found')
        c.pods = c.pods.filter((p) => p.owner !== app)
        const d = c.deployments.find((x) => x.name === app)
        if (d) {
          reconcile(s, c, d)
          s.events.push(`self-heal:${d.name}`)
        }
        return [...out(...gone.map((p) => `pod "${p.name}" deleted`)), ...(d ? [note('selfHeal', d.name)] : [])]
      }
      if (sub === 'apply') return fail('error: must specify one of -f and -k')
      const [kind, name] = pos[0]?.includes('/') ? pos[0].split('/') : pos
      if (!name) return fail('error: resource(s) were provided, but no name was specified')
      if (['pod', 'pods', 'po'].includes(kind)) {
        const p = findPod(c, name)
        if (!p) return fail(`Error from server (NotFound): pods "${name}" not found`)
        c.pods = c.pods.filter((x) => x !== p)
        const d = c.deployments.find((x) => x.name === p.owner)
        if (d) {
          reconcile(s, c, d)
          s.events.push(`self-heal:${d.name}`)
          return [...out(`pod "${p.name}" deleted`), note('selfHeal', d.name)]
        }
        return out(`pod "${p.name}" deleted`)
      }
      if (['deployment', 'deployments', 'deploy'].includes(kind)) {
        if (!c.deployments.some((d) => d.name === name)) return fail(`Error from server (NotFound): deployments.apps "${name}" not found`)
        c.deployments = c.deployments.filter((d) => d.name !== name)
        c.pods = c.pods.filter((p) => p.owner !== name)
        c.hpas = c.hpas.filter((h) => h !== name)
        return out(`deployment.apps "${name}" deleted`)
      }
      if (['service', 'services', 'svc'].includes(kind)) {
        const svc = c.services.find((v) => v.name === name)
        if (!svc) return fail(`Error from server (NotFound): services "${name}" not found`)
        c.services = c.services.filter((v) => v !== svc)
        if (c.kind === 'eks' && svc.type === 'LoadBalancer') s.events.push('eks-lb-svc-deleted')
        return out(`service "${name}" deleted`)
      }
      if (['ingress', 'ingresses', 'ing'].includes(kind)) {
        if (!c.ingresses.some((x) => x.name === name)) return fail(`Error from server (NotFound): ingresses.networking.k8s.io "${name}" not found`)
        c.ingresses = c.ingresses.filter((x) => x.name !== name)
        return out(`ingress.networking.k8s.io "${name}" deleted`)
      }
      if (kind === 'secret' && c.secrets[name]) {
        delete c.secrets[name]
        return out(`secret "${name}" deleted`)
      }
      return fail(`Error from server (NotFound): ${kind} "${name}" not found`)
    }
    case 'expose': {
      const name = stripType(pos[0] === 'deployment' || pos[0] === 'deploy' ? pos[1] : pos[0], 'deployment', 'deploy')
      const d = c.deployments.find((x) => x.name === name)
      if (!d) return fail(`Error from server (NotFound): deployments.apps "${name ?? ''}" not found`)
      const port = Number(flag(rest, '--port'))
      if (!port) return fail("error: couldn't find port via --port flag or introspection. Example: kubectl expose deployment web --port=80")
      if (c.services.some((v) => v.name === d.name)) return fail(`Error from server (AlreadyExists): services "${d.name}" already exists`)
      const type = (flag(rest, '--type') ?? 'ClusterIP') as Service['type']
      if (!['ClusterIP', 'NodePort', 'LoadBalancer'].includes(type)) return fail(`error: invalid service type "${type}"`)
      createService(s, c, d.name, type, port, Number(flag(rest, '--target-port')) || port)
      s.events.push(`expose:${d.name}`)
      return [...out(`service/${d.name} exposed`), ...(type === 'LoadBalancer' && c.kind === 'local' ? [note('lbLocal')] : [])]
    }
    case 'port-forward': {
      const [target, map] = pos
      const name = stripType(target, 'svc', 'service')
      const svc = c.services.find((v) => v.name === name)
      if (!svc || !target?.match(/^(svc|service)\//)) return fail(`Error from server (NotFound): services "${name ?? ''}" not found. Example: kubectl port-forward svc/web 8080:80`)
      const [local, remote] = (map ?? '').split(':')
      if (!local || Number(remote || local) !== svc.port) return fail(`error: Service ${svc.name} does not have a service port ${remote || local || '?'}`)
      s.forwards[local] = { cluster: s.contexts[s.context], service: svc.name, port: svc.port }
      return [...out(`Forwarding from 127.0.0.1:${local} -> ${svc.targetPort}`, `Forwarding from [::1]:${local} -> ${svc.targetPort}`), note('portForward', local)]
    }
    case 'scale': {
      const name = stripType(pos[0] === 'deployment' || pos[0] === 'deploy' ? pos[1] : pos[0], 'deployment', 'deploy', 'deployments')
      const d = c.deployments.find((x) => x.name === name)
      if (!d) return fail(`Error from server (NotFound): deployments.apps "${name ?? ''}" not found`)
      const n = Number(flag(rest, '--replicas'))
      if (!Number.isInteger(n) || n < 0) return fail('error: required flag(s) "replicas" not set')
      d.replicas = n
      reconcile(s, c, d)
      s.events.push(`scaled:${d.name}`)
      return [...out(`deployment.apps/${d.name} scaled`), note('scaled', String(n))]
    }
    case 'autoscale': {
      const name = stripType(pos[0] === 'deployment' || pos[0] === 'deploy' ? pos[1] : pos[0], 'deployment', 'deploy')
      if (!c.deployments.some((d) => d.name === name)) return fail(`Error from server (NotFound): deployments.apps "${name ?? ''}" not found`)
      if (!c.hpas.includes(name!)) c.hpas.push(name!)
      return [...out(`horizontalpodautoscaler.autoscaling/${name} autoscaled`), note('hpa')]
    }
    case 'set': {
      if (pos[0] !== 'image') return fail('error: in this lab use: kubectl set image deployment/NAME CONTAINER=IMAGE')
      const name = stripType(pos[1], 'deployment', 'deploy', 'deployments')
      const d = c.deployments.find((x) => x.name === name)
      if (!d) return fail(`Error from server (NotFound): deployments.apps "${name ?? ''}" not found`)
      const pair = pos[2]
      if (!pair?.includes('=')) return fail(`error: example: kubectl set image deployment/${d.name} ${d.name}=nginx:1.28`)
      return setImage(s, c, d, pair.slice(pair.indexOf('=') + 1))
    }
    case 'rollout':
      return rolloutCmd(s, c, pos)
    case 'describe': {
      const [kind, name] = pos[0]?.includes('/') ? pos[0].split('/') : pos
      if (!['pod', 'pods', 'po'].includes(kind)) return fail('error: in this lab describe works with pods: kubectl describe pod NAME')
      const matches = name ? c.pods.filter((x) => x.name.startsWith(name)) : []
      const p = matches.find((x) => x.name === name) ?? matches.find((x) => !isReady(s, x)) ?? matches[0]
      if (!p) return fail(`Error from server (NotFound): pods "${name ?? ''}" not found`)
      const st = podStatus(s, p)
      const owner = c.deployments.find((x) => x.name === p.owner)
      const ev =
        st === 'Running'
          ? [
              `  Normal  Scheduled  Successfully assigned default/${p.name} to ${p.node}`,
              `  Normal  Pulled     Container image "${p.image}" pulled`,
              '  Normal  Created    Created container: web',
              '  Normal  Started    Started container web',
              ...(probeOk(owner) ? [] : [`  Warning Unhealthy  Readiness probe failed: HTTP probe failed with statuscode: 404 (GET ${owner?.probe})`]),
            ]
          : st === 'ContainerCreating'
            ? [`  Normal  Scheduled  Successfully assigned default/${p.name} to ${p.node}`, `  Normal  Pulling    Pulling image "${p.image}"`]
            : [
                `  Normal   Scheduled  Successfully assigned default/${p.name} to ${p.node}`,
                `  Warning  Failed     Failed to pull image "${p.image}": ${p.image === APP_IMAGE ? 'failed to authorize: no basic auth credentials' : `${p.image}: not found`}`,
                `  Warning  Failed     Error: ${st}`,
                `  Normal   BackOff    Back-off pulling image "${p.image}"`,
              ]
      return out(
        `Name:         ${p.name}`,
        'Namespace:    default',
        `Node:         ${p.node}`,
        `Status:       ${st === 'Running' ? 'Running' : 'Pending'}`,
        `IP:           ${st === 'Running' ? p.ip : ''}`,
        'Containers:',
        '  web:',
        `    Image:    ${p.image}`,
        `    State:    ${st === 'Running' ? 'Running' : `Waiting (Reason: ${st})`}`,
        'Events:',
        '  Type    Reason     Message',
        ...ev,
      )
    }
    case 'logs': {
      const name = stripType(pos[0], 'pod', 'pods', 'deployment', 'deploy')
      const p = name ? (findPod(c, name) ?? c.pods.find((x) => x.owner === name && isReady(s, x))) : undefined
      if (!p) return fail(`error: pods "${name ?? ''}" not found`)
      if (podStatus(s, p) !== 'Running')
        return fail(`Error from server (BadRequest): container "web" in pod "${p.name}" is waiting to start: ${podStatus(s, p) === 'ContainerCreating' ? 'ContainerCreating' : 'trying and failing to pull image'}`)
      if (p.image === APP_IMAGE) return out('Server listening on port 3000')
      return out('/docker-entrypoint.sh: Configuration complete; ready for start up', `${new Date(p.created + 90_000).toISOString().slice(0, 19).replace('T', ' ')} [notice] 1#1: start worker processes`)
    }
    case 'run':
      return fail('error: in this lab create pods through a Deployment: kubectl create deployment NAME --image=IMAGE')
  }
  return [note('unknown', `kubectl ${sub}`)]
}

/* --------------------------------------------------------------- eksctl & aws eks --------------------------------------------------------------- */

function eksctl(s: K8sState, w: string[]): SimLine[] {
  const [action, what] = w
  if (action === 'create' && what === 'iamserviceaccount') return iamServiceAccount(s, w)
  if (action === 'utils' && what === 'associate-iam-oidc-provider') {
    const c = s.clusters[`eks-${flag(w, '--cluster')}`]
    if (!c) return fail(`Error: No cluster found for name: ${flag(w, '--cluster') ?? ''}.`)
    if (!w.includes('--approve')) return out('[ℹ]  (plan) would create IAM Open ID Connect provider for cluster', "[!]  no changes were applied, run again with '--approve' to apply the changes")
    c.oidc = true
    return out(`[ℹ]  will create IAM Open ID Connect provider for cluster "${c.name}" in "${LAB_REGION}"`, `[✔]  created IAM Open ID Connect provider for cluster "${c.name}" in "${LAB_REGION}"`)
  }
  const fromFile = flag(w, '-f', '--config-file')
  const name = fromFile === 'cluster.yaml' ? 'sahaba' : flag(w, '--name', '-n')
  const key = `eks-${name}`
  if (what !== 'cluster' && what !== 'clusters') return fail('Error: in this lab use: eksctl create cluster | eksctl get cluster | eksctl delete cluster')
  if (action === 'get') {
    const list = Object.values(s.clusters).filter((c) => c.kind === 'eks')
    return list.length ? out(pad(['NAME', 'REGION', 'EKSCTL CREATED'], [10, 12]), ...list.map((c) => pad([c.name, LAB_REGION, 'True'], [10, 12]))) : out(`No clusters found`)
  }
  if (!name) return fail('Error: --name must be set (or use -f cluster.yaml)')
  if (fromFile && fromFile !== 'cluster.yaml') return fail(`Error: reading config file "${fromFile}": open ${fromFile}: no such file or directory`)
  const region = flag(w, '--region') ?? LAB_REGION
  if (region !== LAB_REGION) return fail(`Error: this lab's practice account only uses ${LAB_REGION}`)
  const ctx = `learner@${name}.${LAB_REGION}.eksctl.io`
  if (action === 'create') {
    if (s.clusters[key]) return fail(`Error: creating CloudFormation stack "eksctl-${name}-cluster": operation error CloudFormation: CreateStack, AlreadyExistsException: Stack [eksctl-${name}-cluster] already exists`)
    const nodes = Math.min(4, Math.max(1, Number(flag(w, '--nodes') ?? 2) || 2))
    const c = newCluster('eks', name)
    c.oidc = fromFile === 'cluster.yaml' || w.includes('--with-oidc')
    c.nodes = c.nodes.slice(0, nodes).concat(nodes > 2 ? ['ip-192-168-33-118.ec2.internal', 'ip-192-168-90-7.ec2.internal'].slice(0, nodes - 2) : [])
    s.clusters[key] = c
    s.contexts[ctx] = key
    s.context = ctx
    s.clock += 15 * 60_000
    s.events.push('eks-created')
    return [
      note('eksCreating'),
      ...out(
        `[ℹ]  eksctl version 0.2xx.0 (simulated)`,
        `[ℹ]  using region ${LAB_REGION}`,
        `[ℹ]  setting availability zones to [${LAB_REGION}a ${LAB_REGION}b]`,
        `[ℹ]  creating EKS cluster "${name}" in "${LAB_REGION}" region with managed nodes`,
        `[ℹ]  building cluster stack "eksctl-${name}-cluster"`,
        `[ℹ]  waiting for CloudFormation stack "eksctl-${name}-cluster"`,
        `[ℹ]  building managed nodegroup stack "eksctl-${name}-nodegroup-ng-1"`,
        `[ℹ]  waiting for the control plane to become ready`,
        ...(c.oidc ? [`[ℹ]  created IAM Open ID Connect provider for cluster "${name}" in "${LAB_REGION}"`] : []),
        `[✔]  saved kubeconfig as "/home/learner/.kube/config"`,
        `[✔]  all EKS cluster resources for "${name}" have been created`,
        `[ℹ]  nodegroup "ng-1" has ${nodes} node(s)`,
        `[✔]  EKS cluster "${name}" in "${LAB_REGION}" region is ready`,
      ),
      note('eksReady', name),
    ]
  }
  if (action === 'delete') {
    const c = s.clusters[key]
    if (!c) return fail(`Error: unable to describe cluster control plane: operation error EKS: DescribeCluster, ResourceNotFoundException: No cluster found for name: ${name}.`)
    const orphan = c.services.some((v) => v.type === 'LoadBalancer') || c.ingresses.length > 0
    delete s.clusters[key]
    for (const k of Object.keys(s.contexts)) if (s.contexts[k] === key) delete s.contexts[k]
    for (const p of Object.keys(s.forwards)) if (s.forwards[p].cluster === key) delete s.forwards[p]
    if (!s.contexts[s.context]) s.context = LOCAL
    s.events.push('eks-deleted', ...(orphan ? [] : ['eks-deleted-clean']))
    return [
      ...out(
        `[ℹ]  deleting EKS cluster "${name}"`,
        ...(orphan ? ['[ℹ]  cleaning up AWS load balancers created by Kubernetes objects of Kind Service or Ingress'] : []),
        `[ℹ]  will delete stack "eksctl-${name}-nodegroup-ng-1"`,
        `[ℹ]  waiting for stack "eksctl-${name}-nodegroup-ng-1" to get deleted`,
        `[ℹ]  will delete stack "eksctl-${name}-cluster"`,
        `[✔]  all cluster resources were deleted`,
      ),
      note(orphan ? 'lbOrphan' : 'eksDeleted'),
    ]
  }
  return fail(`Error: unknown command "${action ?? ''}" for "eksctl"`)
}

function iamServiceAccount(s: K8sState, w: string[]): SimLine[] {
  const clusterName = flag(w, '--cluster')
  const c = s.clusters[`eks-${clusterName}`]
  if (!c) return fail(`Error: unable to describe cluster control plane: ResourceNotFoundException: No cluster found for name: ${clusterName ?? ''}.`)
  if (!c.oidc) return [...fail('Error: unable to create iamserviceaccount(s) without IAM OIDC provider enabled'), note('noOidc')]
  const sa = flag(w, '--name')
  const ns = flag(w, '--namespace') ?? 'default'
  if (!sa || !flag(w, '--attach-policy-arn') || !w.includes('--approve')) return fail('Error: --name, --attach-policy-arn and --approve are required in this lab')
  if (!c.serviceAccounts.includes(sa)) c.serviceAccounts.push(sa)
  s.events.push('sa-created')
  return [
    ...out(
      `[ℹ]  1 iamserviceaccount (${ns}/${sa}) was included (based on the include/exclude rules)`,
      `[ℹ]  building iamserviceaccount stack "eksctl-${clusterName}-addon-iamserviceaccount-${ns}-${sa}"`,
      `[ℹ]  deploying stack "eksctl-${clusterName}-addon-iamserviceaccount-${ns}-${sa}"`,
      `[ℹ]  created serviceaccount "${ns}/${sa}"`,
    ),
    note('saCreated'),
  ]
}

const CHARTS: Record<string, { repo: string; notes: string }> = { 'eks/aws-load-balancer-controller': { repo: 'eks', notes: 'AWS Load Balancer controller installed!' } }

function helm(s: K8sState, w: string[]): SimLine[] {
  const c = cluster(s)
  const ns = flag(w, '-n', '--namespace') ?? 'default'
  const pos = w.filter((x, i) => !x.startsWith('-') && !['-n', '--namespace', '--set'].includes(w[i - 1]))
  const [sub, a1, a2, a3] = pos
  if (sub === 'version') return out('version.BuildInfo{Version:"v3.19.0"} (simulated lab)')
  if (sub === 'repo') {
    if (a1 === 'add') {
      if (a2 !== 'eks' || a3 !== 'https://aws.github.io/eks-charts') return fail('Error: in this lab add the official EKS charts: helm repo add eks https://aws.github.io/eks-charts')
      if (!s.helmRepos.includes('eks')) s.helmRepos.push('eks')
      return [...out('"eks" has been added to your repositories'), note('helmRepo')]
    }
    if (a1 === 'update')
      return s.helmRepos.length
        ? out('Hang tight while we grab the latest from your chart repositories...', '...Successfully got an update from the "eks" chart repository', 'Update Complete. ⎈Happy Helming!⎈')
        : fail('Error: no repositories found. You must add one before updating')
    if (a1 === 'list') return s.helmRepos.length ? out('NAME  URL', 'eks   https://aws.github.io/eks-charts') : fail('Error: no repositories to show')
    return fail('Error: in this lab: helm repo add | update | list')
  }
  if (sub === 'install' || sub === 'upgrade') {
    const [release, chart] = [a1, a2]
    if (!release || !chart) return fail(`Error: "helm ${sub}" requires 2 arguments: RELEASE CHART`)
    const def = CHARTS[chart]
    if (!def || !s.helmRepos.includes(def.repo)) return fail(`Error: INSTALLATION FAILED: repo ${chart.split('/')[0]} not found`)
    if (c.kind !== 'eks') return fail('Error: INSTALLATION FAILED: this chart runs on Amazon EKS. Switch to your EKS cluster first')
    const values = w.flatMap((x, i) => (w[i - 1] === '--set' ? [x] : []))
    if (!values.some((v) => v.startsWith('clusterName=')))
      return fail('Error: INSTALLATION FAILED: execution error at (aws-load-balancer-controller/templates/deployment.yaml): Chart cannot be installed without a valid clusterName!')
    const prev = c.helm[release]
    if (sub === 'install' && prev) return fail('Error: INSTALLATION FAILED: cannot re-use a name that is still in use')
    if (sub === 'upgrade' && !prev) return fail(`Error: UPGRADE FAILED: "${release}" has no deployed releases`)
    const revision = (prev?.revision ?? 0) + 1
    c.helm[release] = { chart, namespace: ns, revision, values, at: prev?.at ?? s.clock }
    s.events.push(`lbc-installed:${c.kind}`)
    const sa = c.serviceAccounts.includes('aws-load-balancer-controller')
    return [
      ...out(`NAME: ${release}`, `LAST DEPLOYED: ${new Date(s.clock).toUTCString()}`, `NAMESPACE: ${ns}`, 'STATUS: deployed', `REVISION: ${revision}`, 'TEST SUITE: None', 'NOTES:', def.notes),
      note(sa ? 'lbcInstalled' : 'saMissing'),
    ]
  }
  if (sub === 'list' || sub === 'ls') {
    const all = w.includes('-A') || w.includes('--all-namespaces')
    const rs = Object.entries(c.helm).filter(([, r]) => all || r.namespace === ns)
    return out(pad(['NAME', 'NAMESPACE', 'REVISION', 'STATUS', 'CHART'], [30, 13, 10, 10]), ...rs.map(([n, r]) => pad([n, r.namespace, String(r.revision), 'deployed', r.chart.split('/')[1]], [30, 13, 10, 10])))
  }
  if (sub === 'uninstall' || sub === 'delete') {
    if (!a1 || !c.helm[a1]) return fail(`Error: uninstall: Release not loaded: ${a1 ?? ''}: release: not found`)
    delete c.helm[a1]
    return out(`release "${a1}" uninstalled`)
  }
  return fail('Error: in this lab helm supports: repo add|update|list, install, upgrade, list, uninstall')
}

function awsEks(s: K8sState, w: string[]): SimLine[] {
  const [, svc, op] = w
  if (svc === 'sts' && op === 'get-caller-identity')
    return out('{', `    "UserId": "AROA${hex(5, 16).toUpperCase()}:learner",`, `    "Account": "${LAB_ACCOUNT}",`, `    "Arn": "arn:aws:sts::${LAB_ACCOUNT}:assumed-role/SahabaLabRole/learner"`, '}')
  if (svc !== 'eks') return [note('notKubectl', 'aws')]
  const name = flag(w, '--name')
  if (op === 'list-clusters')
    return out(
      '{',
      '    "clusters": [',
      ...Object.values(s.clusters)
        .filter((c) => c.kind === 'eks')
        .map((c) => `        "${c.name}"`),
      '    ]',
      '}',
    )
  if (op === 'update-kubeconfig') {
    if (!name || !s.clusters[`eks-${name}`]) return fail(`An error occurred (ResourceNotFoundException) when calling the DescribeCluster operation: No cluster found for name: ${name ?? ''}.`)
    const ctx = `arn:aws:eks:${LAB_REGION}:${LAB_ACCOUNT}:cluster/${name}`
    s.contexts[ctx] = `eks-${name}`
    s.context = ctx
    s.events.push('eks-kubeconfig')
    return [...out(`Added new context ${ctx} to /home/learner/.kube/config`), note('eksContext')]
  }
  return [note('unknown', `aws eks ${op ?? ''}`.trim())]
}

/** Runs one command line against the state. The state is changed in place; the caller re-renders. */
export function runK8s(s: K8sState, line: string): SimLine[] | 'clear' {
  if (line.includes('|')) {
    const [left, right] = line.split('|').map((x) => tokenize(x.trim()))
    s.clock += 60_000
    if (left[0] === 'echo' && right?.[0] === 'base64' && (right.includes('-d') || right.includes('--decode'))) {
      try {
        const text = atob(left.slice(1).join(' '))
        s.events.push('base64-decoded')
        return [...out(text), note('decoded')]
      } catch {
        return fail('base64: invalid input')
      }
    }
    return [note('pipeOnly')]
  }
  const sub = line.match(/\$\((kubectl get (?:svc|service|ingress|ing) [^)]*)\)/)
  if (sub) {
    // the whole line is one command: time moves before the inner command reads the address
    s.clock += 60_000
    // Command substitution, only for reading a service address: curl http://$(kubectl get svc NAME -o jsonpath=...)
    const inner = kubectl(s, tokenize(sub[1]).slice(1))
    const value = inner.find((l) => l.kind === 'out')
    if (inner.some((l) => l.kind === 'err')) return inner
    line = line.replace(sub[0], value && 'text' in value ? value.text : '')
  }
  const words = tokenize(line.trim())
  if (!words.length) return []
  if (!sub) s.clock += 60_000
  const [cmd, ...args] = words
  if (cmd === 'clear') return 'clear'
  if (cmd === 'ls') return out(Object.keys(s.files).join('  '))
  if (cmd === 'cat') {
    const f = args[0]
    if (!f) return fail('cat: missing file name')
    if (!(f in s.files)) return fail(`cat: ${f}: No such file or directory`)
    return out(...s.files[f].split('\n'))
  }
  if (cmd === 'curl')
    return curl(
      s,
      args.find((a) => !a.startsWith('-')),
    )
  if (cmd === 'eksctl') {
    const r = eksctl(s, args)
    if (args[0] === 'create' && s.events.at(-1) === 'eks-created') r.splice(r.length - 1, 0, note('eksCost'))
    return r
  }
  if (cmd === 'aws') return awsEks(s, words)
  if (cmd === 'k' || cmd === 'kubectl') return kubectl(s, args)
  if (cmd === 'helm') return helm(s, args)
  if (cmd === 'help') return kubectl(s, ['help'])
  if (cmd === 'docker') return [note('notKubectl', 'docker')]
  return [note('notKubectl', cmd)]
}

/** Commands this lab understands, for Tab completion and "did you mean" (mission hints are added by the page) */
export const K8S_COMMANDS = [
  'help',
  'ls',
  'clear',
  'curl localhost:',
  'kubectl version',
  'kubectl cluster-info',
  'kubectl get nodes',
  'kubectl get pods',
  'kubectl get pods -o wide',
  'kubectl get pods -n kube-system',
  'kubectl get deployments',
  'kubectl get svc',
  'kubectl get all',
  'kubectl get ingress',
  'kubectl get endpoints ',
  'kubectl get secrets',
  'kubectl get configmaps',
  'kubectl get hpa',
  'kubectl get namespaces',
  'kubectl create deployment ',
  'kubectl create secret generic ',
  'kubectl create configmap ',
  'kubectl apply -f ',
  'kubectl delete -f ',
  'kubectl delete pod ',
  'kubectl delete pods -l app=',
  'kubectl delete deployment ',
  'kubectl delete svc ',
  'kubectl delete ingress ',
  'kubectl expose deployment ',
  'kubectl port-forward svc/',
  'kubectl scale deployment ',
  'kubectl autoscale deployment ',
  'kubectl set image deployment/',
  'kubectl rollout status deployment/',
  'kubectl rollout history deployment/',
  'kubectl rollout undo deployment/',
  'kubectl rollout restart deployment/',
  'kubectl describe pod ',
  'kubectl logs ',
  'kubectl config current-context',
  'kubectl config get-contexts',
  'kubectl config use-context ',
  'eksctl create cluster --name ',
  'eksctl get cluster',
  'eksctl delete cluster --name ',
  'eksctl create iamserviceaccount ',
  'eksctl utils associate-iam-oidc-provider --cluster ',
  'helm version',
  'helm repo add eks https://aws.github.io/eks-charts',
  'helm repo update',
  'helm repo list',
  'helm install ',
  'helm upgrade ',
  'helm list -A',
  'helm uninstall ',
  'aws eks update-kubeconfig --region us-east-1 --name ',
  'aws eks list-clusters',
  'aws sts get-caller-identity',
]

/** Lab missions: each checks the state and the learner's actions. Text lives in ar.ts under k8sLab.missions. */
const after = (s: K8sState, first: (e: string) => boolean, then: (e: string) => boolean) => {
  const at = s.events.findIndex(first)
  return at >= 0 && s.events.slice(at + 1).some(then)
}

export const K8S_MISSIONS = [
  { id: 'deploy', group: 'basics', check: (s: K8sState) => s.events.includes('pods-ready:web:local') },
  { id: 'expose', group: 'basics', check: (s: K8sState) => s.events.includes('curl-ok:web:local') },
  {
    id: 'heal',
    group: 'basics',
    check: (s: K8sState) =>
      after(
        s,
        (e) => e === 'self-heal:web',
        (e) => e === 'pods-ready:web:local',
      ),
  },
  {
    id: 'scale',
    group: 'ops',
    check: (s: K8sState) =>
      after(
        s,
        (e) => e === 'scaled:web',
        (e) => e === 'pods-ready:web:local',
      ),
  },
  { id: 'rollout', group: 'ops', check: (s: K8sState) => s.events.includes('rolled-out:web') },
  {
    id: 'rollback',
    group: 'ops',
    check: (s: K8sState) =>
      after(
        s,
        (e) => e === 'bad-image:web',
        (e) => e === 'undo:web',
      ) &&
      after(
        s,
        (e) => e === 'undo:web',
        (e) => e === 'pods-ready:web:local',
      ),
  },
  {
    id: 'probes',
    group: 'ops',
    check: (s: K8sState) =>
      after(
        s,
        (e) => e === 'probe-fail-seen:api',
        (e) => e === 'endpoints-ok:api',
      ),
  },
  { id: 'secret', group: 'ops', check: (s: K8sState) => ['secret-created', 'secret-yaml', 'base64-decoded'].every((e) => s.events.includes(e)) },
  {
    id: 'eksCluster',
    group: 'eks',
    check: (s: K8sState) =>
      after(
        s,
        (e) => e === 'eks-created',
        (e) => e === 'eks-nodes',
      ),
  },
  { id: 'eksDeploy', group: 'eks', check: (s: K8sState) => s.events.includes('curl-ok:my-app:eks') },
  { id: 'lbController', group: 'eks', check: (s: K8sState) => s.events.includes('sa-created') && s.events.includes('lbc-installed:eks') },
  { id: 'ingress', group: 'eks', check: (s: K8sState) => s.events.includes('curl-ingress:my-app') },
  {
    id: 'eksCleanup',
    group: 'eks',
    check: (s: K8sState) =>
      after(
        s,
        (e) => e === 'eks-lb-svc-deleted',
        (e) => e === 'eks-deleted-clean',
      ),
  },
] as const

export type K8sMissionId = (typeof K8S_MISSIONS)[number]['id']

/** Brings a state saved by an older version of the lab up to date. */
export function restoreK8sState(s: K8sState): K8sState {
  const clusters = Object.fromEntries(Object.entries(s.clusters ?? {}).map(([k, c]) => [k, Object.assign({ helm: {}, serviceAccounts: [], ingresses: [], oidc: false }, c) as Cluster]))
  return { ...s, clusters, helmRepos: s.helmRepos ?? [], files: { ...K8S_FILES, ...s.files } }
}
