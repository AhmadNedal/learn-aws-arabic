import type { Category } from '@/types'

export const categories: Category[] = [
  { id: 'compute', name: 'الحوسبة', englishName: 'Compute' },
  { id: 'storage', name: 'التخزين', englishName: 'Storage' },
  { id: 'networking', name: 'الشبكات', englishName: 'Networking' },
  { id: 'databases', name: 'قواعد البيانات', englishName: 'Databases' },
  { id: 'security', name: 'الأمان والهوية', englishName: 'Security & Identity' },
  { id: 'monitoring', name: 'المراقبة', englishName: 'Monitoring' },
  { id: 'integration', name: 'التكامل والرسائل', englishName: 'Integration & Messaging' },
  { id: 'devtools', name: 'أدوات المطورين', englishName: 'Developer Tools' },
  { id: 'analytics', name: 'تحليل البيانات', englishName: 'Analytics' },
  { id: 'thirdparty', name: 'أدوات DevOps خارجية', englishName: 'Third-party Tools' },
  { id: 'general', name: 'عناصر عامة', englishName: 'General' },
]

export const categoryById = Object.fromEntries(categories.map((c) => [c.id, c])) as Record<Category['id'], Category>

/** ألوان التصنيفات مأخوذة من ألوان أيقونات AWS الرسمية */
export const categoryColor: Record<Category['id'], string> = {
  compute: '#ED7100',
  storage: '#7AA116',
  networking: '#8C4FFF',
  databases: '#C925D1',
  security: '#DD344C',
  monitoring: '#E7157B',
  integration: '#E7157B',
  devtools: '#C925D1',
  analytics: '#8C4FFF',
  thirdparty: '#0EA5E9',
  general: '#94A3B8',
}
