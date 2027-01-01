import { expect, test, type Page } from '@playwright/test'

/** A returning visitor who finished onboarding, so the app opens without the welcome flow */
async function returningVisitor(page: Page) {
  await page.addInitScript(() => {
    if (window.localStorage.getItem('sahaba:user')) return
    window.localStorage.setItem(
      'sahaba:user',
      JSON.stringify({ state: { onboarded: true, name: 'E2E', level: 'beginner', goals: [], services: [], allServices: true, startMode: 'template', aiMode: 'auto', createdAt: 1 }, version: 1 }),
    )
  })
}

const terminal = (page: Page) => page.getByRole('log')
const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 1024

/** Runs a command the way a learner does: typing it into the terminal and pressing Enter */
async function type(page: Page, cmd: string) {
  if (isMobile(page)) await page.getByRole('tab', { name: /الطرفية/ }).click()
  const input = page.getByRole('textbox', { name: 'الطرفية' })
  await input.fill(cmd)
  await input.press('Enter')
}

const pageErrors = new WeakMap<Page, string[]>()

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  pageErrors.set(page, errors)
  page.on('pageerror', (e) => errors.push(e.message))
  await returningVisitor(page)
})

test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page) ?? []).toEqual([])
})

test('Docker lab: a suggested command runs, completes the mission and survives a reload', async ({ page }) => {
  await page.goto('/docker-lab')
  await expect(page.getByRole('heading', { name: 'مختبر Docker' })).toBeVisible()
  await page.getByRole('button', { name: 'docker run hello-world' }).first().click()
  await expect(terminal(page)).toContainText('Hello from Docker!')
  if (isMobile(page)) await page.getByRole('tab', { name: /المهام/ }).click()
  await expect(page.locator('[data-mission="hello"]')).toHaveAttribute('data-done', 'true')

  await page.reload()
  if (isMobile(page)) await page.getByRole('tab', { name: /الطرفية/ }).click()
  await expect(terminal(page)).toContainText('Hello from Docker!')
  const saved = await page.evaluate(() => ({ labs: window.localStorage.getItem('sahaba:labs') ?? '', learning: window.localStorage.getItem('sahaba:learning') ?? '' }))
  expect(saved.labs).toContain('"docker"')
  expect(saved.learning).toContain('docker:hello')
})

test('Docker lab: pushing to ECR before logging in explains the error in Arabic', async ({ page }) => {
  await page.goto('/docker-lab?group=aws')
  const reg = '123456789012.dkr.ecr.us-east-1.amazonaws.com'
  await type(page, 'docker build -t my-app .')
  await type(page, `docker tag my-app:latest ${reg}/my-app:latest`)
  await type(page, `docker push ${reg}/my-app:latest`)
  await expect(terminal(page)).toContainText('no basic auth credentials')
  await expect(terminal(page)).toContainText('ECR رفض الرفع')
})

test('Kubernetes lab: deployment, rollout of a broken image and rollback', async ({ page }) => {
  await page.goto('/k8s-lab?group=ops')
  await type(page, 'kubectl create deployment web --image=nginx --replicas=3')
  await type(page, 'kubectl rollout status deployment/web')
  await expect(terminal(page)).toContainText('successfully rolled out')
  await type(page, 'kubectl set image deployment/web nginx=nginx:1.99')
  await type(page, 'kubectl get pods')
  await type(page, 'kubectl get pods')
  await expect(terminal(page)).toContainText('ImagePullBackOff')
  await type(page, 'kubectl rollout undo deployment/web')
  await expect(terminal(page)).toContainText('rolled back')
})

test('mobile: the labs show one pane at a time and keep the current mission one tap away', async ({ page }) => {
  test.skip(!isMobile(page), 'small screens only')
  await page.goto('/k8s-lab')
  await expect(page.locator('[data-lab-panes]')).toBeVisible()
  await expect(page.getByRole('log')).toBeHidden()
  await page.getByRole('button', { name: 'kubectl get nodes' }).first().click()
  await expect(page.getByRole('log')).toBeVisible()
  await expect(terminal(page)).toContainText('lab-control-plane')
  await expect(page.locator('[data-current-mission]')).toContainText('أول Deployment')
  await page
    .locator('[data-current-mission]')
    .getByRole('button', { name: /kubectl create deployment web/ })
    .click()
  await expect(terminal(page)).toContainText('deployment.apps/web created')
})

test('a completed lab mission unlocks the first lab badge', async ({ page }) => {
  await page.goto('/docker-lab')
  await page.getByRole('button', { name: 'docker run hello-world' }).first().click()
  await expect(terminal(page)).toContainText('Hello from Docker!')
  await page.goto('/achievements')
  await expect(page.locator('[data-badge="lab-first"]')).toHaveAttribute('data-unlocked', 'true')
  await expect(page.locator('[data-badge="lab-docker"]')).toHaveAttribute('data-unlocked', 'false')
})

test('the terminal completes commands with Tab and suggests a fix for a typo', async ({ page }) => {
  await page.goto('/k8s-lab')
  if (isMobile(page)) await page.getByRole('tab', { name: /الطرفية/ }).click()
  const input = page.getByRole('textbox', { name: 'الطرفية' })
  await input.fill('kubectl get no')
  if (isMobile(page)) await page.locator('[data-complete]').click()
  else await input.press('Tab')
  await expect(input).toHaveValue('kubectl get nodes')
  await input.fill('kubetcl get pods')
  await input.press('Enter')
  await expect(page.locator('[data-suggest]')).toContainText('kubectl get pods')
  await page.locator('[data-suggest]').click()
  await expect(terminal(page)).toContainText('No resources found in default namespace.')
})

test('finishing a mission group completes its lab lesson and shows on the home page', async ({ page }) => {
  await page.goto('/docker-lab')
  for (const cmd of ['docker run hello-world', 'docker run -d -p 8080:80 --name web nginx', 'curl localhost:8080', 'docker logs web', 'docker stop web', 'docker rm web']) await type(page, cmd)
  await expect(terminal(page)).toContainText('Welcome to nginx!')
  await page.goto('/paths/docker')
  const lesson = page.locator('[data-lab-progress]').first()
  await expect(lesson).toContainText('3 من 3')
  await page.goto('/')
  await expect(page.locator('[data-lab-card="docker"]')).toContainText('3 من 12')
  await expect(page.locator('[data-lab-card="k8s"]')).toContainText('0 من 13')
  const done = await page.evaluate(() => JSON.parse(window.localStorage.getItem('sahaba:learning') ?? '{}').state?.completedLessons ?? {})
  expect(done['dk-lab-first']).toBeTruthy()
})
