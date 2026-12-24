import crypto from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { config } from '../config.js';
import { db } from '../config/database.js';
import { retrieveRelevantChunks } from './retrieval.service.js';
import { mapSources } from './rag.service.js';
import { generateTextWithFallback } from './gemini.client.js';
import { JSON_MATH_FORMATTING_NOTE } from './prompt.constants.js';
import { AppError } from '../utils/errors.js';

export const generatedQuestionSchema = z.object({
  id: z.string().min(1),
  questionText: z.string().trim().min(8).max(1200),
  questionType: z.enum(['mcq', 'true_false', 'short_answer', 'long_answer', 'numerical']),
  options: z.array(z.string().trim().min(1)).default([]),
  correctAnswer: z.string().trim().min(1).max(1500),
  explanation: z.string().trim().min(1).max(2000),
  topic: z.string().trim().min(1).max(200),
  unitName: z.string().trim().max(200).default(''),
  difficulty: z.enum(['easy', 'medium', 'hard']),
  marks: z.number().finite().positive().max(20),
  sourceReferences: z
    .array(z.object({ documentName: z.string(), pageNumber: z.number().int().min(1) }))
    .default([]),
});

function normalizeQuestionText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSet(text) {
  return new Set(normalizeQuestionText(text).split(' ').filter((t) => t.length > 2));
}

function jaccardSim(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return inter / (a.size + b.size - inter);
}

export function validateAndDeduplicateQuestions(rawQuestions, defaults = {}) {
  const seenHashes = new Set();
  const seenTokens = [];
  const valid = [];

  for (const raw of rawQuestions) {
    const qType = ['mcq', 'true_false', 'short_answer', 'long_answer', 'numerical'].includes(raw?.questionType)
      ? raw.questionType
      : defaults.questionType === 'mixed'
        ? 'mcq'
        : defaults.questionType || 'mcq';

    let options = Array.isArray(raw?.options)
      ? [...new Set(raw.options.map((o) => String(o || '').trim()).filter(Boolean))]
      : [];
    if (qType === 'true_false') {
      options = ['True', 'False'];
    }
    if (qType === 'mcq' && options.length < 2) continue;

    let correctAnswer = String(raw?.correctAnswer || '').trim();
    if (qType === 'mcq' && options.length >= 2 && !options.includes(correctAnswer)) {
      correctAnswer = options[0];
    }
    if (qType === 'true_false') {
      correctAnswer = /^true$/i.test(correctAnswer) ? 'True' : 'False';
    }
    if (!correctAnswer) continue;

    const marks = Number(raw?.marks);
    const safeMarks = Number.isFinite(marks) && marks > 0 && marks <= 20
      ? marks
      : qType === 'long_answer'
        ? 5
        : qType === 'short_answer' || qType === 'numerical'
          ? 2
          : 1;

    const candidate = {
      id: raw?.id || uuidv4(),
      questionText: String(raw?.questionText || '').trim(),
      questionType: qType,
      options,
      correctAnswer,
      explanation: String(raw?.explanation || 'Grounded in uploaded study material.').trim(),
      topic: String(raw?.topic || defaults.topic || 'General').trim(),
      unitName: String(raw?.unitName || defaults.unitName || '').trim(),
      difficulty: ['easy', 'medium', 'hard'].includes(raw?.difficulty)
        ? raw.difficulty
        : defaults.difficulty === 'mixed'
          ? 'medium'
          : defaults.difficulty || 'medium',
      marks: safeMarks,
      sourceReferences: Array.isArray(raw?.sourceReferences)
        ? raw.sourceReferences
        : defaults.sourceReferences || [],
    };

    const parsed = generatedQuestionSchema.safeParse(candidate);
    if (!parsed.success) continue;

    const norm = normalizeQuestionText(parsed.data.questionText);
    const hash = crypto.createHash('sha256').update(norm).digest('hex');
    if (seenHashes.has(hash)) continue;

    const tokens = tokenSet(norm);
    if (seenTokens.some((prev) => jaccardSim(prev, tokens) >= 0.85)) continue;

    seenHashes.add(hash);
    seenTokens.push(tokens);
    valid.push(parsed.data);
  }

  return valid;
}

