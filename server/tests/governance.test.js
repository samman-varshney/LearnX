import test from 'node:test';
import assert from 'node:assert/strict';
import { requireAdmin, requireStudent } from '../src/middleware/auth.js';
import { serializeAiConfig } from '../src/services/governance.js';

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('requireAdmin allows admin and blocks student', () => {
  let nextCalled = false;
  const resAdmin = createMockRes();
  requireAdmin({ user: { role: 'admin' } }, resAdmin, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);

  let studentNext = false;
  const resStudent = createMockRes();
  requireAdmin({ user: { role: 'student' } }, resStudent, () => {
    studentNext = true;
  });
  assert.equal(studentNext, false);
  assert.equal(resStudent.statusCode, 403);
});

test('requireStudent allows student and blocks admin', () => {
  let nextCalled = false;
  const resStudent = createMockRes();
  requireStudent({ user: { role: 'student' } }, resStudent, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);

  let adminNext = false;
  const resAdmin = createMockRes();
  requireStudent({ user: { role: 'admin' } }, resAdmin, () => {
    adminNext = true;
  });
  assert.equal(adminNext, false);
  assert.equal(resAdmin.statusCode, 403);
});

test('serializeAiConfig normalizes fallback models from JSON string or array', () => {
  const fromArray = serializeAiConfig({
    llm_provider: 'gemini',
    llm_model: 'gemini-3.8-flash',
    llm_fallback_models: ['gemini-3.5-flash-lite', ''],
    max_uploads_per_day: 10,
    max_quizzes_per_day: 20,
    max_tutor_msgs_per_day: 50,
    updated_at: '2026-12-02T00:00:00Z',
  });
  assert.deepEqual(fromArray.llmFallbackModels, ['gemini-3.5-flash-lite']);
  assert.equal(fromArray.maxUploadsPerDay, 10);

  const fromStr = serializeAiConfig({
    llm_provider: 'openai',
    llm_model: 'gpt-4o-mini',
    llm_fallback_models: '["gpt-4.1-mini"]',
    max_uploads_per_day: 5,
    max_quizzes_per_day: 15,
    max_tutor_msgs_per_day: 30,
    updated_at: '2026-12-02T00:00:00Z',
  });
  assert.deepEqual(fromStr.llmFallbackModels, ['gpt-4.1-mini']);
  assert.equal(fromStr.llmProvider, 'openai');
});
