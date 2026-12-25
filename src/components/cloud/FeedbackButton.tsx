import { useState } from 'react'
import { useLocation } from 'react-router'
import { MessageSquarePlus, Star } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Modal } from '@/components/common/overlays'
import { cloudError } from '@/components/cloud/helpers'
import { cloudApi, type FeedbackCategory } from '@/services/cloudApi'
import { toast } from '@/store/uiStore'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

const f = t.cloud.feedback
const CATEGORIES: FeedbackCategory[] = ['wrong_finding', 'bug', 'idea', 'other']
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/

/** Beta feedback from any Cloud Intelligence page; the page and its connection are attached so a report can be traced. */
export function FeedbackButton() {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState<FeedbackCategory>('wrong_finding')
  const [rating, setRating] = useState<number | null>(null)
  const [message, setMessage] = useState('')
  const [contactOk, setContactOk] = useState(false)
  const [busy, setBusy] = useState(false)

  const send = async () => {
    setBusy(true)
    try {
      const connectionId = pathname.match(UUID)?.[0]
      await cloudApi.sendFeedback({ category, rating, message: message.trim(), page: pathname.slice(0, 200), connectionId, contactOk })
      toast(f.thanks, 'success')
      setOpen(false)
      setMessage('')
      setRating(null)
    } catch (err) {
      toast(cloudError(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed end-5 bottom-5 z-30 inline-flex items-center gap-2 rounded-full border border-line bg-card px-4 py-2.5 text-sm font-medium shadow-lg transition-colors hover:border-aws/50 hover:text-aws"
      >
        <MessageSquarePlus className="size-4" />
        {f.open}
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={f.title}
        description={f.subtitle}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {f.cancel}
            </Button>
            <Button variant="primary" onClick={send} disabled={busy || message.trim().length < 3}>
              {f.send}
            </Button>
          </div>
        }
      >
        <div className="space-y-4 p-6">
          <div>
            <p className="mb-2 text-sm font-medium">{f.category}</p>
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setCategory(k)}
                  aria-pressed={category === k}
                  className={cn('rounded-full border px-3 py-1.5 text-sm', category === k ? 'border-aws bg-aws/10 text-aws' : 'border-line text-muted hover:text-fg')}
                >
                  {f.categories[k]}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm font-medium">{f.rating}</p>
            <div className="flex gap-1" dir="ltr">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" onClick={() => setRating(rating === n ? null : n)} aria-label={f.stars(n)} className="p-0.5">
                  <Star className={cn('size-6', rating !== null && n <= rating ? 'fill-aws text-aws' : 'text-subtle')} />
                </button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="mb-2 block text-sm font-medium">{f.message}</span>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={2000}
              rows={5}
              placeholder={f.placeholder[category]}
              className="w-full rounded-xl border border-line bg-bg-2 p-3 text-sm outline-none focus:border-aws/60"
            />
          </label>
          <label className="flex items-start gap-2 text-sm text-muted">
            <input type="checkbox" checked={contactOk} onChange={(e) => setContactOk(e.target.checked)} className="mt-1" />
            <span>{f.contact}</span>
          </label>
          <p className="text-xs text-subtle">{f.privacy}</p>
        </div>
      </Modal>
    </>
  )
}
