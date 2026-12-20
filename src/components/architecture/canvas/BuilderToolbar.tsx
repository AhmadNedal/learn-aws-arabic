import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useReactFlow } from '@xyflow/react'
import {
  Bot,
  Check,
  MoreHorizontal,
  CircleHelp,
  BookOpenText,
  Copy,
  Download,
  Eraser,
  FileArchive,
  FileCode2,
  Lightbulb,
  FilePlus2,
  ImageDown,
  Map as MapIcon,
  Maximize,
  Network,
  PanelLeft,
  PanelRight,
  Redo2,
  Route,
  Save,
  Share2,
  Sparkles,
  Trash2,
  Undo2,
  Wallet,
  Zap,
  Gauge,
  CloudOff,
  Upload,
  History,
  Landmark,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import type { CanvasMode } from './CanvasContext'
import { downloadProject, type IacFormat } from '../tools/IacModal'
import { useArchitectureStore } from '@/store/architectureStore'
import { Button, IconButton } from '@/components/common/Button'
import { Badge } from '@/components/common/ui'
import { t } from '@/localization'

interface Props {
  onSave: () => void
  onNew: () => void
  onExport: () => void
  onClear: () => void
  onLayout: () => void
  onAnalyze: () => void
  showMinimap: boolean
  onToggleMinimap: () => void
  onToggleLibrary: () => void
  onToggleDetails: () => void
  explain: boolean
  onToggleExplain: () => void
  onExplainDesign: () => void
  libraryOpen: boolean
  detailsOpen: boolean
  mode: CanvasMode
  onToggleSimulate: () => void
  onToggleFailure: () => void
  onToggleLoad: () => void
  onReview: () => void
  onImport: () => void
  onVersions: () => void
  hasVersions: boolean
  onDisaster: () => void
  costLabel: string
  onCost: () => void
  onExportCode: (f: IacFormat) => void
  onShare: () => void
  assistantOpen: boolean
  onToggleAssistant: () => void
  onStartTour: () => void
}

interface MenuItem {
  icon: React.ReactNode
  label: string
  onClick: () => void
  hint?: React.ReactNode
  disabled?: boolean
}

/** قائمة منبثقة لشريط الأدوات. موضعها ثابت حتى لا يقصّها الشريط */
function ToolbarMenu({ label, icon, items, data }: { label: string; icon: React.ReactNode; items: (MenuItem | 'divider')[]; data?: Record<string, string> }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ top: 0, left: 0 })
  const ref = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const toggle = () => {
    const r = ref.current?.getBoundingClientRect()
    // القائمة بعرض 224px وتنفتح باتجاه اليسار من حافة الزر، ولا تخرج من الشاشة
    if (r)
      setPos({
        top: r.bottom + 4,
        left: Math.min(Math.max(8, r.right - 224), window.innerWidth - 232),
      })
    setOpen(!open)
  }
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      const el = e.target as Node
      if (!ref.current?.contains(el) && !menuRef.current?.contains(el)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    const hide = () => setOpen(false)
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', esc)
    window.addEventListener('resize', hide)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', esc)
      window.removeEventListener('resize', hide)
    }
  }, [open])
  return (
    <div ref={ref} className="relative">
      <IconButton label={label} onClick={toggle} active={open} aria-haspopup="menu" aria-expanded={open} {...data}>
        {icon}
      </IconButton>
      {open &&
        createPortal(
          <div ref={menuRef} dir="rtl" role="menu" aria-label={label} className="fixed z-[70] mt-1 w-56 rounded-xl border border-line-strong bg-pop p-1 shadow-[0_16px_40px_-12px_rgb(0_0_0/0.8)]" style={pos}>
            {items.map((it, i) =>
              it === 'divider' ? (
                <div key={i} className="my-1 h-px bg-line" />
              ) : (
                <button
                  key={i}
                  type="button"
                  role="menuitem"
                  disabled={it.disabled}
                  onClick={() => {
                    setOpen(false)
                    it.onClick()
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-[0.8rem] hover:bg-tint/[0.06] disabled:pointer-events-none disabled:opacity-40"
                >
                  {it.icon}
                  <span className="flex-1">{it.label}</span>
                  {it.hint && <span className="text-[0.66rem] text-subtle">{it.hint}</span>}
                </button>
              ),
            )}
          </div>,
          document.body,
        )}
    </div>
  )
}

/** قائمة التصدير: صورة أو كود */
function ExportMenu({ disabled, onImage, onCode, onImport }: { disabled: boolean; onImage: () => void; onCode: (f: IacFormat) => void; onImport: () => void }) {
  return (
    <ToolbarMenu
      label={t.tools.iac.menuTitle}
      icon={<Download className="size-[1.1rem]" />}
      data={{ 'data-export-menu': '' }}
      items={[
        {
          icon: <ImageDown className="size-4 text-muted" />,
          label: t.tools.iac.image,
          onClick: onImage,
          hint: 'PNG',
          disabled,
        },
        'divider',
        {
          icon: <FileCode2 className="size-4 text-accent" />,
          label: t.tools.iac.terraform,
          onClick: () => onCode('terraform'),
          hint: '.tf',
          disabled,
        },
        {
          icon: <FileCode2 className="size-4 text-aws" />,
          label: t.tools.iac.cloudformation,
          onClick: () => onCode('cloudformation'),
          hint: '.yaml',
          disabled,
        },
        {
          icon: <FileArchive className="size-4 text-aws" />,
          label: t.tools.iac.project,
          onClick: () => {
            const st = useArchitectureStore.getState()
            downloadProject({ nodes: st.nodes, edges: st.edges }, st.name)
          },
          hint: t.tools.iac.projectHint,
          disabled,
        },
        'divider',
        {
          icon: <Upload className="size-4 text-success" />,
          label: t.tools.import.menu,
          onClick: onImport,
          hint: '.tf / .yaml',
        },
      ]}
    />
  )
}

function Divider() {
  return <span className="mx-1 h-5 w-px bg-line" aria-hidden />
}

export function BuilderToolbar(p: Props) {
  const name = useArchitectureStore((s) => s.name)
  const setName = useArchitectureStore((s) => s.setName)
  const dirty = useArchitectureStore((s) => s.dirty)
  const canUndo = useArchitectureStore((s) => s.past.length > 0)
  const canRedo = useArchitectureStore((s) => s.future.length > 0)
  const undo = useArchitectureStore((s) => s.undo)
  const redo = useArchitectureStore((s) => s.redo)
  const duplicate = useArchitectureStore((s) => s.duplicateSelected)
  const deleteSelected = useArchitectureStore((s) => s.deleteSelected)
  const hasSelection = useArchitectureStore((s) => s.nodes.some((n) => n.selected) || s.edges.some((e) => e.selected))
  const empty = useArchitectureStore((s) => s.nodes.length === 0)
  const { fitView, zoomIn, zoomOut } = useReactFlow()
  const editing = p.mode === 'edit'

  // إذا ما وسعت الأدوات بسطر واحد مع الاسم والأزرار الجانبية، تنزل لسطر ثانٍ كاملة
  // بدل ما ينقصّ جزء منها ويختفي (كان هذا يخفي أدوات المحاكاة والتكلفة والتصدير على الشاشات المتوسطة)
  const barRef = useRef<HTMLDivElement>(null)
  const toolsRef = useRef<HTMLDivElement>(null)
  const [stacked, setStacked] = useState(false)
  useLayoutEffect(() => {
    const bar = barRef.current
    const tools = toolsRef.current
    if (!bar || !tools) return
    const measure = () => {
      const cs = getComputedStyle(bar)
      const avail = bar.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
      const gap = parseFloat(cs.columnGap) || 0
      let need = 0
      let count = 0
      for (const el of Array.from(bar.children) as HTMLElement[]) {
        need += el.contains(tools) ? tools.offsetWidth : el.offsetWidth
        count++
      }
      need += gap * (count - 1) + 8
      // أسماء أدوات المحاكاة تظهر دائماً بالسطر الثاني، وبالسطر الواحد فقط على الشاشات العريضة،
      // فنحسب الحاجة بدونها تحت هذا العرض حتى لا يتبدّل الشكل ذهاباً وإياباً
      if (!window.matchMedia('(min-width: 1880px)').matches) tools.querySelectorAll<HTMLElement>('[data-tool-label]').forEach((l) => (need -= l.offsetWidth + 8))
      setStacked(need > avail)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(bar)
    ro.observe(tools)
    return () => ro.disconnect()
  }, [])

  return (
    <div ref={barRef} className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line bg-bg-2/80 px-3 py-2 backdrop-blur">
      <IconButton label={t.builder.toolbar.library} active={p.libraryOpen} onClick={p.onToggleLibrary} data-tour="library-btn">
        <PanelRight className="size-[1.1rem]" />
      </IconButton>

      <div className="flex min-w-0 items-center gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label={t.builder.namePlaceholder}
          placeholder={t.builder.namePlaceholder}
          className="h-9 w-40 min-w-0 rounded-lg border border-transparent bg-transparent px-2 text-[0.92rem] font-semibold transition-colors outline-none hover:border-line focus:border-accent focus:bg-bg sm:w-48 min-[2000px]:w-60"
        />
        {dirty ? (
          <span title={t.builder.unsaved}>
            <Badge tone="warning">{t.builder.unsavedShort}</Badge>
          </span>
        ) : (
          <Badge tone="success">{t.builder.saved}</Badge>
        )}
      </div>

      <div className={`flex min-w-0 overflow-x-auto ${stacked ? 'order-last w-full border-t border-line pt-1' : 'w-auto flex-1'}`} data-toolbar-tools={stacked ? 'stacked' : 'inline'}>
        {/* الهامش التلقائي يوسّط الأدوات عند وجود مساحة، ولا يقصّ أولها عند ضيقها (على الجوال فقط) */}
        <div ref={toolsRef} className="mx-auto flex items-center gap-0.5">
          <IconButton label={t.builder.toolbar.undo} onClick={undo} disabled={!canUndo || !editing}>
            <Undo2 className="size-[1.1rem]" />
          </IconButton>
          <IconButton label={t.builder.toolbar.redo} onClick={redo} disabled={!canRedo || !editing}>
            <Redo2 className="size-[1.1rem]" />
          </IconButton>
          <Divider />
          <IconButton label={t.builder.toolbar.duplicate} onClick={duplicate} disabled={!hasSelection || !editing}>
            <Copy className="size-[1.1rem]" />
          </IconButton>
          <IconButton label={t.builder.toolbar.delete} onClick={deleteSelected} disabled={!hasSelection || !editing}>
            <Trash2 className="size-[1.1rem]" />
          </IconButton>
          <Divider />
          <IconButton label={t.builder.toolbar.layout} onClick={p.onLayout} disabled={empty || !editing}>
            <Network className="size-[1.1rem]" />
          </IconButton>
          <IconButton label={t.builder.toolbar.fit} onClick={() => fitView({ padding: 0.25, duration: 300, maxZoom: 1 })} disabled={empty}>
            <Maximize className="size-[1.1rem]" />
          </IconButton>
          <Divider />
          <div className="flex items-center gap-1" role="group" aria-label={t.tools.group} data-tour="sim-tools">
            <Button
              size="sm"
              variant="ghost"
              onClick={p.onToggleSimulate}
              disabled={empty}
              aria-pressed={p.mode === 'simulate'}
              title={t.tools.sim.title}
              className={p.mode === 'simulate' ? 'bg-aws-soft text-aws hover:text-aws' : ''}
              icon={<Route className="size-4" />}
              data-mode-button="simulate"
            >
              <span data-tool-label className={stacked ? 'hidden lg:inline' : 'hidden min-[1880px]:inline'}>
                {t.tools.sim.button}
              </span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={p.onToggleFailure}
              disabled={empty}
              aria-pressed={p.mode === 'failure'}
              title={t.tools.failure.title}
              className={p.mode === 'failure' ? 'bg-danger/15 text-danger-fg hover:text-danger-fg' : ''}
              icon={<Zap className="size-4" />}
              data-mode-button="failure"
            >
              <span data-tool-label className={stacked ? 'hidden lg:inline' : 'hidden min-[1880px]:inline'}>
                {t.tools.failure.button}
              </span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={p.onToggleLoad}
              disabled={empty}
              aria-pressed={p.mode === 'load'}
              title={t.tools.load.title}
              className={p.mode === 'load' ? 'bg-accent/15 text-accent-fg hover:text-accent-fg' : ''}
              icon={<Gauge className="size-4" />}
              data-mode-button="load"
            >
              <span data-tool-label className={stacked ? 'hidden lg:inline' : 'hidden min-[1880px]:inline'}>
                {t.tools.load.button}
              </span>
            </Button>
            <IconButton label={t.tools.dr.button} onClick={p.onDisaster} disabled={empty} data-dr-button>
              <CloudOff className="size-[1.1rem]" />
            </IconButton>
            <IconButton label={t.tools.wa.button} onClick={p.onReview} disabled={empty} data-wa-button>
              <Landmark className="size-[1.1rem]" />
            </IconButton>
            <Button size="sm" variant="ghost" onClick={p.onCost} disabled={empty} title={t.tools.cost.title} icon={<Wallet className="size-4" />} data-cost-button>
              <span dir="ltr" className="font-mono text-[0.78rem]">
                {p.costLabel}
              </span>
              <span className="text-[0.68rem] text-subtle">{t.tools.cost.monthly}</span>
            </Button>
          </div>
          <Divider />
          <ExportMenu disabled={empty} onImage={p.onExport} onCode={p.onExportCode} onImport={p.onImport} />
          <IconButton label={t.tools.share.button} onClick={p.onShare} disabled={empty} data-share-button>
            <Share2 className="size-[1.1rem]" />
          </IconButton>
          <ToolbarMenu
            label={t.builder.toolbar.more}
            icon={<MoreHorizontal className="size-[1.1rem]" />}
            data={{ 'data-more-menu': '' }}
            items={[
              {
                icon: <ZoomIn className="size-4 text-muted" />,
                label: t.builder.toolbar.zoomIn,
                onClick: () => zoomIn({ duration: 200 }),
              },
              {
                icon: <ZoomOut className="size-4 text-muted" />,
                label: t.builder.toolbar.zoomOut,
                onClick: () => zoomOut({ duration: 200 }),
              },
              {
                icon: <MapIcon className="size-4 text-muted" />,
                label: t.builder.toolbar.minimap,
                onClick: p.onToggleMinimap,
                hint: p.showMinimap ? <Check className="size-3.5 text-success" aria-label={t.builder.toolbar.shown} /> : undefined,
              },
              'divider',
              {
                icon: <Eraser className="size-4 text-muted" />,
                label: t.builder.toolbar.clear,
                onClick: p.onClear,
                disabled: empty || !editing,
              },
              {
                icon: <FilePlus2 className="size-4 text-muted" />,
                label: t.builder.toolbar.new,
                onClick: p.onNew,
                disabled: !editing,
              },
            ]}
          />
        </div>
      </div>

      <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-2">
        <Button
          variant={p.explain ? 'outline' : 'ghost'}
          size="sm"
          onClick={p.onToggleExplain}
          title={t.builder.explainModeHint}
          aria-pressed={p.explain}
          className={p.explain ? 'border-accent/50 bg-accent-soft text-fg' : ''}
          icon={<Lightbulb className="size-4" />}
        >
          <span className="hidden min-[2000px]:inline">{t.builder.explainMode}</span>
        </Button>
        <IconButton label={t.tour.button} onClick={p.onStartTour} data-tour-start>
          <CircleHelp className="size-[1.1rem]" />
        </IconButton>
        <Button
          variant="ghost"
          size="sm"
          onClick={p.onToggleAssistant}
          aria-pressed={p.assistantOpen}
          title={t.assistant.title}
          aria-label={t.assistant.title}
          className={p.assistantOpen ? 'bg-accent-soft text-fg' : ''}
          icon={<Bot className="size-4" />}
          data-assistant-button
          data-tour="assistant"
        >
          <span className="hidden min-[1500px]:inline">{t.assistant.button}</span>
        </Button>
        <Button variant="secondary" size="sm" onClick={p.onExplainDesign} disabled={empty} title={t.builder.explainDesign} aria-label={t.builder.explainDesign} icon={<BookOpenText className="size-4" />}>
          <span className="hidden min-[2000px]:inline">{t.builder.explainDesign}</span>
        </Button>
        <Button variant="accent" size="sm" onClick={p.onAnalyze} disabled={empty} icon={<Sparkles className="size-4" />} title={t.builder.toolbar.analyze} data-tour="analyze">
          <span className="hidden min-[2200px]:inline">{t.builder.toolbar.analyze}</span>
          <span className="min-[2200px]:hidden">{t.builder.toolbar.analyzeShort}</span>
        </Button>
        <IconButton label={t.versions.button} onClick={p.onVersions} disabled={empty && !p.hasVersions} data-versions-button>
          <History className="size-[1.1rem]" />
        </IconButton>
        <Button variant="primary" size="sm" onClick={p.onSave} disabled={!editing} icon={<Save className="size-4" />}>
          {t.common.save}
        </Button>
        <IconButton label={t.builder.toolbar.details} active={p.detailsOpen} onClick={p.onToggleDetails} data-tour="details-btn">
          <PanelLeft className="size-[1.1rem]" />
        </IconButton>
      </div>
    </div>
  )
}
