import { v4 as uuidv4 } from 'uuid';
import { db } from '../config/database.js';
import { computeStudentAnalytics } from './analytics.service.js';
import { AppError } from '../utils/errors.js';

/**
 * Kahn's algorithm for topological ordering of topics with prerequisite edges.
 * Detects cycles safely and returns { ordered, cycleDetected, cycleNodes }.
 */
export function topologicalSortTopics(topicItems, prerequisites = []) {
  const byKey = new Map();
  for (const item of topicItems) {
    byKey.set(item.topic.toLowerCase(), item);
  }

  const adj = new Map();
  const inDegree = new Map();
  for (const key of byKey.keys()) {
    adj.set(key, []);
    inDegree.set(key, 0);
  }

  for (const edge of prerequisites) {
    const pre = String(edge.prerequisiteTopic || '').toLowerCase();
    const dep = String(edge.topic || '').toLowerCase();
    if (!byKey.has(pre) || !byKey.has(dep) || pre === dep) continue;
    adj.get(pre).push(dep);
    inDegree.set(dep, (inDegree.get(dep) || 0) + 1);
  }

  // Tie-break ready nodes by priorityScore descending (greedy priority queue behavior).
  const ready = [...byKey.keys()].filter((k) => inDegree.get(k) === 0);
  const sortReady = () => ready.sort((a, b) => (byKey.get(b).priorityScore || 0) - (byKey.get(a).priorityScore || 0));
  sortReady();

  const ordered = [];
  while (ready.length > 0) {
    const current = ready.shift();
    ordered.push(byKey.get(current));
    for (const next of adj.get(current) || []) {
      const deg = inDegree.get(next) - 1;
      inDegree.set(next, deg);
      if (deg === 0) {
        ready.push(next);
        sortReady();
      }
    }
  }

  const cycleNodes = [];
  if (ordered.length < topicItems.length) {
    const visited = new Set(ordered.map((o) => o.topic.toLowerCase()));
    for (const item of topicItems) {
      if (!visited.has(item.topic.toLowerCase())) {
        cycleNodes.push(item.topic);
        ordered.push(item);
      }
    }
  }

  return {
    ordered,
    cycleDetected: cycleNodes.length > 0,
    cycleNodes,
  };
}

function buildDateList(examDateStr, unavailableDays = []) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const examDate = new Date(examDateStr);
  examDate.setHours(0, 0, 0, 0);
  if (Number.isNaN(examDate.getTime())) {
    throw new AppError('Invalid examination date.', 400);
  }

  const diffDays = Math.max(1, Math.min(90, Math.ceil((examDate.getTime() - today.getTime()) / (24 * 60 * 60 * 1000))));
  const blocked = new Set(unavailableDays.map((d) => String(d).slice(0, 10)));
  const dates = [];
  for (let i = 0; i < diffDays; i += 1) {
    const d = new Date(today.getTime() + i * 24 * 60 * 60 * 1000);
    const iso = d.toISOString().slice(0, 10);
    if (!blocked.has(iso)) dates.push(iso);
  }
  return dates.length > 0 ? dates : [today.toISOString().slice(0, 10)];
}

