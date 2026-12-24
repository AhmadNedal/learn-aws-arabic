/**
 * Metric statistics and cost analytics. Pure functions; all inputs are collected data.
 */
import type { CostDay } from './model.ts'

/* ------------------------------------------------------------------ metrics */

export interface Point {
  t: number
  v: number
}

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))
  return s[idx]
}

/** Least-squares slope, in value units per day. */
export function trendPerDay(points: Point[]): number | null {
  if (points.length < 3) return null
  const xs = points.map((p) => p.t / 86_400_000)
  const ys = points.map((p) => p.v)
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length
  const my = ys.reduce((a, b) => a + b, 0) / ys.length
  let num = 0
  let den = 0
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my)
    den += (xs[i] - mx) ** 2
  }
  return den === 0 ? 0 : num / den
}

const r3 = (n: number | null) => (n === null ? null : Math.round(n * 1000) / 1000)

export function summarizePoints(points: Point[]) {
  const values = points.map((p) => p.v).filter((v) => Number.isFinite(v))
  return {
    points: values.length,
    average: values.length ? r3(values.reduce((a, b) => a + b, 0) / values.length) : null,
    maximum: values.length ? r3(Math.max(...values)) : null,
    p95: r3(percentile(values, 95)),
    trendPerDay: r3(trendPerDay(points)),
  }
}

/* ------------------------------------------------------------------ costs */

/** Maps Cost Explorer SERVICE dimension values to Sahaba service keys, used to cap savings by actual spend. */
export const CE_SERVICE_MAP: Record<string, string> = {
  'Amazon Elastic Compute Cloud - Compute': 'ec2',
  'EC2 - Other': 'ec2',
  'Amazon Virtual Private Cloud': 'ec2',
  'Amazon Relational Database Service': 'rds',
  'AWS Lambda': 'lambda',
  'Amazon DynamoDB': 'dynamodb',
  'Amazon Simple Storage Service': 's3',
  AmazonCloudWatch: 'logs',
  'Amazon CloudWatch': 'logs',
  'Amazon Elastic Load Balancing': 'elb',
  'Elastic Load Balancing': 'elb',
  'Amazon CloudFront': 'cloudfront',
  'Amazon ElastiCache': 'elasticache',
  'Amazon Elastic File System': 'efs',
}

export interface DailyTotal {
  day: string
  amount: number
}

export function dailyTotals(costs: CostDay[], metric: 'unblended' | 'amortized' = 'unblended'): DailyTotal[] {
  const m = new Map<string, number>()
  for (const c of costs) m.set(c.day, (m.get(c.day) ?? 0) + c[metric])
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, amount]) => ({ day, amount: Math.round(amount * 100) / 100 }))
}

export interface CostAnomaly {
  day: string
  amount: number
  baseline: number
  deviation: number
  topServices: { service: string; amount: number; baseline: number }[]
}

/**
 * Flags days whose total exceeds the trailing 14-day mean by more than 3 standard deviations
 * and by at least max(USD 5, 20% of the mean). Requires 14 prior days.
 */
export function detectAnomalies(costs: CostDay[]): CostAnomaly[] {
  const totals = dailyTotals(costs)
  const out: CostAnomaly[] = []
  for (let i = 14; i < totals.length; i++) {
    const window = totals.slice(i - 14, i).map((d) => d.amount)
    const mean = window.reduce((a, b) => a + b, 0) / window.length
    const sd = Math.sqrt(window.reduce((a, b) => a + (b - mean) ** 2, 0) / window.length)
    const cur = totals[i].amount
    const delta = cur - mean
    if (delta > Math.max(5, mean * 0.2) && delta > 3 * sd) {
      const day = totals[i].day
      const prevDays = new Set(totals.slice(i - 14, i).map((d) => d.day))
      const svc = new Map<string, { amount: number; base: number }>()
      for (const c of costs) {
        const e = svc.get(c.service) ?? { amount: 0, base: 0 }
        if (c.day === day) e.amount += c.unblended
        if (prevDays.has(c.day)) e.base += c.unblended / 14
        svc.set(c.service, e)
      }
      const topServices = [...svc.entries()]
        .map(([service, e]) => ({ service, amount: Math.round(e.amount * 100) / 100, baseline: Math.round(e.base * 100) / 100 }))
        .sort((a, b) => b.amount - b.baseline - (a.amount - a.baseline))
        .slice(0, 3)
      out.push({ day, amount: cur, baseline: Math.round(mean * 100) / 100, deviation: sd > 0 ? Math.round((delta / sd) * 10) / 10 : 0, topServices })
    }
  }
  return out
}

export interface CostSummary {
  currency: string
  days: number
  last30: number
  previous30: number | null
  changePct: number | null
  monthToDate: number
  dailyAverage30: number
  byService: { service: string; amount: number; share: number }[]
  byRegion: { region: string; amount: number }[]
  monthlySpendByService: Record<string, number>
}

export function summarizeCosts(costs: CostDay[], today: string): CostSummary {
  const totals = dailyTotals(costs)
  const days = totals.map((d) => d.day)
  const last = days.slice(-30)
  const prev = days.length >= 60 ? days.slice(-60, -30) : null
  const sumDays = (set: string[]) => Math.round(costs.filter((c) => set.includes(c.day)).reduce((a, c) => a + c.unblended, 0) * 100) / 100
  const last30 = sumDays(last)
  const previous30 = prev ? sumDays(prev) : null
  const month = today.slice(0, 7)
  const svc = new Map<string, number>()
  const reg = new Map<string, number>()
  const lastSet = new Set(last)
  for (const c of costs) {
    if (!lastSet.has(c.day)) continue
    svc.set(c.service, (svc.get(c.service) ?? 0) + c.unblended)
    reg.set(c.region, (reg.get(c.region) ?? 0) + c.unblended)
  }
  const mapped: Record<string, number> = {}
  for (const [s, a] of svc) {
    const key = CE_SERVICE_MAP[s]
    if (key) mapped[key] = Math.round(((mapped[key] ?? 0) + a) * 100) / 100
  }
  return {
    currency: costs[0]?.currency ?? 'USD',
    days: totals.length,
    last30,
    previous30,
    changePct: previous30 ? Math.round(((last30 - previous30) / previous30) * 1000) / 10 : null,
    monthToDate: Math.round(costs.filter((c) => c.day.startsWith(month)).reduce((a, c) => a + c.unblended, 0) * 100) / 100,
    dailyAverage30: last.length ? Math.round((last30 / last.length) * 100) / 100 : 0,
    byService: [...svc.entries()]
      .map(([service, amount]) => ({ service, amount: Math.round(amount * 100) / 100, share: last30 > 0 ? Math.round((amount / last30) * 1000) / 10 : 0 }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 15),
    byRegion: [...reg.entries()].map(([region, amount]) => ({ region, amount: Math.round(amount * 100) / 100 })).sort((a, b) => b.amount - a.amount),
    monthlySpendByService: mapped,
  }
}

/** Linear month-end projection used only when Cost Explorer forecast is unavailable. */
export function naiveForecast(costs: CostDay[], today: string): { monthEnd: number; method: string } | null {
  const month = today.slice(0, 7)
  const mtd = dailyTotals(costs).filter((d) => d.day.startsWith(month))
  if (mtd.length < 3) return null
  const [y, m] = month.split('-').map(Number)
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const avg = mtd.reduce((a, d) => a + d.amount, 0) / mtd.length
  return { monthEnd: Math.round(avg * daysInMonth * 100) / 100, method: 'Average daily cost so far this month multiplied by days in the month.' }
}
