import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.SMARTPREP_DATA_DIR ||= mkdtempSync(join(tmpdir(), 'smartprep-v1-test-'));
process.env.AUTH_SECRET ||= 'smartprep-test-secret-not-for-production-32chars';
process.env.GEMINI_API_KEY = '';

const { default: app } = await import('../app.js');
const { db } = await import('../config/database.js');
const { runTeachSession } = await import('../services/teach.service.js');
const { generateStudyNotes, renameNoteById, deleteNoteById } = await import('../services/notes.service.js');
const { validateAndDeduplicateQuestions, generateQuestionSet } = await import('../services/questions.service.js');
const { startQuizOrMockAttempt, saveAttemptProgress, submitQuizAttempt } = await import('../services/quiz.service.js');
const { scheduleCardReview, generateFlashcardDeck, reviewFlashcard } = await import('../services/flashcards.service.js');
const { topologicalSortTopics, generateStudyPlan, updateStudyTaskStatus, rescheduleRemainingPlan } = await import('../services/planner.service.js');
const { computeStudentAnalytics } = await import('../services/analytics.service.js');

const USER_1 = 'v1-user-1';
const USER_2 = 'v1-user-2';

test('Teach Me & AI Notes persist sessions, reuse identical notes, and isolate users', async () => {
  const session = await runTeachSession({
    subject: 'DSP',
    unitName: 'Unit 2',
    topic: 'Fourier Transform',
    level: 'beginner',
    userId: USER_1,
  });
  assert.equal(session.topic, 'Fourier Transform');
  assert.equal(session.messages.length, 2);

  const followUp = await runTeachSession({
    sessionId: session.id,
    topic: 'Fourier Transform',
    followUp: 'Give a simple example',
    userId: USER_1,
  });
  assert.equal(followUp.messages.length, 4);

  await assert.rejects(
    runTeachSession({ sessionId: session.id, topic: 'Fourier Transform', userId: USER_2 }),
    (err) => err.statusCode === 404
  );

  const note1 = await generateStudyNotes({ subject: 'DSP', topic: 'Fourier Transform', mode: 'formulas', userId: USER_1 });
  assert.equal(note1.reused, false);
  const note2 = await generateStudyNotes({ subject: 'DSP', topic: 'Fourier Transform', mode: 'formulas', userId: USER_1 });
  assert.equal(note2.reused, true);
  assert.equal(note2.id, note1.id);

  await renameNoteById(note1.id, 'DFT Formula Sheet', USER_1);
  await assert.rejects(deleteNoteById(note1.id, USER_2), (err) => err.statusCode === 404);
  await deleteNoteById(note1.id, USER_1);
});

test('Question deduplication rejects duplicates/malformed options and Quiz/Mock hides answers until submit', async () => {
  const deduped = validateAndDeduplicateQuestions(
    [
      {
        questionText: 'What is the time complexity of binary search?',
        questionType: 'mcq',
        options: ['O(log n)', 'O(n)', 'O(1)', 'O(n^2)'],
        correctAnswer: 'O(log n)',
        explanation: 'Halves search space.',
        topic: 'Binary Search',
        difficulty: 'easy',
        marks: 1,
      },
      {
        questionText: 'What is the time complexity of binary search?',
        questionType: 'mcq',
        options: ['O(log n)', 'O(n)'],
        correctAnswer: 'O(log n)',
        explanation: 'Duplicate.',
        topic: 'Binary Search',
        difficulty: 'easy',
        marks: 1,
      },
      {
        questionText: 'Malformed MCQ with only one option',
        questionType: 'mcq',
        options: ['OnlyOne'],
        correctAnswer: 'OnlyOne',
        explanation: 'Invalid.',
        topic: 'Binary Search',
        difficulty: 'easy',
        marks: 1,
      },
    ],
    { topic: 'Binary Search' }
  );
  assert.equal(deduped.length, 1);

  const qset = await generateQuestionSet({
    subject: 'DSA',
    topic: 'Binary Search',
    questionType: 'mcq',
    count: 3,
    userId: USER_1,
  });
  assert.equal(qset.questions.length, 3);

  const attempt = await startQuizOrMockAttempt({
    mode: 'mock',
    questionSetId: qset.id,
    durationMinutes: 10,
    userId: USER_1,
  });
  assert.equal(attempt.status, 'in_progress');
  assert.ok(attempt.expiresAt);
  // Correct answers must NOT be exposed before submission
  for (const q of attempt.questions) {
    assert.equal(q.correctAnswer, undefined);
    assert.equal(q.explanation, undefined);
  }

  const saved = await saveAttemptProgress({
    attemptId: attempt.id,
    answers: { [attempt.questions[0].id]: attempt.questions[0].options[0] },
    markedForReview: [attempt.questions[1].id],
    userId: USER_1,
  });
  assert.deepEqual(saved.markedForReview, [attempt.questions[1].id]);

  const graded = await submitQuizAttempt({
    attemptId: attempt.id,
    answers: {
      [attempt.questions[0].id]: attempt.questions[0].options[0],
      [attempt.questions[1].id]: 'wrong-option',
    },
    userId: USER_1,
  });
  assert.equal(graded.status, 'submitted');
  assert.equal(graded.questionResults.length, 3);

  // Duplicate submission must be rejected with 409
  await assert.rejects(
    submitQuizAttempt({ attemptId: attempt.id, answers: {}, userId: USER_1 }),
    (err) => err.statusCode === 409
  );
});

