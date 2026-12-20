import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentType } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ReactFlowProvider, useReactFlow, type FitViewOptions } from '@xyflow/react'
import { AnimatePresence, motion } from 'framer-motion'
import { X } from 'lucide-react'
import type { AnalysisResult, ArchNode, ZoneKind } from '@/types'
import { useArchitectureStore } from '@/store/architectureStore'
import { useLearningStore } from '@/store/learningStore'
import { useUserStore } from '@/store/userStore'
import { ask, toast } from '@/store/uiStore'
import { templateById } from '@/data/templates'
import { challengeById } from '@/data/challenges'
import { fixChallengeById, fixFromKey, fixKey } from '@/data/fixChallenges'
import { evaluateFix, fixChallengeGraph, type FixEvaluation, type FixProblem } from '@/services/fixEvaluator'
import { FixBanner } from '@/components/challenges/FixBanner'
import { InterviewBanner } from '@/components/challenges/InterviewBanner'
import { interviewById, interviewFromKey, interviewKey } from '@/data/interviews'
import { evaluateInterview, type InterviewEvaluation } from '@/services/interviewEngine'
import { FixResultModal } from '@/components/challenges/FixResultModal'
import { serviceById } from '@/data/awsServices'
import { BuilderCanvas } from '@/components/architecture/canvas/BuilderCanvas'
import { BuilderToolbar } from '@/components/architecture/canvas/BuilderToolbar'
import { ServiceLibrary, type ElementKind } from '@/components/architecture/sidebar/ServiceLibrary'
import { PropertiesPanel } from '@/components/architecture/sidebar/PropertiesPanel'
import { AnalyzerModal } from '@/components/analyzer/AnalyzerModal'
import { ExplainDesignModal } from '@/components/architecture/ExplainDesignModal'
import { ChallengeBanner } from '@/components/challenges/ChallengeBanner'
import { ChallengeResultModal } from '@/components/challenges/ChallengeResultModal'
import { IconButton } from '@/components/common/Button'
import { evaluateChallenge, type ChallengeEvaluation } from '@/services/challengeEvaluator'
import { analyzeWithRules } from '@/services/architectureValidator'
import { exportCanvasPng } from '@/utils/exportImage'
import { cleanGraph, templateToGraph } from '@/utils/graph'
import type { CanvasMode } from '@/components/architecture/canvas/CanvasContext'
import { SimulationPanel, useRequestSimulation } from '@/components/architecture/tools/SimulationPanel'
import { FailurePanel, useFailureSimulation } from '@/components/architecture/tools/FailurePanel'
import { LoadPanel, useLoadSimulation } from '@/components/architecture/tools/LoadPanel'
import { CostModal, readCostProfile, useCostEstimate } from '@/components/architecture/tools/CostModal'
import { IacModal, type IacFormat } from '@/components/architecture/tools/IacModal'
import { ShareModal } from '@/components/architecture/tools/ShareModal'
import { AssistantPanel } from '@/components/architecture/tools/AssistantPanel'
import { tourDone, useTour, type TourStep } from '@/components/tour/Tour'
import { formatUsd, type UsageProfile } from '@/services/costEstimator'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

function useIsDesktop() {
  const [desktop, setDesktop] = useState(() => window.matchMedia('(min-width: 1024px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)')
    const on = () => setDesktop(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return desktop
}

function isTyping(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null
  return Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable))
}

// نوافذ الأدوات الثقيلة تُحمَّل عند أول فتح فقط حتى يبقى المصمم سريع التحميل
const WellArchitectedModal = lazy(() => import('@/components/architecture/tools/WellArchitectedModal').then((m) => ({ default: m.WellArchitectedModal })))
const DisasterModal = lazy(() => import('@/components/architecture/tools/DisasterModal').then((m) => ({ default: m.DisasterModal })))
const ImportModal = lazy(() => import('@/components/architecture/tools/ImportModal').then((m) => ({ default: m.ImportModal })))
const VersionsModal = lazy(() => import('@/components/architecture/tools/VersionsModal').then((m) => ({ default: m.VersionsModal })))
const InterviewResultModal = lazy(() => import('@/components/challenges/InterviewResultModal').then((m) => ({ default: m.InterviewResultModal })))

