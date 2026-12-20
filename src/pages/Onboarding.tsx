import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowLeft, ArrowRight, Check, LayoutTemplate, PenTool, Rocket, Search, Sparkles, Sprout, TrendingUp } from 'lucide-react'
import type { GoalId, Level, StartMode } from '@/types'
import { categories } from '@/data/categories'
import { awsServices } from '@/data/awsServices'
import { useUserStore } from '@/store/userStore'
import { useArchitectureStore } from '@/store/architectureStore'
import { Button } from '@/components/common/Button'
import { ServiceIcon } from '@/components/common/ServiceIcon'
import { Logo } from '@/components/layout/Logo'
import { useAuthModal } from '@/components/account/AuthModal'
import { useAuthStore } from '@/services/syncService'
import { t } from '@/localization'
import { cn } from '@/utils/cn'
import { matches } from '@/utils/format'

const GOALS: GoalId[] = ['fundamentals', 'real-architectures', 'saa', 'sap', 'serverless', 'networking', 'security', 'databases', 'devops', 'system-design']
const LEVELS: { id: Level; icon: typeof Sprout }[] = [
  { id: 'beginner', icon: Sprout },
  { id: 'intermediate', icon: TrendingUp },
  { id: 'advanced', icon: Rocket },
]

function SelectCard({ selected, onClick, children, className }: { selected: boolean; onClick: () => void; children: React.ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        'relative rounded-2xl border p-5 text-start transition-all duration-150',
        selected ? 'border-aws/60 bg-aws-soft shadow-[0_0_0_1px_rgb(255_153_0/0.25)]' : 'border-line bg-card hover:border-line-strong hover:bg-card-2',
        className,
      )}
    >
      {selected && (
        <span className="absolute top-3.5 left-3.5 z-10 flex size-5 items-center justify-center rounded-full bg-aws text-[#151005]">
          <Check className="size-3.5" strokeWidth={3} />
        </span>
      )}
      {children}
    </button>
  )
}

