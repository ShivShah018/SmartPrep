import { db } from '../config/database.js';
import { restoreQuizQuestionResults } from './quiz.service.js';

/**
 * Computes real student performance analytics and weak-topic intelligence
 * from persisted quiz/mock attempts, flashcard decks, study plans, and course analyses.
 */
export async function computeStudentAnalytics(userId) {
  const [attempts, decks, plans, analyses, notes] = await Promise.all([
    db.getQuizAttempts(userId),
    db.getFlashcardDecks(userId),
    db.getStudyPlans(userId),
    db.getAnalysisResults(userId),
    db.getGeneratedNotes(userId),
  ]);

  const submitted = attempts.filter((a) => a.status === 'submitted' || a.status === 'expired');
  const quizzes = submitted.filter((a) => a.mode === 'quiz');
  const mocks = submitted.filter((a) => a.mode === 'mock');

  let objCorrect = 0;
  let objTotal = 0;
  const subjectStats = new Map();
  const topicStats = new Map();

  for (const savedAttempt of submitted) {
    const attempt = restoreQuizQuestionResults(savedAttempt);
    const subj = attempt.subject || 'General';
    if (!subjectStats.has(subj)) {
      subjectStats.set(subj, { subject: subj, attempts: 0, correct: 0, total: 0, accuracy: 0 });
    }
    const sEntry = subjectStats.get(subj);
    sEntry.attempts += 1;

    for (const qRes of attempt.questionResults || []) {
      const q = (attempt.questions || []).find((item) => item.id === qRes.questionId);
      const isObj = q ? ['mcq', 'true_false', 'numerical'].includes(q.questionType) : true;
      if (isObj) {
        objTotal += 1;
        sEntry.total += 1;
        if (qRes.isCorrect) {
          objCorrect += 1;
          sEntry.correct += 1;
        }
      }

      const topicName = q?.topic || 'General';
      if (!topicStats.has(topicName)) {
        topicStats.set(topicName, { topic: topicName, correct: 0, total: 0, accuracy: 0 });
      }
      const tEntry = topicStats.get(topicName);
      tEntry.total += 1;
      if (qRes.isCorrect) tEntry.correct += 1;
    }

    if ((attempt.questionResults || []).length === 0 && attempt.topicBreakdown) {
      for (const [topicName, bd] of Object.entries(attempt.topicBreakdown)) {
        if (!topicStats.has(topicName)) {
          topicStats.set(topicName, { topic: topicName, correct: 0, total: 0, accuracy: 0 });
        }
        const tEntry = topicStats.get(topicName);
        tEntry.total += bd.total || 0;
        tEntry.correct += bd.correct || 0;
      }
    }
  }

  for (const sEntry of subjectStats.values()) {
    sEntry.accuracy = sEntry.total > 0 ? Math.round((sEntry.correct / sEntry.total) * 1000) / 10 : 0;
  }
  for (const tEntry of topicStats.values()) {
    tEntry.accuracy = tEntry.total > 0 ? Math.round((tEntry.correct / tEntry.total) * 1000) / 10 : 0;
  }

  const latestAnalysis = analyses[0] || null;
  const priorityByTopic = new Map();
  const gapTopics = new Set();
  if (latestAnalysis) {
    for (const row of latestAnalysis.priorityMatrix || []) {
      priorityByTopic.set(row.topic.toLowerCase(), row);
    }
    for (const row of latestAnalysis.crossDocumentMatrix || []) {
      if (!row.notesCovered) gapTopics.add(row.topic.toLowerCase());
    }
  }

  const allTopicNames = new Set([
    ...[...topicStats.values()].map((t) => t.topic),
    ...(latestAnalysis?.priorityMatrix || []).slice(0, 15).map((r) => r.topic),
  ]);

  const weakTopics = [];
  const strongTopics = [];

  for (const topic of allTopicNames) {
    const stat = topicStats.get(topic) || { topic, correct: 0, total: 0, accuracy: 0 };
    const priorityRow = priorityByTopic.get(topic.toLowerCase());
    const hasNotesGap = gapTopics.has(topic.toLowerCase());
    const insufficientEvidence = stat.total < 2;

    if (stat.total >= 2 && stat.accuracy >= 75 && !hasNotesGap) {
      strongTopics.push({
        topic,
        accuracy: stat.accuracy,
        attempts: stat.total,
        correct: stat.correct,
      });
      continue;
    }

    const errorSignal = stat.total > 0 ? (1 - stat.accuracy / 100) : 0.4;
    const prioritySignal = priorityRow ? priorityRow.priorityScore : 0.35;
    const gapSignal = hasNotesGap ? 0.25 : 0;
    const weaknessScore = Math.round((0.5 * errorSignal + 0.3 * prioritySignal + gapSignal) * 1000) / 1000;

    if (stat.total > 0 && stat.accuracy < 75 || hasNotesGap) {
      const reasons = [];
      if (stat.total > 0 && stat.accuracy < 75) {
        reasons.push(`Quiz accuracy is ${stat.accuracy}% (${stat.correct}/${stat.total}).`);
      }
      if (hasNotesGap) reasons.push('Notes coverage gap identified in cross-document analysis.');
      if (priorityRow) reasons.push(`Exam priority score: ${Math.round(priorityRow.priorityScore * 100)}/100.`);
      if (insufficientEvidence) reasons.push('Limited question attempts (< 2); classification is preliminary.');

      weakTopics.push({
        topic,
        accuracy: stat.total > 0 ? stat.accuracy : null,
        attempts: stat.total,
        correct: stat.correct,
        weaknessScore,
        hasNotesGap,
        insufficientEvidence,
        reason: reasons.join(' '),
        actions: ['teach_me', 'generate_notes', 'practice_quiz', 'flashcards', 'schedule_revision'],
      });
    }
  }

  weakTopics.sort((a, b) => b.weaknessScore - a.weaknessScore);
  strongTopics.sort((a, b) => b.accuracy - a.accuracy);

  const nowMs = Date.now();
  let flashcardsTotal = 0;
  let flashcardsDue = 0;
  let flashcardsReviewed = 0;
  for (const deck of decks) {
    for (const card of deck.cards || []) {
      flashcardsTotal += 1;
      if ((card.reviewCount || 0) > 0) flashcardsReviewed += 1;
      if (!card.nextReviewAt || new Date(card.nextReviewAt).getTime() <= nowMs) {
        flashcardsDue += 1;
      }
    }
  }

  let completedStudyTasks = 0;
  let remainingStudyTasks = 0;
  for (const plan of plans) {
    for (const task of plan.tasks || []) {
      if (task.completed) completedStudyTasks += 1;
      else remainingStudyTasks += 1;
    }
  }

  const totalSyllabusTopics = latestAnalysis?.topics?.length || 0;
  const coveredOrPracticed = new Set([
    ...strongTopics.map((t) => t.topic.toLowerCase()),
    ...notes.map((n) => n.topic.toLowerCase()),
  ]);
  const syllabusProgress = totalSyllabusTopics > 0
    ? Math.round((Math.min(totalSyllabusTopics, coveredOrPracticed.size) / totalSyllabusTopics) * 1000) / 10
    : 0;

  return {
    summary: {
      totalQuizzesAttempted: quizzes.length,
      totalMocksAttempted: mocks.length,
      overallObjectiveAccuracy: objTotal > 0 ? Math.round((objCorrect / objTotal) * 1000) / 10 : 0,
      objectiveDenominator: `${objCorrect}/${objTotal}`,
      completedStudyTasks,
      remainingStudyTasks,
      flashcardsTotal,
      flashcardsDue,
      flashcardsReviewed,
      syllabusPreparationProgress: syllabusProgress,
      generatedNotesCount: notes.length,
    },
    subjectAccuracy: [...subjectStats.values()],
    topicAccuracy: [...topicStats.values()].sort((a, b) => a.accuracy - b.accuracy),
    recentTrends: submitted.slice(0, 12).reverse().map((a) => ({
      id: a.id,
      title: a.title,
      mode: a.mode,
      accuracy: a.accuracy,
      score: a.score,
      totalMarks: a.totalMarks,
      submittedAt: a.submittedAt,
    })),
    strongTopics,
    weakTopics: weakTopics.slice(0, 15),
  };
}
