/**
 * كود حقيقي لدوال Lambda حسب ما ترتبط فيه بالتصميم:
 * - إذا قبلها API Gateway: واجهة REST كاملة على /items (إضافة، عرض، قراءة، حذف)
 * - إذا قبلها SQS أو SNS أو EventBridge: تعالج الرسائل والأحداث اللي بتوصلها
 * - إذا بعدها DynamoDB: تخزّن العناصر فيه، و S3 تحفظ نسخة JSON، و SQS و SNS و EventBridge ترسل حدثاً عند كل إضافة
 * الكود يستعمل مكتبات AWS الموجودة مسبقاً في بيئة Lambda (AWS SDK v3 في Node.js و boto3 في Python)، فما في تثبيت مكتبات.
 */
import { str, type IacModel, type IacNode } from './common'

export interface LambdaSource {
  /** هل الكود جاهز يتضغط ويُرفع مباشرة (Node.js و Python) */
  packaged: boolean
  lang: 'nodejs' | 'python' | 'other'
  files: { path: string; content: string }[]
  triggers: IacNode[]
  targets: IacNode[]
  /** المسار اللي توصل منه الدالة عبر API Gateway، إن وُجد */
  http: { api: IacNode; output: string; prefix: string; websocket: boolean } | null
}

const TRIGGERS = ['apigateway', 'sqs', 'sns', 'eventbridge']
const TARGETS = ['dynamodb', 's3', 'sqs', 'sns', 'eventbridge', 'rds', 'aurora']
const fifo = (n: IacNode) => str(n.cfg.type, 'standard') === 'fifo'
const envName = (n: IacNode, suffix: string) => `${n.ref.toUpperCase()}_${suffix}`
const jsStr = (s: string) => JSON.stringify(s)

function httpRoute(m: IacModel, n: IacNode): LambdaSource['http'] {
  for (const api of m.sources(n, ['apigateway'])) {
    const type = str(api.cfg.type, 'http')
    const fns = m.targets(api, ['lambda'])
    const i = fns.findIndex((f) => f.id === n.id)
    if (type === 'rest') {
      if (i === 0) return { api, output: `${api.ref}_url`, prefix: '', websocket: false }
      continue
    }
    return { api, output: `${api.ref}_url`, prefix: i <= 0 ? '' : `/${n.ref}`, websocket: type === 'websocket' }
  }
  return null
}

export function lambdaSource(m: IacModel, n: IacNode, designName: string): LambdaSource {
  const runtime = str(n.cfg.runtime, 'nodejs')
  const triggers = m.sources(n, TRIGGERS)
  const targets = m.targets(n, TARGETS)
  const http = httpRoute(m, n)
  const base = { triggers, targets, http }
  if (runtime === 'nodejs') return { ...base, packaged: true, lang: 'nodejs', files: [{ path: 'index.mjs', content: nodeCode(m, n, designName, targets) }] }
  if (runtime === 'python') return { ...base, packaged: true, lang: 'python', files: [{ path: 'app.py', content: pythonCode(m, n, designName, targets) }] }
  return {
    ...base,
    packaged: false,
    lang: 'other',
    files: [
      {
        path: 'README.md',
        content: `# ${n.name}\n\nلغة هذه الدالة (${runtime}) تحتاج بناء (compile) قبل الرفع، فما ولّدنا كودها تلقائياً.\n\n1. اكتب الدالة بلغتك وابنها حسب توثيق AWS Lambda لهذه اللغة.\n2. اضغط الناتج باسم \`build/${n.ref}.zip\` في مجلد المشروع الرئيسي.\n3. نفّذ \`terraform apply\`.\n\nإذا بدك كود جاهز يشتغل فوراً، غيّر لغة الدالة بالمصمم إلى Node.js أو Python ونزّل المشروع من جديد.\n`,
      },
    ],
  }
}

/* ------------------------------------------------------------------ Node.js */

