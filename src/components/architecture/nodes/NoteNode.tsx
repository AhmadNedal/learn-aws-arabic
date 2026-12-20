import { memo, useEffect, useRef, useState } from 'react'
import { NodeResizer, type NodeProps } from '@xyflow/react'
import { StickyNote } from 'lucide-react'
import type { NoteNode as NoteNodeType } from '@/types'
import { useArchitectureStore } from '@/store/architectureStore'
import { useCanvas } from '../canvas/CanvasContext'
import { cn } from '@/utils/cn'

export const NoteNode = memo(function NoteNode({ id, data, selected }: NodeProps<NoteNodeType>) {
  const { readOnly } = useCanvas()
  const update = useArchitectureStore((s) => s.updateNoteText)
  const takeSnapshot = useArchitectureStore((s) => s.takeSnapshot)
  const [editing, setEditing] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (editing) {
      ref.current?.focus()
      ref.current?.select()
    }
  }, [editing])

  return (
    <div
      dir="rtl"
      onDoubleClick={() => !readOnly && setEditing(true)}
      className={cn(
        'h-full min-h-[64px] w-full min-w-[160px] rounded-xl border bg-warning-tint px-3.5 py-2.5 text-[0.8rem] leading-relaxed text-warning-fg shadow-[0_10px_24px_-14px_rgb(0_0_0/0.7)]',
        selected ? 'border-aws' : 'border-[#f59e0b]/25',
      )}
    >
      {!readOnly && <NodeResizer isVisible={selected} minWidth={160} minHeight={64} onResizeStart={() => takeSnapshot()} />}
      <StickyNote className="mb-1 size-3.5 opacity-60" />
      {editing ? (
        <textarea
          ref={ref}
          className="nodrag nowheel h-[calc(100%-1.25rem)] min-h-12 w-full resize-none bg-transparent outline-none"
          defaultValue={data.text}
          onBlur={(e) => {
            update(id, e.target.value)
            setEditing(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur()
            e.stopPropagation()
          }}
        />
      ) : (
        <p className="break-words whitespace-pre-wrap">{data.text}</p>
      )}
    </div>
  )
})
