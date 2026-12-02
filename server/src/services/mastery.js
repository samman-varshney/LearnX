export function computeMasteryStatus(score) {
  if (score < 50) return 'needs_focus';
  if (score < 80) return 'developing';
  return 'mastered';
}

export function computeUpdatedMastery(oldMastery, attemptsCount, newScore) {
  if (!attemptsCount || attemptsCount <= 0) {
    return Math.max(0, Math.min(100, Math.round(newScore)));
  }
  return Math.max(0, Math.min(100, Math.round(0.7 * oldMastery + 0.3 * newScore)));
}
