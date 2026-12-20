/** مشروع كامل جاهز للنشر: Terraform + كود الدوال + README، في ملف ZIP واحد */
import type { ArchitectureGraph } from '@/types'
import { createZip } from '@/utils/zip'
import { buildModel, LAMBDA_RUNTIME, str, type IacModel } from './common'
import { generateTerraform } from './terraform'
import { lambdaSource, type LambdaSource } from './lambdaCode'

export interface ProjectFile {
  path: string
  content: string
}

export interface ProjectBundle {
  folder: string
  files: ProjectFile[]
  functions: number
  covered: number
  total: number
}

const SITE = 'https://aws.ahmadnedal.me'

const TRIGGER_LABEL: Record<string, string> = { apigateway: 'طلبات HTTP عبر API Gateway', sqs: 'رسائل طابور SQS', sns: 'إشعارات SNS', eventbridge: 'أحداث EventBridge' }
const TARGET_LABEL: Record<string, string> = {
  dynamodb: 'تخزّن العناصر في DynamoDB',
  s3: 'تحفظ نسخة JSON من كل عنصر في S3',
  sqs: 'ترسل رسالة لطابور SQS عند كل إضافة',
  sns: 'تنشر إشعار SNS عند كل إضافة',
  eventbridge: 'ترسل حدث EventBridge عند كل إضافة',
  rds: 'عنوان قاعدة RDS متاح لها (الاتصال يحتاج مكتبة، شوف التعليق بالكود)',
  aurora: 'عنوان Aurora متاح لها (الاتصال يحتاج مكتبة، شوف التعليق بالكود)',
}

function functionSection(m: IacModel, fn: { name: string; ref: string; runtime: string }, src: LambdaSource): string {
  const lines = [`### ${fn.name}`, '', `- المجلد: \`functions/${fn.ref}/\``, `- اللغة: \`${fn.runtime}\``, `- اسمها على AWS: \`${m.project}-${fn.ref}\``]
  if (src.triggers.length) lines.push(`- بتشتغل مع: ${src.triggers.map((t) => `${TRIGGER_LABEL[t.sid]} (${t.name})`).join('، ')}`)
  else lines.push('- ما في خدمة بتشغّلها بالتصميم، فبتقدر تشغّلها يدوياً بـ `aws lambda invoke`')
  for (const o of src.targets) if (TARGET_LABEL[o.sid]) lines.push(`- ${TARGET_LABEL[o.sid]} (${o.name})`)
  if (!src.packaged) lines.push('- **تنبيه:** لغتها بتحتاج بناء، فما في كود جاهز. شوف `README.md` داخل مجلدها.')
  lines.push('')
  if (src.http && !src.http.websocket && src.packaged) {
    const url = `$(terraform output -raw ${src.http.output})${src.http.prefix}`
    lines.push(
      'جرّبها بعد النشر:',
      '',
      '```bash',
      `API="${url}"`,
      '',
      '# أضف عنصر',
      `curl -X POST "$API/items" -H 'content-type: application/json' -d '{"name":"أول عنصر","price":10}'`,
      '',
      '# اعرض كل العناصر',
      'curl "$API/items"',
      '',
      '# اقرأ أو احذف عنصر بمعرّفه',
      'curl "$API/items/<id>"',
      'curl -X DELETE "$API/items/<id>"',
      '```',
      '',
    )
  } else if (src.packaged) {
    lines.push(
      'جرّبها بعد النشر:',
      '',
      '```bash',
      `aws lambda invoke --function-name ${m.project}-${fn.ref} --cli-binary-format raw-in-base64-out --payload '{"action":"create","data":{"name":"تجربة"}}' out.json && cat out.json`,
      `aws lambda invoke --function-name ${m.project}-${fn.ref} --cli-binary-format raw-in-base64-out --payload '{"action":"list"}' out.json && cat out.json`,
      '```',
      '',
    )
  }
  return lines.join('\n')
}

