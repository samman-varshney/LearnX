import test from 'node:test';
import assert from 'node:assert/strict';
import { computeNextReview } from './mastery.js';

test('successful reviews progress through the SM-2 intervals', () => {
  const firstReview = computeNextReview({ scorePercent: 100 });
  assert.equal(firstReview.intervalDays, 1);
  assert.equal(firstReview.repetitions, 1);
  assert.equal(firstReview.easinessFactor, 2.6);

  const secondReview = computeNextReview({
    scorePercent: 80,
    easinessFactor: firstReview.easinessFactor,
    intervalDays: firstReview.intervalDays,
    repetitions: firstReview.repetitions,
  });
  assert.equal(secondReview.intervalDays, 6);
  assert.equal(secondReview.repetitions, 2);
});

test('low review scores reset repetitions and schedule a one-day retry', () => {
  const review = computeNextReview({
    scorePercent: 40,
    easinessFactor: 1.3,
    intervalDays: 12,
    repetitions: 4,
  });

  assert.equal(review.intervalDays, 1);
  assert.equal(review.repetitions, 0);
  assert.equal(review.easinessFactor, 1.3);
  assert.match(review.nextReviewDate, /^\d{4}-\d{2}-\d{2}$/);
});
