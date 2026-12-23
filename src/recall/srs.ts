import { createEmptyCard, fsrs, generatorParameters, Rating, type Card, type Grade } from 'ts-fsrs'
import type { Stats } from '../TypingEngine'

const scheduler = fsrs(generatorParameters({ request_retention: 0.9, enable_fuzz: true }))

export const GRADES: Grade[] = [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy]
export const LABEL: Record<Grade, string> = {
  [Rating.Again]: 'Again',
  [Rating.Hard]: 'Hard',
  [Rating.Good]: 'Good',
  [Rating.Easy]: 'Easy',
}

// Implicit grading. Thresholds are heuristic defaults from the report; recalibrate on real reviews.
export function grade(s: Stats, baselineMsPerChar?: number): Grade {
  const accuracy = s.correct / Math.max(1, s.correct + s.wrong + s.hints) // hints count against you
  const ratio = baselineMsPerChar ? s.msPerChar / baselineMsPerChar : 1
  if (s.hints > 2 || accuracy < 0.85) return Rating.Again
  if (accuracy < 0.95 || s.hints > 0 || ratio > 2.5) return Rating.Hard
  if (accuracy === 1 && ratio < 1.2) return Rating.Easy
  return Rating.Good
}

export function review(card: Card | null, rating: Grade, now = new Date()) {
  const result = scheduler.next(card ?? createEmptyCard(now), now, rating)
  return { card: result.card, log: result.log }
}
