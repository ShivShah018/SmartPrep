import { Router } from 'express';
import {
  analyzePapers,
  getAnalysisById,
  listAnalysisHistory,
} from '../controllers/analysis.controller.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = Router();

const analysisLimiter = rateLimit({
  windowMs: 60_000,
  max: 10,
  keyPrefix: 'analysis',
  message: 'Too many analysis requests. Please wait a minute before trying again.',
});

router.post('/analysis', analysisLimiter, analyzePapers);
router.get('/analysis', listAnalysisHistory);
router.get('/analysis/:id', getAnalysisById);

export default router;
