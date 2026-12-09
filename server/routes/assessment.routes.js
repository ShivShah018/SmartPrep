import { Router } from 'express';
import {
  generateQuestions,
  getQuestionSets,
  createAttempt,
  getAttempts,
  getAttempt,
  patchAttemptProgress,
  postAttemptSubmit,
  createPlan,
  getPlans,
  patchPlanTask,
  postReschedulePlan,
  getAnalytics,
  generateQuestionsSchema,
  startAttemptSchema,
  saveProgressSchema,
  submitAttemptSchema,
  createPlanSchema,
  updateTaskSchema,
  reschedulePlanSchema,
} from '../controllers/assessment.controller.js';
import { validateBody } from '../middleware/validate.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = Router();
const genLimiter = rateLimit({
  windowMs: 60_000,
  max: 25,
  keyPrefix: 'assessment-gen',
  message: 'Too many question generation requests. Please wait a moment.',
});

router.post('/questions/generate', genLimiter, validateBody(generateQuestionsSchema), generateQuestions);
router.get('/questions', getQuestionSets);

router.post('/attempts', genLimiter, validateBody(startAttemptSchema), createAttempt);
router.get('/attempts', getAttempts);
router.get('/attempts/:id', getAttempt);
router.patch('/attempts/:id/progress', validateBody(saveProgressSchema), patchAttemptProgress);
router.post('/attempts/:id/submit', validateBody(submitAttemptSchema), postAttemptSubmit);

router.post('/plans', validateBody(createPlanSchema), createPlan);
router.get('/plans', getPlans);
router.patch('/plans/:id/tasks/:taskId', validateBody(updateTaskSchema), patchPlanTask);
router.post('/plans/:id/reschedule', validateBody(reschedulePlanSchema), postReschedulePlan);

router.get('/analytics', getAnalytics);

export default router;
