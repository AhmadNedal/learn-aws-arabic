import { useId } from 'react'
import { t } from '@/localization'

export function LogoMark({ size = 32 }: { size?: number }) {
  const gid = useId()
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFB547" />
          <stop offset="1" stopColor="#FF8A00" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="11" fill="#151c2d" stroke="rgb(148 163 184 / 0.18)" />
      <path d="M12.5 26.5h15.2a5.6 5.6 0 0 0 .6-11.15A8.1 8.1 0 0 0 13.3 17.2a4.7 4.7 0 0 0-.8 9.3z" fill="none" stroke={`url(#${gid})`} strokeWidth="2.6" strokeLinejoin="round" />
      <circle cx="17" cy="22" r="1.6" fill="#7C8CFF" />
      <circle cx="23.5" cy="22" r="1.6" fill="#7C8CFF" />
    </svg>
  )
}

export function Logo({ collapsed }: { collapsed?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <LogoMark />
      {!collapsed && (
        <div className="leading-tight">
          <div className="text-[1.05rem] font-bold tracking-tight">{t.app.name}</div>
          <div className="text-[0.68rem] text-subtle">{t.app.tagline}</div>
        </div>
      )}
    </div>
  )
}
