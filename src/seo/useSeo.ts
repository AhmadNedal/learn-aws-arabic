import { useEffect } from 'react'
import { useLocation } from 'react-router'

/** يحدّث عنوان الصفحة ووسوم البحث مع كل تنقل. البيانات تُحمَّل عند الحاجة حتى لا تثقل التحميل الأول */
export function useSeo() {
  const { pathname } = useLocation()
  useEffect(() => {
    let alive = true
    void Promise.all([import('./meta'), import('./head')]).then(([{ seoFor }, { applyHead }]) => {
      if (alive) applyHead(seoFor(pathname))
    })
    return () => {
      alive = false
    }
  }, [pathname])
}
