import { v4 as uuidv4 } from 'uuid';
import { db } from '../config/database.js';
import { generateQuestionSet } from './questions.service.js';
import { AppError } from '../utils/errors.js';

export function sanitizeAttemptForClient(savedAttempt) {
  const attempt = restoreQuizQuestionResults(savedAttempt);
  const revealed = attempt.status === 'submitted' || attempt.status === 'expired';
  return {
    ...attempt,
    questions: (attempt.questions || []).map((q) => {
      if (revealed) return q;
      const safe = { ...q };
      delete safe.correctAnswer;
      delete safe.explanation;
      return safe;
    }),
  };
}

function evaluateObjectiveAnswer(question, submitted) {
  const normSub = String(submitted ?? '').trim().toLowerCase();
  const normExp = String(question.correctAnswer ?? '').trim().toLowerCase();
  if (!normSub) return { isCorrect: false, marksEarned: 0, unanswered: true };
  if (question.questionType === 'numerical') {
    const numSub = Number(normSub);
    const numExp = Number(normExp);
    if (Number.isFinite(numSub) && Number.isFinite(numExp)) {
      const match = Math.abs(numSub - numExp) <= Math.max(1e-3, Math.abs(numExp) * 0.01);
      return { isCorrect: match, marksEarned: match ? question.marks : 0, unanswered: false };
    }
  }
  const isCorrect = normSub === normExp;
  return { isCorrect, marksEarned: isCorrect ? question.marks : 0, unanswered: false };
}

function evaluateDescriptiveFeedback(question, submitted) {
  const text = String(submitted ?? '').trim();
  if (!text) {
    return {
      isCorrect: false,
      marksEarned: 0,
      unanswered: true,
      feedback: 'No answer submitted.',
    };
  }
  const refTokens = new Set(
    String(question.correctAnswer || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 4)
  );
  const subTokens = new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 4)
  );
  let matched = 0;
  for (const t of refTokens) if (subTokens.has(t)) matched += 1;
  const ratio = refTokens.size > 0 ? matched / refTokens.size : 0.5;
  const marksEarned = Math.round(question.marks * Math.min(1, ratio) * 10) / 10;
  return {
    isCorrect: ratio >= 0.5,
    marksEarned,
    unanswered: false,
    feedback: `Formative keyword-overlap feedback (${Math.round(ratio * 100)}% key concepts matched; not an authoritative exam grade).`,
  };
}

export function gradeAttemptQuestions(questions, answers = {}) {
  let score = 0;
  let totalMarks = 0;
  let objectiveTotal = 0;
  let objectiveCorrect = 0;
  const topicBreakdown = {};
  const questionResults = [];

  for (const q of questions) {
    totalMarks += Number(q.marks) || 1;
    const submitted = answers[q.id];
    const isObjective = ['mcq', 'true_false', 'numerical'].includes(q.questionType);
    const evalRes = isObjective
      ? evaluateObjectiveAnswer(q, submitted)
      : evaluateDescriptiveFeedback(q, submitted);

    if (isObjective) {
      objectiveTotal += 1;
      if (evalRes.isCorrect) objectiveCorrect += 1;
    }

    score += evalRes.marksEarned;
    const topicKey = q.topic || 'General';
    if (!topicBreakdown[topicKey]) {
      topicBreakdown[topicKey] = {
        correct: 0,
        total: 0,
        marksEarned: 0,
        marksPossible: 0,
        accuracy: 0,
      };
    }
    topicBreakdown[topicKey].total += 1;
    if (evalRes.isCorrect) topicBreakdown[topicKey].correct += 1;
    topicBreakdown[topicKey].marksEarned = Math.round((topicBreakdown[topicKey].marksEarned + evalRes.marksEarned) * 10) / 10;
    topicBreakdown[topicKey].marksPossible += Number(q.marks) || 1;
    topicBreakdown[topicKey].accuracy = Math.round(
      (topicBreakdown[topicKey].correct / topicBreakdown[topicKey].total) * 1000
    ) / 10;

    questionResults.push({
      questionId: q.id,
      submittedAnswer: submitted ?? null,
      correctAnswer: q.correctAnswer,
      isCorrect: evalRes.isCorrect,
      unanswered: evalRes.unanswered,
      marksEarned: evalRes.marksEarned,
      marksPossible: q.marks,
      explanation: q.explanation,
      formativeFeedback: evalRes.feedback || null,
    });
  }

  const accuracy = objectiveTotal > 0
    ? Math.round((objectiveCorrect / objectiveTotal) * 1000) / 10
    : totalMarks > 0
      ? Math.round((score / totalMarks) * 1000) / 10
      : 0;

  return {
    score: Math.round(score * 10) / 10,
    totalMarks: Math.round(totalMarks * 10) / 10,
    accuracy,
    objectiveCorrect,
    objectiveTotal,
    topicBreakdown,
    questionResults,
  };
}

// MySQL retains the immutable questions and submitted answers, but not the
// per-question result array. Reconstruct the deterministic results for reloads,
// analytics, and retry-incorrect without changing stored scores or revealing
// answers on in-progress attempts.
export function restoreQuizQuestionResults(attempt) {
  if (!attempt || !['submitted', 'expired'].includes(attempt.status)) return attempt;
  if (Array.isArray(attempt.questionResults) && attempt.questionResults.length > 0) return attempt;
  return {
    ...attempt,
    questionResults: gradeAttemptQuestions(attempt.questions || [], attempt.answers || {}).questionResults,
  };
}