function nodeCode(m: IacModel, n: IacNode, designName: string, targets: IacNode[]): string {
  const table = targets.find((o) => o.sid === 'dynamodb')
  const buckets = targets.filter((o) => o.sid === 's3')
  const queues = targets.filter((o) => o.sid === 'sqs')
  const topics = targets.filter((o) => o.sid === 'sns')
  const buses = targets.filter((o) => o.sid === 'eventbridge')
  const dbs = targets.filter((o) => o.sid === 'rds' || o.sid === 'aurora')
  const L: string[] = []
  const add = (...lines: string[]) => L.push(...lines)

  add(`// ${n.name}: دالة Lambda من تصميم «${designName}» (منصة سحابة)`, '// بيئة Node.js في Lambda فيها مكتبة AWS SDK v3 جاهزة، فما بتحتاج npm install.', "import { randomUUID } from 'node:crypto'")
  if (table) add("import { DynamoDBClient, PutItemCommand, GetItemCommand, QueryCommand, DeleteItemCommand } from '@aws-sdk/client-dynamodb'")
  if (buckets.length) add("import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3'")
  if (queues.length) add("import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs'")
  if (topics.length) add("import { SNSClient, PublishCommand } from '@aws-sdk/client-sns'")
  if (buses.length) add("import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge'")
  add('')
  add(`const SERVICE = ${jsStr(`${m.project}-${n.ref}`)}`)
  if (table) add('const ddb = new DynamoDBClient({})', `// ${table.name}`, `const TABLE = process.env.${envName(table, 'TABLE')}`)
  if (buckets.length) add('const s3 = new S3Client({})', `const BUCKETS = [${buckets.map((b) => `process.env.${envName(b, 'BUCKET')}`).join(', ')}]`)
  if (queues.length) add('const sqs = new SQSClient({})', `const QUEUES = [${queues.map((q) => `{ url: process.env.${envName(q, 'QUEUE_URL')}, fifo: ${fifo(q)} }`).join(', ')}]`)
  if (topics.length) add('const sns = new SNSClient({})', `const TOPICS = [${topics.map((q) => `{ arn: process.env.${envName(q, 'TOPIC_ARN')}, fifo: ${fifo(q)} }`).join(', ')}]`)
  if (buses.length) add('const events = new EventBridgeClient({})', `const BUSES = [${buses.map((b) => `process.env.${envName(b, 'BUS')}`).join(', ')}]`)
  if (dbs.length)
    add(
      '',
      `// قاعدة البيانات العلائقية (${dbs.map((d) => d.name).join('، ')}): عنوانها موجود في ${dbs.map((d) => `process.env.${envName(d, 'HOST')}`).join(' و ')}`,
      '// الاتصال فيها بيحتاج مكتبة مثل pg أو mysql2 (npm install داخل هذا المجلد) وكلمة المرور من Secrets Manager.',
    )

  add(
    '',
    'const json = (statusCode, body) => ({',
    '  statusCode,',
    "  headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' },",
    '  body: JSON.stringify(body),',
    '})',
    '',
    'function parse(text) {',
    '  if (!text) return {}',
    '  try {',
    '    const v = JSON.parse(text)',
    "    return v && typeof v === 'object' ? v : { value: v }",
    '  } catch {',
    '    return { message: String(text) }',
    '  }',
    '}',
  )

  if (table)
    add(
      '',
      '// كل عنصر يتخزّن بمفتاح ثابت pk = "ITEM" و sk = معرّفه، فنقدر نعرض الكل بـ Query بدون Scan',
      'const toRecord = (item) => ({',
      "  pk: { S: 'ITEM' },",
      '  sk: { S: item.id },',
      '  createdAt: { S: item.createdAt },',
      '  data: { S: JSON.stringify(item.data) },',
      '})',
      "const fromRecord = (r) => ({ id: r.sk.S, createdAt: r.createdAt?.S, data: JSON.parse(r.data?.S ?? '{}') })",
    )

  add('', '/** إرسال حدث للخدمات المربوطة بعد كل إضافة */', 'async function announce(type, item, fromEvent) {', '  const body = JSON.stringify({ type, item })', '  const jobs = []')
  if (buckets.length) add("  for (const Bucket of BUCKETS) jobs.push(s3.send(new PutObjectCommand({ Bucket, Key: 'items/' + item.id + '.json', Body: JSON.stringify(item), ContentType: 'application/json' })))")
  if (queues.length || topics.length || buses.length) add('  // الأحداث الجاية من طابور أو موضوع ما بنرجّع ننشرها، حتى ما تصير حلقة لا نهائية', '  if (!fromEvent) {')
  if (queues.length) add("    for (const q of QUEUES) jobs.push(sqs.send(new SendMessageCommand({ QueueUrl: q.url, MessageBody: body, ...(q.fifo ? { MessageGroupId: 'items', MessageDeduplicationId: item.id } : {}) })))")
  if (topics.length) add("    for (const t of TOPICS) jobs.push(sns.send(new PublishCommand({ TopicArn: t.arn, Message: body, ...(t.fifo ? { MessageGroupId: 'items', MessageDeduplicationId: item.id } : {}) })))")
  if (buses.length)
    add(`    for (const EventBusName of BUSES) jobs.push(events.send(new PutEventsCommand({ Entries: [{ EventBusName, Source: ${jsStr(`${m.project}.app`)}, DetailType: type, Detail: JSON.stringify(item) }] })))`)
  if (queues.length || topics.length || buses.length) add('  }')
  if (!buckets.length && !queues.length && !topics.length && !buses.length) add('  void body', '  void fromEvent')
  add('  await Promise.all(jobs)', '}')

  add('', 'async function createItem(data, fromEvent = false) {', '  const item = { id: randomUUID(), createdAt: new Date().toISOString(), data }')
  if (table) add('  await ddb.send(new PutItemCommand({ TableName: TABLE, Item: toRecord(item) }))')
  add("  await announce('item.created', item, fromEvent)", "  console.log('item.created', item.id)", '  return item', '}')

  if (table)
    add(
      '',
      'async function listItems() {',
      "  const res = await ddb.send(new QueryCommand({ TableName: TABLE, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': { S: 'ITEM' } }, Limit: 50 }))",
      '  return (res.Items ?? []).map(fromRecord)',
      '}',
      '',
      'async function getItem(id) {',
      "  const res = await ddb.send(new GetItemCommand({ TableName: TABLE, Key: { pk: { S: 'ITEM' }, sk: { S: id } } }))",
      '  return res.Item ? fromRecord(res.Item) : null',
      '}',
      '',
      'async function deleteItem(id) {',
      "  await ddb.send(new DeleteItemCommand({ TableName: TABLE, Key: { pk: { S: 'ITEM' }, sk: { S: id } } }))",
      '}',
    )
  else
    add(
      '',
      '// ما في قاعدة بيانات مربوطة بهاي الدالة بالتصميم، فالعناصر ما بتنحفظ',
      'async function listItems() {',
      '  return []',
      '}',
      'async function getItem() {',
      '  return null',
      '}',
      'async function deleteItem() {}',
    )

  add(
    '',
    '/** طلبات HTTP من API Gateway (يدعم HTTP API و REST API) */',
    'async function http(event) {',
    "  const method = event.requestContext?.http?.method ?? event.httpMethod ?? 'GET'",
    "  const path = event.rawPath ?? event.path ?? '/'",
    '  const match = path.match(/\\/items(?:\\/([^/]+))?\\/?$/)',
    '  if (!match) {',
    "    return json(200, { service: SERVICE, message: 'الدالة شغّالة', routes: ['GET /items', 'POST /items', 'GET /items/{id}', 'DELETE /items/{id}'] })",
    '  }',
    '  const id = match[1] && decodeURIComponent(match[1])',
    "  if (method === 'GET' && !id) return json(200, { items: await listItems() })",
    "  if (method === 'GET') {",
    '    const item = await getItem(id)',
    "    return item ? json(200, item) : json(404, { error: 'العنصر مش موجود' })",
    '  }',
    "  if (method === 'POST' && !id) {",
    "    const raw = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : event.body",
    '    let data',
    '    try {',
    '      data = raw ? JSON.parse(raw) : {}',
    '    } catch {',
    "      return json(400, { error: 'الجسم لازم يكون JSON صحيح' })",
    '    }',
    '    return json(201, await createItem(data))',
    '  }',
    "  if (method === 'DELETE' && id) {",
    '    await deleteItem(id)',
    '    return { statusCode: 204 }',
    '  }',
    "  return json(405, { error: 'الطريقة غير مدعومة' })",
    '}',
    '',
    'export const handler = async (event = {}) => {',
    '  try {',
    '    const records = Array.isArray(event.Records) ? event.Records : []',
    "    if (records[0]?.eventSource === 'aws:sqs') {",
    '      for (const r of records) await createItem(parse(r.body), true)',
    '      return { processed: records.length }',
    '    }',
    "    if (records[0]?.EventSource === 'aws:sns') {",
    '      for (const r of records) await createItem(parse(r.Sns?.Message), true)',
    '      return { processed: records.length }',
    '    }',
    "    if (event['detail-type'] === 'Scheduled Event') {",
    "      console.log('scheduled run', event.time)",
    '      return { ok: true }',
    '    }',
    "    if (event['detail-type']) return await createItem(event.detail ?? {}, true)",
    '    if (event.requestContext?.connectionId) {',
    '      // اتصال WebSocket: نسجّل الرسالة ونرد بنجاح',
    "      console.log('websocket', event.requestContext.routeKey, event.body ?? '')",
    '      return { statusCode: 200 }',
    '    }',
    '    if (event.requestContext || event.httpMethod) return await http(event)',
    '    // تشغيل مباشر: aws lambda invoke --payload \'{"action":"list"}\'',
    "    if (event.action === 'list') return { items: await listItems() }",
    "    if (event.action === 'create') return await createItem(event.data ?? {})",
    "    return { service: SERVICE, message: 'الدالة شغّالة', time: new Date().toISOString() }",
    '  } catch (err) {',
    "    console.error('failed', err)",
    "    if (event.requestContext || event.httpMethod) return json(500, { error: 'صار خطأ داخلي، شوف السجلات في CloudWatch' })",
    '    throw err',
    '  }',
    '}',
    '',
  )
  return L.join('\n')
}

