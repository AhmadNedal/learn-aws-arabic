import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Copy, FolderKanban, Pencil, Plus, Search, Trash2, Trophy } from 'lucide-react'
import { useArchitectureStore } from '@/store/architectureStore'
import { ask, toast } from '@/store/uiStore'
import { templateById } from '@/data/templates'
import { Badge, EmptyState, PageHeader } from '@/components/common/ui'
import { Button, IconButton } from '@/components/common/Button'
import { Modal } from '@/components/common/overlays'
import { ArchitecturePreview } from '@/components/architecture/ArchitecturePreview'
import { matches, timeAgo } from '@/utils/format'
import { t } from '@/localization'

export default function MyArchitectures() {
  const navigate = useNavigate()
  const saved = useArchitectureStore((s) => s.saved)
  const rename = useArchitectureStore((s) => s.renameSaved)
  const duplicate = useArchitectureStore((s) => s.duplicateSaved)
  const remove = useArchitectureStore((s) => s.deleteSaved)
  const [query, setQuery] = useState('')
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)

  const list = useMemo(
    () =>
      Object.values(saved)
        .filter((a) => matches(query, a.name))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [saved, query],
  )

  const onDelete = async (id: string, name: string) => {
    const r = await ask({ title: t.myArchitectures.deleteTitle, message: t.myArchitectures.deleteText(name), confirmLabel: t.common.delete, danger: true })
    if (r === 'confirm') {
      remove(id)
      toast(t.myArchitectures.deleted)
    }
  }

  const newDesign = () => navigate('/builder?new=1')

  return (
    <div>
      <PageHeader
        title={t.myArchitectures.title}
        subtitle={t.myArchitectures.subtitle}
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={newDesign}>
            {t.myArchitectures.new}
          </Button>
        }
      />

      {Object.keys(saved).length === 0 ? (
        <EmptyState
          icon={<FolderKanban className="size-5" />}
          title={t.myArchitectures.emptyTitle}
          text={t.myArchitectures.emptyText}
          action={
            <Button variant="secondary" onClick={newDesign}>
              {t.dashboard.openBuilder}
            </Button>
          }
        />
      ) : (
        <>
          <div className="relative mb-6 max-w-md">
            <Search className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-subtle" />
            <input className="field h-10 pr-10" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.myArchitectures.search} aria-label={t.myArchitectures.search} />
          </div>
          {list.length === 0 ? (
            <p className="py-12 text-center text-muted">{t.common.noResults}</p>
          ) : (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {list.map((a) => (
                <div key={a.id} className="card group flex flex-col overflow-hidden">
                  <Link to={`/builder?arch=${a.id}`} className="grid-bg relative block h-40 border-b border-line bg-bg-2">
                    <ArchitecturePreview graph={a} className="absolute inset-0 size-full p-4" />
                  </Link>
                  <div className="flex flex-1 flex-col p-4">
                    <Link to={`/builder?arch=${a.id}`} className="truncate font-semibold hover:text-aws">
                      {a.name}
                    </Link>
                    <div className="mt-1 text-xs text-muted">
                      {t.common.servicesCount(a.nodes.filter((n) => n.type === 'service').length)} · {t.common.updated} {timeAgo(a.updatedAt)}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {a.templateId && templateById[a.templateId] && <Badge>{t.myArchitectures.fromTemplate}</Badge>}
                      {a.challengeId && (
                        <Badge tone="warning" icon={<Trophy className="size-3" />}>
                          {t.myArchitectures.fromChallenge}
                        </Badge>
                      )}
                    </div>
                    <div className="mt-auto flex items-center justify-end gap-0.5 pt-3">
                      <IconButton label={t.common.rename} onClick={() => setRenaming({ id: a.id, name: a.name })}>
                        <Pencil className="size-4" />
                      </IconButton>
                      <IconButton
                        label={t.common.duplicate}
                        onClick={() => {
                          duplicate(a.id)
                          toast(t.myArchitectures.duplicated)
                        }}
                      >
                        <Copy className="size-4" />
                      </IconButton>
                      <IconButton label={t.common.delete} onClick={() => onDelete(a.id, a.name)} className="hover:text-danger">
                        <Trash2 className="size-4" />
                      </IconButton>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <Modal
        open={Boolean(renaming)}
        onClose={() => setRenaming(null)}
        size="sm"
        title={t.myArchitectures.renameTitle}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRenaming(null)}>
              {t.common.cancel}
            </Button>
            <Button
              variant="primary"
              disabled={!renaming?.name.trim()}
              onClick={() => {
                if (renaming) {
                  rename(renaming.id, renaming.name.trim())
                  toast(t.myArchitectures.renamed)
                }
                setRenaming(null)
              }}
            >
              {t.common.save}
            </Button>
          </>
        }
      >
        <div className="p-6">
          <input
            className="field h-11"
            value={renaming?.name ?? ''}
            onChange={(e) => renaming && setRenaming({ ...renaming, name: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && renaming?.name.trim()) {
                rename(renaming.id, renaming.name.trim())
                toast(t.myArchitectures.renamed)
                setRenaming(null)
              }
            }}
            data-autofocus
            aria-label={t.builder.namePlaceholder}
          />
        </div>
      </Modal>
    </div>
  )
}