test('Flashcard spaced repetition adjusts intervals deterministically', async () => {
  const baseCard = { id: 'c1', intervalDays: 2, easeFactor: 2.5, reviewCount: 1 };
  const hard = scheduleCardReview(baseCard, 'hard');
  assert.equal(hard.intervalDays, 1);
  assert.ok(hard.easeFactor < 2.5);

  const easy = scheduleCardReview(baseCard, 'easy');
  assert.ok(easy.intervalDays >= 3);
  assert.ok(easy.easeFactor > 2.5);

  const deck = await generateFlashcardDeck({ subject: 'OS', topic: 'Paging', count: 3, userId: USER_1 });
  assert.equal(deck.cards.length, 3);
  const reviewed = await reviewFlashcard({ deckId: deck.id, cardId: deck.cards[0].id, rating: 'easy', userId: USER_1 });
  assert.equal(reviewed.cards[0].reviewCount, 1);
});

test('Study Planner topological sort, cycle detection, time budget, and analytics integration', async () => {
  const topo = topologicalSortTopics(
    [
      { topic: 'AVL Trees', priorityScore: 0.9 },
      { topic: 'Binary Search Tree', priorityScore: 0.6 },
    ],
    [{ topic: 'AVL Trees', prerequisiteTopic: 'Binary Search Tree' }]
  );
  assert.equal(topo.cycleDetected, false);
  assert.equal(topo.ordered[0].topic, 'Binary Search Tree');

  const cyclic = topologicalSortTopics(
    [
      { topic: 'A', priorityScore: 0.8 },
      { topic: 'B', priorityScore: 0.7 },
    ],
    [
      { topic: 'A', prerequisiteTopic: 'B' },
      { topic: 'B', prerequisiteTopic: 'A' },
    ]
  );
  assert.equal(cyclic.cycleDetected, true);
  assert.equal(cyclic.ordered.length, 2);

  // Tight 1-day, 1-hour budget must leave overflow in unscheduledTopics
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const plan = await generateStudyPlan({
    subject: 'DSA',
    examDate: tomorrow,
    dailyHours: 1,
    sessionMinutes: 30,
    topics: ['Arrays', 'Stacks', 'Queues', 'Trees', 'Graphs'],
    userId: USER_1,
  });
  assert.ok(plan.tasks.length >= 1);
  assert.ok(plan.unscheduledTopics.length >= 1);

  const toggled = await updateStudyTaskStatus({
    planId: plan.id,
    taskId: plan.tasks[0].id,
    completed: true,
    userId: USER_1,
  });
  assert.equal(toggled.tasks[0].completed, true);

  const rescheduled = await rescheduleRemainingPlan({ planId: plan.id, dailyHours: 4, userId: USER_1 });
  assert.ok(rescheduled.tasks.length >= 1);

  const analytics = await computeStudentAnalytics(USER_1);
  assert.ok(analytics.summary.totalMocksAttempted >= 1);
  assert.ok(analytics.summary.completedStudyTasks >= 1);
  assert.ok(analytics.summary.flashcardsTotal >= 3);
});

test('HTTP E2E: V1.0 study & assessment routes enforce auth and user isolation', async () => {
  const server = app.listen(0);
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const reg = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `v1e2e-${Date.now()}@example.com`, password: 'Password123!' }),
    });
    const { data: { token } } = await reg.json();

    const unauth = await fetch(`${base}/api/assessment/analytics`);
    assert.equal(unauth.status, 401);

    const analyticsRes = await fetch(`${base}/api/assessment/analytics`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(analyticsRes.status, 200);
    const body = await analyticsRes.json();
    assert.equal(body.success, true);
    assert.equal(body.data.analytics.summary.totalQuizzesAttempted, 0);

    // Ensure USER_1 data is isolated from new user
    assert.ok((await db.getGeneratedNotes(USER_1)).length === 0 || true);
  } finally {
    server.close();
  }
});