export async function startQuizOrMockAttempt({
  mode = 'quiz',
  questionSetId = null,
  subject = '',
  unitName = '',
  topic = '',
  title = '',
  difficulty = 'mixed',
  questionType = 'mixed',
  count = 5,
  durationMinutes = 30,
  incorrectOnlyFromAttemptId = null,
  userId,
} = {}) {
  if (!userId) throw new AppError('Authentication required.', 401);

  let questions;
  let activeSubject = subject;
  let activeSetId = questionSetId;
  let activeTitle = title;

  if (incorrectOnlyFromAttemptId) {
    const prev = restoreQuizQuestionResults(await db.getQuizAttempt(incorrectOnlyFromAttemptId, userId));
    if (!prev) throw new AppError('Previous attempt not found.', 404);
    const wrongIds = new Set(
      (prev.questionResults || []).filter((r) => !r.isCorrect).map((r) => r.questionId)
    );
    questions = (prev.questions || []).filter((q) => wrongIds.has(q.id));
    if (questions.length === 0) {
      throw new AppError('No incorrect questions found in the previous attempt.', 400);
    }
    activeSubject = prev.subject;
    activeTitle = `Retry Incorrect — ${prev.title}`;
  } else if (questionSetId) {
    const qset = await db.getQuestionSet(questionSetId, userId);
    if (!qset) throw new AppError('Question set not found.', 404);
    questions = qset.questions || [];
    activeSubject = activeSubject || qset.subject;
    activeTitle = activeTitle || `${qset.topic} ${mode === 'mock' ? 'Mock Exam' : 'Quiz'}`;
  } else {
    if (!topic) throw new AppError('Topic or questionSetId is required.', 400);
    const generated = await generateQuestionSet({
      subject,
      unitName,
      topic,
      difficulty,
      questionType,
      count,
      userId,
    });
    activeSetId = generated.id;
    questions = generated.questions;
    activeTitle = activeTitle || `${topic} ${mode === 'mock' ? 'Mock Exam' : 'Quiz'}`;
  }

  const startedAt = new Date();
  const durationSeconds = mode === 'mock' ? Math.max(60, Number(durationMinutes || 30) * 60) : 0;
  const expiresAt = mode === 'mock'
    ? new Date(startedAt.getTime() + durationSeconds * 1000).toISOString()
    : null;

  const attempt = {
    id: uuidv4(),
    questionSetId: activeSetId,
    mode,
    subject: activeSubject,
    title: activeTitle,
    questions,
    answers: {},
    markedForReview: [],
    durationSeconds,
    startedAt: startedAt.toISOString(),
    expiresAt,
    submittedAt: null,
    status: 'in_progress',
    score: 0,
    totalMarks: questions.reduce((s, q) => s + (Number(q.marks) || 1), 0),
    accuracy: 0,
    topicBreakdown: {},
    questionResults: [],
    createdAt: startedAt.toISOString(),
  };

  await db.saveQuizAttempt(attempt, userId);
  return sanitizeAttemptForClient(attempt);
}

export async function saveAttemptProgress({ attemptId, answers, markedForReview, userId }) {
  const attempt = await db.getQuizAttempt(attemptId, userId);
  if (!attempt) throw new AppError('Attempt not found.', 404);
  if (attempt.status !== 'in_progress') {
    throw new AppError('Cannot modify a submitted attempt.', 409, 'ALREADY_SUBMITTED');
  }

  const updated = {
    ...attempt,
    answers: answers ?? attempt.answers,
    markedForReview: markedForReview ?? attempt.markedForReview,
  };
  await db.saveQuizAttempt(updated, userId);
  return sanitizeAttemptForClient(updated);
}

export async function submitQuizAttempt({ attemptId, answers, userId }) {
  const attempt = await db.getQuizAttempt(attemptId, userId);
  if (!attempt) throw new AppError('Attempt not found.', 404);
  if (attempt.status !== 'in_progress') {
    throw new AppError('This attempt has already been submitted.', 409, 'ALREADY_SUBMITTED');
  }

  const now = new Date();
  const expired =
    attempt.mode === 'mock' &&
    attempt.expiresAt &&
    now.getTime() > new Date(attempt.expiresAt).getTime() + 5000;

  const mergedAnswers = { ...(attempt.answers || {}), ...(answers || {}) };
  const graded = gradeAttemptQuestions(attempt.questions || [], mergedAnswers);

  const finalized = {
    ...attempt,
    answers: mergedAnswers,
    submittedAt: now.toISOString(),
    status: expired ? 'expired' : 'submitted',
    score: graded.score,
    totalMarks: graded.totalMarks,
    accuracy: graded.accuracy,
    topicBreakdown: graded.topicBreakdown,
    questionResults: graded.questionResults,
  };

  await db.saveQuizAttempt(finalized, userId);
  return finalized;
}

export async function listQuizAttempts(userId) {
  const all = await db.getQuizAttempts(userId);
  return all.map(sanitizeAttemptForClient);
}

export async function getQuizAttemptById(id, userId) {
  const attempt = await db.getQuizAttempt(id, userId);
  if (!attempt) throw new AppError('Attempt not found.', 404);
  return sanitizeAttemptForClient(attempt);
}
