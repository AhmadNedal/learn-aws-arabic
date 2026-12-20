import { serviceById } from '@/data/awsServices'
import { cn } from '@/utils/cn'

/** أيقونة الخدمة من مجموعة AWS Architecture Icons الرسمية */
export function ServiceIcon({ serviceId, size = 36, className }: { serviceId: string; size?: number; className?: string }) {
  const s = serviceById[serviceId]
  if (!s) return null
  const isGeneral = s.category === 'general' || serviceId === 'natgateway'
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center overflow-hidden', isGeneral ? 'rounded-lg bg-tint/[0.06]' : 'rounded-[22%]', className)}
      style={{ width: size, height: size, padding: isGeneral ? Math.round(size * 0.14) : undefined }}
    >
      <img src={s.icon} alt={s.name} width={size} height={size} className={cn('size-full', s.category === 'general' && 'icon-general')} draggable={false} loading="lazy" />
    </span>
  )
}
