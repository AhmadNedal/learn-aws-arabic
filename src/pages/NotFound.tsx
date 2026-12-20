import { Compass } from 'lucide-react'
import { ButtonLink } from '@/components/common/Button'
import { EmptyState } from '@/components/common/ui'
import { t } from '@/localization'

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <EmptyState icon={<Compass className="size-5" />} title={t.notFound.title} text={t.notFound.text} action={<ButtonLink to="/" variant="primary">{t.notFound.home}</ButtonLink>} className="w-full max-w-lg" />
    </div>
  )
}
