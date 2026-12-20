/* عامل الخدمة (Service Worker): يحفظ ملفات المنصة لتعمل بدون إنترنت.
 * يُولَّد هذا الملف أثناء البناء، وتُستبدل قيمتا الإصدار وقائمة الملفات بالقيم الفعلية. */
const VERSION = '__VERSION__'
const PRECACHE = __PRECACHE__
const CACHE = `sahaba-${VERSION}`
const SHELL = '/'

self.addEventListener('install', (event) => {
  // لا ننتقل للنسخة الجديدة تلقائياً حتى لا تنكسر صفحة مفتوحة؛ المستخدم يختار «حدّث الآن»
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)))
})

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(keys.filter((k) => k.startsWith('sahaba-') && k !== CACHE).map((k) => caches.delete(k)))
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  // الخادم (الذكاء الاصطناعي والحسابات) لا يُخزَّن أبداً
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  // الصفحات: من الشبكة أولاً لتبقى محدّثة، ومن الذاكرة عند انقطاع الإنترنت
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(async () => (await caches.match(SHELL, { cacheName: CACHE, ignoreVary: true })) || (await caches.match(SHELL, { ignoreVary: true })) || Response.error()),
    )
    return
  }

  // الملفات الثابتة: من الذاكرة أولاً، وما لم يُحفظ بعد يُحفظ عند أول تحميل.
  // نتجاهل ترويسة Vary لأن طلبات السكربتات تحمل Origin بينما الحفظ المسبق لا يحملها
  event.respondWith(
    caches.match(req, { ignoreVary: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone()
            caches.open(CACHE).then((cache) => cache.put(req, copy))
          }
          return res
        }),
    ),
  )
})