export async function generateStudyPlan({
  subject = '',
  examDate,
  dailyHours = 3,
  sessionMinutes = 45,
  completedTopics = [],
  unavailableDays = [],
  topics = [],
  userId,
} = {}) {
  if (!userId) throw new AppError('Authentication required.', 401);
  if (!examDate) throw new AppError('Examination date is required.', 400);

  const safeDailyHours = Math.min(14, Math.max(0.5, Number(dailyHours) || 3));
  const safeSessionMinutes = Math.min(120, Math.max(20, Number(sessionMinutes) || 45));
  const dailyBudgetMinutes = Math.round(safeDailyHours * 60);

  const [analyses, analytics] = await Promise.all([
    db.getAnalysisResults(userId),
    computeStudentAnalytics(userId),
  ]);

  const latestAnalysis = analyses[0] || null;
  const completedSet = new Set(completedTopics.map((t) => String(t).trim().toLowerCase()));
  const weaknessMap = new Map(
    (analytics.weakTopics || []).map((w) => [w.topic.toLowerCase(), w.weaknessScore])
  );

  let candidateItems;
  if (Array.isArray(topics) && topics.length > 0) {
    candidateItems = topics.map((t, idx) => ({
      topic: typeof t === 'string' ? t : t.topic,
      unitName: typeof t === 'string' ? '' : t.unitName || '',
      priorityScore: typeof t === 'string' ? Math.max(0.2, 1 - idx * 0.05) : (t.priorityScore ?? 0.5),
      notesCovered: typeof t === 'string' ? false : Boolean(t.notesCovered),
    }));
  } else if (latestAnalysis && (latestAnalysis.priorityMatrix || []).length > 0) {
    candidateItems = latestAnalysis.priorityMatrix.map((row) => ({
      topic: row.topic,
      unitName: row.unitName || '',
      priorityScore: Math.min(1, row.priorityScore + (weaknessMap.get(row.topic.toLowerCase()) || 0) * 0.25),
      notesCovered: row.notesCovered,
    }));
  } else {
    throw new AppError(
      'No topics found. Run a Course Analysis first or specify topics to build a study plan.',
      400,
      'NO_TOPICS_FOR_PLAN'
    );
  }

  const remaining = candidateItems.filter(
    (item) => item.topic && !completedSet.has(item.topic.toLowerCase())
  );

  const { ordered, cycleDetected, cycleNodes } = topologicalSortTopics(
    remaining,
    latestAnalysis?.prerequisites || []
  );

  const availableDates = buildDateList(examDate, unavailableDays);
  const tasks = [];
  const unscheduledTopics = [];

  let dayIdx = 0;
  let usedInDay = 0;

  for (const item of ordered) {
    const weakBoost = weaknessMap.has(item.topic.toLowerCase()) ? 1 : 0;
    const baseSessions = item.notesCovered ? 1 : 2;
    const totalSessions = baseSessions + weakBoost;
    const neededMinutes = totalSessions * safeSessionMinutes;

    if (dayIdx >= availableDates.length) {
      unscheduledTopics.push({
        topic: item.topic,
        reason: 'Insufficient available study time before examination date.',
      });
      continue;
    }

    // Move to next day if current day cannot fit even 1 session.
    if (usedInDay + safeSessionMinutes > dailyBudgetMinutes) {
      dayIdx += 1;
      usedInDay = 0;
    }
    if (dayIdx >= availableDates.length) {
      unscheduledTopics.push({
        topic: item.topic,
        reason: 'Insufficient available study time before examination date.',
      });
      continue;
    }

    const allocated = Math.min(neededMinutes, dailyBudgetMinutes - usedInDay);
    const taskType = !item.notesCovered ? 'learn_and_notes' : weakBoost ? 'revision_and_quiz' : 'practice_quiz';
    tasks.push({
      id: uuidv4(),
      date: availableDates[dayIdx],
      topic: item.topic,
      unitName: item.unitName || '',
      taskType,
      durationMinutes: allocated,
      priority: item.priorityScore >= 0.6 ? 'High' : item.priorityScore >= 0.35 ? 'Medium' : 'Low',
      completed: false,
    });
    usedInDay += allocated;
  }

  const plan = {
    id: uuidv4(),
    subject: String(subject || latestAnalysis?.subjectName || 'Course Plan').trim(),
    examDate: String(examDate).slice(0, 10),
    dailyHours: safeDailyHours,
    sessionMinutes: safeSessionMinutes,
    cycleDetected,
    cycleNodes,
    tasks,
    unscheduledTopics,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  await db.saveStudyPlan(plan, userId);
  return plan;
}

export async function updateStudyTaskStatus({ planId, taskId, completed, userId }) {
  const plan = await db.getStudyPlan(planId, userId);
  if (!plan) throw new AppError('Study plan not found.', 404);

  let found = false;
  const tasks = (plan.tasks || []).map((t) => {
    if (t.id !== taskId) return t;
    found = true;
    return { ...t, completed: Boolean(completed) };
  });
  if (!found) throw new AppError('Task not found in study plan.', 404);

  const updated = { ...plan, tasks, updatedAt: new Date().toISOString() };
  await db.saveStudyPlan(updated, userId);
  return updated;
}

export async function rescheduleRemainingPlan({ planId, dailyHours, userId }) {
  const plan = await db.getStudyPlan(planId, userId);
  if (!plan) throw new AppError('Study plan not found.', 404);

  const completedTopics = (plan.tasks || []).filter((t) => t.completed).map((t) => t.topic);
  const pendingTopics = (plan.tasks || [])
    .filter((t) => !t.completed)
    .map((t) => ({ topic: t.topic, unitName: t.unitName, priorityScore: t.priority === 'High' ? 0.8 : 0.5 }));

  const allPending = [
    ...pendingTopics,
    ...(plan.unscheduledTopics || []).map((u) => ({ topic: u.topic, unitName: '', priorityScore: 0.4 })),
  ];

  if (allPending.length === 0) return plan;

  return generateStudyPlan({
    subject: plan.subject,
    examDate: plan.examDate,
    dailyHours: dailyHours || plan.dailyHours,
    sessionMinutes: plan.sessionMinutes,
    completedTopics,
    topics: allPending,
    userId,
  });
}

export async function listStudyPlans(userId) {
  return db.getStudyPlans(userId);
}
