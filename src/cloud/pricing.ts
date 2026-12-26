/**
 * Reference on-demand prices used for savings estimates.
 *
 * Source: AWS public on-demand price list for us-east-1 (Linux, shared tenancy), as published on the AWS pricing pages.
 * Prices are a reference snapshot, not live data, and every estimate built on them says so in its methodology.
 * Other regions use these prices with an explicit assumption and reduced confidence.
 */

export const PRICE_SOURCE = 'AWS public on-demand price list, us-east-1 reference snapshot (2025). Estimates only; verify with AWS Pricing Calculator or Cost Explorer.'
export const PRICE_REGION = 'us-east-1'
export const HOURS_PER_MONTH = 730

/** USD per hour. */
export const EC2_HOURLY: Record<string, number> = {
  't2.nano': 0.0058,
  't2.micro': 0.0116,
  't2.small': 0.023,
  't2.medium': 0.0464,
  't2.large': 0.0928,
  't2.xlarge': 0.1856,
  't2.2xlarge': 0.3712,
  't3.nano': 0.0052,
  't3.micro': 0.0104,
  't3.small': 0.0208,
  't3.medium': 0.0416,
  't3.large': 0.0832,
  't3.xlarge': 0.1664,
  't3.2xlarge': 0.3328,
  't3a.nano': 0.0047,
  't3a.micro': 0.0094,
  't3a.small': 0.0188,
  't3a.medium': 0.0376,
  't3a.large': 0.0752,
  't3a.xlarge': 0.1504,
  't3a.2xlarge': 0.3008,
  't4g.nano': 0.0042,
  't4g.micro': 0.0084,
  't4g.small': 0.0168,
  't4g.medium': 0.0336,
  't4g.large': 0.0672,
  't4g.xlarge': 0.1344,
  't4g.2xlarge': 0.2688,
  'm4.large': 0.1,
  'm4.xlarge': 0.2,
  'm4.2xlarge': 0.4,
  'm4.4xlarge': 0.8,
  'm5.large': 0.096,
  'm5.xlarge': 0.192,
  'm5.2xlarge': 0.384,
  'm5.4xlarge': 0.768,
  'm5.8xlarge': 1.536,
  'm6i.large': 0.096,
  'm6i.xlarge': 0.192,
  'm6i.2xlarge': 0.384,
  'm6i.4xlarge': 0.768,
  'm6i.8xlarge': 1.536,
  'm6g.large': 0.077,
  'm6g.xlarge': 0.154,
  'm6g.2xlarge': 0.308,
  'm6g.4xlarge': 0.616,
  'm7g.large': 0.0816,
  'm7g.xlarge': 0.1632,
  'm7g.2xlarge': 0.3264,
  'm7g.4xlarge': 0.6528,
  'm7i.large': 0.1008,
  'm7i.xlarge': 0.2016,
  'm7i.2xlarge': 0.4032,
  'm7i.4xlarge': 0.8064,
  'c4.large': 0.1,
  'c4.xlarge': 0.199,
  'c4.2xlarge': 0.398,
  'c5.large': 0.085,
  'c5.xlarge': 0.17,
  'c5.2xlarge': 0.34,
  'c5.4xlarge': 0.68,
  'c6i.large': 0.085,
  'c6i.xlarge': 0.17,
  'c6i.2xlarge': 0.34,
  'c6i.4xlarge': 0.68,
  'c6g.large': 0.068,
  'c6g.xlarge': 0.136,
  'c6g.2xlarge': 0.272,
  'c6g.4xlarge': 0.544,
  'c7g.large': 0.0725,
  'c7g.xlarge': 0.145,
  'c7g.2xlarge': 0.29,
  'c7g.4xlarge': 0.58,
  'r4.large': 0.133,
  'r4.xlarge': 0.266,
  'r4.2xlarge': 0.532,
  'r5.large': 0.126,
  'r5.xlarge': 0.252,
  'r5.2xlarge': 0.504,
  'r5.4xlarge': 1.008,
  'r6i.large': 0.126,
  'r6i.xlarge': 0.252,
  'r6i.2xlarge': 0.504,
  'r6i.4xlarge': 1.008,
  'r6g.large': 0.1008,
  'r6g.xlarge': 0.2016,
  'r6g.2xlarge': 0.4032,
  'r6g.4xlarge': 0.8064,
}

