import { Moon, Sun } from 'lucide-react'
import { IconButton } from '../common/Button'
import { toggleTheme, useTheme } from '@/utils/theme'
import { t } from '@/localization'

/** زر سريع للتبديل بين الوضع الداكن والفاتح */
export function ThemeToggle({ side = 'bottom', className }: { side?: 'top' | 'bottom' | 'start' | 'end'; className?: string }) {
  const theme = useTheme()
  return (
    <IconButton label={theme === 'dark' ? t.nav.themeToLight : t.nav.themeToDark} onClick={toggleTheme} side={side} className={className} data-theme-toggle>
      {theme === 'dark' ? <Sun className="size-4.5" /> : <Moon className="size-4.5" />}
    </IconButton>
  )
}
