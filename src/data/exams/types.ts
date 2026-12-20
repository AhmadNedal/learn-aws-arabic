export type ExamId = 'clf' | 'saa'

export interface ExamQuestion {
  id: string
  domain: string
  question: string
  options: string[]
  /** الإجابات الصحيحة (أكثر من واحدة في أسئلة «اختر اثنين») */
  answers: number[]
  explanation: string
  /** خدمات مرتبطة لفتح صفحات شرحها من المراجعة */
  services?: string[]
}

export interface ExamDomain {
  id: string
  name: string
  englishName: string
  /** نسبة الأسئلة الرسمية في دليل الامتحان */
  weight: number
}

export interface Exam {
  id: ExamId
  code: string
  name: string
  arabicName: string
  level: 'foundational' | 'associate'
  description: string
  minutes: number
  questionCount: number
  /** الحد الأدنى الرسمي للنجاح على مقياس 100 إلى 1000 */
  passingScore: number
  domains: ExamDomain[]
  bank: ExamQuestion[]
}

/** أداة مختصرة لكتابة الأسئلة */
export const q = (id: string, domain: string, question: string, options: string[], answers: number | number[], explanation: string, services?: string[]): ExamQuestion => ({
  id,
  domain,
  question,
  options,
  answers: Array.isArray(answers) ? answers : [answers],
  explanation,
  services,
})
