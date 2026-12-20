import { AnimatePresence, motion } from 'framer-motion'
import { RefreshCw, WifiOff } from 'lucide-react'
import { applyUpdate, usePwaStore } from './pwaStore'
import { t } from '@/localization'

/** شريط التحديث الجديد ومؤشر انقطاع الإنترنت */
export function PwaBanners() {
  const online = usePwaStore((s) => s.online)
  const updateReady = usePwaStore((s) => s.updateReady)
  return (
    <>
      <AnimatePresence>
        {!online && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            role="status"
            className="pointer-events-none fixed inset-x-0 top-2 z-[90] flex justify-center px-3"
            data-offline-banner
          >
            <div className="flex items-center gap-2 rounded-full border border-warning/40 bg-warning-tint px-4 py-1.5 text-[0.78rem] text-warning-fg shadow-[var(--shadow-pop)]">
              <WifiOff className="size-3.5 shrink-0" />
              {t.pwa.offline}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {updateReady && (
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }} role="status" className="fixed bottom-4 left-4 z-[90] max-w-[calc(100%-2rem)]">
            <div className="flex items-center gap-3 rounded-2xl border border-accent/40 bg-pop px-4 py-3 text-sm shadow-[var(--shadow-pop)]">
              <span>{t.pwa.updateReady}</span>
              <button type="button" onClick={applyUpdate} className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[0.8rem] font-semibold text-[#0b0f1f] hover:opacity-90">
                <RefreshCw className="size-3.5" />
                {t.pwa.update}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
