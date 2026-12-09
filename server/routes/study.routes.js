import { Router } from 'express';
import {
  teachTopic,
  getTeachSessions,
  getTeachSession,
  deleteTeachSession,
  createNotes,
  getNotes,
  renameNote,
  deleteNote,
  createFlashcards,
  getFlashcards,
  postFlashcardReview,
  deleteFlashcards,
  teachRequestSchema,
  notesRequestSchema,
  renameNoteSchema,
  flashcardDeckSchema,
  flashcardReviewSchema,
} from '../controllers/study.controller.js';
import { validateBody } from '../middleware/validate.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = Router();
const aiLimiter = rateLimit({
  windowMs: 60_000,
  max: 30,
  keyPrefix: 'study-ai',
  message: 'Too many study generation requests. Please wait a moment.',
});

router.post('/teach', aiLimiter, validateBody(teachRequestSchema), teachTopic);
router.get('/teach', getTeachSessions);
router.get('/teach/:id', getTeachSession);
router.delete('/teach/:id', deleteTeachSession);

router.post('/notes', aiLimiter, validateBody(notesRequestSchema), createNotes);
router.get('/notes', getNotes);
router.patch('/notes/:id', validateBody(renameNoteSchema), renameNote);
router.delete('/notes/:id', deleteNote);

router.post('/flashcards', aiLimiter, validateBody(flashcardDeckSchema), createFlashcards);
router.get('/flashcards', getFlashcards);
router.post('/flashcards/:id/review', validateBody(flashcardReviewSchema), postFlashcardReview);
router.delete('/flashcards/:id', deleteFlashcards);

export default router;
