import type { Edge, Node } from '@xyflow/react'

/* ---------------------------------- عام ---------------------------------- */

export type Level = 'beginner' | 'intermediate' | 'advanced'
export type Difficulty = 'beginner' | 'intermediate' | 'advanced'

export type GoalId =
  | 'fundamentals'
  | 'real-architectures'
  | 'saa'
  | 'sap'
  | 'serverless'
  | 'networking'
  | 'security'
  | 'databases'
  | 'devops'
  | 'system-design'

export type StartMode = 'template' | 'scratch'

/* ------------------------------- خدمات AWS ------------------------------- */

export type CategoryId =
  | 'compute'
  | 'storage'
  | 'networking'
  | 'databases'
  | 'security'
  | 'monitoring'
  | 'integration'
  | 'devtools'
  | 'analytics'
  | 'thirdparty'
  | 'general'

export type ConfigValue = string | number | boolean

export type ConfigField =
  | { key: string; label: string; type: 'select'; options: { value: string; label: string }[]; default: string; help?: string }
  | { key: string; label: string; type: 'toggle'; default: boolean; help?: string }
  | { key: string; label: string; type: 'number'; default: number; min?: number; max?: number; unit?: string; help?: string }

/** أدوار تستخدمها قواعد التحليل لفهم طبيعة كل خدمة */
export type ServiceTrait =
  | 'entry' // نقطة دخول عامة للطلبات
  | 'edge' // شبكة توزيع / حافة
  | 'compute'
  | 'server' // حوسبة تعتمد على خوادم (EC2 وما يشبهها)
  | 'container'
  | 'serverless'
  | 'database'
  | 'relational'
  | 'cache'
  | 'storage'
  | 'queue'
  | 'messaging'
  | 'loadbalancer'
  | 'monitoring'
  | 'security'
  | 'auth'
  | 'network'
  | 'devtools'
  | 'analytics'
  | 'actor'

export interface AwsService {
  id: string
  /** الاسم الرسمي كما تستخدمه AWS */
  name: string
  /** اسم مختصر يظهر في العقد */
  shortName: string
  category: CategoryId
  icon: string
  /** وصف عربي قصير */
  description: string
  /** وصف دور الخدمة داخل مسار البيانات (يُستخدم في شرح تدفق البيانات) */
  role: string
  traits: ServiceTrait[]
  related: string[]
  configs: ConfigField[]
  keywords?: string[]
  /** يظهر في مكتبة الخدمات ضمن onboarding */
  learnable: boolean
  /** أداة خارجية (ليست من AWS) تظهر فقط إذا اختارها المستخدم */
  thirdParty?: boolean
  /** استخدامات مختصرة للأدوات التي ليس لها صفحة توثيق */
  uses?: string[]
  notes?: string[]
}

export interface Category {
  id: CategoryId
  name: string
  englishName: string
}

/* ---------------------------- توثيق الخدمات ---------------------------- */

export interface QuizQuestion {
  question: string
  options: string[]
  answer: number
  explanation: string
}

export interface CodeExample {
  title: string
  language: string
  code: string
}

export interface DocDiagram {
  nodes: string[]
  edges: [number, number, string?][]
}

export interface ServiceDoc {
  overview: string
  what: string
  why: string
  problem: string
  howItWorks: string[]
  useCases: { title: string; text: string }[]
  features: string[]
  pros: string[]
  cons: string[]
  pricing: string[]
  security: string[]
  mistakes: string[]
  bestPractices: string[]
  whenToUse: string[]
  whenNotToUse: string[]
  example?: { title: string; text: string }
  scenario?: { title: string; text: string }
  diagram?: DocDiagram
  code?: CodeExample[]
  quiz: QuizQuestion[]
}

/* ------------------------------ مخطط البنية ------------------------------ */

export type ZoneKind = 'region' | 'vpc' | 'az' | 'public-subnet' | 'private-subnet' | 'asg' | 'security-group' | 'datacenter'

export type ServiceNodeData = {
  serviceId: string
  label?: string
  config: Record<string, ConfigValue>
}

export type NoteNodeData = { text: string }

export type ZoneNodeData = { kind: ZoneKind; label: string }

export type ServiceNode = Node<ServiceNodeData, 'service'>
export type NoteNode = Node<NoteNodeData, 'note'>
export type ZoneNode = Node<ZoneNodeData, 'zone'>
export type ArchNode = ServiceNode | NoteNode | ZoneNode

export type ArchEdgeData = { label?: string; highlight?: boolean }
export type ArchEdge = Edge<ArchEdgeData, 'labeled'>

export interface ArchitectureGraph {
  nodes: ArchNode[]
  edges: ArchEdge[]
}

/** نسخة محفوظة من تصميم في لحظة معينة */
export interface ArchVersion extends ArchitectureGraph {
  id: string
  name: string
  at: number
  /** نسخة أُخذت تلقائياً (مثلاً قبل الاستعادة) */
  auto?: boolean
}

export interface SavedArchitecture extends ArchitectureGraph {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  templateId?: string
  challengeId?: string
  versions?: ArchVersion[]
  /** النسخ المحذوفة ووقت حذفها، حتى لا يعيدها الدمج بين الأجهزة */
  removedVersions?: Record<string, number>
}

