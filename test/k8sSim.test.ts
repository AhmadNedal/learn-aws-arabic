import { describe, expect, it } from 'vitest'
import { K8S_MISSIONS, initialK8sState, restoreK8sState, runK8s, type K8sState, type SimLine } from '../src/services/k8sSim.ts'

const run = (s: K8sState, line: string) => {
  const r = runK8s(s, line)
  return r === 'clear' ? [] : r
}
const text = (lines: SimLine[]) => lines.map((l) => ('text' in l ? l.text : `note:${l.key}`)).join('\n')
const done = (s: K8sState) => K8S_MISSIONS.filter((m) => m.check(s)).map((m) => m.id)
const pods = (s: K8sState) => Object.values(s.clusters).flatMap((c) => c.pods)

describe('Kubernetes lab simulator', () => {
  it('creates a deployment whose pods start, then become ready', () => {
    const s = initialK8sState()
    expect(text(run(s, 'kubectl create deployment web --image=nginx --replicas=3'))).toContain('deployment.apps/web created')
    const first = text(run(s, 'kubectl get pods'))
    expect(first).toContain('ContainerCreating')
    expect(first.match(/^web-/gm)).toHaveLength(3)
    expect(text(run(s, 'kubectl rollout status deployment/web'))).toContain('successfully rolled out')
    expect(text(run(s, 'kubectl get pods'))).not.toContain('ContainerCreating')
    expect(done(s)).toContain('deploy')
  })

  it('serves traffic through a service with port-forward, and replaces a deleted pod', () => {
    const s = initialK8sState()
    run(s, 'kubectl create deployment web --image=nginx --replicas=3')
    run(s, 'kubectl expose deployment web --port=80')
    expect(text(run(s, 'curl localhost:8080'))).toContain('Connection refused')
    expect(text(run(s, 'kubectl port-forward svc/web 8080:80'))).toContain('Forwarding from 127.0.0.1:8080 -> 80')
    expect(text(run(s, 'curl localhost:8080'))).toContain('Welcome to nginx!')
    expect(done(s)).toContain('expose')

    const victim = pods(s)[0].name
    expect(text(run(s, `kubectl delete pod ${victim}`))).toContain('note:selfHeal')
    expect(pods(s)).toHaveLength(3)
    expect(pods(s).some((p) => p.name === victim)).toBe(false)
    run(s, 'kubectl get pods')
    run(s, 'kubectl get pods')
    expect(done(s)).toContain('heal')
  })

  it('keeps a LoadBalancer pending on the local cluster', () => {
    const s = initialK8sState()
    run(s, 'kubectl create deployment web --image=nginx')
    expect(text(run(s, 'kubectl expose deployment web --port=80 --type=LoadBalancer'))).toContain('note:lbLocal')
    expect(text(run(s, 'kubectl get svc'))).toContain('<pending>')
  })

  it('scales, rolls out a new image, and rolls back a broken one while old pods keep serving', () => {
    const s = initialK8sState()
    run(s, 'kubectl create deployment web --image=nginx --replicas=3')
    run(s, 'kubectl scale deployment web --replicas=5')
    expect(pods(s)).toHaveLength(5)
    run(s, 'kubectl rollout status deployment/web')
    expect(done(s)).toContain('scale')

    run(s, 'kubectl set image deployment/web nginx=nginx:1.28')
    expect(text(run(s, 'kubectl rollout status deployment/web'))).toContain('successfully rolled out')
    expect(done(s)).toContain('rollout')

    run(s, 'kubectl set image deployment/web nginx=nginx:1.99')
    expect(text(run(s, 'kubectl rollout status deployment/web'))).toContain('note:badImage')
    const status = text(run(s, 'kubectl get pods'))
    expect(status).toContain('ImagePullBackOff')
    expect(status.match(/Running/g)).toHaveLength(5)
    expect(text(run(s, 'kubectl describe pod web'))).toContain('Failed to pull image "nginx:1.99"')
    expect(text(run(s, 'kubectl rollout undo deployment/web'))).toContain('rolled back')
    expect(pods(s).every((p) => p.image === 'nginx:1.28')).toBe(true)
    run(s, 'kubectl get pods')
    expect(done(s)).toContain('rollback')
  })

  it('shows that a secret is only base64 encoded', () => {
    const s = initialK8sState()
    run(s, 'kubectl create secret generic db-pass --from-literal=password=secret123')
    const yaml = text(run(s, 'kubectl get secret db-pass -o yaml'))
    expect(yaml).toContain('password: c2VjcmV0MTIz')
    expect(text(run(s, 'echo c2VjcmV0MTIz | base64 -d'))).toContain('secret123')
    expect(done(s)).toContain('secret')
  })

  it('cannot pull the private ECR image on the local cluster', () => {
    const s = initialK8sState()
    run(s, 'kubectl apply -f deployment.yaml')
    run(s, 'kubectl get pods')
    run(s, 'kubectl get pods')
    expect(text(run(s, 'kubectl get pods'))).toContain('note:ecrLocal')
  })

  it('creates an EKS cluster, serves the app through a load balancer, and cleans up', () => {
    const s = initialK8sState()
    const created = text(run(s, 'eksctl create cluster --name sahaba --region us-east-1 --nodes 2'))
    expect(created).toContain('EKS cluster "sahaba" in "us-east-1" region is ready')
    expect(created).toContain('note:eksCost')
    expect(text(run(s, 'kubectl config current-context'))).toContain('learner@sahaba.us-east-1.eksctl.io')
    expect(text(run(s, 'kubectl get nodes'))).toContain('.ec2.internal')
    expect(done(s)).toContain('eksCluster')

    expect(text(run(s, 'aws eks update-kubeconfig --region us-east-1 --name sahaba'))).toContain('Added new context arn:aws:eks:us-east-1:123456789012:cluster/sahaba')
    run(s, 'kubectl apply -f deployment.yaml -f service.yaml')
    const lb = "curl http://$(kubectl get svc my-app -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')"
    expect(text(run(s, lb))).toContain('No host part')
    run(s, 'kubectl get pods')
    expect(text(run(s, 'kubectl get svc'))).toContain('.elb.amazonaws.com')
    expect(text(run(s, lb))).toContain('"env":"production"')
    expect(done(s)).toContain('eksDeploy')

    run(s, 'kubectl delete svc my-app')
    expect(text(run(s, 'eksctl delete cluster --name sahaba'))).toContain('note:eksDeleted')
    expect(text(run(s, 'kubectl config current-context'))).toBe('kind-lab')
    expect(done(s)).toContain('eksCleanup')
  })

  it('warns about load balancers left behind when the cluster is deleted first', () => {
    const s = initialK8sState()
    run(s, 'eksctl create cluster --name sahaba')
    run(s, 'kubectl apply -f service.yaml')
    expect(text(run(s, 'eksctl delete cluster --name sahaba'))).toContain('note:lbOrphan')
    expect(done(s)).not.toContain('eksCleanup')
  })

  it('keeps pods out of the service until the readiness probe passes', () => {
    const s = initialK8sState()
    run(s, 'kubectl apply -f probes/api.yaml')
    expect(text(run(s, 'kubectl rollout status deployment/api'))).toContain('0 of 2 updated replicas are available')
    expect(text(run(s, 'kubectl get pods'))).toMatch(/api-\S+\s+0\/1\s+Running/)
    expect(text(run(s, 'kubectl get endpoints api'))).toContain('<none>')
    expect(text(run(s, 'kubectl describe pod api'))).toContain('Readiness probe failed: HTTP probe failed with statuscode: 404')
    run(s, 'kubectl apply -f probes/api-fixed.yaml')
    run(s, 'kubectl rollout status deployment/api')
    expect(text(run(s, 'kubectl get endpoints api'))).toMatch(/10\.244\.\d+\.\d+:80/)
    expect(done(s)).toContain('probes')
  })

  it('needs OIDC and an IAM service account before the load balancer controller can serve an Ingress', () => {
    const s = initialK8sState()
    run(s, 'eksctl create cluster --name sahaba')
    run(s, 'kubectl apply -f deployment.yaml -f service.yaml')
    const sa =
      'eksctl create iamserviceaccount --cluster sahaba --namespace kube-system --name aws-load-balancer-controller --attach-policy-arn arn:aws:iam::123456789012:policy/AWSLoadBalancerControllerIAMPolicy --approve'
    expect(text(run(s, sa))).toContain('without IAM OIDC provider enabled')
    run(s, 'eksctl utils associate-iam-oidc-provider --cluster sahaba --approve')
    run(s, 'helm repo add eks https://aws.github.io/eks-charts')
    const install =
      'helm install aws-load-balancer-controller eks/aws-load-balancer-controller -n kube-system --set clusterName=sahaba --set serviceAccount.create=false --set serviceAccount.name=aws-load-balancer-controller'
    expect(text(run(s, install))).toContain('note:saMissing')
    run(s, 'kubectl apply -f ingress.yaml')
    run(s, 'kubectl get pods')
    run(s, 'kubectl get pods')
    expect(text(run(s, 'kubectl get ingress'))).toContain('note:saMissing')
    expect(text(run(s, sa))).toContain('created serviceaccount "kube-system/aws-load-balancer-controller"')
    expect(text(run(s, 'helm list -n kube-system'))).toContain('aws-load-balancer-controller')
    run(s, 'kubectl get pods')
    run(s, 'kubectl get pods')
    expect(text(run(s, 'kubectl get ingress'))).toMatch(/k8s-default-myapp-\w+-\d+\.us-east-1\.elb\.amazonaws\.com/)
    expect(text(run(s, "curl http://$(kubectl get ingress my-app -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')"))).toContain('"env":"production"')
    expect(done(s)).toEqual(expect.arrayContaining(['lbController', 'ingress']))
    run(s, 'kubectl delete svc my-app')
    expect(text(run(s, 'eksctl delete cluster --name sahaba'))).toContain('note:lbOrphan')
    expect(done(s)).not.toContain('eksCleanup')
  })

  it('explains other tools and keeps old saved states working', () => {
    const s = initialK8sState()
    expect(text(run(s, 'docker ps'))).toContain('note:notKubectl')
    expect(text(run(s, 'kubectl get pods | grep web'))).toContain('note:pipeOnly')
    expect(runK8s(s, 'clear')).toBe('clear')
    const old = { ...initialK8sState(), files: {} }
    expect(Object.keys(restoreK8sState(old).files)).toContain('deployment.yaml')
  })
})