export default function Onboarding() {
  const authStatus = useAuthStore((st) => st.status)
  const showAuth = useAuthModal((st) => st.show)
  const navigate = useNavigate()
  const user = useUserStore()
  const newArchitecture = useArchitectureStore((s) => s.newArchitecture)
  const [step, setStep] = useState(0)
  const [name, setName] = useState(user.name)
  const [level, setLevel] = useState<Level | null>(user.onboarded ? user.level : null)
  const [goals, setGoals] = useState<GoalId[]>(user.goals)
  const [services, setServices] = useState<string[]>(user.services)
  const [allServices, setAllServices] = useState(user.allServices)
  const [startMode, setStartMode] = useState<StartMode | null>(null)
  const [query, setQuery] = useState('')
  const [dir, setDir] = useState(1)

  const canNext = [Boolean(level), goals.length > 0, allServices || services.length > 0, Boolean(startMode)][step]

  const filtered = useMemo(() => awsServices.filter((s) => (s.learnable || s.thirdParty) && matches(query, s.name, s.shortName, s.description, ...(s.keywords ?? []))), [query])

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

  const finish = () => {
    if (!level || !startMode) return
    user.completeOnboarding({ name: name.trim(), level, goals, services: allServices ? services.filter((id) => awsServices.find((x) => x.id === id)?.thirdParty) : services, allServices, startMode })
    // رجوع للصفحة اللي طلبها المستخدم قبل خطوات البداية (مسار داخلي فقط)
    const next = new URLSearchParams(window.location.search).get('next')
    if (next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/welcome')) {
      navigate(next, { replace: true })
    } else if (startMode === 'scratch') {
      newArchitecture()
      navigate('/builder', { replace: true })
    } else {
      navigate('/templates', { replace: true })
    }
  }

  const next = () => {
    if (!canNext) return
    if (step === 3) return finish()
    setDir(1)
    setStep((s) => s + 1)
  }
  const prev = () => {
    setDir(-1)
    setStep((s) => Math.max(0, s - 1))
  }

  return (
    <div className="relative flex min-h-screen flex-col">
      <div aria-hidden className="grid-bg pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_70%_55%_at_50%_0%,#000_30%,transparent_80%)]" />
      <div aria-hidden className="pointer-events-none absolute -top-48 left-1/2 h-[480px] w-[900px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(124_140_255/0.16),transparent)]" />

      <header className="relative flex items-center justify-between px-6 py-5 sm:px-10">
        <Logo />
        <div className="flex items-center gap-4">
          {authStatus === 'guest' && (
            <button
              type="button"
              onClick={() =>
                showAuth('login', () => {
                  // حساب مكتمل الإعداد: نذهب مباشرة إلى الرئيسية
                  if (useUserStore.getState().onboarded) navigate('/', { replace: true })
                })
              }
              className="text-[0.76rem] font-medium text-accent hover:underline sm:text-sm"
              data-onboarding-login
            >
              {t.account.haveAccount}
            </button>
          )}
          <div className="text-sm text-muted">{t.onboarding.stepOf(step + 1, 4)}</div>
        </div>
      </header>

      {/* مؤشر الخطوات */}
      <div className="relative mx-auto mt-2 flex w-full max-w-3xl items-center gap-2 px-6">
        {t.onboarding.steps.map((label, i) => (
          <div key={label} className="flex flex-1 flex-col gap-2">
            <div className={cn('h-1 rounded-full transition-colors duration-300', i <= step ? 'bg-aws' : 'bg-tint/[0.08]')} />
            <span className={cn('hidden text-xs sm:block', i === step ? 'text-fg' : 'text-subtle')}>{label}</span>
          </div>
        ))}
      </div>

      <main className="relative mx-auto w-full max-w-4xl flex-1 px-6 pt-10 pb-32">
        <AnimatePresence mode="wait" custom={dir}>
          <motion.section
            key={step}
            custom={dir}
            initial={{ opacity: 0, x: dir * -24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: dir * 24 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
          >
            {step === 0 && (
              <div>
                <div className="mb-8">
                  <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-line bg-tint/[0.03] px-3 py-1 text-xs text-muted">
                    <Sparkles className="size-3.5 text-aws" />
                    {t.onboarding.welcomeTitle}
                  </div>
                  <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t.onboarding.levelTitle}</h1>
                  <p className="mt-3 max-w-xl leading-relaxed text-muted">{t.onboarding.welcomeText}</p>
                </div>
                <label className="mb-8 block max-w-sm">
                  <span className="mb-2 block text-sm font-medium">{t.onboarding.nameLabel}</span>
                  <input className="field h-11" value={name} onChange={(e) => setName(e.target.value)} placeholder={t.onboarding.namePlaceholder} maxLength={40} />
                </label>
                <div className="grid gap-4 sm:grid-cols-3">
                  {LEVELS.map(({ id, icon: Icon }) => (
                    <SelectCard key={id} selected={level === id} onClick={() => setLevel(id)} className="p-6">
                      <span className="mb-5 flex size-11 items-center justify-center rounded-xl bg-tint/[0.06]">
                        <Icon className={cn('size-5', level === id ? 'text-aws' : 'text-muted')} />
                      </span>
                      <div className="text-lg font-semibold">{t.onboarding.levelCards[id].title}</div>
                      <p className="mt-1.5 text-sm leading-relaxed text-muted">{t.onboarding.levelCards[id].text}</p>
                    </SelectCard>
                  ))}
                </div>
              </div>
            )}

            {step === 1 && (
              <div>
                <h1 className="text-3xl font-bold tracking-tight">{t.onboarding.goalsTitle}</h1>
                <p className="mt-3 mb-8 text-muted">{t.onboarding.goalsSubtitle}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {GOALS.map((g) => (
                    <SelectCard key={g} selected={goals.includes(g)} onClick={() => setGoals(toggle(goals, g))} className="flex items-center gap-3 p-4">
                      <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-md border', goals.includes(g) ? 'border-aws bg-aws text-[#151005]' : 'border-line-strong')}>
                        {goals.includes(g) && <Check className="size-3.5" strokeWidth={3} />}
                      </span>
                      <span className="text-[0.95rem] leading-relaxed">{t.goals[g]}</span>
                    </SelectCard>
                  ))}
                </div>
              </div>
            )}

            {step === 2 && (
              <div>
                <h1 className="text-3xl font-bold tracking-tight">{t.onboarding.servicesTitle}</h1>
                <p className="mt-3 mb-6 text-muted">{t.onboarding.servicesSubtitle}</p>

                <SelectCard selected={allServices} onClick={() => setAllServices(!allServices)} className="mb-5 flex w-full items-center gap-4 p-4">
                  <span className="flex size-10 items-center justify-center rounded-xl bg-tint/[0.06]">
                    <Sparkles className={cn('size-5', allServices ? 'text-aws' : 'text-muted')} />
                  </span>
                  <span className="font-medium">{t.onboarding.allServices}</span>
                </SelectCard>

                <div className={cn('transition-opacity', allServices && 'pointer-events-none opacity-40')}>
                  <div className="sticky top-0 z-10 -mx-1 mb-4 flex items-center gap-3 bg-bg/90 px-1 py-2 backdrop-blur">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-subtle" />
                      <input className="field h-11 pr-9" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.onboarding.servicesSearch} />
                    </div>
                    <span className="hidden text-sm whitespace-nowrap text-muted sm:block">{t.onboarding.selectedCount(services.length)}</span>
                  </div>

                  <div className="space-y-6">
                    {categories
                      .filter((c) => c.id !== 'general')
                      .map((cat) => {
                        const items = filtered.filter((s) => s.category === cat.id)
                        if (items.length === 0) return null
                        const allIn = items.every((s) => services.includes(s.id))
                        return (
                          <div key={cat.id}>
                            <div className="mb-2.5 flex items-center justify-between">
                              <h3 className="text-sm font-semibold">
                                {cat.name} <span className="font-normal text-subtle">(<bdi dir="ltr">{cat.englishName}</bdi>)</span>
                                {cat.id === 'thirdparty' && <span className="mt-0.5 block text-xs font-normal text-subtle">{t.onboarding.toolsNote}</span>}
                              </h3>
                              <button
                                className="text-xs text-accent hover:underline"
                                onClick={() => setServices(allIn ? services.filter((id) => !items.some((s) => s.id === id)) : [...new Set([...services, ...items.map((s) => s.id)])])}
                              >
                                {allIn ? t.onboarding.clearCategory : t.onboarding.selectCategory}
                              </button>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {items.map((s) => {
                                const on = services.includes(s.id)
                                return (
                                  <button
                                    key={s.id}
                                    onClick={() => setServices(toggle(services, s.id))}
                                    aria-pressed={on}
                                    title={s.description}
                                    className={cn(
                                      'flex items-center gap-2 rounded-xl border py-1.5 ps-1.5 pe-3 text-sm whitespace-nowrap transition-colors',
                                      on ? 'border-aws/50 bg-aws-soft text-fg' : 'border-line bg-card text-muted hover:border-line-strong hover:text-fg',
                                    )}
                                  >
                                    <ServiceIcon serviceId={s.id} size={24} />
                                    <bdi dir="ltr">{s.shortName}</bdi>
                                    {on && <Check className="size-3.5 text-aws" />}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        )
                      })}
                  </div>
                </div>
              </div>
            )}

            {step === 3 && (
              <div>
                <h1 className="text-3xl font-bold tracking-tight">{t.onboarding.startTitle}</h1>
                <p className="mt-3 mb-8 text-muted">{t.onboarding.startSubtitle}</p>
                <div className="grid gap-5 sm:grid-cols-2">
                  {(
                    [
                      ['template', LayoutTemplate, t.onboarding.startTemplate],
                      ['scratch', PenTool, t.onboarding.startScratch],
                    ] as const
                  ).map(([id, Icon, copy]) => (
                    <SelectCard key={id} selected={startMode === id} onClick={() => setStartMode(id)} className="overflow-hidden p-0">
                      <div className="grid-bg relative flex h-40 items-center justify-center border-b border-line bg-bg-2">
                        {id === 'template' ? (
                          <div className="flex items-center gap-3" dir="ltr">
                            {['s3', 'cloudfront', 'route53'].map((sid, i) => (
                              <div key={sid} className="flex items-center gap-3">
                                {i > 0 && <span className="h-px w-6 bg-accent/60" />}
                                <ServiceIcon serviceId={sid} size={40} />
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="flex size-24 items-center justify-center rounded-2xl border-2 border-dashed border-line-strong">
                            <Icon className="size-8 text-subtle" />
                          </div>
                        )}
                      </div>
                      <div className="p-6">
                        <div className="flex items-center gap-2 text-lg font-semibold">
                          <Icon className={cn('size-5', startMode === id ? 'text-aws' : 'text-muted')} />
                          {copy.title}
                        </div>
                        <p className="mt-2 text-sm leading-relaxed text-muted">{copy.text}</p>
                      </div>
                    </SelectCard>
                  ))}
                </div>
              </div>
            )}
          </motion.section>
        </AnimatePresence>
      </main>

      <footer className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-bg/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-6 py-4">
          <Button variant="ghost" onClick={prev} disabled={step === 0} icon={<ArrowRight className="size-4" />}>
            {t.common.previous}
          </Button>
          <div className="flex items-center gap-3">
            {!canNext && <span className="hidden text-xs text-subtle sm:block">{t.onboarding.needSelection}</span>}
            <Button variant="primary" size="lg" onClick={next} disabled={!canNext} iconEnd={<ArrowLeft className="size-4" />}>
              {step === 3 ? t.onboarding.finish : t.common.next}
            </Button>
          </div>
        </div>
      </footer>
    </div>
  )
}
