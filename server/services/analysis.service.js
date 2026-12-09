import { v4 as uuidv4 } from 'uuid';
import { extractTextWithPages } from './extraction.service.js';
import { normalizeText } from './normalize.service.js';
import { splitQuestions } from './questionSplitter.service.js';
import { analyzeCourseData } from './analysis.engine.js';
import { validateAnalysis } from '../schemas/analysis.schema.js';
import { db } from '../config/database.js';
import { AppError } from '../utils/errors.js';

/**
 * Orchestrates: multipart validation -> per-file extraction with page metadata
 * -> deterministic analysis -> schema validation -> user-scoped persistence.
 *
 * No Gemini call is needed to produce counts. Every frequency, coverage and
 * priority value is computed from the uploaded text by analysis.engine.js.
 */

function extractYearFromPaper(filename, text) {
  const matchName = filename.match(/\b(20\d{2}|19\d{2})\b/);
  if (matchName) return matchName[1];
  const matchText = String(text || '').slice(0, 600).match(/\b(20\d{2}|19\d{2})\b/);
  if (matchText) return matchText[1];
  return null;
}

async function readDocument(file) {
  const pages = await extractTextWithPages(file);
  const normalizedPages = pages
    .map((page) => ({
      pageNumber: page.pageNumber || 1,
      text: normalizeText(page.text || ''),
      extractionMethod: page.extractionMethod || 'text',
    }))
    .filter((page) => page.text.length > 0);

  if (normalizedPages.length === 0) {
    throw new Error('Extracted text was empty after normalization.');
  }

  return {
    name: file.originalname,
    pages: normalizedPages,
    text: normalizedPages.map((page) => page.text).join('\n\n'),
  };
}

export async function runAnalysis(fileInput, meta = {}) {
  if (!meta.userId) {
    throw new AppError('Analysis requires an authenticated user.', 401);
  }

  let pyqFiles = [];
  let syllabusFiles = [];
  let notesFiles = [];

  if (Array.isArray(fileInput)) {
    pyqFiles = fileInput;
  } else if (fileInput && typeof fileInput === 'object') {
    pyqFiles = fileInput.pyqFiles || fileInput.files || [];
    syllabusFiles = fileInput.syllabusFiles || [];
    notesFiles = fileInput.notesFiles || [];
  }

  if (pyqFiles.length === 0 && syllabusFiles.length === 0 && notesFiles.length === 0) {
    throw new AppError(
      'No academic documents were uploaded. Add at least one syllabus, past paper or notes file.',
      400,
      'NO_ANALYSIS_FILES'
    );
  }

  const documentErrors = [];

  const papers = [];
  for (const file of pyqFiles) {
    const entry = {
      id: `paper-${papers.length + 1}`,
      name: file.originalname,
      status: 'ok',
      error: null,
      text: '',
      year: null,
      questions: [],
    };

    try {
      const doc = await readDocument(file);
      const questions = splitQuestions(doc.text);
      if (questions.length === 0) throw new Error('No questions could be detected.');

      entry.text = doc.text;
      entry.year = extractYearFromPaper(file.originalname, doc.text);
      entry.questions = questions;
      entry.pages = doc.pages;
    } catch (err) {
      entry.status = 'failed';
      entry.error = err instanceof AppError ? err.message : `Could not process this paper: ${err.message}`;
      documentErrors.push({ name: file.originalname, category: 'pyq', error: entry.error });
    }

    papers.push(entry);
  }

  const syllabusDocs = [];
  for (const file of syllabusFiles) {
    try {
      const doc = await readDocument(file);
      syllabusDocs.push(doc);
    } catch (err) {
      const error = err instanceof AppError ? err.message : `Could not process this syllabus: ${err.message}`;
      documentErrors.push({ name: file.originalname, category: 'syllabus', error });
    }
  }

  const notesDocs = [];
  for (const file of notesFiles) {
    try {
      const doc = await readDocument(file);
      notesDocs.push(doc);
    } catch (err) {
      const error = err instanceof AppError ? err.message : `Could not process these notes: ${err.message}`;
      documentErrors.push({ name: file.originalname, category: 'notes', error });
    }
  }

  const analyzedPapers = papers.filter((paper) => paper.status === 'ok');

  if (analyzedPapers.length === 0 && syllabusDocs.length === 0 && notesDocs.length === 0) {
    throw new AppError(
      'None of the uploaded documents could be read. Check that files contain selectable text (not scans).',
      422,
      'EXTRACTION_FAILED'
    );
  }

  const result = analyzeCourseData({
    papers,
    syllabusDocs,
    notesDocs,
    meta,
  });

  result.id = `analysis-${uuidv4()}`;
  result.createdAt = new Date().toISOString();
  result.subjectName = meta.subjectName || '';
  result.courseName = meta.courseName || '';
  result.documentErrors = documentErrors;

  const validated = validateAnalysis(result);

  try {
    await db.saveAnalysisResult(validated, meta.userId);
  } catch (dbErr) {
    console.warn('Failed to save analysis result to database:', dbErr.message);
  }

  return validated;
}

export async function listAnalyses(userId) {
  if (!userId) throw new AppError('Analysis history requires an authenticated user.', 401);
  return db.getAnalysisResults(userId);
}

export async function getAnalysis(id, userId) {
  if (!userId) throw new AppError('Analysis history requires an authenticated user.', 401);
  const result = await db.getAnalysisResult(id, userId);
  if (!result) throw new AppError('Analysis result not found.', 404, 'ANALYSIS_NOT_FOUND');
  return result;
}
