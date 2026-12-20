/**
 * على الخوادم التي لا تدعم الحسابات (التطوير المحلي و Vercel) نعلن أنها غير مفعّلة،
 * فتعمل المنصة كضيف. على Cloudflare يتولى worker/index.ts هذا المسار مع قاعدة البيانات.
 */
export function GET() {
  return new Response(JSON.stringify({ enabled: false, user: null }), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}
