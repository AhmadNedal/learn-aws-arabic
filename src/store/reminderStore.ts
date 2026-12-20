import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** تذكير التعلم اليومي: إعداد خاص بهذا الجهاز ولا يُزامَن */
interface ReminderState {
  enabled: boolean
  hour: number
  minute: number
  /** آخر يوم ظهر فيه التذكير حتى لا يتكرر */
  lastShown: string
  set: (patch: Partial<Pick<ReminderState, 'enabled' | 'hour' | 'minute' | 'lastShown'>>) => void
}

export const useReminderStore = create<ReminderState>()(
  persist(
    (set) => ({
      enabled: false,
      hour: 20,
      minute: 0,
      lastShown: '',
      set: (patch) => set(patch),
    }),
    { name: 'sahaba:reminder', version: 1 },
  ),
)

/** ملف تقويم بتذكير يومي متكرر، يعمل مع تقويم Google و Apple و Outlook */
export function reminderIcs(hour: number, minute: number, url: string): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const d = new Date()
  const start = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(hour)}${pad(minute)}00`
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Sahaba//Daily Reminder//AR',
    'BEGIN:VEVENT',
    `UID:sahaba-daily-${stamp}@aws.ahmadnedal.me`,
    `DTSTAMP:${stamp}`,
    // وقت محلي بدون منطقة زمنية حتى يظهر بنفس الساعة أينما كنت
    `DTSTART:${start}`,
    'DURATION:PT15M',
    'RRULE:FREQ=DAILY',
    'SUMMARY:ربع ساعة تعلّم على سحابة',
    `DESCRIPTION:حافظ على سلسلة أيامك: درس قصير أو أسئلة مراجعة. ${url}`,
    `URL:${url}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:وقت التعلّم على سحابة',
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}
