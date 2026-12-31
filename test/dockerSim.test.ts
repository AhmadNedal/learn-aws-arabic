import { describe, expect, it } from 'vitest'
import { DOCKER_MISSIONS, initialDockerState, restoreDockerState, runDocker, type DockerState, type SimLine } from '../src/services/dockerSim.ts'
import { ECR_REGISTRY } from '../src/services/labShell.ts'

const run = (s: DockerState, line: string) => {
  const r = runDocker(s, line)
  return r === 'clear' ? [] : r
}
const text = (lines: SimLine[]) => lines.map((l) => ('text' in l ? l.text : `note:${l.key}`)).join('\n')
const done = (s: DockerState) => DOCKER_MISSIONS.filter((m) => m.check(s)).map((m) => m.id)

describe('Docker lab simulator', () => {
  it('runs hello-world after pulling it automatically', () => {
    const s = initialDockerState()
    const out = text(run(s, 'docker run hello-world'))
    expect(out).toContain("Unable to find image 'hello-world:latest' locally")
    expect(out).toContain('Hello from Docker!')
    expect(s.containers[0].status).toBe('exited')
    expect(done(s)).toContain('hello')
  })

  it('publishes ports, answers curl, and refuses a second container on the same host port', () => {
    const s = initialDockerState()
    expect(text(run(s, 'curl localhost:8080'))).toContain('Connection refused')
    run(s, 'docker run -d -p 8080:80 --name web nginx')
    expect(text(run(s, 'docker ps'))).toContain('0.0.0.0:8080->80/tcp')
    expect(text(run(s, 'curl localhost:8080'))).toContain('Welcome to nginx!')
    expect(text(run(s, 'docker run -d -p 8080:80 nginx'))).toContain('port is already allocated')
    expect(done(s)).toContain('nginx')
  })

  it('warns when a server runs without a published port', () => {
    const s = initialDockerState()
    expect(text(run(s, 'docker run -d nginx'))).toContain('note:noPort')
  })

  it('needs stop before rm, unless forced, and completes the cleanup mission', () => {
    const s = initialDockerState()
    run(s, 'docker run -d -p 8080:80 --name web nginx')
    run(s, 'docker logs web')
    expect(text(run(s, 'docker rm web'))).toContain('container is running')
    run(s, 'docker stop web')
    run(s, 'docker rm web')
    expect(s.containers).toHaveLength(0)
    expect(done(s)).toContain('cleanup')
  })

  it('builds the project, then reuses cached layers after a code change', () => {
    const s = initialDockerState()
    expect(text(run(s, 'docker run my-app'))).toContain('Build it first')
    const first = text(run(s, 'docker build -t my-app .'))
    expect(first).not.toContain('CACHED')
    run(s, 'edit server.js')
    const second = text(run(s, 'docker build -t my-app .'))
    expect(second).toContain('CACHED [4/8] RUN npm install --omit=dev')
    expect(second).not.toContain('CACHED [5/8] COPY . .')
    run(s, 'docker run -d -p 3000:3000 my-app')
    expect(text(run(s, 'curl localhost:3000'))).toContain('Hello from Docker')
    expect(done(s)).toEqual(expect.arrayContaining(['build', 'runApp', 'cache']))
  })

  it('rebuilds npm install when package.json changes', () => {
    const s = initialDockerState()
    run(s, 'docker build -t my-app .')
    run(s, 'edit package.json')
    expect(text(run(s, 'docker build -t my-app .'))).not.toContain('CACHED [4/8]')
  })

  it('stops postgres without a password and keeps it running with one and a volume', () => {
    const s = initialDockerState()
    expect(text(run(s, 'docker run -d postgres:17'))).toContain('note:postgresPassword')
    run(s, 'docker run -d --name db -e POSTGRES_PASSWORD=secret -v pgdata:/var/lib/postgresql/data postgres:17')
    expect(s.volumes).toContain('pgdata')
    expect(done(s)).toContain('database')
  })

  it('starts the compose project and serves the web app on port 3000', () => {
    const s = initialDockerState()
    const up = text(run(s, 'docker compose up -d'))
    expect(up).toContain('Container my-app-db-1')
    expect(text(run(s, 'curl localhost:3000'))).toContain('production')
    expect(done(s)).toContain('compose')
    run(s, 'docker compose down')
    expect(s.containers.filter((c) => c.name.startsWith('my-app-'))).toHaveLength(0)
  })

  it('pushes to ECR only after creating the repository and logging in', () => {
    const s = initialDockerState()
    const uri = `${ECR_REGISTRY}/my-app:latest`
    run(s, 'docker build -t my-app .')
    run(s, `docker tag my-app:latest ${uri}`)
    expect(text(run(s, `docker push ${uri}`))).toContain('no basic auth credentials')
    expect(text(run(s, `aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin ${ECR_REGISTRY}`))).toContain('Login Succeeded')
    expect(text(run(s, `docker push ${uri}`))).toContain("The repository with name 'my-app' does not exist")
    expect(text(run(s, 'aws ecr create-repository --repository-name my-app'))).toContain(`"repositoryUri": "${ECR_REGISTRY}/my-app"`)
    const pushed = text(run(s, `docker push ${uri}`))
    expect(pushed).toContain('latest: digest: sha256:')
    expect(text(run(s, `docker push ${uri}`))).not.toContain(': Pushed')
    expect(text(run(s, 'docker push my-app'))).toContain('note:tagForEcr')
    expect(done(s)).toContain('ecrPush')
  })

  it('runs a Fargate service, fails while the image is missing, then scales and cleans up', () => {
    const s = initialDockerState()
    run(s, 'aws ecs create-cluster --cluster-name sahaba')
    run(s, 'aws ecs register-task-definition --cli-input-json file://taskdef.json')
    const base = 'aws ecs create-service --cluster sahaba --service-name web --task-definition my-app --desired-count 2'
    expect(text(run(s, base))).toContain('launch_type EC2')
    expect(text(run(s, `${base} --launch-type FARGATE`))).toContain('Network Configuration must be provided')
    run(s, `${base} --launch-type FARGATE --network-configuration "awsvpcConfiguration={subnets=[subnet-1],assignPublicIp=ENABLED}"`)
    expect(text(run(s, 'aws ecs describe-services --cluster sahaba --services web'))).toContain('CannotPullContainerError')

    run(s, 'docker build -t my-app .')
    run(s, `docker tag my-app ${ECR_REGISTRY}/my-app:latest`)
    run(s, `aws ecr get-login-password | docker login --username AWS --password-stdin ${ECR_REGISTRY}`)
    run(s, 'aws ecr create-repository --repository-name my-app')
    run(s, `docker push ${ECR_REGISTRY}/my-app:latest`)
    const describe = () => text(run(s, 'aws ecs describe-services --cluster sahaba --services web'))
    describe()
    expect(describe()).toContain('"runningCount": 2')
    expect(text(run(s, 'aws logs tail /ecs/my-app'))).toContain('Server listening on port 3000')
    expect(done(s)).toContain('fargate')

    run(s, 'aws ecs update-service --cluster sahaba --service web --desired-count 4')
    expect(describe()).toContain('"pendingCount": 2')
    expect(describe()).toContain('"runningCount": 4')
    expect(done(s)).toContain('scale')

    expect(text(run(s, 'aws ecs delete-cluster --cluster sahaba'))).toContain('ClusterContainsServicesException')
    expect(text(run(s, 'aws ecs delete-service --cluster sahaba --service web'))).toContain('scaled above 0')
    run(s, 'aws ecs delete-service --cluster sahaba --service web --force')
    run(s, 'aws ecs delete-cluster --cluster sahaba')
    expect(text(run(s, 'aws ecr delete-repository --repository-name my-app'))).toContain('RepositoryNotEmptyException')
    run(s, 'aws ecr delete-repository --repository-name my-app --force')
    expect(done(s)).toContain('awsCleanup')
  })

  it('only supports the ECR login pipe and keeps credentials temporary', () => {
    const s = initialDockerState()
    expect(text(run(s, 'docker ps | grep web'))).toContain('note:pipeOnly')
    expect(text(run(s, 'aws configure'))).toContain('note:noLongKeys')
    expect(text(run(s, 'aws sts get-caller-identity'))).toContain('assumed-role')
  })

  it('upgrades a state saved before the AWS missions existed', () => {
    const old = initialDockerState() as Partial<DockerState>
    delete old.aws
    delete old.files!['taskdef.json']
    const s = restoreDockerState(old as DockerState)
    expect(s.aws.repos).toEqual({})
    expect(s.files['taskdef.json']).toContain('"family": "my-app"')
  })

  it('explains unknown commands instead of failing silently', () => {
    const s = initialDockerState()
    expect(text(run(s, 'kubectl get pods'))).toContain('note:notDocker')
    expect(text(run(s, 'docker swarm init'))).toContain('note:unknown')
    expect(runDocker(s, 'clear')).toBe('clear')
  })
})
