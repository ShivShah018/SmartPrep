import { z } from 'zod';
import { generateQuestionSet, listQuestionSets } from '../services/questions.service.js';
import {
  startQuizOrMockAttempt,
  saveAttemptProgress,
  submitQuizAttempt,
  listQuizAttempts,
  getQuizAttemptById,
} from '../services/quiz.service.js';
import {
  generateStudyPlan,
  updateStudyTaskStatus,
  rescheduleRemainingPlan,
  listStudyPlans,
} from '../services/planner.service.js';
import { computeStudentAnalytics } from '../services/analytics.service.js';

export const generateQuestionsSchema = z.object({
  subject: z.string().trim().max(160).optional().default(''),
  unitName: z.string().trim().max(200).optional().default(''),
  topic: z.string().trim().min(1).max(200),
  difficulty: z.enum(['easy', 'medium', 'hard', 'mixed']).default('mixed'),
  questionType: z
    .enum(['mcq', 'true_false', 'short_answer', 'long_answer', 'numerical', 'mixed'])
    .default('mixed'),
  count: z.number().int().min(1).max(20).default(5),
  sourceType: z.enum(['syllabus', 'pyq']).default('syllabus'),
  documentIds: z.array(z.string().uuid()).max(50).optional().nullable(),
});

export const startAttemptSchema = z.object({
  mode: z.enum(['quiz', 'mock']).default('quiz'),
  questionSetId: z.string().uuid().optional().nullable(),
  subject: z.string().trim().max(160).optional().default(''),
  unitName: z.string().trim().max(200).optional().default(''),
  topic: z.string().trim().max(200).optional().default(''),
  title: z.string().trim().max(255).optional().default(''),
  difficulty: z.enum(['easy', 'medium', 'hard', 'mixed']).optional().default('mixed'),
  questionType: z
    .enum(['mcq', 'true_false', 'short_answer', 'long_answer', 'numerical', 'mixed'])
    .optional()
    .default('mixed'),
  count: z.number().int().min(1).max(20).optional().default(5),
  durationMinutes: z.number().int().min(1).max(240).optional().default(30),
  incorrectOnlyFromAttemptId: z.string().uuid().optional().nullable(),
});

export const saveProgressSchema = z.object({
  answers: z.record(z.string(), z.string()).optional(),
  markedForReview: z.array(z.string()).optional(),
});

export const submitAttemptSchema = z.object({
  answers: z.record(z.string(), z.string()).optional().default({}),
});

export const createPlanSchema = z.object({
  subject: z.string().trim().max(160).optional().default(''),
  examDate: z.string().min(8).max(32),
  dailyHours: z.number().min(0.5).max(14).default(3),
  sessionMinutes: z.number().int().min(20).max(120).default(45),
  completedTopics: z.array(z.string()).optional().default([]),
  unavailableDays: z.array(z.string()).optional().default([]),
  topics: z.array(z.union([z.string(), z.object({ topic: z.string(), unitName: z.string().optional(), priorityScore: z.number().optional(), notesCovered: z.boolean().optional() })])).optional().default([]),
});

export const updateTaskSchema = z.object({
  completed: z.boolean(),
});

export const reschedulePlanSchema = z.object({
  dailyHours: z.number().min(0.5).max(14).optional(),
});

export async function generateQuestions(req, res, next) {
  try {
    const questionSet = await generateQuestionSet({ ...req.body, userId: req.user.id });
    res.status(201).json({ success: true, data: { questionSet } });
  } catch (err) {
    next(err);
  }
}

export async function getQuestionSets(req, res, next) {
  try {
    const questionSets = await listQuestionSets(req.user.id);
    res.json({ success: true, data: { questionSets } });
  } catch (err) {
    next(err);
  }
}

export async function createAttempt(req, res, next) {
  try {
    const attempt = await startQuizOrMockAttempt({ ...req.body, userId: req.user.id });
    res.status(201).json({ success: true, data: { attempt } });
  } catch (err) {
    next(err);
  }
}

export async function getAttempts(req, res, next) {
  try {
    const attempts = await listQuizAttempts(req.user.id);
    res.json({ success: true, data: { attempts } });
  } catch (err) {
    next(err);
  }
}

export async function getAttempt(req, res, next) {
  try {
    const attempt = await getQuizAttemptById(req.params.id, req.user.id);
    res.json({ success: true, data: { attempt } });
  } catch (err) {
    next(err);
  }
}

export async function patchAttemptProgress(req, res, next) {
  try {
    const attempt = await saveAttemptProgress({
      attemptId: req.params.id,
      answers: req.body.answers,
      markedForReview: req.body.markedForReview,
      userId: req.user.id,
    });
    res.json({ success: true, data: { attempt } });
  } catch (err) {
    next(err);
  }
}

export async function postAttemptSubmit(req, res, next) {
  try {
    const attempt = await submitQuizAttempt({
      attemptId: req.params.id,
      answers: req.body.answers,
      userId: req.user.id,
    });
    res.json({ success: true, data: { attempt } });
  } catch (err) {
    next(err);
  }
}

export async function createPlan(req, res, next) {
  try {
    const plan = await generateStudyPlan({ ...req.body, userId: req.user.id });
    res.status(201).json({ success: true, data: { plan } });
  } catch (err) {
    next(err);
  }
}

export async function getPlans(req, res, next) {
  try {
    const plans = await listStudyPlans(req.user.id);
    res.json({ success: true, data: { plans } });
  } catch (err) {
    next(err);
  }
}

export async function patchPlanTask(req, res, next) {
  try {
    const plan = await updateStudyTaskStatus({
      planId: req.params.id,
      taskId: req.params.taskId,
      completed: req.body.completed,
      userId: req.user.id,
    });
    res.json({ success: true, data: { plan } });
  } catch (err) {
    next(err);
  }
}

export async function postReschedulePlan(req, res, next) {
  try {
    const plan = await rescheduleRemainingPlan({
      planId: req.params.id,
      dailyHours: req.body.dailyHours,
      userId: req.user.id,
    });
    res.json({ success: true, data: { plan } });
  } catch (err) {
    next(err);
  }
}

export async function getAnalytics(req, res, next) {
  try {
    const analytics = await computeStudentAnalytics(req.user.id);
    res.json({ success: true, data: { analytics } });
  } catch (err) {
    next(err);
  }
}
