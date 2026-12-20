import { useEffect } from 'react'
import { Link, Outlet, useLocation } from 'react-router'
import { AnimatePresence, motion } from 'framer-motion'
import { Menu, Search, X } from 'lucide-react'
import { Sidebar, SidebarContent } from './Sidebar'
import { CommandPalette } from './CommandPalette'
import { Logo } from './Logo'
import { ThemeToggle } from './ThemeToggle'
import { IconButton } from '../common/Button'
import { Kbd } from '../common/ui'
import { useUiStore } from '@/store/uiStore'
import { useUserStore } from '@/store/userStore'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

function SearchTrigger({ className }: { className?: string }) {
  const setOpen = useUiStore((s) => s.setPaletteOpen)
  return (
    <button
      onClick={() => setOpen(true)}
      className={cn('flex h-10 items-center gap-2.5 rounded-xl border border-line bg-tint/[0.03] px-3.5 text-sm text-subtle transition-colors hover:border-line-strong hover:text-muted', className)}
    >
      <Search className="size-4" />
      <span className="flex-1 text-start">{t.nav.search}</span>
      <span dir="ltr" className="hidden items-center gap-1 sm:flex">
        <Kbd>Ctrl</Kbd>
        <Kbd>K</Kbd>
      </span>
    </button>
  )
}

function UserChip() {
  const name = useUserStore((s) => s.name)
  const level = useUserStore((s) => s.level)
  const onboarded = useUserStore((s) => s.onboarded)
  const initial = name.trim().charAt(0) || '؟'
  // الزائر الجديد يشوف زر البداية بدل بطاقة المستخدم
  if (!onboarded)
    return (
      <Link to="/welcome" className="inline-flex h-9 items-center rounded-lg bg-aws px-3 text-sm font-semibold text-[#151005] hover:bg-[#ffad33]" data-start-cta>
        {t.landing.start}
      </Link>
    )
  return (
    <div className="flex items-center gap-2.5">
      <div className="hidden text-end leading-tight sm:block">
        <div className="text-sm font-medium">{name || t.dashboard.greeting('')}</div>
        <div className="text-[0.7rem] text-subtle">{t.levels[level]}</div>
      </div>
      <div className="flex size-9 items-center justify-center rounded-full bg-gradient-to-br from-accent/80 to-aws/80 text-sm font-semibold text-[#0b0f1f]">{initial}</div>
    </div>
  )
}

export function AppLayout() {
  const { pathname } = useLocation()
  const collapsedPref = useUiStore((s) => s.sidebarCollapsed)
  const mobileOpen = useUiStore((s) => s.mobileNavOpen)
  const setMobile = useUiStore((s) => s.setMobileNav)
  const isBuilder = pathname.startsWith('/builder')
  const collapsed = isBuilder || collapsedPref

  useEffect(() => {
    setMobile(false)
    if (!isBuilder) window.scrollTo({ top: 0 })
  }, [pathname, isBuilder, setMobile])

  return (
    <div className={cn('flex', isBuilder ? 'h-dvh overflow-hidden' : 'min-h-screen')}>
      <Sidebar collapsed={collapsed} />

      {/* القائمة الجانبية للجوال */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-[70] lg:hidden">
            <motion.div className="absolute inset-0 bg-black/60" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMobile(false)} />
            <motion.aside
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'tween', duration: 0.22 }}
              className="absolute inset-y-0 right-0 w-[280px] border-s border-line bg-panel"
            >
              <div className="absolute top-3.5 left-3">
                <IconButton label={t.common.close} onClick={() => setMobile(false)}>
                  <X className="size-4.5" />
                </IconButton>
              </div>
              <SidebarContent collapsed={false} showToggle={false} onNavigate={() => setMobile(false)} />
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className={cn('sticky top-0 z-40 flex h-16 shrink-0 items-center gap-3 border-b border-line bg-bg/80 px-4 backdrop-blur-md sm:px-6', isBuilder && 'lg:hidden')}>
          <IconButton label={t.nav.menu} className="lg:hidden" onClick={() => setMobile(true)}>
            <Menu className="size-5" />
          </IconButton>
          <div className="lg:hidden">
            <Logo collapsed />
          </div>
          <SearchTrigger className="hidden w-full max-w-md md:flex" />
          <div className="flex-1" />
          <ThemeToggle className="lg:hidden" />
          <IconButton label={t.common.search} className="md:hidden" onClick={() => useUiStore.getState().setPaletteOpen(true)}>
            <Search className="size-4.5" />
          </IconButton>
          <UserChip />
        </header>

        <main className={cn('flex-1', isBuilder ? 'flex min-h-0 flex-col' : 'px-4 py-8 sm:px-6 lg:px-10')}>
          {isBuilder ? (
            <Outlet />
          ) : (
            <motion.div key={pathname} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="mx-auto w-full max-w-[1240px]">
              <Outlet />
            </motion.div>
          )}
        </main>
      </div>
      <CommandPalette />
    </div>
  )
}
