import { z } from 'zod';
import {
  runTeachSession,
  listLearningSessions,
  getLearningSessionById,
  removeLearningSession,
} from '../services/teach.service.js';
import {
  generateStudyNotes,
  listGeneratedNotes,
  renameNoteById,
  deleteNoteById,
} from '../services/notes.service.js';
import {
  generateFlashcardDeck,
  reviewFlashcard,
  listFlashcardDecks,
  removeFlashcardDeck,
} from '../services/flashcards.service.js';

export const teachRequestSchema = z.object({
  sessionId: z.string().uuid().optional().nullable(),
  subject: z.string().trim().max(160).optional().default(''),
  unitName: z.string().trim().max(200).optional().default(''),
  topic: z.string().trim().min(1).max(200),
  level: z.enum(['beginner', 'intermediate', 'advanced']).default('intermediate'),
  followUp: z.string().trim().max(2000).optional().default(''),
  documentIds: z.array(z.string().uuid()).max(50).optional().nullable(),
});

export const notesRequestSchema = z.object({
  subject: z.string().trim().max(160).optional().default(''),
  unitName: z.string().trim().max(200).optional().default(''),
  topic: z.string().trim().min(1).max(200),
  mode: z
    .enum(['topic', 'chapter', 'unit', 'definitions', 'concepts', 'formulas', 'quick_revision', 'exam_oriented'])
    .default('topic'),
  documentIds: z.array(z.string().uuid()).max(50).optional().nullable(),
  forceRegenerate: z.boolean().optional().default(false),
});

export const renameNoteSchema = z.object({
  title: z.string().trim().min(1).max(255),
});

export const flashcardDeckSchema = z.object({
  subject: z.string().trim().max(160).optional().default(''),
  unitName: z.string().trim().max(200).optional().default(''),
  topic: z.string().trim().min(1).max(200),
  count: z.number().int().min(1).max(15).optional().default(6),
  documentIds: z.array(z.string().uuid()).max(50).optional().nullable(),
});

export const flashcardReviewSchema = z.object({
  cardId: z.string().min(1),
  rating: z.enum(['easy', 'medium', 'hard']),
});

export async function teachTopic(req, res, next) {
  try {
    const session = await runTeachSession({ ...req.body, userId: req.user.id });
    res.json({ success: true, data: { session } });
  } catch (err) {
    next(err);
  }
}

export async function getTeachSessions(req, res, next) {
  try {
    const sessions = await listLearningSessions(req.user.id);
    res.json({ success: true, data: { sessions } });
  } catch (err) {
    next(err);
  }
}

export async function getTeachSession(req, res, next) {
  try {
    const session = await getLearningSessionById(req.params.id, req.user.id);
    res.json({ success: true, data: { session } });
  } catch (err) {
    next(err);
  }
}

export async function deleteTeachSession(req, res, next) {
  try {
    await removeLearningSession(req.params.id, req.user.id);
    res.json({ success: true, message: 'Learning session deleted.' });
  } catch (err) {
    next(err);
  }
}

export async function createNotes(req, res, next) {
  try {
    const note = await generateStudyNotes({ ...req.body, userId: req.user.id });
    res.status(note.reused ? 200 : 201).json({ success: true, data: { note } });
  } catch (err) {
    next(err);
  }
}

export async function getNotes(req, res, next) {
  try {
    const notes = await listGeneratedNotes(req.user.id);
    res.json({ success: true, data: { notes } });
  } catch (err) {
    next(err);
  }
}

export async function renameNote(req, res, next) {
  try {
    await renameNoteById(req.params.id, req.body.title, req.user.id);
    res.json({ success: true, message: 'Note renamed.' });
  } catch (err) {
    next(err);
  }
}

export async function deleteNote(req, res, next) {
  try {
    await deleteNoteById(req.params.id, req.user.id);
    res.json({ success: true, message: 'Note deleted.' });
  } catch (err) {
    next(err);
  }
}

export async function createFlashcards(req, res, next) {
  try {
    const deck = await generateFlashcardDeck({ ...req.body, userId: req.user.id });
    res.status(201).json({ success: true, data: { deck } });
  } catch (err) {
    next(err);
  }
}

export async function getFlashcards(req, res, next) {
  try {
    const decks = await listFlashcardDecks(req.user.id);
    res.json({ success: true, data: { decks } });
  } catch (err) {
    next(err);
  }
}

export async function postFlashcardReview(req, res, next) {
  try {
    const deck = await reviewFlashcard({
      deckId: req.params.id,
      cardId: req.body.cardId,
      rating: req.body.rating,
      userId: req.user.id,
    });
    res.json({ success: true, data: { deck } });
  } catch (err) {
    next(err);
  }
}

export async function deleteFlashcards(req, res, next) {
  try {
    await removeFlashcardDeck(req.params.id, req.user.id);
    res.json({ success: true, message: 'Flashcard deck deleted.' });
  } catch (err) {
    next(err);
  }
}
