import type { ServiceDoc } from '@/types'
import { computeDocs } from './compute'
import { storageDocs } from './storage'
import { networkingDocs } from './networking'
import { databaseDocs } from './databases'
import { securityDocs } from './security'
import { monitoringDocs } from './monitoring'
import { integrationDocs } from './integration'
import { devtoolsDocs } from './devtools'
import { analyticsDocs } from './analytics'

export const serviceDocs: Record<string, ServiceDoc> = {
  ...computeDocs,
  ...storageDocs,
  ...networkingDocs,
  ...databaseDocs,
  ...securityDocs,
  ...monitoringDocs,
  ...integrationDocs,
  ...devtoolsDocs,
  ...analyticsDocs,
}

export function getDoc(serviceId: string): ServiceDoc | undefined {
  return serviceDocs[serviceId]
}
