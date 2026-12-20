import type { GoalId, LearningPath, Lesson, Level } from '@/types'
import { learningPaths, pathLessons } from '@/data/learningPaths'
import { challenges } from '@/data/challenges'
import { learnableServices } from '@/data/awsServices'

const levelRank: Record<Level, number> = { beginner: 0, intermediate: 1, advanced: 2 }

export function recommendedPaths(level: Level, goals: GoalId[]): LearningPath[] {
  return [...learningPaths]
    .map((p) => {
      let score = p.tags.filter((tg) => goals.includes(tg)).length * 3
      const diff = levelRank[p.difficulty] - levelRank[level]
      score += diff === 0 ? 2 : diff === 1 ? 1 : diff < 0 ? 0 : -2
      if (level === 'beginner' && p.id === 'beginner') score += 4
      return { p, score }
    })
    .sort((a, b) => b.score - a.score)
    .map((x) => x.p)
}

export function pathProgress(path: LearningPath, completed: Record<string, number>) {
  const lessons = pathLessons(path)
  const done = lessons.filter((l) => completed[l.id]).length
  return { done, total: lessons.length, percent: lessons.length ? Math.round((done / lessons.length) * 100) : 0 }
}

export function nextLesson(path: LearningPath, completed: Record<string, number>): Lesson | undefined {
  return pathLessons(path).find((l) => !completed[l.id])
}

export function suggestedServices(selected: string[], all: boolean, goals: GoalId[], learned: Record<string, number>, limit = 6) {
  const learnable = new Set(learnableServices.map((s) => s.id))
  const chosen = selected.filter((id) => learnable.has(id))
  const pool = all || chosen.length === 0 ? [...learnable] : chosen
  const goalServices = new Set(recommendedPaths('intermediate', goals).slice(0, 2).flatMap((p) => p.services))
  const core = ['iam', 'ec2', 's3', 'vpc', 'lambda', 'rds', 'dynamodb', 'cloudwatch', 'cloudfront', 'route53']
  return pool
    .filter((id) => !learned[id])
    .map((id) => ({ id, score: (selected.includes(id) ? 3 : 0) + (goalServices.has(id) ? 2 : 0) + (core.includes(id) ? 10 - core.indexOf(id) / 2 : 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.id)
}

export function suggestedChallenges(level: Level, goals: GoalId[], solved: Record<string, { passed: boolean }>) {
  return [...challenges]
    .map((c) => ({ c, score: c.tags.filter((tg) => goals.includes(tg)).length * 2 - Math.abs(levelRank[c.difficulty] - levelRank[level]) - (solved[c.id]?.passed ? 5 : 0) }))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.c)
}
