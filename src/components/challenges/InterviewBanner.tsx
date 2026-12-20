import { useEffect, useState } from 'react'
import { BriefcaseBusiness, ChevronDown, LogOut, MessageCircleQuestion, NotebookPen, Send, Timer } from 'lucide-react'
import type { InterviewQuestion } from '@/data/interviews'
import { Button } from '@/components/common/Button'
import { Clarifications, RequirementLists } from '@/pages/InterviewDetails'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

type Panel = 'req' | 'ask' | 'notes' | null

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function InterviewBanner({ q, startedAt, notes, onNotes, onSubmit, onExit }: { q: InterviewQuestion; startedAt: number; notes: string; onNotes: (v: string) => void; onSubmit: () => void; onExit: () => void }) {
  const [panel, setPanel] = useState<Panel>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const h = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(h)
  }, [])
  const left = startedAt + q.minutes * 60_000 - now
  const toggle = (p: Panel) => setPanel(panel === p ? null : p)
  const tab = (p: Exclude<Panel, null>, icon: React.ReactNode, label: string) => (
    <Button
      size="sm"
      variant="ghost"
      onClick={() => toggle(p)}
      icon={icon}
      iconEnd={<ChevronDown className={cn('size-3.5 transition-transform', panel === p && 'rotate-180')} />}
      className={panel === p ? 'bg-tint/[0.06]' : ''}
      data-iv-tab={p}
    >
      {label}
    </Button>
  )
  return (
    <div className="shrink-0 border-b border-sky-500/25 bg-[linear-gradient(90deg,rgb(14_165_233/0.1),rgb(14_165_233/0.02))]" data-interview-banner>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
        <span className="flex size-8 items-center justify-center rounded-lg bg-sky-500/15">
          <BriefcaseBusiness className="size-4 text-sky-fg" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[0.7rem] text-sky-fg">{t.interviews.mode}</div>
          <div className="truncate text-sm font-semibold">{q.title}</div>
        </div>
        <div
          className={cn('flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm', left <= 0 ? 'bg-danger/15 text-danger-fg' : left < 5 * 60_000 ? 'bg-warning/15 text-warning-fg' : 'bg-tint/[0.05]')}
          title={t.interviews.timeLeft}
          data-iv-timer
        >
          <Timer className="size-4" />
          {left <= 0 ? (
            <span className="text-[0.76rem]">{t.interviews.timeUp}</span>
          ) : (
            <span className="font-mono tabular-nums" dir="ltr">
              {clock(left)}
            </span>
          )}
        </div>
        {tab('req', null, t.interviews.requirements)}
        {tab('ask', <MessageCircleQuestion className="size-4" />, t.interviews.ask)}
        {tab('notes', <NotebookPen className="size-4" />, t.interviews.notes)}
        <Button size="sm" variant="ghost" onClick={onExit} icon={<LogOut className="size-4" />}>
          {t.interviews.exit}
        </Button>
        <Button size="sm" variant="primary" onClick={onSubmit} icon={<Send className="size-4" />} data-iv-submit>
          {t.interviews.submit}
        </Button>
      </div>
      {panel && (
        <div className="max-h-[40vh] overflow-y-auto border-t border-sky-500/10 px-4 py-4" data-iv-panel={panel}>
          {panel === 'req' && (
            <>
              <p className="mb-4 text-sm leading-relaxed text-fg/90">{q.prompt}</p>
              <RequirementLists functional={q.functional} nonFunctional={q.nonFunctional} />
            </>
          )}
          {panel === 'ask' && (
            <>
              <p className="mb-3 text-[0.8rem] text-muted">{t.interviews.clarifyHint}</p>
              <Clarifications items={q.clarifications} compact />
            </>
          )}
          {panel === 'notes' && (
            <>
              <textarea
                value={notes}
                onChange={(e) => onNotes(e.target.value)}
                placeholder={t.interviews.notesPlaceholder}
                rows={5}
                maxLength={4000}
                className="w-full resize-y rounded-xl border border-line bg-bg p-3 text-sm leading-relaxed outline-none focus:border-accent"
                data-iv-notes
              />
              <p className="mt-1 text-[0.72rem] text-muted">{t.interviews.notesHint}</p>
            </>
          )}
        </div>
      )}
    </div>
  )
}
