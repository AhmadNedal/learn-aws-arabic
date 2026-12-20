import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowLeft, FolderKanban, GraduationCap, LayoutTemplate, Search, Trophy, BookA, ClipboardCheck, Wrench, BriefcaseBusiness } from 'lucide-react'
import { awsServices } from '@/data/awsServices'
import { templates } from '@/data/templates'
import { learningPaths } from '@/data/learningPaths'
import { challenges } from '@/data/challenges'
import { fixChallenges } from '@/data/fixChallenges'
import { interviews } from '@/data/interviews'
import { useArchitectureStore } from '@/store/architectureStore'
import { useUiStore } from '@/store/uiStore'
import { allNavItems } from './navigation'
import { ServiceIcon } from '../common/ServiceIcon'
import { Kbd } from '../common/ui'
import { t } from '@/localization'
import { matches } from '@/utils/format'
import { exams } from '@/data/exams'
import { glossary } from '@/data/glossary'
import { cn } from '@/utils/cn'

interface Result {
  id: string
  group: keyof typeof t.search.groups
  title: ReactNode
  subtitle?: string
  icon: ReactNode
  to: string
}

export function CommandPalette() {
  const open = useUiStore((s) => s.paletteOpen)
  const setOpen = useUiStore((s) => s.setPaletteOpen)
  const saved = useArchitectureStore((s) => s.saved)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen(!useUiStore.getState().paletteOpen)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setOpen])

  useEffect(() => {
    if (open) {
      setQuery('')
      setActive(0)
      window.setTimeout(() => inputRef.current?.focus(), 20)
    }
  }, [open])

  const results = useMemo<Result[]>(() => {
    const q = query.trim()
    if (!q) {
      return allNavItems.map((n) => ({ id: `p-${n.to}`, group: 'pages' as const, title: n.label, icon: <n.icon className="size-4.5 text-muted" />, to: n.to }))
    }
    const out: Result[] = []
    for (const s of awsServices.filter((s) => s.learnable && matches(q, s.name, s.shortName, s.description, ...(s.keywords ?? []))).slice(0, 6)) {
      out.push({ id: `s-${s.id}`, group: 'services', title: <bdi dir="ltr">{s.name}</bdi>, subtitle: s.description, icon: <ServiceIcon serviceId={s.id} size={26} />, to: `/services/${s.id}` })
    }
    for (const tpl of templates.filter((x) => matches(q, x.name, x.description)).slice(0, 4)) {
      out.push({ id: `t-${tpl.id}`, group: 'templates', title: tpl.name, subtitle: tpl.description, icon: <LayoutTemplate className="size-4.5 text-aws" />, to: `/templates#${tpl.id}` })
    }
    for (const p of learningPaths) {
      if (matches(q, p.title, p.description)) out.push({ id: `lp-${p.id}`, group: 'paths', title: p.title, subtitle: p.description, icon: <GraduationCap className="size-4.5 text-accent" />, to: `/paths/${p.id}` })
      for (const m of p.modules)
        for (const l of m.lessons)
          if (l.type === 'concept' && matches(q, l.title, l.summary))
            out.push({ id: `l-${p.id}-${l.id}`, group: 'paths', title: l.title, subtitle: p.title, icon: <GraduationCap className="size-4.5 text-accent" />, to: `/paths/${p.id}#${l.id}` })
    }
    for (const a of Object.values(saved).filter((a) => matches(q, a.name)).slice(0, 5)) {
      out.push({ id: `a-${a.id}`, group: 'architectures', title: a.name, icon: <FolderKanban className="size-4.5 text-muted" />, to: `/builder?arch=${a.id}` })
    }
    for (const c of challenges.filter((c) => matches(q, c.title, c.scenario)).slice(0, 4)) {
      out.push({ id: `c-${c.id}`, group: 'challenges', title: c.title, subtitle: c.scenario, icon: <Trophy className="size-4.5 text-warning" />, to: `/challenges/${c.id}` })
    }
    for (const c of interviews.filter((c) => matches(q, c.title, c.prompt)).slice(0, 3)) {
      out.push({ id: `i-${c.id}`, group: 'challenges', title: c.title, subtitle: c.prompt, icon: <BriefcaseBusiness className="size-4.5 text-sky-fg" />, to: `/interviews/${c.id}` })
    }
    for (const c of fixChallenges.filter((c) => matches(q, c.title, c.scenario)).slice(0, 3)) {
      out.push({ id: `f-${c.id}`, group: 'challenges', title: c.title, subtitle: c.scenario, icon: <Wrench className="size-4.5 text-accent" />, to: `/challenges/fix/${c.id}` })
    }
    for (const e of exams.filter((e) => matches(q, e.name, e.arabicName, e.code, e.description))) {
      out.push({ id: `e-${e.id}`, group: 'exams', title: <bdi dir="ltr">{e.name}</bdi>, subtitle: `${e.code} · ${e.arabicName}`, icon: <ClipboardCheck className="size-4.5 text-aws" />, to: `/exams/${e.id}` })
    }
    for (const g of glossary.filter((g) => matches(q, g.term, g.ar, ...(g.aliases ?? []))).slice(0, 5)) {
      out.push({ id: `g-${g.id}`, group: 'glossary', title: <bdi dir="ltr">{g.term}</bdi>, subtitle: `${g.ar}: ${g.def}`, icon: <BookA className="size-4.5 text-accent" />, to: `/glossary#${g.id}` })
    }
    for (const n of allNavItems.filter((n) => matches(q, n.label))) {
      out.push({ id: `p-${n.to}`, group: 'pages', title: n.label, icon: <n.icon className="size-4.5 text-muted" />, to: n.to })
    }
    return out.slice(0, 24)
  }, [query, saved])

  useEffect(() => setActive(0), [query])

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const go = (r: Result) => {
    setOpen(false)
    navigate(r.to)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(results.length - 1, a + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(0, a - 1))
    } else if (e.key === 'Enter' && results[active]) {
      e.preventDefault()
      go(results[active])
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[85] flex items-start justify-center px-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label={t.nav.search}>
          <motion.div className="absolute inset-0 bg-[#03050b]/70 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOpen(false)} />
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.15 }}
            className="relative w-full max-w-xl overflow-hidden rounded-2xl border border-line-strong bg-panel-2 shadow-[var(--shadow-pop)]"
          >
            <div className="flex items-center gap-3 border-b border-line px-4">
              <Search className="size-4.5 text-muted" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder={t.search.placeholder}
                className="h-14 flex-1 bg-transparent text-[0.95rem] outline-none placeholder:text-subtle"
                aria-label={t.search.placeholder}
              />
              <Kbd>Esc</Kbd>
            </div>
            <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
              {results.length === 0 && <div className="px-4 py-10 text-center text-sm text-muted">{t.common.noResults}</div>}
              {results.map((r, i) => {
                const header = r.group !== results[i - 1]?.group ? t.search.groups[r.group] : null
                return (
                  <div key={r.id}>
                    {header && <div className="px-3 pt-3 pb-1.5 text-[0.7rem] font-medium text-subtle">{header}</div>}
                    <button
                      data-index={i}
                      onMouseEnter={() => setActive(i)}
                      onClick={() => go(r)}
                      className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start transition-colors', i === active ? 'bg-tint/[0.07]' : 'hover:bg-tint/[0.04]')}
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center">{r.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{r.title}</span>
                        {r.subtitle && <span className="block truncate text-xs text-muted">{r.subtitle}</span>}
                      </span>
                      {i === active && <ArrowLeft className="size-4 text-muted" />}
                    </button>
                  </div>
                )
              })}
            </div>
            <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-[0.72rem] text-subtle">
              <span>{query ? '' : t.search.empty}</span>
              <span>{t.search.hint}</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}
