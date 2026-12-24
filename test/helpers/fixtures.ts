/**
 * Shared test fixtures: a migrated database with users, and a builder for normalized resources.
 */
import { resourceUid, type CloudResource, type JsonObject } from '../../src/cloud/model.ts'
import { applySchema } from '../../worker/db.ts'
import { createTestD1, type TestD1 } from './d1.ts'

export const ACCOUNT = '123456789012'
export const OTHER_ACCOUNT = '210987654321'

export async function migratedDb(): Promise<TestD1> {
  const db = createTestD1()
  await applySchema(db)
  for (const id of ['user-a', 'user-b']) await db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, '', 'x', 0)").bind(id, `${id}@example.com`).run()
  return db
}

export function res(type: string, nativeId: string, config: JsonObject, extra: Partial<CloudResource> = {}): CloudResource {
  const region = extra.region ?? 'us-east-1'
  return {
    uid: resourceUid(ACCOUNT, region, type, nativeId),
    accountId: ACCOUNT,
    region,
    service: type.split('.')[0],
    type,
    nativeId,
    arn: null,
    name: nativeId,
    tags: {},
    config,
    sourceApi: 'test',
    ...extra,
  }
}