function buildOfflineQuestions({ topic, unitName, difficulty, questionType, count, sources }) {
  const types = questionType === 'mixed' ? ['mcq', 'true_false', 'short_answer'] : [questionType];
  const diffs = difficulty === 'mixed' ? ['easy', 'medium', 'hard'] : [difficulty];
  const refs = sources.slice(0, 2).map((s) => ({ documentName: s.documentName, pageNumber: s.pageNumber }));
  const templates = [
    `Which core definition accurately characterizes ${topic} in your syllabus?`,
    `How is ${topic} applied to solve typical examination problems?`,
    `What complexity or structural invariant governs ${topic}?`,
    `Which primary advantage distinguishes ${topic} from alternatives?`,
    `What key condition must hold when implementing ${topic}?`,
  ];

  const list = [];
  for (let i = 0; i < count; i += 1) {
    const qType = types[i % types.length];
    const diff = diffs[i % diffs.length];
    const src = sources[i % Math.max(1, sources.length)];
    const excerpt = src?.excerpt || `${topic} core concept #${i + 1} from uploaded material.`;

    if (qType === 'mcq') {
      list.push({
        id: uuidv4(),
        questionText: `${templates[i % templates.length]} (Item ${i + 1})`,
        questionType: 'mcq',
        options: [
          excerpt.slice(0, 90),
          `Alternative claim A for ${topic} (${i + 1})`,
          `Alternative claim B for ${topic} (${i + 1})`,
          `None of the listed options`,
        ],
        correctAnswer: excerpt.slice(0, 90),
        explanation: `Supported by uploaded material: ${excerpt}`,
        topic,
        unitName,
        difficulty: diff,
        marks: 1,
        sourceReferences: refs,
      });
    } else if (qType === 'true_false') {
      list.push({
        id: uuidv4(),
        questionText: `Evaluate whether ${topic} satisfies: "${excerpt.slice(0, 80)}" (Check ${i + 1}).`,
        questionType: 'true_false',
        options: ['True', 'False'],
        correctAnswer: 'True',
        explanation: `Confirmed in source excerpt: ${excerpt}`,
        topic,
        unitName,
        difficulty: diff,
        marks: 1,
        sourceReferences: refs,
      });
    } else {
      list.push({
        id: uuidv4(),
        questionText: `Summarize and illustrate ${topic} aspect #${i + 1} with an example.`,
        questionType: qType,
        options: [],
        correctAnswer: excerpt,
        explanation: `Reference points from uploaded material: ${excerpt}`,
        topic,
        unitName,
        difficulty: diff,
        marks: qType === 'long_answer' ? 5 : 2,
        sourceReferences: refs,
      });
    }
  }
  return validateAndDeduplicateQuestions(list, { topic, unitName, difficulty, questionType, sourceReferences: refs });
}

function parseJsonArray(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    const parsed = JSON.parse(cleaned);
    return Array.isArray(parsed) ? parsed : parsed?.questions || [];
  } catch {
    const start = cleaned.indexOf('[');
    const end = cleaned.lastIndexOf(']');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    return [];
  }
}

export async function generateQuestionSet({
  subject = '',
  unitName = '',
  topic,
  difficulty = 'mixed',
  questionType = 'mixed',
  count = 5,
  sourceType = 'syllabus',
  documentIds = null,
  userId,
} = {}) {
  if (!userId) throw new AppError('Authentication required.', 401);
  if (!topic || !String(topic).trim()) throw new AppError('Topic is required.', 400);

  const safeCount = Math.min(20, Math.max(1, Number(count) || 5));
  const cleanTopic = String(topic).trim();
  const cleanSubject = String(subject || '').trim();
  const cleanUnit = String(unitName || '').trim();

  const retrieved = await retrieveRelevantChunks({
    query: `${cleanTopic} ${cleanUnit}`.trim(),
    documentIds,
    userId,
    topK: 6,
  });
  const sources = mapSources(retrieved);
  const refs = sources.slice(0, 2).map((s) => ({ documentName: s.documentName, pageNumber: s.pageNumber }));

  let questions = [];
  if (config.geminiApiKey) {
    const excerpts = retrieved.length > 0
      ? retrieved.map((r, i) => `[SOURCE ${i + 1}] ${r.chunk.documentName} (p. ${r.chunk.pageNumber}): ${r.chunk.chunkText}`).join('\n\n')
      : `Topic: ${cleanTopic}`;

    const prompt = `Generate ${safeCount} distinct academic practice questions for Subject: "${cleanSubject || 'General'}", Unit: "${cleanUnit || 'General'}", Topic: "${cleanTopic}".
Difficulty: ${difficulty} | Question Type: ${questionType} | Informed by: ${sourceType}.
Return a JSON array of objects with fields: questionText, questionType ("mcq"|"true_false"|"short_answer"|"long_answer"|"numerical"), options (array of 4 strings for mcq, ["True","False"] for true_false, [] otherwise), correctAnswer, explanation, topic, unitName, difficulty ("easy"|"medium"|"hard"), marks (number).
${JSON_MATH_FORMATTING_NOTE}
Ground questions in these excerpts:\n${excerpts}`;

    try {
      const text = await generateTextWithFallback({
        prompt,
        temperature: 0.3,
        maxOutputTokens: 3200,
        responseMimeType: 'application/json',
      });
      const raw = parseJsonArray(text);
      questions = validateAndDeduplicateQuestions(raw, {
        topic: cleanTopic,
        unitName: cleanUnit,
        difficulty,
        questionType,
        sourceReferences: refs,
      }).slice(0, safeCount);
    } catch {
      questions = [];
    }
  }

  if (questions.length === 0) {
    questions = buildOfflineQuestions({
      topic: cleanTopic,
      unitName: cleanUnit,
      difficulty,
      questionType,
      count: safeCount,
      sources,
    });
  }

  const questionSet = {
    id: uuidv4(),
    subject: cleanSubject,
    unitName: cleanUnit,
    topic: cleanTopic,
    difficulty,
    questionType,
    sourceType,
    disclaimer: 'Practice questions informed by your uploaded materials; not guaranteed future exam questions.',
    questions,
    createdAt: new Date().toISOString(),
  };

  await db.saveQuestionSet(questionSet, userId);
  return questionSet;
}

export async function listQuestionSets(userId) {
  return db.getQuestionSets(userId);
}
