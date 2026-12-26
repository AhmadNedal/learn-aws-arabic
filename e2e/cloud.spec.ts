import { expect, test, type Page } from '@playwright/test'

const ROLE_ARN = 'arn:aws:iam::123456789012:role/SahabaCloudIntelligenceReadOnly'

async function signUp(page: Page) {
  const email = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`
  const res = await page.request.post('/api/auth/register', { data: { email, password: 'Sahaba-e2e-pass-1', name: 'E2E' } })
  expect(res.ok()).toBeTruthy()
}

test('signed-out visitors are asked to sign in', async ({ page }) => {
  await page.goto('/cloud')
  await expect(page.getByRole('heading', { name: 'سجّل الدخول لربط حساب AWS' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
})

test('connect an account, scan it and explore the results', async ({ page }) => {
  const tab = (name: string) => page.getByRole('navigation', { name: 'ذكاء السحابة' }).getByRole('link', { name, exact: true })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await signUp(page)

  await page.goto('/cloud')
  await expect(page.getByRole('heading', { name: 'حسابات AWS المرتبطة' })).toBeVisible()
  await page.getByRole('button', { name: 'ربط حساب جديد' }).first().click()

  await page.getByPlaceholder('مثال: حساب الإنتاج').fill('حساب الاختبار')
  await page.getByRole('button', { name: 'متابعة' }).click()

  await expect(page.getByRole('button', { name: 'تحميل قالب CloudFormation' })).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'تحميل قالب CloudFormation' }).click()
  expect((await download).suggestedFilename()).toBe('sahaba-readonly-role-v1.json')
  await expect(page.getByText(/^sahaba-[0-9a-f-]{36}$/)).toBeVisible()
  await expect(page.getByText(/صلاحية قراءة/)).toBeVisible()
  await page.getByRole('button', { name: 'أنشأت الدور' }).click()

  await page.getByLabel('Role ARN').fill('not-an-arn')
  await expect(page.getByText(/الصيغة غير صحيحة/)).toBeVisible()
  await page.getByLabel('Role ARN').fill(ROLE_ARN)
  await page.getByRole('button', { name: 'تحقق من الاتصال' }).click()

  await expect(page.getByRole('heading', { name: 'اختر المناطق التي تريد فحصها' })).toBeVisible()
  await page.getByRole('button', { name: 'حفظ وبدء أول فحص' }).click()

  await expect(page).toHaveURL(/\/cloud\/[0-9a-f-]{36}$/)
  await expect(page.getByText('الفحص جارٍ').or(page.getByText('درجة الأمان'))).toBeVisible()
  await expect(page.getByText('درجة الأمان').first()).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText('منفذ SSH مفتوح للإنترنت').first()).toBeVisible()

  await tab('الملاحظات').click()
  const ssh = page.getByRole('button', { name: /منفذ SSH مفتوح للإنترنت/ }).first()
  await ssh.click()
  await expect(page.getByText('الدليل من حسابك').first()).toBeVisible()
  await expect(page.getByText('0.0.0.0/0').first()).toBeVisible()

  await tab('الموارد').click()
  await expect(page.getByRole('cell', { name: /web-1/ })).toBeVisible()
  await page.getByRole('cell', { name: /web-1/ }).click()
  await expect(page.getByText('الإعدادات المجمّعة')).toBeVisible()
  await page.keyboard.press('Escape')

  await tab('البنية').click()
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
  await expect(page.locator('.react-flow__node-zone').first()).toBeVisible()

  await tab('التقييم').click()
  await expect(page.getByText('تقييم Well-Architected')).toBeVisible()
  await expect(page.getByText('التميز التشغيلي')).toBeVisible()

  await tab('الفحوصات').click()
  await page
    .getByRole('button', { name: /تفاصيل الخطوات/ })
    .first()
    .click()
  await expect(page.getByRole('cell', { name: 'الشبكات' })).toBeVisible()

  await tab('الإعدادات').click()
  await page.getByRole('link', { name: 'طباعة / PDF' }).click()
  await expect(page.getByRole('heading', { name: 'تقرير ذكاء السحابة' })).toBeVisible()

  expect(errors).toEqual([])
})

test('practise in the lab: launch a server, close SSH, scan the simulated account', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await signUp(page)
  await page.goto('/cloud/lab')
  await expect(page.getByRole('heading', { name: 'المختبر: حساب AWS وهمي' })).toBeVisible()
  await expect(page.getByText(/كل ما هنا محاكاة/)).toBeVisible()
  await expect(page.getByText('legacy-app', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'أنشئ خادماً' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('مثال: web-1').fill('web-1')
  for (let i = 0; i < 2; i++) await dialog.getByRole('button', { name: 'التالي' }).click()
  await dialog.getByRole('button', { name: /SSH \(22\) من كل الإنترنت/ }).click()
  await dialog.getByRole('button', { name: /HTTP \(80\) من كل الإنترنت/ }).click()
  await dialog.getByRole('button', { name: /SSH \(22\) من عنواني فقط/ }).click()
  await dialog.getByRole('button', { name: 'التالي' }).click()
  await dialog.getByRole('switch', { name: 'شفّر القرص' }).click()
  for (let i = 0; i < 2; i++) await dialog.getByRole('button', { name: 'التالي' }).click()
  await expect(dialog.getByText('إعدادات جيدة.')).toBeVisible()
  await dialog.getByRole('button', { name: 'أنشئ الخادم' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('يعمل').first()).toBeVisible({ timeout: 15_000 })

  const mission = page.locator('.card', { hasText: 'شغّل سيرفر ويب آمن' })
  await expect(mission.getByText('أنجزت المهمة')).toBeVisible()

  await page.getByRole('button', { name: 'افحص الآن' }).click()
  await expect(page.getByText(/آخر فحص: اكتمل/)).toBeVisible({ timeout: 60_000 })
  // The terminal changes the same account: close the public database endpoint from the CLI.
  await page.getByRole('button', { name: 'الطرفية' }).click()
  const prompt = page.getByRole('textbox', { name: 'الطرفية (AWS CLI محاكاة)' })
  await prompt.fill('aws rds modify-db-instance --db-instance-identifier app-db --no-publicly-accessible')
  await prompt.press('Enter')
  await expect(page.getByText('"DBInstanceIdentifier": "app-db"')).toBeVisible()
  await prompt.fill('aws rds describe-db-instances')
  await prompt.press('Enter')
  await expect(page.getByText('"PubliclyAccessible": false')).toBeVisible()
  await page.getByRole('button', { name: 'S3', exact: true }).click()
  await expect(page.getByText('عامة', { exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'افتح النتائج' }).click()
  await expect(page.getByText('هذا حساب وهمي من المختبر')).toBeVisible()
  await expect(page.getByText(/SSH/).first()).toBeVisible()
  expect(errors).toEqual([])
})
