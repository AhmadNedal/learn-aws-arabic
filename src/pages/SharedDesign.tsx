import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Background, BackgroundVariant, ConnectionMode, ReactFlow, ReactFlowProvider } from '@xyflow/react'
import { Copy, Eye, Lightbulb, Link2Off } from 'lucide-react'
import type { ArchEdge, ArchNode, ArchitectureGraph } from '@/types'
import { decodeDesign, tokenFromHash } from '@/services/shareService'
import { useArchitectureStore } from '@/store/architectureStore'
import { useUserStore } from '@/store/userStore'
import { ask, toast } from '@/store/uiStore'
import { CanvasContext } from '@/components/architecture/canvas/CanvasContext'
import { edgeTypes, nodeTypes } from '@/components/architecture/canvas/BuilderCanvas'
import { Logo } from '@/components/layout/Logo'
import { Button, ButtonLink } from '@/components/common/Button'
import { Badge, EmptyState, Spinner } from '@/components/common/ui'
import { t } from '@/localization'
import { cn } from '@/utils/cn'
import { useTheme } from '@/utils/theme'

type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; name: string; graph: ArchitectureGraph }

function Viewer({ graph, explain }: { graph: ArchitectureGraph; explain: boolean }) {
  const theme = useTheme()
  const ctx = useMemo(() => ({ readOnly: true, explain, highlight: new Set<string>(), editingEdgeId: null, setEditingEdgeId: () => {} }), [explain])
  return (
    <CanvasContext.Provider value={ctx}>
      <div dir="ltr" className="size-full">
        <ReactFlow<ArchNode, ArchEdge>
          nodes={graph.nodes}
          edges={graph.edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          connectionMode={ConnectionMode.Loose}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          fitView
          fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
          minZoom={0.1}
          maxZoom={2}
          forceColorMode={theme}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.3} color="rgb(148 163 184 / 0.2)" />
        </ReactFlow>
      </div>
    </CanvasContext.Provider>
  )
}

export default function SharedDesign() {
  const [state, setState] = useState<State>({ status: 'loading' })
  const [explain, setExplain] = useState(true)
  const navigate = useNavigate()
  const onboarded = useUserStore((s) => s.onboarded)

  useEffect(() => {
    const load = () => {
      const token = tokenFromHash(window.location.hash)
      if (!token) {
        setState({ status: 'error' })
        return
      }
      setState({ status: 'loading' })
      decodeDesign(token)
        .then((d) => setState({ status: 'ready', ...d }))
        .catch(() => setState({ status: 'error' }))
    }
    load()
    window.addEventListener('hashchange', load)
    return () => window.removeEventListener('hashchange', load)
  }, [])

  useEffect(() => {
    if (state.status === 'ready') document.title = `${state.name} · ${t.app.name}`
  }, [state])

  const openCopy = async () => {
    if (state.status !== 'ready') return
    const st = useArchitectureStore.getState()
    if (st.dirty && st.nodes.length > 0) {
      const r = await ask({ title: t.tools.shared.replaceTitle, message: t.tools.shared.replaceText, confirmLabel: t.builder.discardAndNew, altLabel: t.builder.saveAndNew })
      if (r === 'cancel') return
      if (r === 'alt') st.save()
    }
    // نسخة جديدة بمعرّفات جديدة، فالأصل لا يتأثر
    const fresh = await decodeDesign(tokenFromHash(window.location.hash)!)
    st.loadGraph(fresh.graph, { name: fresh.name })
    toast(t.tools.shared.opened(fresh.name))
    navigate('/builder')
  }

  const services = state.status === 'ready' ? state.graph.nodes.filter((n) => n.type === 'service').length : 0

  return (
    <div className="flex h-dvh flex-col bg-bg">
      <header className="flex min-h-16 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-bg-2/80 px-4 py-2 backdrop-blur sm:px-6">
        <Link to="/" aria-label={t.tools.shared.home}>
          <Logo />
        </Link>
        <span className="hidden h-6 w-px bg-line sm:block" aria-hidden />
        {state.status === 'ready' && (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <h1 className="truncate text-[0.98rem] font-semibold" data-shared-name>
              {state.name}
            </h1>
            <Badge tone="neutral" icon={<Eye className="size-3" />}>
              {t.tools.shared.readOnly}
            </Badge>
            <span className="text-[0.74rem] text-muted">
              {t.tools.shared.services(services)} · {t.tools.shared.edges(state.graph.edges.length)}
            </span>
          </div>
        )}
        {state.status === 'ready' && (
          <div className="ms-auto flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={explain}
              onClick={() => setExplain(!explain)}
              className={cn(explain && 'bg-accent-soft text-fg')}
              icon={<Lightbulb className="size-4" />}
            >
              <span className="hidden sm:inline">{t.tools.shared.explain}</span>
            </Button>
            <Button variant="primary" size="sm" onClick={openCopy} title={t.tools.shared.openCopyHint} icon={<Copy className="size-4" />} data-open-copy>
              {t.tools.shared.openCopy}
            </Button>
          </div>
        )}
      </header>

      <main className="relative min-h-0 flex-1">
        {state.status === 'loading' && (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-muted">
            <Spinner className="size-5" />
            {t.tools.shared.loading}
          </div>
        )}
        {state.status === 'error' && (
          <div className="flex h-full items-center justify-center p-6">
            <EmptyState
              icon={<Link2Off className="size-5" />}
              title={t.tools.shared.invalidTitle}
              text={t.tools.shared.invalidText}
              action={
                <ButtonLink to={onboarded ? '/' : '/welcome'} variant="secondary" size="sm">
                  {t.tools.shared.home}
                </ButtonLink>
              }
            />
          </div>
        )}
        {state.status === 'ready' && (
          <ReactFlowProvider>
            <Viewer graph={state.graph} explain={explain} />
          </ReactFlowProvider>
        )}
      </main>
    </div>
  )
}
