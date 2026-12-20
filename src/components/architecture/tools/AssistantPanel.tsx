import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { Bot, FlaskConical, Loader2, RotateCcw, SendHorizontal, Sparkles, Square, X } from 'lucide-react'
import { useArchitectureStore } from '@/store/architectureStore'
import { useUserStore } from '@/store/userStore'
import { AssistantRateLimited, AssistantUnavailable, askAi, assistantAvailable, buildPayload, demoAnswer, suggestions, type ChatMessage } from '@/services/assistant'
import { cleanGraph } from '@/utils/graph'
import { IconButton } from '@/components/common/Button'
import { RichText } from '@/components/common/RichText'
import { usePwaStore } from '@/pwa/pwaStore'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

/** المحادثات محفوظة في الذاكرة لكل تصميم على حدة */
const useChats = create<{ chats: Record<string, ChatMessage[]>; set: (key: string, msgs: ChatMessage[]) => void }>((set) => ({
  chats: {},
  set: (key, msgs) => set((s) => ({ chats: { ...s.chats, [key]: msgs } })),
}))

export function AssistantPanel({ onClose }: { onClose: () => void }) {
  const currentId = useArchitectureStore((s) => s.currentId)
  const key = currentId ?? 'draft'
  const messages = useChats((s) => s.chats[key]) ?? []
  const setMessages = useChats((s) => s.set)
  const nodes = useArchitectureStore((s) => s.nodes)
  const edges = useArchitectureStore((s) => s.edges)
  const selectedId = useArchitectureStore((s) => s.nodes.find((n) => n.selected && n.type === 'service')?.id ?? null)
  const level = useUserStore((s) => s.level)
  const aiMode = useUserStore((s) => s.aiMode)
  const online = usePwaStore((s) => s.online)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [available, setAvailable] = useState<boolean | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (aiMode === 'demo' || !online) {
      setAvailable(false)
      return
    }
    let alive = true
    assistantAvailable().then((ok) => alive && setAvailable(ok))
    return () => {
      alive = false
    }
  }, [aiMode, online])

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages])

  useEffect(() => () => abortRef.current?.abort(), [])

  const chips = useMemo(() => suggestions(cleanGraph({ nodes, edges }), selectedId), [nodes, edges, selectedId])
  const useAi = available === true

  const send = async (text: string) => {
    const q = text.trim()
    if (!q || busy) return
    setInput('')
    const st = useArchitectureStore.getState()
    const graph = cleanGraph({ nodes: st.nodes, edges: st.edges })
    const history: ChatMessage[] = [...messages, { role: 'user', content: q }]
    setMessages(key, history)

    const answerDemo = () => setMessages(key, [...history, { role: 'assistant', content: demoAnswer(q, graph, selectedId, level), mode: 'demo' }])
    if (!useAi) return answerDemo()

    setBusy(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const draft: ChatMessage = { role: 'assistant', content: '', mode: 'ai' }
    setMessages(key, [...history, draft])
    try {
      const reply = await askAi(buildPayload(graph, st.name, level, selectedId, history), (partial) => setMessages(key, [...history, { ...draft, content: partial }]), ctrl.signal)
      setMessages(key, [...history, { ...draft, content: reply || t.assistant.empty }])
    } catch (err) {
      if (ctrl.signal.aborted) {
        const partial = useChats.getState().chats[key]?.at(-1)?.content ?? ''
        setMessages(key, [...history, { ...draft, content: partial ? `${partial}…` : t.assistant.stopped }])
      } else if (err instanceof AssistantRateLimited) {
        setMessages(key, [...history, { role: 'assistant', content: t.assistant.limited, error: true }])
      } else if (err instanceof AssistantUnavailable) {
        setAvailable(false)
        answerDemo()
      } else {
        setMessages(key, [...history, { role: 'assistant', content: t.assistant.failed, error: true }])
      }
    } finally {
      setBusy(false)
      abortRef.current = null
      inputRef.current?.focus()
    }
  }

  return (
    <div className="flex h-full flex-col" data-panel="assistant">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <span className="flex size-8 items-center justify-center rounded-xl bg-accent-soft">
          <Bot className="size-4.5 text-accent" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">{t.assistant.title}</div>
          <div className="flex items-center gap-1 text-[0.7rem] text-muted" data-assistant-mode={available === null ? 'checking' : useAi ? 'ai' : 'demo'}>
            {available === null ? (
              <>
                <Loader2 className="size-3 animate-spin" />
                {t.assistant.checking}
              </>
            ) : useAi ? (
              <>
                <Sparkles className="size-3 text-success" />
                {t.assistant.aiMode}
              </>
            ) : (
              <>
                <FlaskConical className="size-3 text-warning" />
                {!online ? t.assistant.offlineMode : t.assistant.demoMode}
              </>
            )}
          </div>
        </div>
        {messages.length > 0 && (
          <IconButton label={t.assistant.clear} onClick={() => setMessages(key, [])} disabled={busy}>
            <RotateCcw className="size-4" />
          </IconButton>
        )}
        <IconButton label={t.common.close} onClick={onClose}>
          <X className="size-4" />
        </IconButton>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
        {messages.length === 0 && (
          <div className="py-4 text-center">
            <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-accent-soft">
              <Bot className="size-6 text-accent" />
            </div>
            <p className="text-sm font-medium">{t.assistant.welcome}</p>
            <p className="mx-auto mt-1 max-w-[260px] text-[0.76rem] leading-relaxed text-muted">{t.assistant.welcomeHint}</p>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="flex justify-start">
              <div className="max-w-[88%] rounded-2xl rounded-ss-md bg-accent px-3.5 py-2 text-[0.82rem] leading-relaxed whitespace-pre-wrap text-[#0b0f1f]" data-msg="user">
                {m.content}
              </div>
            </div>
          ) : (
            <div key={i} className="flex justify-end">
              <div className={cn('max-w-[94%] rounded-2xl rounded-se-md border px-3.5 py-2.5 text-[0.82rem] leading-relaxed text-body', m.error ? 'border-danger/40 bg-danger-tint text-danger-fg' : 'border-line bg-card-2')} data-msg="assistant">
                {m.content ? <RichText text={m.content} /> : <Loader2 className="size-4 animate-spin text-muted" />}
                {m.mode === 'demo' && <div className="mt-2 border-t border-line pt-1.5 text-[0.66rem] text-subtle">{t.assistant.demoNote}</div>}
              </div>
            </div>
          ),
        )}
      </div>

      {messages.length === 0 && (
        <div className="flex flex-wrap gap-1.5 px-4 pb-2">
          {chips.map((c) => (
            <button key={c} type="button" onClick={() => send(c)} className="rounded-full border border-line px-3 py-1 text-[0.74rem] text-muted transition-colors hover:border-accent/50 hover:text-fg" data-chip>
              {c}
            </button>
          ))}
        </div>
      )}

      <form
        className="border-t border-line p-3"
        onSubmit={(e) => {
          e.preventDefault()
          send(input)
        }}
      >
        <div className="flex items-end gap-2 rounded-2xl border border-line-strong bg-bg px-3 py-2 focus-within:border-accent">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send(input)
              }
            }}
            rows={1}
            maxLength={2000}
            placeholder={t.assistant.placeholder}
            aria-label={t.assistant.placeholder}
            className="max-h-32 min-h-[24px] flex-1 resize-none bg-transparent text-[0.84rem] leading-6 outline-none placeholder:text-subtle [field-sizing:content]"
            data-assistant-input
          />
          {busy ? (
            <IconButton label={t.assistant.stop} onClick={() => abortRef.current?.abort()} className="size-8">
              <Square className="size-3.5 fill-current" />
            </IconButton>
          ) : (
            <button type="submit" disabled={!input.trim()} aria-label={t.assistant.send} className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent text-[#0b0f1f] transition-opacity disabled:opacity-35">
              <SendHorizontal className="size-4 -scale-x-100" />
            </button>
          )}
        </div>
        {selectedId && <div className="mt-1.5 text-[0.68rem] text-subtle">{t.assistant.selectedHint}</div>}
      </form>
    </div>
  )
}