function readme(m: IacModel, designName: string, sources: { fn: { name: string; ref: string; runtime: string }; src: LambdaSource }[], notes: string[], covered: number, total: number): string {
  const tree = [
    '```',
    `${m.project}/`,
    '├── main.tf            # كل البنية ككود (Terraform)',
    ...sources.map((s) => `├── functions/${s.fn.ref}/${' '.repeat(Math.max(1, 10 - s.fn.ref.length))}# كود ${s.fn.name}`),
    '├── README.md',
    '└── .gitignore',
    '```',
  ]
  return [
    `# ${designName}`,
    '',
    `مشروع جاهز للنشر على AWS، تولّد من تصميمك على [سحابة](${SITE}). تحوّلت ${covered} من ${total} خدمات بالتصميم إلى موارد حقيقية.`,
    '',
    '> **تنبيه:** تشغيل `terraform apply` بينشئ موارد حقيقية على حسابك وممكن يكون إلها تكلفة. راجع `main.tf` قبل التشغيل، واحذف كل شي بـ `terraform destroy` لما تخلص.',
    '',
    '## شو جوّا المشروع',
    '',
    ...tree,
    '',
    '## قبل ما تبلّش',
    '',
    '1. ثبّت [Terraform](https://developer.hashicorp.com/terraform/install) (نسخة 1.6 أو أحدث).',
    '2. ثبّت [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) واربطه بحسابك: `aws configure`',
    '3. المنطقة الافتراضية `us-east-1`. لتغييرها: `terraform apply -var region=eu-central-1`',
    '',
    '## النشر',
    '',
    '```bash',
    'terraform init     # تنزيل المزوّدات',
    'terraform plan     # شوف شو رح ينعمل قبل ما ينعمل',
    'terraform apply    # النشر الفعلي (اكتب yes للتأكيد)',
    '```',
    '',
    ...(sources.length ? ['Terraform بيضغط مجلد كل دالة ويرفعه لحاله. عدّلت الكود؟ نفّذ `terraform apply` مرة ثانية وبيرفع النسخة الجديدة.', ''] : []),
    ...(sources.length ? ['## الدوال', '', ...sources.map((s) => functionSection(m, s.fn, s.src))] : []),
    '## الحذف',
    '',
    '```bash',
    'terraform destroy',
    '```',
    '',
    ...(notes.length ? ['## ملاحظات', '', ...notes.map((n) => `- ${n}`), ''] : []),
    '---',
    '',
    `تعلّم أكثر عن خدمات AWS بالعربي على [${SITE.replace('https://', '')}](${SITE}).`,
    '',
  ].join('\n')
}

export function buildProject(graph: ArchitectureGraph, designName: string): ProjectBundle {
  const m = buildModel(graph, designName)
  const tf = generateTerraform(m, designName, { bundle: true })
  const sources = m.of('lambda').map((n) => ({ fn: { name: n.name, ref: n.ref, runtime: (LAMBDA_RUNTIME[str(n.cfg.runtime, 'nodejs')] ?? LAMBDA_RUNTIME.nodejs).runtime }, src: lambdaSource(m, n, designName) }))
  const total = m.nodes.filter((n) => n.sid !== 'users' && n.sid !== 'internet').length
  const folder = m.project
  const files: ProjectFile[] = [
    { path: `${folder}/README.md`, content: readme(m, designName, sources, tf.noted, tf.covered, total) },
    { path: `${folder}/main.tf`, content: tf.code },
    ...sources.flatMap((s) => s.src.files.map((f) => ({ path: `${folder}/functions/${s.fn.ref}/${f.path}`, content: f.content }))),
    { path: `${folder}/.gitignore`, content: ['.terraform/', '*.tfstate', '*.tfstate.*', 'crash.log', 'build/', 'out.json', ''].join('\n') },
  ]
  return { folder, files, functions: sources.length, covered: tf.covered, total }
}

export function projectZip(bundle: ProjectBundle): Blob {
  const bytes = createZip(bundle.files)
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' })
}