/** RDS single-AZ USD per hour (MySQL / PostgreSQL class prices). Multi-AZ doubles the instance price. */
export const RDS_HOURLY: Record<string, number> = {
  'db.t2.micro': 0.017,
  'db.t2.small': 0.034,
  'db.t2.medium': 0.068,
  'db.t2.large': 0.136,
  'db.t3.micro': 0.017,
  'db.t3.small': 0.034,
  'db.t3.medium': 0.068,
  'db.t3.large': 0.136,
  'db.t3.xlarge': 0.272,
  'db.t4g.micro': 0.016,
  'db.t4g.small': 0.032,
  'db.t4g.medium': 0.065,
  'db.t4g.large': 0.129,
  'db.t4g.xlarge': 0.258,
  'db.m4.large': 0.175,
  'db.m4.xlarge': 0.35,
  'db.m5.large': 0.171,
  'db.m5.xlarge': 0.342,
  'db.m5.2xlarge': 0.684,
  'db.m5.4xlarge': 1.368,
  'db.m6g.large': 0.152,
  'db.m6g.xlarge': 0.304,
  'db.m6g.2xlarge': 0.608,
  'db.m6i.large': 0.171,
  'db.m6i.xlarge': 0.342,
  'db.m6i.2xlarge': 0.684,
  'db.r4.large': 0.24,
  'db.r4.xlarge': 0.48,
  'db.r5.large': 0.25,
  'db.r5.xlarge': 0.5,
  'db.r5.2xlarge': 1.0,
  'db.r6g.large': 0.225,
  'db.r6g.xlarge': 0.45,
  'db.r6g.2xlarge': 0.9,
}

/** USD per GB-month (plus provisioned IOPS / throughput where noted). */
export const EBS = {
  gp2: 0.1,
  gp3: 0.08,
  gp3IopsAbove3000: 0.005,
  gp3ThroughputAbove125: 0.04,
  io1: 0.125,
  io1Iops: 0.065,
  io2: 0.125,
  st1: 0.045,
  sc1: 0.015,
  standard: 0.05,
  snapshot: 0.05,
}

/** S3 Standard storage, first 50 TB, USD per GB-month. */
export const S3_STANDARD_GB_MONTH = 0.023
/** RDS General Purpose (gp2) storage, single-AZ, USD per GB-month. Multi-AZ doubles it. */
export const RDS_GP2_GB_MONTH = 0.115
/** Public IPv4 address, USD per hour. */
export const PUBLIC_IPV4_HOURLY = 0.005

export const FLAT_MONTHLY = {
  /** Public IPv4 address, in use or idle, USD 0.005 per hour. */
  publicIpv4: 0.005 * HOURS_PER_MONTH,
  natGatewayHours: 0.045 * HOURS_PER_MONTH,
  albHours: 0.0225 * HOURS_PER_MONTH,
  nlbHours: 0.0225 * HOURS_PER_MONTH,
  rdsStorageGp2PerGb: 0.115,
  logsStoragePerGb: 0.03,
}

export const LAMBDA = { x86PerGbSecond: 0.0000166667, armPerGbSecond: 0.0000133334 }
export const DYNAMODB = { wcuHour: 0.00065, rcuHour: 0.00013 }

export interface PriceLookup {
  monthly: number
  sameRegion: boolean
}

const round = (n: number) => Math.round(n * 100) / 100

export function ec2Monthly(type: string, region: string): PriceLookup | null {
  const h = EC2_HOURLY[type]
  return h === undefined ? null : { monthly: round(h * HOURS_PER_MONTH), sameRegion: region === PRICE_REGION }
}

