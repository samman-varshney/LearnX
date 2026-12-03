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

export function computeNextReview({
  scorePercent,
  easinessFactor = 2.5,
  intervalDays = 0,
  repetitions = 0,
}) {
  const score = Math.max(0, Math.min(100, Number(scorePercent) || 0));
  const quality = Math.min(5, Math.floor(score / 20));
  const oldEase = Math.max(1.3, Number(easinessFactor) || 2.5);
  const nextEase = Math.max(
    1.3,
    oldEase + 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)
  );

  let nextRepetitions;
  let nextInterval;
  if (quality < 3) {
    nextRepetitions = 0;
    nextInterval = 1;
  } else {
    nextRepetitions = Math.max(0, Number(repetitions) || 0) + 1;
    if (nextRepetitions === 1) {
      nextInterval = 1;
    } else if (nextRepetitions === 2) {
      nextInterval = 6;
    } else {
      nextInterval = Math.ceil(Math.max(1, Number(intervalDays) || 0) * nextEase);
    }
  }

  const nextReviewDate = new Date();
  nextReviewDate.setUTCHours(0, 0, 0, 0);
  nextReviewDate.setUTCDate(nextReviewDate.getUTCDate() + nextInterval);

  return {
    easinessFactor: nextEase,
    intervalDays: nextInterval,
    repetitions: nextRepetitions,
    nextReviewDate: nextReviewDate.toISOString().slice(0, 10),
  };
}
