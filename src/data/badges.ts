import {
  Award,
  BookOpen,
  Boxes,
  Briefcase,
  CalendarCheck,
  CalendarDays,
  ClipboardCheck,
  FlaskConical,
  Flame,
  GraduationCap,
  Layers,
  ListChecks,
  Medal,
  PenTool,
  Rocket,
  ShieldCheck,
  ShipWheel,
  Star,
  Trophy,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import type { ExamAttempt } from '@/store/learningStore'
import { challenges } from './challenges'
import { fixChallenges } from './fixChallenges'
import { learningPaths } from './learningPaths'
import { LAB_MISSIONS, labDone } from './labs'
import { dateKey } from '@/utils/format'

/** ما تحتاجه الشارات من حالة المستخدم */
export interface BadgeContext {
  learnedServices: Record<string, number>
  completedLessons: Record<string, number>
  challengeResults: Record<string, { passed: boolean }>
  examAttempts: ExamAttempt[]
  examMistakes: Record<string, number>
  savedDesigns: number
  streak: { current: number; best: number }
  /** عدد أيام تحدّي اليوم اللي جاوب فيها */
  dailyAnswered: number
  /** Lab missions completed at least once, keyed "lab:mission" */
  labMissions: Record<string, number>
}

export type BadgeTier = 'bronze' | 'silver' | 'gold'

export interface BadgeDef {
  id: string
  title: string
  description: string
  icon: LucideIcon
  tier: BadgeTier
  progress: (c: BadgeContext) => [number, number]
}

const passed = (c: BadgeContext, f: (key: string) => boolean) => Object.entries(c.challengeResults).filter(([k, r]) => r.passed && f(k)).length
const isBuild = (k: string) => !k.startsWith('fix:') && !k.startsWith('iv:')

export const badges: BadgeDef[] = [
  { id: 'first-service', title: 'أول خطوة', description: 'تعلّمت أول خدمة من خدمات AWS', icon: BookOpen, tier: 'bronze', progress: (c) => [Object.keys(c.learnedServices).length, 1] },
  { id: 'services-10', title: 'قارئ نهِم', description: 'تعلّمت 10 خدمات', icon: BookOpen, tier: 'silver', progress: (c) => [Object.keys(c.learnedServices).length, 10] },
  { id: 'services-25', title: 'موسوعة سحابية', description: 'تعلّمت 25 خدمة', icon: GraduationCap, tier: 'gold', progress: (c) => [Object.keys(c.learnedServices).length, 25] },
  {
    id: 'path-complete',
    title: 'خريج مسار',
    description: 'أكملت كل دروس مسار تعليمي واحد',
    icon: GraduationCap,
    tier: 'gold',
    progress: (c) => [
      Math.max(
        0,
        ...learningPaths.map((p) => {
          const ids = p.modules.flatMap((m) => m.lessons.map((l) => l.id))
          return ids.length ? ids.filter((id) => c.completedLessons[id]).length / ids.length : 0
        }),
      ) * 100,
      100,
    ],
  },
  { id: 'first-design', title: 'المعماري الصغير', description: 'حفظت أول تصميم لك', icon: PenTool, tier: 'bronze', progress: (c) => [c.savedDesigns, 1] },
  { id: 'designs-5', title: 'مكتب هندسي', description: 'حفظت 5 تصاميم', icon: Layers, tier: 'silver', progress: (c) => [c.savedDesigns, 5] },
  { id: 'first-challenge', title: 'أول تحدٍّ', description: 'نجحت بأول تحدي «صمّم من الصفر»', icon: Trophy, tier: 'bronze', progress: (c) => [passed(c, isBuild), 1] },
  {
    id: 'challenges-all',
    title: 'بطل التحديات',
    description: 'نجحت بكل تحديات «صمّم من الصفر»',
    icon: Trophy,
    tier: 'gold',
    progress: (c) => [passed(c, (k) => isBuild(k) && challenges.some((x) => x.id === k)), challenges.length],
  },
  { id: 'fixer', title: 'المصلّح', description: 'صلّحت أول تصميم معطوب', icon: Wrench, tier: 'bronze', progress: (c) => [passed(c, (k) => k.startsWith('fix:')), 1] },
  { id: 'fixer-all', title: 'طبيب التصاميم', description: 'صلّحت كل التصاميم المعطوبة', icon: ShieldCheck, tier: 'gold', progress: (c) => [passed(c, (k) => k.startsWith('fix:')), fixChallenges.length] },
  { id: 'exam-pass', title: 'جاهز للامتحان', description: 'نجحت بامتحان تجريبي كامل', icon: ClipboardCheck, tier: 'silver', progress: (c) => [c.examAttempts.some((a) => a.mode === 'full' && a.passed) ? 1 : 0, 1] },
  {
    id: 'exam-both',
    title: 'مزدوج الشهادات',
    description: 'نجحت بامتحان CLF و SAA الكاملين',
    icon: Medal,
    tier: 'gold',
    progress: (c) => [(['clf', 'saa'] as const).filter((e) => c.examAttempts.some((a) => a.examId === e && a.mode === 'full' && a.passed)).length, 2],
  },
  { id: 'mistakes-20', title: 'يتعلم من أخطائه', description: 'صحّحت 20 سؤالاً كنت غلطان فيها', icon: ListChecks, tier: 'silver', progress: (c) => [Object.values(c.examMistakes).filter((v) => v < 0).length, 20] },
  {
    id: 'interview-first',
    title: 'أول مقابلة',
    description: 'سلّمت أول تمرين System Design',
    icon: Briefcase,
    tier: 'bronze',
    progress: (c) => [Object.keys(c.challengeResults).filter((k) => k.startsWith('iv:')).length, 1],
  },
  { id: 'interview-3', title: 'جاهز للمقابلات', description: 'نجحت بثلاث مقابلات System Design', icon: Rocket, tier: 'gold', progress: (c) => [passed(c, (k) => k.startsWith('iv:')), 3] },
  { id: 'lab-first', title: 'أول مهمة بالمختبر', description: 'خلّصت أول مهمة بمختبر Docker أو Kubernetes', icon: FlaskConical, tier: 'bronze', progress: (c) => [Math.min(1, Object.keys(c.labMissions).length), 1] },
  {
    id: 'lab-docker',
    title: 'قبطان الحاويات',
    description: 'خلّصت كل مهام مختبر Docker، من أول حاوية لحد Fargate',
    icon: Boxes,
    tier: 'gold',
    progress: (c) => [labDone('docker', c.labMissions).done, LAB_MISSIONS.docker.length],
  },
  {
    id: 'lab-k8s',
    title: 'ربّان Kubernetes',
    description: 'خلّصت كل مهام مختبر Kubernetes، من أول Pod لحد EKS',
    icon: ShipWheel,
    tier: 'gold',
    progress: (c) => [labDone('k8s', c.labMissions).done, LAB_MISSIONS.k8s.length],
  },
  { id: 'daily-first', title: 'سؤال الصباح', description: 'جاوبت أول تحدّي يومي', icon: CalendarDays, tier: 'bronze', progress: (c) => [c.dailyAnswered, 1] },
  { id: 'daily-30', title: 'ما بيفوّت يوم', description: 'جاوبت 30 تحدّي يومي', icon: CalendarDays, tier: 'gold', progress: (c) => [c.dailyAnswered, 30] },
  { id: 'streak-3', title: 'بداية العادة', description: 'تعلّمت 3 أيام متتالية', icon: Flame, tier: 'bronze', progress: (c) => [c.streak.best, 3] },
  { id: 'streak-7', title: 'أسبوع كامل', description: 'تعلّمت 7 أيام متتالية', icon: CalendarCheck, tier: 'silver', progress: (c) => [c.streak.best, 7] },
  { id: 'streak-30', title: 'شهر من الالتزام', description: 'تعلّمت 30 يوماً متتالياً', icon: Star, tier: 'gold', progress: (c) => [c.streak.best, 30] },
]

export const badgeById: Record<string, BadgeDef> = Object.fromEntries(badges.map((b) => [b.id, b]))
export const BadgeIcon = Award

/** الأيام التي فيها نشاط (من العداد ومن سجل النشاط القديم) */
export function activeDaySet(activeDays: Record<string, number> | undefined, activity: { date: string }[]): Set<string> {
  return new Set([...Object.keys(activeDays ?? {}).filter((d) => (activeDays?.[d] ?? 0) > 0), ...activity.map((a) => a.date)])
}

const prevDay = (key: string) => {
  const [y, m, d] = key.split('-').map(Number)
  return dateKey(new Date(y, m - 1, d - 1))
}

/** السلسلة الحالية (تنتهي اليوم أو أمس) وأطول سلسلة */
export function computeStreak(days: Set<string>, today = dateKey()): { current: number; best: number; today: boolean } {
  let start = days.has(today) ? today : days.has(prevDay(today)) ? prevDay(today) : null
  let current = 0
  while (start && days.has(start)) {
    current++
    start = prevDay(start)
  }
  let best = 0
  for (const d of days) {
    if (days.has(prevDay(d))) continue
    let n = 0
    let k = d
    while (days.has(k)) {
      n++
      const [y, m, dd] = k.split('-').map(Number)
      k = dateKey(new Date(y, m - 1, dd + 1))
    }
    best = Math.max(best, n)
  }
  return { current, best: Math.max(best, current), today: days.has(today) }
}