/* ------------------------------- القوالب ------------------------------- */

export interface TemplateNodeSpec {
  id: string
  serviceId: string
  x: number
  y: number
  label?: string
  config?: Record<string, ConfigValue>
}

export interface TemplateZoneSpec {
  id: string
  kind: ZoneKind
  label: string
  x: number
  y: number
  w: number
  h: number
}

export interface ArchitectureTemplate {
  id: string
  name: string
  description: string
  difficulty: Difficulty
  goals: string[]
  tags: GoalId[]
  nodes: TemplateNodeSpec[]
  zones?: TemplateZoneSpec[]
  edges: { source: string; target: string; label?: string }[]
  notes?: { id: string; text: string; x: number; y: number }[]
}

/* ------------------------------- التحديات ------------------------------- */

export type ChallengeRule =
  | 'scalable-compute'
  | 'multi-az-compute'
  | 'multi-az-db'
  | 'db-private'
  | 'db-encrypted'
  | 'has-vpc'
  | 'private-subnet'
  | 'dlq'
  | 'auth'

export interface ChallengeCheck {
  id: string
  label: string
  /** يتحقق الشرط إذا وُجدت خدمة واحدة على الأقل من هذه المجموعة */
  anyOf?: string[]
  /** خدمة يجب أن تتصل بخدمة أخرى (أي اتجاه) */
  connected?: [string[], string[]]
  /** إعداد مطلوب في خدمة */
  config?: { serviceIds: string[]; key: string; value: ConfigValue }
  /** عدد أدنى من خدمات مجموعة معينة */
  minCount?: { serviceIds: string[]; count: number }
  /** خدمات ممنوعة */
  noneOf?: string[]
  /** قاعدة محسوبة برمجياً */
  rule?: ChallengeRule
  weight: number
}

export interface Challenge {
  id: string
  title: string
  scenario: string
  requirements: string[]
  constraints: string[]
  objectives: string[]
  difficulty: Difficulty
  suggestedServices: string[]
  checks: ChallengeCheck[]
  tags: GoalId[]
  minutes: number
}

/* --------------------------- المسارات التعليمية --------------------------- */

export type LessonType = 'concept' | 'service' | 'practice' | 'challenge' | 'lab'

/** A block of rich lesson content: a paragraph, a code sample (shown left to right) or a highlighted tip */
export type LessonBlock = { kind: 'text'; text: string } | { kind: 'code'; code: string; caption?: string } | { kind: 'tip'; text: string }

export interface Lesson {
  id: string
  title: string
  type: LessonType
  minutes: number
  /** خدمة مرتبطة تفتح صفحة توثيقها */
  serviceId?: string
  templateId?: string
  challengeId?: string
  summary?: string
  /** Rich content shown under the summary when the lesson is opened */
  body?: LessonBlock[]
  /** The terminal lab and mission group that a lab lesson opens */
  lab?: { route: '/docker-lab' | '/k8s-lab'; group: string }
}

export interface LearningModule {
  id: string
  title: string
  lessons: Lesson[]
}

export interface LearningPath {
  id: string
  title: string
  description: string
  difficulty: Difficulty
  hours: number
  tags: GoalId[]
  services: string[]
  challenges: string[]
  modules: LearningModule[]
}

/* -------------------------------- التحليل -------------------------------- */

export type Pillar = 'security' | 'reliability' | 'performance' | 'scalability' | 'cost' | 'operations'
export type Severity = 'critical' | 'high' | 'medium' | 'low'
export type Priority = 'essential' | 'recommended' | 'optional'
export type EffortLevel = 'easy' | 'medium' | 'hard'

export type ArchitectureChange =
  | { type: 'addNode'; tempId: string; serviceId: string; nearNodeId?: string; label?: string }
  | { type: 'addEdge'; source: string; target: string; label?: string }
  | { type: 'removeEdge'; source: string; target: string }
  | { type: 'updateConfig'; nodeId: string; key: string; value: ConfigValue }

export interface AnalysisIssue {
  id: string
  title: string
  description: string
  severity: Severity
  pillar: Pillar
  nodeIds: string[]
}

export interface Recommendation {
  id: string
  issueId?: string
  title: string
  problem: string
  why: string
  solution: string
  services: string[]
  benefit: string
  difficulty: EffortLevel
  priority: Priority
  changes: ArchitectureChange[]
}

export interface AnalysisResult {
  mode: 'ai' | 'demo'
  createdAt: number
  summary: string
  dataFlow: string[]
  scores: Record<Pillar, number>
  scoreNotes: Partial<Record<Pillar, string>>
  issues: AnalysisIssue[]
  recommendations: Recommendation[]
  improvedExplanation: string
  learningResources: { serviceId: string; reason: string }[]
  assumptions: string[]
}

export interface AnalysisRequest {
  nodes: { id: string; serviceId: string; name: string; label?: string; config: Record<string, ConfigValue> }[]
  edges: { source: string; target: string; label?: string }[]
  zones: { id: string; kind: ZoneKind; label: string; contains: string[] }[]
  notes: string[]
  level: Level
  goals: GoalId[]
  availableServices: string[]
}
