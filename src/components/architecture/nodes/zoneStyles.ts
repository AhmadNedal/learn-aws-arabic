import type { ZoneKind } from '@/types'

/** ألوان الحاويات وفق دليل AWS Architecture Icons للمجموعات */
export const zoneStyles: Record<ZoneKind, { stroke: string; fill: string; text: string; icon: string; dashed: boolean }> = {
  region: { stroke: 'rgb(0 164 166 / 0.55)', fill: 'rgb(0 164 166 / 0.03)', text: 'var(--zone-region)', icon: '/aws-icons/grp-region.svg', dashed: true },
  vpc: { stroke: 'rgb(140 79 255 / 0.6)', fill: 'rgb(140 79 255 / 0.04)', text: 'var(--zone-vpc)', icon: '/aws-icons/grp-vpc.svg', dashed: false },
  az: { stroke: 'rgb(0 164 166 / 0.55)', fill: 'rgb(0 164 166 / 0.025)', text: 'var(--zone-az)', icon: '', dashed: true },
  'public-subnet': { stroke: 'rgb(122 161 22 / 0.6)', fill: 'rgb(122 161 22 / 0.05)', text: 'var(--zone-public)', icon: '/aws-icons/grp-public.svg', dashed: false },
  'private-subnet': { stroke: 'rgb(0 164 166 / 0.6)', fill: 'rgb(0 164 166 / 0.05)', text: 'var(--zone-private)', icon: '/aws-icons/grp-private.svg', dashed: false },
  'security-group': { stroke: 'rgb(221 52 76 / 0.7)', fill: 'rgb(221 52 76 / 0.03)', text: 'var(--zone-sg)', icon: '', dashed: true },
  datacenter: { stroke: 'rgb(148 163 184 / 0.6)', fill: 'rgb(148 163 184 / 0.04)', text: 'var(--zone-dc)', icon: '/aws-icons/grp-datacenter.svg', dashed: false },
  asg: { stroke: 'rgb(237 113 0 / 0.6)', fill: 'rgb(237 113 0 / 0.03)', text: 'var(--zone-asg)', icon: '/aws-icons/grp-asg.svg', dashed: true },
}
