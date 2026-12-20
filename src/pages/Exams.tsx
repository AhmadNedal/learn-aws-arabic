import { Link } from 'react-router'
import { ArrowLeft, Award, Clock, FileQuestion, GraduationCap, Info, RotateCcw } from 'lucide-react'
import { exams } from '@/data/exams'
import { isMistake, useLearningStore } from '@/store/learningStore'
import { useExamSession } from '@/services/examEngine'
import { Badge, PageHeader } from '@/components/common/ui'
import { t } from '@/localization'

export default function Exams() {
  const attempts = useLearningStore((s) => s.examAttempts)
  const mistakes = useLearningStore((s) => s.examMistakes)
  const session = useExamSession((s) => s.session)

  return (
    <div>
      <PageHeader title={t.exams.title} subtitle={t.exams.subtitle} />
      <p className="mb-6 flex items-start gap-2 rounded-xl border border-line bg-tint/[0.03] px-4 py-3 text-[0.82rem] leading-relaxed text-muted">
        <Info className="mt-0.5 size-4 shrink-0 text-accent" />
        {t.exams.note}
      </p>
      <div className="grid gap-5 md:grid-cols-2">
        {exams.map((e) => {
          const mine = attempts.filter((a) => a.examId === e.id)
          const best = mine.filter((a) => a.mode === 'full').reduce((m, a) => Math.max(m, a.scaled), 0)
          const mistakeCount = e.bank.filter((q) => isMistake(mistakes, q.id)).length
          const running = session?.examId === e.id
          return (
            <Link key={e.id} to={`/exams/${e.id}`} className="card group flex flex-col p-6 transition-colors hover:border-line-strong" data-exam-card={e.id}>
              <div className="flex items-start justify-between gap-3">
                <span className="flex size-12 items-center justify-center rounded-2xl bg-aws-soft">
                  <GraduationCap className="size-6 text-aws" />
                </span>
                <div className="flex flex-wrap justify-end gap-2">
                  {running && (
                    <Badge tone="warning" icon={<RotateCcw className="size-3.5" />}>
                      {t.exams.resume}
                    </Badge>
                  )}
                  {best >= e.passingScore && (
                    <Badge tone="success" icon={<Award className="size-3.5" />}>
                      {t.exams.passed}
                    </Badge>
                  )}
                  <Badge tone={e.level === 'foundational' ? 'success' : 'accent'}>{t.exams.levels[e.level]}</Badge>
                </div>
              </div>
              <div className="mt-4 font-mono text-[0.78rem] text-subtle" dir="ltr">
                {e.code}
              </div>
              <h2 className="mt-1 text-lg font-semibold" dir="ltr">
                <bdi>{e.name}</bdi>
              </h2>
              <div className="text-sm text-muted">{e.arabicName}</div>
              <p className="mt-3 text-sm leading-relaxed text-muted">{e.description}</p>
              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[0.8rem] text-muted">
                <span className="flex items-center gap-1.5">
                  <FileQuestion className="size-4" />
                  {t.exams.questions(e.questionCount)}
                </span>
                <span className="flex items-center gap-1.5">
                  <Clock className="size-4" />
                  {t.exams.minutes(e.minutes)}
                </span>
                <span>{t.exams.passing(e.passingScore)}</span>
              </div>
              <div className="mt-auto flex items-center justify-between border-t border-line pt-4 text-sm">
                <span className="text-muted">
                  {best ? (
                    <>
                      {t.exams.best}: <span className="font-semibold text-fg tabular-nums">{best}</span>
                    </>
                  ) : (
                    t.exams.attempts(mine.length)
                  )}
                  {mistakeCount > 0 && <span className="ms-3 text-warning">{t.exams.mistakes(mistakeCount)}</span>}
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-aws">
                  {t.exams.open}
                  <ArrowLeft className="size-4 transition-transform group-hover:-translate-x-1" />
                </span>
              </div>
            </Link>
          )
        })}
      </div>
    </div>
  )
}
