import { v4 as uuidv4 } from 'uuid';
import { config } from '../config.js';
import { db } from '../config/database.js';
import { retrieveRelevantChunks } from './retrieval.service.js';
import { mapSources } from './rag.service.js';
import { generateTextWithFallback } from './gemini.client.js';
import { JSON_MATH_FORMATTING_NOTE } from './prompt.constants.js';
import { AppError } from '../utils/errors.js';

/**
 * Deterministic SM-2-inspired spaced-repetition scheduler.
 * Updates intervalDays and easeFactor based on student rating ('easy'|'medium'|'hard').
 */
export function scheduleCardReview(card, rating, now = new Date()) {
  const reviewCount = Number(card.reviewCount || 0);
  let easeFactor = Number(card.easeFactor || 2.5);
  let intervalDays = Number(card.intervalDays || 1);

  if (rating === 'hard') {
    intervalDays = 1;
    easeFactor = Math.max(1.3, Math.round((easeFactor - 0.2) * 100) / 100);
  } else if (rating === 'medium') {
    intervalDays = reviewCount === 0 ? 1 : Math.max(2, Math.round(intervalDays * 1.5));
  } else if (rating === 'easy') {
    easeFactor = Math.min(2.8, Math.round((easeFactor + 0.1) * 100) / 100);
    intervalDays = reviewCount === 0 ? 3 : Math.max(3, Math.round(intervalDays * easeFactor));
  } else {
    throw new AppError('Rating must be easy, medium, or hard.', 400);
  }

  const nextReviewAt = new Date(now.getTime() + intervalDays * 24 * 60 * 60 * 1000).toISOString();
  const history = Array.isArray(card.history) ? card.history.slice(-19) : [];
  history.push({ rating, reviewedAt: now.toISOString(), intervalDays });

  return {
    ...card,
    difficulty: rating,
    intervalDays,
    easeFactor,
    reviewCount: reviewCount + 1,
    lastReviewedAt: now.toISOString(),
    nextReviewAt,
    history,
  };
}

function buildOfflineCards(topic, count, sources) {
  const types = ['definition', 'concept', 'formula', 'qa', 'pyq_inspired'];
  const cards = [];
  for (let i = 0; i < count; i += 1) {
    const src = sources[i % Math.max(1, sources.length)];
    const excerpt = src?.excerpt || `Core principle of ${topic}.`;
    cards.push({
      id: uuidv4(),
      type: types[i % types.length],
      front: `${topic} (${types[i % types.length].replace('_', ' ')}) — Key Point #${i + 1}`,
      back: excerpt,
      formula: '',
      sourceReference: src ? `${src.documentName} (p. ${src.pageNumber})` : '',
      difficulty: 'medium',
      intervalDays: 1,
      easeFactor: 2.5,
      reviewCount: 0,
      lastReviewedAt: null,
      nextReviewAt: new Date().toISOString(),
      history: [],
    });
  }
  return cards;
}

export async function generateFlashcardDeck({
  subject = '',
  unitName = '',
  topic,
  count = 6,
  documentIds = null,
  userId,
} = {}) {
  if (!userId) throw new AppError('Authentication required.', 401);
  if (!topic || !String(topic).trim()) throw new AppError('Topic is required.', 400);

  const safeCount = Math.min(15, Math.max(1, Number(count) || 6));
  const cleanTopic = String(topic).trim();
  const retrieved = await retrieveRelevantChunks({
    query: `${cleanTopic} ${unitName}`.trim(),
    documentIds,
    userId,
    topK: 5,
  });
  const sources = mapSources(retrieved);

  let cards = [];
  if (config.geminiApiKey) {
    const excerpts = retrieved.length > 0
      ? retrieved.map((r) => `${r.chunk.documentName} (p. ${r.chunk.pageNumber}): ${r.chunk.chunkText}`).join('\n\n')
      : cleanTopic;
    const prompt = `Create ${safeCount} academic flashcards for topic "${cleanTopic}".
Return a JSON array of objects with fields: type ("definition"|"concept"|"formula"|"qa"|"pyq_inspired"), front, back, formula (optional LaTeX string), sourceReference.
${JSON_MATH_FORMATTING_NOTE}
Excerpts:\n${excerpts}`;

    try {
      const text = await generateTextWithFallback({
        prompt,
        temperature: 0.25,
        maxOutputTokens: 2400,
        responseMimeType: 'application/json',
      });
      const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
      const parsed = JSON.parse(cleaned);
      const arr = Array.isArray(parsed) ? parsed : parsed?.cards || [];
      const nowIso = new Date().toISOString();
      cards = arr
        .filter((c) => c?.front && c?.back)
        .slice(0, safeCount)
        .map((c) => ({
          id: uuidv4(),
          type: ['definition', 'concept', 'formula', 'qa', 'pyq_inspired'].includes(c.type) ? c.type : 'concept',
          front: String(c.front).trim(),
          back: String(c.back).trim(),
          formula: String(c.formula || '').trim(),
          sourceReference: String(c.sourceReference || '').trim(),
          difficulty: 'medium',
          intervalDays: 1,
          easeFactor: 2.5,
          reviewCount: 0,
          lastReviewedAt: null,
          nextReviewAt: nowIso,
          history: [],
        }));
    } catch {
      cards = [];
    }
  }

  if (cards.length === 0) {
    cards = buildOfflineCards(cleanTopic, safeCount, sources);
  }

  const deck = {
    id: uuidv4(),
    subject: String(subject || '').trim(),
    unitName: String(unitName || '').trim(),
    topic: cleanTopic,
    title: `${cleanTopic} Flashcards`,
    cards,
    createdAt: new Date().toISOString(),
  };

  await db.saveFlashcardDeck(deck, userId);
  return deck;
}

export async function reviewFlashcard({ deckId, cardId, rating, userId }) {
  const deck = await db.getFlashcardDeck(deckId, userId);
  if (!deck) throw new AppError('Flashcard deck not found.', 404);

  let found = false;
  const updatedCards = (deck.cards || []).map((c) => {
    if (c.id !== cardId) return c;
    found = true;
    return scheduleCardReview(c, rating);
  });
  if (!found) throw new AppError('Flashcard not found in deck.', 404);

  const updated = { ...deck, cards: updatedCards };
  await db.saveFlashcardDeck(updated, userId);
  return updated;
}

export async function listFlashcardDecks(userId) {
  return db.getFlashcardDecks(userId);
}

export async function removeFlashcardDeck(id, userId) {
  const deleted = await db.deleteFlashcardDeck(id, userId);
  if (!deleted) throw new AppError('Flashcard deck not found.', 404);
}