/** يركّب النافذة بعد أول فتح ويبقيها حتى تعمل حركة الإغلاق */
function OnDemand<P extends { open: boolean }>({ component: C, ...props }: { component: ComponentType<P> } & P) {
  const [seen, setSeen] = useState(props.open)
  if (props.open && !seen) setSeen(true)
  if (!seen) return null
  return (
    <Suspense fallback={null}>
      <C {...(props as unknown as ComponentProps<ComponentType<P>> & P)} />
    </Suspense>
  )
}

/** يسأل عن التغييرات غير المحفوظة قبل استبدال التصميم الحالي */
async function confirmReplace(title: string, message: string): Promise<boolean> {
  const st = useArchitectureStore.getState()
  if (!st.dirty || st.nodes.length === 0) return true
  const r = await ask({
    title,
    message,
    confirmLabel: t.builder.discardAndNew,
    altLabel: t.builder.saveAndNew,
  })
  if (r === 'cancel') return false
  if (r === 'alt') st.save()
  return true
}

function Builder() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  const { fitView, screenToFlowPosition, getNodesBounds } = useReactFlow()
  const store = useArchitectureStore
  const challengeId = useArchitectureStore((s) => s.challengeId)
  const level = useUserStore((s) => s.level)
  const goals = useUserStore((s) => s.goals)
  const saveChallengeResult = useLearningStore((s) => s.saveChallengeResult)

  const [libraryOpen, setLibraryOpen] = useState(desktop)
  const [detailsOpen, setDetailsOpen] = useState(desktop)
  const [showMinimap, setShowMinimap] = useState(desktop)
  const [analyzerOpen, setAnalyzerOpen] = useState(false)
  const [explainOpen, setExplainOpen] = useState(false)
  // وضع الشرح مفعّل افتراضياً للمبتدئين
  const [explain, setExplain] = useState(() => {
    try {
      const saved = window.localStorage.getItem('sahaba:explain')
      if (saved !== null) return saved === '1'
    } catch {
      /* التخزين غير متاح */
    }
    return useUserStore.getState().level === 'beginner'
  })
  const toggleExplain = () => {
    setExplain((v) => {
      try {
        window.localStorage.setItem('sahaba:explain', v ? '0' : '1')
      } catch {
        /* التخزين غير متاح */
      }
      return !v
    })
  }
  const [hints, setHints] = useState(false)
  // أدوات المحاكاة
  const [mode, setMode] = useState<CanvasMode>('edit')
  const [costOpen, setCostOpen] = useState(false)
  const [costProfile, setCostProfile] = useState<UsageProfile>(readCostProfile)
  const [iacOpen, setIacOpen] = useState(false)
  const [iacFormat, setIacFormat] = useState<IacFormat>('terraform')
  const [shareOpen, setShareOpen] = useState(false)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const simulation = useRequestSimulation(mode === 'simulate')
  const failure = useFailureSimulation(mode === 'failure')
  const load = useLoadSimulation(mode === 'load')
  // الأوضاع التي تأخذ اللوحة الجانبية كاملة على الحاسوب
  const docked = mode === 'failure' || mode === 'load'
  const cost = useCostEstimate(costProfile)
  const [evaluation, setEvaluation] = useState<ChallengeEvaluation | null>(null)
  const [evalAnalysis, setEvalAnalysis] = useState<AnalysisResult | null>(null)
  const [resultOpen, setResultOpen] = useState(false)
  const [waOpen, setWaOpen] = useState(false)
  const [drOpen, setDrOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [versionsOpen, setVersionsOpen] = useState(false)
  const hasVersions = useArchitectureStore((s) => Boolean(s.currentId && s.saved[s.currentId]?.versions?.length))
  // تحديات «صلّح التصميم»
  const fix = fixFromKey(challengeId)
  const [hinted, setHinted] = useState<string[]>([])
  const [fixEval, setFixEval] = useState<FixEvaluation | null>(null)
  const [fixResultOpen, setFixResultOpen] = useState(false)
  const [flagged, setFlagged] = useState<Map<string, string> | undefined>(undefined)
  const liveNodes = useDeferredValue(useArchitectureStore((s) => s.nodes))
  const liveEdges = useDeferredValue(useArchitectureStore((s) => s.edges))
  const liveFix = useMemo(() => (fix ? evaluateFix(fix, cleanGraph({ nodes: liveNodes, edges: liveEdges }), hinted.length) : null), [fix, liveNodes, liveEdges, hinted.length])
  const hintsKey = fix ? `sahaba:fix-hints:${fix.id}` : ''
  useEffect(() => {
    if (!hintsKey) return
    try {
      setHinted(JSON.parse(localStorage.getItem(hintsKey) ?? '[]'))
    } catch {
      setHinted([])
    }
  }, [hintsKey])
  const saveHints = (list: string[]) => {
    setHinted(list)
    try {
      localStorage.setItem(hintsKey, JSON.stringify(list))
    } catch {
      /* التخزين غير متاح: نكتفي بالحالة الحالية */
    }
  }
  const nextHint = () => {
    if (!fix || !liveFix) return
    const solved = new Set(liveFix.results.filter((x) => x.solved).map((x) => x.id))
    const p = fix.problems.find((x) => !solved.has(x.id) && !hinted.includes(x.id))
    if (p) saveHints([...hinted, p.id])
  }
  // تمارين المقابلات: وقت البداية والشرح محفوظان في المتصفح لكل تمرين
  const interview = interviewFromKey(challengeId)
  const ivKey = interview ? `sahaba:iv:${interview.id}` : ''
  const [ivStart, setIvStart] = useState(0)
  const [ivNotes, setIvNotes] = useState('')
  const [ivEval, setIvEval] = useState<InterviewEvaluation | null>(null)
  const [ivGraph, setIvGraph] = useState<ReturnType<typeof cleanGraph> | null>(null)
  const [ivOpen, setIvOpen] = useState(false)
  useEffect(() => {
    if (!ivKey) return
    try {
      const saved = JSON.parse(localStorage.getItem(ivKey) ?? 'null') as { start: number; notes: string } | null
      const start = saved?.start ?? Date.now()
      setIvStart(start)
      setIvNotes(saved?.notes ?? '')
      if (!saved) localStorage.setItem(ivKey, JSON.stringify({ start, notes: '' }))
    } catch {
      setIvStart(Date.now())
    }
  }, [ivKey])
  const saveIvNotes = (notes: string) => {
    setIvNotes(notes)
    try {
      localStorage.setItem(ivKey, JSON.stringify({ start: ivStart, notes }))
    } catch {
      /* التخزين غير متاح */
    }
  }
  const submitInterview = () => {
    if (!interview) return
    const st = store.getState()
    const g = cleanGraph({ nodes: st.nodes, edges: st.edges })
    const ev = evaluateInterview(interview, g)
    if (ev.empty) {
      toast(t.interviews.emptySubmit, 'error')
      return
    }
    setIvEval(ev)
    setIvGraph(g)
    saveChallengeResult(interviewKey(interview.id), ev.score, ev.score >= 70)
    st.save()
    setIvOpen(true)
  }

  // علامات المشاكل تختفي بمجرد أن يتغير عدد ما تم إصلاحه
  useEffect(() => setFlagged(undefined), [liveFix?.solved])
  const tourOpen = useTour((s) => s.id !== null)
  const modalOpen = analyzerOpen || explainOpen || costOpen || iacOpen || shareOpen || resultOpen || fixResultOpen || waOpen || drOpen || importOpen || versionsOpen || ivOpen || tourOpen
  const handled = useRef<string | null>(null)

  const challenge = challengeId ? challengeById[challengeId] : null

  useEffect(() => {
    setLibraryOpen(desktop)
    setDetailsOpen(desktop)
  }, [desktop])

  const refit = useCallback(() => {
    window.setTimeout(() => fitView({ padding: 0.22, duration: 350, maxZoom: 1 }), 60)
  }, [fitView])

  const viewportCenter = useCallback(() => {
    const el = document.querySelector('.react-flow')?.getBoundingClientRect()
    if (!el) return { x: 300, y: 200 }
    return screenToFlowPosition({
      x: el.left + el.width / 2 + (Math.random() * 80 - 40),
      y: el.top + el.height / 2 + (Math.random() * 60 - 30),
    })
  }, [screenToFlowPosition])

  /* تحميل ما يُطلب عبر الرابط: قالب، تصميم محفوظ، تحدٍ، خدمة للتدرب، أو تصميم جديد */
  useEffect(() => {
    const key = params.toString()
    if (!key || handled.current === key) return
    handled.current = key
    const run = async () => {
      const templateId = params.get('template')
      const archId = params.get('arch')
      const chId = params.get('challenge')
      const fixId = params.get('fix')
      const ivId = params.get('interview')
      const serviceId = params.get('service')
      const isNew = params.get('new')

      if (templateId && templateById[templateId]) {
        const tpl = templateById[templateId]
        if (await confirmReplace(t.templates.replaceConfirmTitle, t.templates.replaceConfirmText)) {
          store.getState().loadGraph(templateToGraph(tpl), {
            name: tpl.name,
            templateId: tpl.id,
          })
          toast(t.builder.templateLoaded(tpl.name))
          refit()
        }
      } else if (archId) {
        const rec = store.getState().saved[archId]
        if (rec && store.getState().currentId === archId) {
          // التصميم مفتوح أصلاً، نحافظ على أي تعديلات لم تُحفظ بعد
          refit()
        } else if (rec && (await confirmReplace(t.builder.newConfirmTitle, t.builder.newConfirmText))) {
          store.getState().openSaved(archId)
          toast(t.builder.archLoaded(rec.name), 'info')
          refit()
        }
      } else if (ivId && interviewById[ivId]) {
        const q = interviewById[ivId]
        if (store.getState().challengeId === interviewKey(ivId)) {
          refit()
        } else if (await confirmReplace(t.challenges.replaceConfirmTitle, t.interviews.replaceText)) {
          store.getState().loadGraph({ nodes: [], edges: [] }, { name: q.title, challengeId: interviewKey(q.id) })
          try {
            localStorage.setItem(`sahaba:iv:${q.id}`, JSON.stringify({ start: Date.now(), notes: '' }))
          } catch {
            /* تجاهل */
          }
          setIvStart(Date.now())
          setIvNotes('')
        }
      } else if (fixId && fixChallengeById[fixId]) {
        const ch = fixChallengeById[fixId]
        if (store.getState().challengeId === fixKey(fixId)) {
          refit()
        } else if (await confirmReplace(t.challenges.replaceConfirmTitle, t.fix.replaceConfirmText)) {
          store.getState().loadGraph(fixChallengeGraph(ch), { name: ch.title, challengeId: fixKey(ch.id) })
          try {
            localStorage.removeItem(`sahaba:fix-hints:${ch.id}`)
          } catch {
            /* تجاهل */
          }
          setHinted([])
          refit()
        }
      } else if (chId && challengeById[chId]) {
        const ch = challengeById[chId]
        if (store.getState().challengeId === chId) {
          refit()
        } else if (await confirmReplace(t.challenges.replaceConfirmTitle, t.challenges.replaceConfirmText)) {
          store.getState().loadGraph({ nodes: [], edges: [] }, { name: ch.title, challengeId: ch.id })
          setHints(false)
        }
      } else if (isNew) {
        if (await confirmReplace(t.builder.newConfirmTitle, t.builder.newConfirmText)) store.getState().newArchitecture()
      }

      if (serviceId && serviceById[serviceId]) {
        // نؤجل الإضافة حتى تُرسم مساحة التصميم
        window.setTimeout(() => {
          const id = store.getState().addService(serviceId, viewportCenter())
          const node = store.getState().nodes.find((n) => n.id === id)
          if (node) fitView({ nodes: [node], padding: 2.2, duration: 400, maxZoom: 1 })
          toast(t.builder.practiceService(serviceById[serviceId].name), 'info')
        }, 120)
      }
      setParams({}, { replace: true })
    }
    run()
  }, [params, setParams, store, refit, viewportCenter, fitView])

  const addServiceCentered = useCallback(
    (id: string) => {
      store.getState().addService(id, viewportCenter())
      if (!desktop) setLibraryOpen(false)
    },
    [store, viewportCenter, desktop],
  )

  const addElement = useCallback(
    (kind: ElementKind) => {
      const pos = viewportCenter()
      if (kind === 'note') store.getState().addNote(pos)
      else store.getState().addZone(kind as ZoneKind, pos)
      if (!desktop) setLibraryOpen(false)
    },
    [store, viewportCenter, desktop],
  )

  /* الجولة التعريفية: تبدأ تلقائياً في أول زيارة، ويمكن إعادتها من شريط الأدوات */
  const startTour = useCallback(() => {
    setMode('edit')
    setAssistantOpen(false)
    if (desktop) {
      setLibraryOpen(true)
      setDetailsOpen(true)
    }
    // على الشاشات الصغيرة تكون اللوحات مخفية، فنشير إلى الأزرار التي تفتحها
    const targets = desktop ? [undefined, 'library', 'canvas', 'details', 'sim-tools', 'assistant', 'analyze'] : [undefined, 'library-btn', 'canvas', 'details-btn', 'sim-tools', 'assistant', 'analyze']
    const steps: TourStep[] = t.tour.builder.map((x, i) => ({ ...x, text: !desktop && 'mobileText' in x ? x.mobileText : x.text, target: targets[i] }))
    window.setTimeout(() => useTour.getState().start('builder', steps), 80)
  }, [desktop])

  useEffect(() => {
    if (tourDone('builder')) return
    const h = window.setTimeout(startTour, 900)
    return () => window.clearTimeout(h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const switchMode = useCallback(
    (next: CanvasMode) => {
      const target = mode === next ? 'edit' : next
      if (target !== 'edit') {
        // نلغي التحديد حتى لا يختلط بألوان المحاكاة
        store.getState().selectOnly(null)
        // نترك مساحة للوحة المحاكاة حتى لا تغطي الخدمات
        const padding: FitViewOptions['padding'] = (target === 'failure' || target === 'load') && desktop ? 0.12 : desktop ? { bottom: '290px', top: '48px', x: '64px' } : { bottom: '52%', top: '4%', x: '4%' }
        window.setTimeout(() => fitView({ padding, duration: 350, maxZoom: 1 }), 30)
      }
      setMode(target)
    },
    [mode, store, fitView, desktop],
  )

  const onModeNodeClick = useCallback(
    (node: ArchNode) => {
      if (mode === 'simulate' && node.type === 'service') simulation.startFrom(node.id)
      if (mode === 'failure') {
        if (node.type === 'service') failure.toggleNode(node.id)
        else if (node.type === 'zone') failure.toggleZone(node.id)
      }
    },
    [mode, simulation, failure],
  )

  const save = useCallback(() => {
    const rec = store.getState().save()
    toast(`${t.builder.savedToast}: ${rec.name}`)
  }, [store])

  const onNew = async () => {
    if (await confirmReplace(t.builder.newConfirmTitle, t.builder.newConfirmText)) store.getState().newArchitecture()
  }

  const onClear = async () => {
    const r = await ask({
      title: t.builder.clearConfirmTitle,
      message: t.builder.clearConfirmText,
      confirmLabel: t.builder.toolbar.clear,
      danger: true,
    })
    if (r === 'confirm') store.getState().clearCanvas()
  }

  const onExport = async () => {
    try {
      await exportCanvasPng(getNodesBounds(store.getState().nodes), store.getState().name)
      toast(t.builder.exportedToast)
    } catch {
      toast(t.builder.exportFailed, 'error')
    }
  }

  const onLayout = () => {
    store.getState().arrange()
    refit()
    toast(t.builder.layoutDone, 'info')
  }

  const submitChallenge = () => {
    if (!challenge) return
    const st = store.getState()
    if (st.nodes.filter((n) => n.type === 'service').length === 0) {
      toast(t.challenges.emptySubmit, 'error')
      return
    }
    const g = cleanGraph({ nodes: st.nodes, edges: st.edges })
    const ev = evaluateChallenge(challenge, g)
    setEvaluation(ev)
    setEvalAnalysis(analyzeWithRules(g, level, goals))
    saveChallengeResult(challenge.id, ev.score, ev.passed)
    st.save()
    setResultOpen(true)
  }

  const submitFix = () => {
    if (!fix) return
    const st = store.getState()
    const ev = evaluateFix(fix, cleanGraph({ nodes: st.nodes, edges: st.edges }), hinted.length)
    setFixEval(ev)
    setFlagged(undefined)
    saveChallengeResult(fixKey(fix.id), ev.score, ev.passed)
    st.save()
    setFixResultOpen(true)
  }

  const showProblem = (p: FixProblem) => {
    const ids = store
      .getState()
      .nodes.filter((n) => n.type === 'service' && p.services.includes(n.data.serviceId))
      .map((n) => n.id)
    setFixResultOpen(false)
    if (!ids.length) return
    setFlagged(new Map(ids.map((id) => [id, p.title])))
    window.setTimeout(() => fitView({ nodes: ids.map((id) => ({ id })), padding: 0.6, duration: 400, maxZoom: 1.1 }), 60)
  }

  /* اختصارات لوحة المفاتيح */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || modalOpen) return
      if (mode !== 'edit') {
        // أثناء المحاكاة: Escape للخروج، والمسافة للتشغيل والإيقاف
        if (e.key === 'Escape') setMode('edit')
        if (mode === 'simulate' && e.key === ' ') {
          e.preventDefault()
          if (simulation.playing) simulation.pause()
          else simulation.play()
        }
        if (mode === 'load' && e.key === ' ') {
          e.preventDefault()
          if (load.playing) load.pause()
          else load.play()
        }
        return
      }
      const mod = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      if (mod && k === 'z' && !e.shiftKey) {
        e.preventDefault()
        store.getState().undo()
      } else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) {
        e.preventDefault()
        store.getState().redo()
      } else if (mod && k === 'd') {
        e.preventDefault()
        store.getState().duplicateSelected()
      } else if (mod && k === 's') {
        e.preventDefault()
        save()
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (store.getState().deleteSelected() > 0) e.preventDefault()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store, save, modalOpen, mode, simulation, load])

  const panel = (side: 'start' | 'end', open: boolean, onClose: () => void, children: React.ReactNode, width: string) =>
    desktop ? (
      open && <aside className={cn('h-full shrink-0 overflow-hidden bg-bg-2/70', width, side === 'start' ? 'border-e border-line' : 'border-s border-line')}>{children}</aside>
    ) : (
      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-[60]">
            <motion.div className="absolute inset-0 bg-black/55" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
            <motion.aside
              initial={{ x: side === 'start' ? '100%' : '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: side === 'start' ? '100%' : '-100%' }}
              transition={{ type: 'tween', duration: 0.2 }}
              className={cn('absolute inset-y-0 w-[86vw] max-w-[340px] overflow-hidden bg-panel', side === 'start' ? 'right-0 border-s border-line' : 'left-0 border-e border-line')}
            >
              <div className="absolute top-2 left-2 z-10">
                <IconButton label={t.common.close} onClick={onClose}>
                  <X className="size-4" />
                </IconButton>
              </div>
              {children}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    )

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <BuilderToolbar
        onSave={save}
        onNew={onNew}
        onExport={onExport}
        onClear={onClear}
        onLayout={onLayout}
        onAnalyze={() => setAnalyzerOpen(true)}
        showMinimap={showMinimap}
        onToggleMinimap={() => setShowMinimap(!showMinimap)}
        onToggleLibrary={() => setLibraryOpen(!libraryOpen)}
        onToggleDetails={() => setDetailsOpen(!detailsOpen)}
        libraryOpen={libraryOpen}
        detailsOpen={detailsOpen}
        explain={explain}
        onToggleExplain={toggleExplain}
        onExplainDesign={() => setExplainOpen(true)}
        mode={mode}
        onToggleSimulate={() => switchMode('simulate')}
        onToggleFailure={() => switchMode('failure')}
        onToggleLoad={() => switchMode('load')}
        onReview={() => setWaOpen(true)}
        onDisaster={() => setDrOpen(true)}
        onImport={() => setImportOpen(true)}
        onVersions={() => setVersionsOpen(true)}
        hasVersions={hasVersions}
        costLabel={formatUsd(cost.total)}
        onCost={() => setCostOpen(true)}
        onExportCode={(f) => {
          setIacFormat(f)
          setIacOpen(true)
        }}
        onShare={() => setShareOpen(true)}
        onStartTour={startTour}
        assistantOpen={assistantOpen && !docked}
        onToggleAssistant={() => {
          if (docked) setMode('edit')
          setAssistantOpen(docked ? true : !assistantOpen)
        }}
      />
      {interview && ivStart > 0 && (
        <InterviewBanner
          q={interview}
          startedAt={ivStart}
          notes={ivNotes}
          onNotes={saveIvNotes}
          onSubmit={submitInterview}
          onExit={() => {
            useArchitectureStore.setState({ challengeId: null })
            navigate('/interviews')
          }}
        />
      )}
      {fix && liveFix && (
        <FixBanner
          challenge={fix}
          evaluation={liveFix}
          hinted={hinted}
          onHint={nextHint}
          onSubmit={submitFix}
          onExit={() => {
            useArchitectureStore.setState({ challengeId: null })
            navigate('/challenges')
          }}
        />
      )}
      {challenge && (
        <ChallengeBanner
          challenge={challenge}
          hints={hints}
          onToggleHints={() => setHints(!hints)}
          onSubmit={submitChallenge}
          onExit={() => {
            useArchitectureStore.setState({ challengeId: null })
            navigate('/challenges')
          }}
        />
      )}
      <div className="flex min-h-0 flex-1">
        {panel(
          'start',
          libraryOpen,
          () => setLibraryOpen(false),
          <ServiceLibrary onAddService={addServiceCentered} onAddElement={addElement} highlightIds={hints && challenge ? challenge.suggestedServices : []} />,
          'w-[288px]',
        )}
        <BuilderCanvas showMinimap={showMinimap && mode === 'edit'} explain={explain} mode={mode} sim={simulation.overlay} failure={failure.overlay} load={load.overlay} flagged={flagged} onModeNodeClick={onModeNodeClick}>
          {mode === 'simulate' && <SimulationPanel s={simulation} onClose={() => setMode('edit')} />}
          {mode === 'failure' && !desktop && <FailurePanel f={failure} onClose={() => setMode('edit')} />}
          {mode === 'load' && !desktop && <LoadPanel s={load} onClose={() => setMode('edit')} />}
        </BuilderCanvas>
        {desktop && mode === 'failure'
          ? panel('end', true, () => setMode('edit'), <FailurePanel f={failure} onClose={() => setMode('edit')} docked />, 'w-[340px]')
          : desktop && mode === 'load'
            ? panel('end', true, () => setMode('edit'), <LoadPanel s={load} onClose={() => setMode('edit')} docked />, 'w-[360px]')
          : assistantOpen && !docked
            ? panel('end', true, () => setAssistantOpen(false), <AssistantPanel onClose={() => setAssistantOpen(false)} />, 'w-[360px]')
            : panel(
                'end',
                detailsOpen,
                () => setDetailsOpen(false),
                <div className="h-full overflow-y-auto" data-tour="details">
                  <PropertiesPanel onAddService={addServiceCentered} />
                </div>,
                'w-[320px]',
              )}
      </div>

      <AnalyzerModal open={analyzerOpen} onClose={() => setAnalyzerOpen(false)} />
      <ExplainDesignModal open={explainOpen} onClose={() => setExplainOpen(false)} />
      <CostModal open={costOpen} onClose={() => setCostOpen(false)} profile={costProfile} onProfile={setCostProfile} />
      <IacModal open={iacOpen} onClose={() => setIacOpen(false)} format={iacFormat} onFormat={setIacFormat} />
      <ShareModal open={shareOpen} onClose={() => setShareOpen(false)} />
      <OnDemand component={InterviewResultModal} open={ivOpen} onClose={() => setIvOpen(false)} q={interview} ev={ivEval} graph={ivGraph} notes={ivNotes} level={level} />
      <OnDemand component={WellArchitectedModal} open={waOpen} onClose={() => setWaOpen(false)} />
      <OnDemand component={DisasterModal} open={drOpen} onClose={() => setDrOpen(false)} />
      <OnDemand component={VersionsModal} open={versionsOpen} onClose={() => setVersionsOpen(false)} />
      <OnDemand
        component={ImportModal}
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onOpen={async (g, name) => {
          if (!(await confirmReplace(t.tools.import.replaceTitle, t.tools.import.replaceText))) return
          store.getState().loadGraph(g, { name })
          setImportOpen(false)
          toast(t.tools.import.opened)
          refit()
        }}
      />
      <FixResultModal open={fixResultOpen} onClose={() => setFixResultOpen(false)} challenge={fix} evaluation={fixEval} hintsUsed={hinted.length} onShow={showProblem} />
      <ChallengeResultModal
        open={resultOpen}
        onClose={() => setResultOpen(false)}
        challenge={challenge}
        evaluation={evaluation}
        analysis={evalAnalysis}
        onOpenAnalysis={() => {
          setResultOpen(false)
          setAnalyzerOpen(true)
        }}
      />
    </div>
  )
}

export default function ArchitectureBuilder() {
  return (
    <ReactFlowProvider>
      <Builder />
    </ReactFlowProvider>
  )
}