/* ------------------------------------------------------------------ Python */

function pythonCode(m: IacModel, n: IacNode, designName: string, targets: IacNode[]): string {
  const table = targets.find((o) => o.sid === 'dynamodb')
  const buckets = targets.filter((o) => o.sid === 's3')
  const queues = targets.filter((o) => o.sid === 'sqs')
  const topics = targets.filter((o) => o.sid === 'sns')
  const buses = targets.filter((o) => o.sid === 'eventbridge')
  const dbs = targets.filter((o) => o.sid === 'rds' || o.sid === 'aurora')
  const py = (b: boolean) => (b ? 'True' : 'False')
  const L: string[] = []
  const add = (...lines: string[]) => L.push(...lines)

  add(
    `# ${n.name}: دالة Lambda من تصميم «${designName}» (منصة سحابة)`,
    '# بيئة Python في Lambda فيها مكتبة boto3 جاهزة، فما بتحتاج pip install.',
    'import base64',
    'import json',
    'import os',
    'import re',
    'import uuid',
    'from datetime import datetime, timezone',
    '',
    'import boto3',
    '',
    `SERVICE = ${jsStr(`${m.project}-${n.ref}`)}`,
  )
  if (table) add('ddb = boto3.client("dynamodb")', `# ${table.name}`, `TABLE = os.environ["${envName(table, 'TABLE')}"]`)
  if (buckets.length) add('s3 = boto3.client("s3")', `BUCKETS = [${buckets.map((b) => `os.environ["${envName(b, 'BUCKET')}"]`).join(', ')}]`)
  if (queues.length) add('sqs = boto3.client("sqs")', `QUEUES = [${queues.map((q) => `{"url": os.environ["${envName(q, 'QUEUE_URL')}"], "fifo": ${py(fifo(q))}}`).join(', ')}]`)
  if (topics.length) add('sns = boto3.client("sns")', `TOPICS = [${topics.map((q) => `{"arn": os.environ["${envName(q, 'TOPIC_ARN')}"], "fifo": ${py(fifo(q))}}`).join(', ')}]`)
  if (buses.length) add('events = boto3.client("events")', `BUSES = [${buses.map((b) => `os.environ["${envName(b, 'BUS')}"]`).join(', ')}]`)
  if (dbs.length)
    add(
      '',
      `# قاعدة البيانات العلائقية (${dbs.map((d) => d.name).join('، ')}): عنوانها في ${dbs.map((d) => `os.environ["${envName(d, 'HOST')}"]`).join(' و ')}`,
      '# الاتصال فيها بيحتاج مكتبة مثل psycopg أو pymysql (pip install -t . داخل هذا المجلد) وكلمة المرور من Secrets Manager.',
    )

  add(
    '',
    '',
    'def response(status, body):',
    '    return {',
    '        "statusCode": status,',
    '        "headers": {"content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*"},',
    '        "body": json.dumps(body, ensure_ascii=False),',
    '    }',
    '',
    '',
    'def parse(text):',
    '    if not text:',
    '        return {}',
    '    try:',
    '        value = json.loads(text)',
    '        return value if isinstance(value, dict) else {"value": value}',
    '    except (TypeError, ValueError):',
    '        return {"message": str(text)}',
  )

  if (table)
    add(
      '',
      '',
      '# كل عنصر يتخزّن بمفتاح ثابت pk = "ITEM" و sk = معرّفه، فنقدر نعرض الكل بـ Query بدون Scan',
      'def to_record(item):',
      '    return {',
      '        "pk": {"S": "ITEM"},',
      '        "sk": {"S": item["id"]},',
      '        "createdAt": {"S": item["createdAt"]},',
      '        "data": {"S": json.dumps(item["data"], ensure_ascii=False)},',
      '    }',
      '',
      '',
      'def from_record(r):',
      '    return {"id": r["sk"]["S"], "createdAt": r.get("createdAt", {}).get("S"), "data": json.loads(r.get("data", {}).get("S", "{}"))}',
    )

  add('', '', 'def announce(kind, item, from_event):', '    """إرسال حدث للخدمات المربوطة بعد كل إضافة"""', '    body = json.dumps({"type": kind, "item": item}, ensure_ascii=False)')
  if (buckets.length) add('    for bucket in BUCKETS:', '        s3.put_object(Bucket=bucket, Key=f"items/{item[\'id\']}.json", Body=json.dumps(item, ensure_ascii=False).encode("utf-8"), ContentType="application/json")')
  if (queues.length || topics.length || buses.length) add('    # الأحداث الجاية من طابور أو موضوع ما بنرجّع ننشرها، حتى ما تصير حلقة لا نهائية', '    if from_event:', '        return')
  if (queues.length)
    add('    for q in QUEUES:', '        extra = {"MessageGroupId": "items", "MessageDeduplicationId": item["id"]} if q["fifo"] else {}', '        sqs.send_message(QueueUrl=q["url"], MessageBody=body, **extra)')
  if (topics.length) add('    for t in TOPICS:', '        extra = {"MessageGroupId": "items", "MessageDeduplicationId": item["id"]} if t["fifo"] else {}', '        sns.publish(TopicArn=t["arn"], Message=body, **extra)')
  if (buses.length) add('    for bus in BUSES:', `        events.put_events(Entries=[{"EventBusName": bus, "Source": ${jsStr(`${m.project}.app`)}, "DetailType": kind, "Detail": json.dumps(item, ensure_ascii=False)}])`)
  if (!buckets.length && !queues.length && !topics.length && !buses.length) add('    del body, from_event')

  add('', '', 'def create_item(data, from_event=False):', '    item = {"id": str(uuid.uuid4()), "createdAt": datetime.now(timezone.utc).isoformat(), "data": data}')
  if (table) add('    ddb.put_item(TableName=TABLE, Item=to_record(item))')
  add('    announce("item.created", item, from_event)', '    print("item.created", item["id"])', '    return item')

  if (table)
    add(
      '',
      '',
      'def list_items():',
      '    res = ddb.query(TableName=TABLE, KeyConditionExpression="pk = :pk", ExpressionAttributeValues={":pk": {"S": "ITEM"}}, Limit=50)',
      '    return [from_record(r) for r in res.get("Items", [])]',
      '',
      '',
      'def get_item(item_id):',
      '    res = ddb.get_item(TableName=TABLE, Key={"pk": {"S": "ITEM"}, "sk": {"S": item_id}})',
      '    return from_record(res["Item"]) if "Item" in res else None',
      '',
      '',
      'def delete_item(item_id):',
      '    ddb.delete_item(TableName=TABLE, Key={"pk": {"S": "ITEM"}, "sk": {"S": item_id}})',
    )
  else
    add(
      '',
      '',
      '# ما في قاعدة بيانات مربوطة بهاي الدالة بالتصميم، فالعناصر ما بتنحفظ',
      'def list_items():',
      '    return []',
      '',
      '',
      'def get_item(item_id):',
      '    return None',
      '',
      '',
      'def delete_item(item_id):',
      '    pass',
    )

  add(
    '',
    '',
    'ITEMS_PATH = re.compile(r"/items(?:/([^/]+))?/?$")',
    '',
    '',
    'def http(event):',
    '    """طلبات HTTP من API Gateway (يدعم HTTP API و REST API)"""',
    '    method = (event.get("requestContext", {}).get("http", {}) or {}).get("method") or event.get("httpMethod") or "GET"',
    '    path = event.get("rawPath") or event.get("path") or "/"',
    '    match = ITEMS_PATH.search(path)',
    '    if not match:',
    '        return response(200, {"service": SERVICE, "message": "الدالة شغّالة", "routes": ["GET /items", "POST /items", "GET /items/{id}", "DELETE /items/{id}"]})',
    '    item_id = match.group(1)',
    '    if method == "GET" and not item_id:',
    '        return response(200, {"items": list_items()})',
    '    if method == "GET":',
    '        item = get_item(item_id)',
    '        return response(200, item) if item else response(404, {"error": "العنصر مش موجود"})',
    '    if method == "POST" and not item_id:',
    '        raw = event.get("body") or ""',
    '        if event.get("isBase64Encoded"):',
    '            raw = base64.b64decode(raw).decode("utf-8")',
    '        try:',
    '            data = json.loads(raw) if raw else {}',
    '        except ValueError:',
    '            return response(400, {"error": "الجسم لازم يكون JSON صحيح"})',
    '        return response(201, create_item(data))',
    '    if method == "DELETE" and item_id:',
    '        delete_item(item_id)',
    '        return {"statusCode": 204}',
    '    return response(405, {"error": "الطريقة غير مدعومة"})',
    '',
    '',
    'def handler(event, context):',
    '    event = event or {}',
    '    is_http = "requestContext" in event or "httpMethod" in event',
    '    try:',
    '        records = event.get("Records") or []',
    '        if records and records[0].get("eventSource") == "aws:sqs":',
    '            for r in records:',
    '                create_item(parse(r.get("body")), True)',
    '            return {"processed": len(records)}',
    '        if records and records[0].get("EventSource") == "aws:sns":',
    '            for r in records:',
    '                create_item(parse(r.get("Sns", {}).get("Message")), True)',
    '            return {"processed": len(records)}',
    '        if event.get("detail-type") == "Scheduled Event":',
    '            print("scheduled run", event.get("time"))',
    '            return {"ok": True}',
    '        if "detail-type" in event:',
    '            return create_item(event.get("detail") or {}, True)',
    '        if event.get("requestContext", {}).get("connectionId"):',
    '            # اتصال WebSocket: نسجّل الرسالة ونرد بنجاح',
    '            print("websocket", event["requestContext"].get("routeKey"), event.get("body") or "")',
    '            return {"statusCode": 200}',
    '        if is_http:',
    '            return http(event)',
    '        # تشغيل مباشر: aws lambda invoke --payload \'{"action":"list"}\'',
    '        if event.get("action") == "list":',
    '            return {"items": list_items()}',
    '        if event.get("action") == "create":',
    '            return create_item(event.get("data") or {})',
    '        return {"service": SERVICE, "message": "الدالة شغّالة", "time": datetime.now(timezone.utc).isoformat()}',
    '    except Exception as err:',
    '        print("failed", repr(err))',
    '        if is_http:',
    '            return response(500, {"error": "صار خطأ داخلي، شوف السجلات في CloudWatch"})',
    '        raise',
    '',
  )
  return L.join('\n')
}
