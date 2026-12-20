import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router'
import { cn } from '@/utils/cn'
import { Tooltip } from './Tooltip'

type Variant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger' | 'outline'
type Size = 'sm' | 'md' | 'lg'

const base =
  'inline-flex items-center justify-center gap-2 rounded-xl font-medium whitespace-nowrap transition-[background,color,border-color,box-shadow,transform] duration-150 active:scale-[0.98] disabled:opacity-45 disabled:active:scale-100 select-none'

const variants: Record<Variant, string> = {
  primary: 'bg-aws text-[#151005] hover:bg-[#ffad33] shadow-[0_8px_24px_-10px_rgb(255_153_0/0.55)]',
  accent: 'bg-accent text-[#0b0f1f] hover:bg-[#93a0ff] shadow-[0_8px_24px_-10px_rgb(124_140_255/0.55)]',
  secondary: 'bg-card-2 text-fg border border-line-strong hover:border-[rgb(148_163_184/0.35)] hover:bg-card-3',
  outline: 'border border-line-strong text-fg hover:bg-tint/[0.04]',
  ghost: 'text-muted hover:text-fg hover:bg-tint/[0.05]',
  danger: 'bg-danger/90 text-white hover:bg-danger',
}

const sizes: Record<Size, string> = {
  sm: 'h-8 px-3 text-[0.8rem]',
  md: 'h-10 px-4 text-sm',
  lg: 'h-12 px-6 text-[0.95rem]',
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  icon?: ReactNode
  iconEnd?: ReactNode
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = 'secondary', size = 'md', icon, iconEnd, className, children, type = 'button', ...rest }, ref) {
  return (
    <button ref={ref} type={type} className={cn(base, variants[variant], sizes[size], className)} {...rest}>
      {icon}
      {children}
      {iconEnd}
    </button>
  )
})

export function ButtonLink({ variant = 'secondary', size = 'md', icon, iconEnd, className, children, ...rest }: LinkProps & { variant?: Variant; size?: Size; icon?: ReactNode; iconEnd?: ReactNode }) {
  return (
    <Link className={cn(base, variants[variant], sizes[size], className)} {...rest}>
      {icon}
      {children}
      {iconEnd}
    </Link>
  )
}

export function IconButton({
  label,
  className,
  children,
  active,
  side = 'bottom',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; side?: 'top' | 'bottom' | 'start' | 'end' }) {
  return (
    <Tooltip label={label} side={side}>
      <button
        type="button"
        aria-label={label}
        className={cn(
          'inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-tint/[0.06] hover:text-fg disabled:opacity-35 disabled:hover:bg-transparent',
          active && 'bg-tint/[0.07] text-fg',
          className,
        )}
        {...rest}
      >
        {children}
      </button>
    </Tooltip>
  )
}