export function rdsMonthly(cls: string, multiAz: boolean, region: string): PriceLookup | null {
  const h = RDS_HOURLY[cls]
  return h === undefined ? null : { monthly: round(h * HOURS_PER_MONTH * (multiAz ? 2 : 1)), sameRegion: region === PRICE_REGION }
}

export function ebsMonthly(v: { volumeType: string; sizeGiB: number; iops?: number | null; throughput?: number | null }): number | null {
  const size = v.sizeGiB
  switch (v.volumeType) {
    case 'gp2':
      return round(size * EBS.gp2)
    case 'gp3':
      return round(size * EBS.gp3 + Math.max(0, (v.iops ?? 3000) - 3000) * EBS.gp3IopsAbove3000 + Math.max(0, (v.throughput ?? 125) - 125) * EBS.gp3ThroughputAbove125)
    case 'io1':
    case 'io2':
      return round(size * EBS.io1 + (v.iops ?? 0) * EBS.io1Iops)
    case 'st1':
      return round(size * EBS.st1)
    case 'sc1':
      return round(size * EBS.sc1)
    case 'standard':
      return round(size * EBS.standard)
    default:
      return null
  }
}

/** gp3 equivalent of a gp2 volume: same size, IOPS matched to the gp2 baseline (3 IOPS/GiB, minimum 100, maximum 16,000). */
export function gp2ToGp3(sizeGiB: number) {
  const gp2Iops = Math.min(16000, Math.max(100, sizeGiB * 3))
  const iops = Math.max(3000, gp2Iops)
  const throughput = sizeGiB > 170 ? Math.min(250, 125 + Math.ceil((sizeGiB - 170) / 10)) : 125
  return { iops, throughput, monthly: ebsMonthly({ volumeType: 'gp3', sizeGiB, iops, throughput })! }
}

const SIZES = ['nano', 'micro', 'small', 'medium', 'large', 'xlarge', '2xlarge', '4xlarge', '8xlarge']

/** One size smaller in the same family, when priced. */
export function smallerSize(type: string, prefix = ''): string | null {
  const m = /^(.*\.)?([a-z0-9]+)\.([a-z0-9]+)$/.exec(type)
  if (!m) return null
  const family = `${m[1] ?? ''}${m[2]}`
  const i = SIZES.indexOf(m[3])
  if (i <= 0) return null
  const candidate = `${family}.${SIZES[i - 1]}`
  const table = prefix === 'db.' || type.startsWith('db.') ? RDS_HOURLY : EC2_HOURLY
  return table[candidate] !== undefined ? candidate : null
}

/** Current-generation replacement for previous-generation families, same size. */
export const PREVIOUS_GENERATION: Record<string, string> = { t2: 't3', m4: 'm5', c4: 'c5', r4: 'r5', 'db.t2': 'db.t3', 'db.m4': 'db.m5', 'db.r4': 'db.r5' }
/** Graviton equivalents (same size). */
export const GRAVITON: Record<string, string> = {
  t3: 't4g',
  t3a: 't4g',
  m5: 'm6g',
  m6i: 'm7g',
  m7i: 'm7g',
  c5: 'c6g',
  c6i: 'c7g',
  r5: 'r6g',
  r6i: 'r6g',
  'db.t3': 'db.t4g',
  'db.m5': 'db.m6g',
  'db.m6i': 'db.m6g',
  'db.r5': 'db.r6g',
}

export function familyOf(type: string): { family: string; size: string } | null {
  const i = type.lastIndexOf('.')
  return i > 0 ? { family: type.slice(0, i), size: type.slice(i + 1) } : null
}

export function swapFamily(type: string, map: Record<string, string>): string | null {
  const f = familyOf(type)
  if (!f || !map[f.family]) return null
  const next = `${map[f.family]}.${f.size}`
  return (type.startsWith('db.') ? RDS_HOURLY : EC2_HOURLY)[next] !== undefined ? next : null
}
