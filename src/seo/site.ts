/** عنوان الموقع الأساسي (يُستخدم في الروابط الأساسية وخريطة الموقع والمشاركة) */
export const SITE_URL = ((import.meta.env?.VITE_SITE_URL as string | undefined) || 'https://aws.ahmadnedal.me').replace(/\/+$/, '')
export const SITE_NAME = 'سحابة'

export const absolute = (path: string) => (path.startsWith('http') ? path : `${SITE_URL}${path === '/' ? '/' : path}`)
