/** بيانات الامتحانات الخفيفة (بدون بنوك الأسئلة)، للصفحات التي تعرض بطاقات الامتحانات فقط */
import type { Exam } from './types'

type ExamMeta = Pick<Exam, 'id' | 'code' | 'name' | 'arabicName' | 'level' | 'description' | 'minutes' | 'questionCount' | 'passingScore'>

export const clfMeta: ExamMeta = {
  id: 'clf',
  code: 'CLF-C02',
  name: 'AWS Certified Cloud Practitioner',
  arabicName: 'ممارس سحابة AWS',
  level: 'foundational',
  description: 'الشهادة الأساسية: مفاهيم السحابة، والأمان والامتثال، وأشهر الخدمات، والفوترة والدعم. مناسبة للمبتدئين وغير التقنيين.',
  minutes: 90,
  questionCount: 65,
  passingScore: 700,
}

export const saaMeta: ExamMeta = {
  id: 'saa',
  code: 'SAA-C03',
  name: 'AWS Certified Solutions Architect - Associate',
  arabicName: 'مهندس حلول AWS (المستوى المشارك)',
  level: 'associate',
  description: 'تصميم بنى آمنة ومرنة وعالية الأداء ومنخفضة التكلفة. أسئلته سيناريوهات عملية تختار فيها أفضل حل.',
  minutes: 130,
  questionCount: 65,
  passingScore: 720,
}

export const examMetas: ExamMeta[] = [clfMeta, saaMeta]
