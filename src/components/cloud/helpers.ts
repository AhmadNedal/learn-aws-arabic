/**
 * Non-component helpers for the Cloud Intelligence pages (kept apart from components for fast refresh).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { SERVICE_OF_TYPE } from '@/cloud/architecture'
import { ApiError } from '@/services/accountService'
import { cloudApi } from '@/services/cloudApi'
import { t } from '@/localization'

const c = t.cloud

export function cloudError(err: unknown): string {
  if (err instanceof ApiError) return (c.errors as Record<string, string>)[err.code] ?? c.errors.generic
  return c.errors.network
}

/** Small data hook: loads on mount and whenever deps change; reload() refetches on demand. */
/**
 * Downloads the CloudFormation template through the API and saves it from memory. A server error (for example, the platform
 * identity is not configured) is thrown to the caller and shown in the page, instead of surfacing as a failed browser download.
 */
export async function saveTemplate(connectionId: string, version: number) {
  const tpl = await cloudApi.template(connectionId)
  const url = URL.createObjectURL(new Blob([JSON.stringify(tpl, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `sahaba-readonly-role-v${version}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function useCloudData<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const seq = useRef(0)
  // Callers pass primitive deps (ids, filters); serializing them gives a stable key for refetching.
  const key = JSON.stringify(deps)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(() => load(), [key])
  const settle = useCallback(
    (id: number, p: Promise<T>) =>
      p.then(
        (d) => {
          if (id !== seq.current) return
          setData(d)
          setError(null)
          setLoading(false)
        },
        (err) => {
          if (id !== seq.current) return
          setError(cloudError(err))
          setLoading(false)
        },
      ),
    [],
  )
  useEffect(() => {
    void settle(++seq.current, run())
  }, [run, settle])
  const reload = useCallback(async () => {
    setLoading(true)
    await settle(++seq.current, run())
  }, [run, settle])
  return { data, error, loading, reload, setData }
}

const ICON_OF_TYPE: Record<string, string> = {
  'ec2.security_group': 'vpc',
  'ec2.subnet': 'vpc',
  'ec2.route_table': 'vpc',
  'ec2.network_acl': 'nacl',
  'ec2.elastic_ip': 'vpc',
  'ec2.snapshot': 'ebs',
  'ec2.account_settings': 'ebs',
  'elb.target_group': 'elb',
  'eks.nodegroup': 'eks',
  'iam.user': 'iam',
  'iam.role': 'iam',
  'iam.policy': 'iam',
  'iam.account': 'iam',
  account: 'iam',
  'config.recorder': 'config',
  'cloudwatch.alarm': 'cloudwatch',
  'logs.log_group': 'cloudwatch',
  'acm.certificate': 'acm',
  'backup.plan': 'backup',
  'backup.protection': 'backup',
  'route53.health_check': 'route53',
  'eventbridge.bus': 'eventbridge',
}

export const iconForType = (type: string) => ICON_OF_TYPE[type] ?? SERVICE_OF_TYPE[type] ?? 'cloudformation'
export const typeLabel = (type: string) => (c.types as Record<string, string>)[type] ?? type

export function scoreColor(score: number | null) {
  if (score === null) return '#64748b'
  return score >= 85 ? '#22c55e' : score >= 70 ? '#eab308' : score >= 50 ? '#f97316' : '#ef4444'
}

export const usd = (v: number | null | undefined) => (v === null || v === undefined ? '—' : c.common.usd(v))

type RuleText = { title: string; description: string; remediation: string }
export const ruleText = (id: string): RuleText => (c.rules as Record<string, RuleText>)[id] ?? { title: id, description: '', remediation: '' }
