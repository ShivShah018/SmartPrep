import crypto from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../config.js';
import { db } from '../config/database.js';
import { retrieveRelevantChunks } from './retrieval.service.js';
import { mapSources } from './rag.service.js';
import { generateTextWithFallback } from './gemini.client.js';
import { MATH_FORMATTING_GUIDELINES } from './prompt.constants.js';
import { AppError } from '../utils/errors.js';

export const NOTE_MODES = {
  topic: 'Topic-wise Notes',
  chapter: 'Chapter-wise Summary',
  unit: 'Unit-wise Summary',
  definitions: 'Important Definitions',
  concepts: 'Key Concepts',
  formulas: 'Formula Sheet',
  quick_revision: 'Quick Revision Notes',
  exam_oriented: 'Examination-Oriented Notes',
};

function computeSourceHash({ subject, unitName, topic, mode, chunkIds }) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ subject, unitName, topic, mode, chunkIds }))
    .digest('hex');
}

function buildNotesPrompt({ subject, unitName, topic, mode, retrieved }) {
  const modeLabel = NOTE_MODES[mode] || 'Study Notes';
  const excerpts = retrieved.length > 0
    ? retrieved
        .map(
          (r, i) =>
            `[SOURCE ${i + 1}] Document: "${r.chunk.documentName}", Page: ${r.chunk.pageNumber}\n${r.chunk.chunkText}`
        )
        .join('\n\n---\n\n')
    : 'No uploaded excerpts matched this topic.';

  return `You are SmartPrep AI creating **${modeLabel}** for a university student.
Subject: ${subject || 'General'} | Unit: ${unitName || 'General'} | Topic: ${topic}

RULES:
1. Ground notes strictly in the SOURCE EXCERPTS below and cite evidence inline as [Document name, p. PAGE].
2. Preserve all mathematical equations and symbols using LaTeX ($...$ or $$...$$).
3. Format cleanly in Markdown tailored to "${modeLabel}" (clear headings, bullet points, definitions, formulas, and exam tips where appropriate).
4. If the excerpts do not cover a sub-area, state what is missing rather than inventing facts.

${MATH_FORMATTING_GUIDELINES}

SOURCE EXCERPTS:
---
${excerpts}
---

GENERATED ${modeLabel.toUpperCase()}:`;
}

function buildOfflineNotes({ topic, mode, retrieved }) {
  const modeLabel = NOTE_MODES[mode] || 'Study Notes';
  if (retrieved.length === 0) {
    return `# ${topic} — ${modeLabel}\n\nNo matching excerpts were found in your uploaded materials.`;
  }
  const bullets = retrieved
    .map((r) => `- **${r.chunk.documentName} (p. ${r.chunk.pageNumber}):** ${r.chunk.chunkText.replace(/\s+/g, ' ').trim()}`)
    .join('\n');
  return `# ${topic} — ${modeLabel}\n\n${bullets}\n\n_Generated from retrieved excerpts (Gemini API unconfigured)._`;
}

export async function generateStudyNotes({
  subject = '',
  unitName = '',
  topic,
  mode = 'topic',
  documentIds = null,
  forceRegenerate = false,
  userId,
} = {}) {
  if (!userId) throw new AppError('Authentication required.', 401);
  if (!topic || !String(topic).trim()) throw new AppError('Topic is required.', 400);

  const cleanTopic = String(topic).trim();
  const cleanSubject = String(subject || '').trim();
  const cleanUnit = String(unitName || '').trim();
  const safeMode = NOTE_MODES[mode] ? mode : 'topic';

  const retrieved = await retrieveRelevantChunks({
    query: `${cleanTopic} ${cleanUnit}`.trim(),
    documentIds,
    userId,
    topK: 6,
  });

  const sourceHash = computeSourceHash({
    subject: cleanSubject,
    unitName: cleanUnit,
    topic: cleanTopic.toLowerCase(),
    mode: safeMode,
    chunkIds: retrieved.map((r) => r.chunk.id),
  });

  if (!forceRegenerate) {
    const existing = await db.findNoteByHash(sourceHash, userId);
    if (existing) {
      return { ...existing, reused: true };
    }
  }

  const sources = mapSources(retrieved);
  const prompt = buildNotesPrompt({
    subject: cleanSubject,
    unitName: cleanUnit,
    topic: cleanTopic,
    mode: safeMode,
    retrieved,
  });

  const content = config.geminiApiKey
    ? await generateTextWithFallback({ prompt, temperature: 0.2, maxOutputTokens: 3000 })
    : buildOfflineNotes({ topic: cleanTopic, mode: safeMode, retrieved });

  const note = {
    id: uuidv4(),
    subject: cleanSubject,
    unitName: cleanUnit,
    topic: cleanTopic,
    mode: safeMode,
    title: `${cleanTopic} — ${NOTE_MODES[safeMode]}`,
    content,
    sources,
    sourceHash,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  await db.saveGeneratedNote(note, userId);
  return { ...note, reused: false };
}

export async function listGeneratedNotes(userId) {
  return db.getGeneratedNotes(userId);
}

export async function renameNoteById(id, title, userId) {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new AppError('Note title cannot be empty.', 400);
  const updated = await db.renameGeneratedNote(id, cleanTitle, userId);
  if (!updated) throw new AppError('Note not found.', 404, 'NOTE_NOT_FOUND');
}

export async function deleteNoteById(id, userId) {
  const deleted = await db.deleteGeneratedNote(id, userId);
  if (!deleted) throw new AppError('Note not found.', 404, 'NOTE_NOT_FOUND');
}
