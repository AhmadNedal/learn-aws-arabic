import { useState } from 'react'
import { CheckCircle2, RotateCcw, XCircle } from 'lucide-react'
import type { QuizQuestion } from '@/types'
import { Button } from '@/components/common/Button'
import { t } from '@/localization'
import { cn } from '@/utils/cn'

export function Quiz({ questions, onPassed }: { questions: QuizQuestion[]; onPassed: () => void }) {
  const [answers, setAnswers] = useState<(number | null)[]>(() => questions.map(() => null))
  const [checked, setChecked] = useState(false)

  const correct = answers.filter((a, i) => a === questions[i].answer).length
  const allAnswered = answers.every((a) => a !== null)

  const check = () => {
    setChecked(true)
    if (correct >= Math.ceil(questions.length * 0.66)) onPassed()
  }

  return (
    <div className="space-y-5">
      {questions.map((q, qi) => (
        <fieldset key={qi} className="rounded-2xl border border-line bg-card p-5">
          <legend className="sr-only">{q.question}</legend>
          <p className="mb-3.5 font-medium leading-relaxed">
            <span className="me-2 text-subtle tabular-nums">{qi + 1}.</span>
            {q.question}
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {q.options.map((opt, oi) => {
              const selected = answers[qi] === oi
              const isCorrect = q.answer === oi
              return (
                <label
                  key={oi}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm transition-colors',
                    checked && isCorrect ? 'border-success/50 bg-success/[0.07]' : checked && selected && !isCorrect ? 'border-danger/50 bg-danger/[0.07]' : selected ? 'border-accent/60 bg-accent-soft' : 'border-line hover:border-line-strong',
                    checked && 'cursor-default',
                  )}
                >
                  <input
                    type="radio"
                    name={`q-${qi}`}
                    className="size-4 accent-[#7C8CFF]"
                    checked={selected}
                    disabled={checked}
                    onChange={() => setAnswers(answers.map((a, i) => (i === qi ? oi : a)))}
                  />
                  <bdi className="leading-relaxed">{opt}</bdi>
                </label>
              )
            })}
          </div>
          {checked && (
            <div className={cn('mt-3 flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-sm leading-relaxed', answers[qi] === q.answer ? 'bg-success/[0.06]' : 'bg-danger/[0.06]')}>
              {answers[qi] === q.answer ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-danger" />}
              <span>
                <strong className="font-medium">{answers[qi] === q.answer ? t.services.quizCorrect : t.services.quizWrong}. </strong>
                <span className="text-muted">{q.explanation}</span>
              </span>
            </div>
          )}
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        {!checked ? (
          <Button variant="accent" onClick={check} disabled={!allAnswered}>
            {t.services.quizCheck}
          </Button>
        ) : (
          <>
            <span className="text-sm font-medium">{t.services.quizResult(correct, questions.length)}</span>
            {correct >= Math.ceil(questions.length * 0.66) && <span className="text-sm text-success">{t.services.quizPassed}</span>}
            <Button
              variant="ghost"
              size="sm"
              icon={<RotateCcw className="size-4" />}
              onClick={() => {
                setChecked(false)
                setAnswers(questions.map(() => null))
              }}
            >
              {t.services.quizRetry}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
