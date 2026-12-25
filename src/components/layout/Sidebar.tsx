import { NavLink } from 'react-router'
import { PanelRightClose, PanelRightOpen } from 'lucide-react'
import { navGroups, settingsItem, type NavItem } from './navigation'
import { Logo } from './Logo'
import { IconButton } from '../common/Button'
import { ThemeToggle } from './ThemeToggle'
import { AccountButton } from '../account/AccountButton'
import { Tooltip } from '../common/Tooltip'
import { useUiStore } from '@/store/uiStore'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

function Item({ item, collapsed, onNavigate }: { item: NavItem; collapsed: boolean; onNavigate?: () => void }) {
  const link = (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'group relative flex h-10 items-center gap-3 rounded-xl px-3 text-[0.9rem] transition-colors',
          collapsed && 'justify-center px-0',
          isActive ? 'bg-tint/[0.07] font-medium text-fg' : 'text-muted hover:bg-tint/[0.04] hover:text-fg',
        )
      }
    >
      {({ isActive }) => (
        <>
          {isActive && <span className="absolute inset-y-2 start-0 w-[3px] rounded-full bg-aws" />}
          <item.icon className={cn('size-[1.15rem] shrink-0', isActive ? 'text-aws' : '')} strokeWidth={1.8} />
          {!collapsed && <span className="truncate">{item.label}</span>}
          {!collapsed && item.badge && <span className="ms-auto rounded-full border border-aws/40 px-1.5 py-px text-[0.65rem] font-medium text-aws">{item.badge}</span>}
        </>
      )}
    </NavLink>
  )
  return collapsed ? (
    <Tooltip label={item.label} side="end" className="w-full">
      <div className="w-full">{link}</div>
    </Tooltip>
  ) : (
    link
  )
}

export function SidebarContent({ collapsed, onNavigate, showToggle = true }: { collapsed: boolean; onNavigate?: () => void; showToggle?: boolean }) {
  const toggle = useUiStore((s) => s.toggleSidebar)
  return (
    <div className="flex h-full flex-col">
      <div className={cn('flex h-16 items-center border-b border-line px-4', collapsed ? 'justify-center px-2' : 'justify-between')}>
        <Logo collapsed={collapsed} />
        {showToggle && !collapsed && (
          <IconButton label={t.nav.collapse} onClick={toggle} side="end" className="hidden lg:inline-flex">
            <PanelRightClose className="size-4.5" />
          </IconButton>
        )}
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label={t.nav.menu}>
        {navGroups.map((g, i) => (
          <div key={i}>
            {g.title && !collapsed && <div className="mb-1.5 px-3 text-[0.7rem] font-medium tracking-wide text-subtle">{g.title}</div>}
            {g.title && collapsed && <div className="mx-auto mb-2 h-px w-6 bg-line" />}
            <div className="space-y-1">
              {g.items.map((item) => (
                <Item key={item.to} item={item} collapsed={collapsed} onNavigate={onNavigate} />
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="space-y-1 border-t border-line px-3 py-3">
        <AccountButton collapsed={collapsed} onNavigate={onNavigate} />
        <div className={cn('flex items-center gap-1', collapsed && 'flex-col')}>
          <div className={cn('min-w-0', !collapsed && 'flex-1')}>
            <Item item={settingsItem} collapsed={collapsed} onNavigate={onNavigate} />
          </div>
          <ThemeToggle side="end" />
        </div>
        {showToggle && collapsed && (
          <div className="flex justify-center pt-1">
            <IconButton label={t.nav.expand} onClick={toggle} side="end">
              <PanelRightOpen className="size-4.5" />
            </IconButton>
          </div>
        )}
      </div>
    </div>
  )
}

export function Sidebar({ collapsed }: { collapsed: boolean }) {
  return (
    <aside className={cn('sticky top-0 hidden h-screen shrink-0 border-e border-line bg-bg-2/60 backdrop-blur transition-[width] duration-200 lg:block', collapsed ? 'w-[72px]' : 'w-[260px]')}>
      <SidebarContent collapsed={collapsed} />
    </aside>
  )
}
