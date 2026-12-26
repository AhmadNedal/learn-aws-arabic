import { Award, BookA, BookOpen, BriefcaseBusiness, CalendarDays, ClipboardCheck, CloudCog, FlaskConical, FolderKanban, GraduationCap, LayoutDashboard, LayoutTemplate, Settings, Trophy, Workflow, type LucideIcon } from 'lucide-react'
import { t } from '@/localization'

export interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  end?: boolean
  /** Short tag shown after the label, for example a beta marker. */
  badge?: string
}

export const navGroups: { title?: string; items: NavItem[] }[] = [
  {
    items: [{ to: '/', label: t.nav.dashboard, icon: LayoutDashboard, end: true }],
  },
  {
    title: t.nav.buildSection,
    items: [
      { to: '/builder', label: t.nav.builder, icon: Workflow },
      { to: '/templates', label: t.nav.templates, icon: LayoutTemplate },
      { to: '/my-architectures', label: t.nav.myArchitectures, icon: FolderKanban },
    ],
  },
  {
    title: t.cloud.nav.section,
    items: [{ to: '/cloud', label: t.cloud.nav.home, icon: CloudCog, badge: t.cloud.beta.badge }],
  },
  {
    title: t.nav.learnSection,
    items: [
      { to: '/services', label: t.nav.services, icon: BookOpen },
      { to: '/paths', label: t.nav.paths, icon: GraduationCap },
      { to: '/cloud/lab', label: t.cloud.nav.lab, icon: FlaskConical, badge: t.cloud.lab.badge },
      { to: '/daily', label: t.nav.daily, icon: CalendarDays },
      { to: '/challenges', label: t.nav.challenges, icon: Trophy },
      { to: '/exams', label: t.nav.exams, icon: ClipboardCheck },
      { to: '/interviews', label: t.nav.interviews, icon: BriefcaseBusiness },
      { to: '/glossary', label: t.nav.glossary, icon: BookA },
      { to: '/achievements', label: t.nav.achievements, icon: Award },
    ],
  },
]

export const settingsItem: NavItem = { to: '/settings', label: t.nav.settings, icon: Settings }

export const allNavItems: NavItem[] = [...navGroups.flatMap((g) => g.items), settingsItem]
