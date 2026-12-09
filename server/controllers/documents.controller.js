import { v4 as uuidv4 } from 'uuid';
import { db } from '../config/database.js';
import { extractTextWithPages } from '../services/extraction.service.js';
import { chunkDocumentPages } from '../services/chunker.service.js';
import { generateEmbeddingsWithMeta } from '../services/embedding.service.js';
import { AppError } from '../utils/errors.js';
import { validateUploadedFiles, sanitizeFilename } from '../middleware/upload.js';

const CATEGORIES = new Set(['syllabus', 'notes', 'pyq', 'other']);

function normalizeCategory(value) {
  const category = String(value || '').toLowerCase();
  return CATEGORIES.has(category) ? category : 'other';
}

function mapDocument(d) {
  return {
    id: d.id,
    originalName: d.original_name || d.originalName,
    mimeType: d.mime_type || d.mimeType,
    category: d.category || 'other',
    fileSize: d.file_size ?? d.fileSize,
    totalPages: d.total_pages ?? d.totalPages,
    totalChunks: d.total_chunks ?? d.totalChunks,
    createdAt: d.created_at || d.createdAt,
  };
}

export async function uploadDocuments(req, res, next) {
  try {
    const files = req.files;
    if (!files || files.length === 0) {
      throw new AppError('No files uploaded. Please upload PDF, DOCX, TXT, or MD files.', 400, 'NO_FILES');
    }

    validateUploadedFiles(files);
    const category = normalizeCategory(req.body?.category);
    const processedDocs = [];
    const failures = [];

    for (const file of files) {
      try {
        const pages = await extractTextWithPages(file);
        if (!pages.length) throw new Error('No readable text was found in this file.');

        const docId = uuidv4();
        const documentName = sanitizeFilename(file.originalname);

        const chunks = chunkDocumentPages(pages, {
          documentId: docId,
          documentName,
          chunkSize: 600,
          chunkOverlap: 100,
        });

        const embeddingResults = await generateEmbeddingsWithMeta(
          chunks.map((chunk) => chunk.chunkText)
        );
        const chunksWithEmbeddings = chunks.map((chunk, index) => ({
          ...chunk,
          embedding: embeddingResults[index].embedding,
          embeddingModel: embeddingResults[index].model,
        }));

        await db.saveDocumentWithChunks(
          {
            id: docId,
            originalName: documentName,
            mimeType: file.mimetype,
            category,
            fileSize: file.size,
            totalPages: pages.length,
            totalChunks: chunksWithEmbeddings.length,
          },
          chunksWithEmbeddings,
          req.user.id
        );

        processedDocs.push({
          id: docId,
          originalName: documentName,
          category,
          totalPages: pages.length,
          totalChunks: chunksWithEmbeddings.length,
        });
      } catch (err) {
        const message = err instanceof AppError ? err.message : `Could not process this file: ${err.message}`;
        failures.push({ originalName: file.originalname, error: message });
      }
    }

    if (processedDocs.length === 0) {
      throw new AppError(
        failures[0]?.error || 'None of the uploaded files could be processed.',
        422,
        'EXTRACTION_FAILED'
      );
    }

    res.status(201).json({
      success: true,
      message: `Successfully processed ${processedDocs.length} of ${files.length} document(s).`,
      data: { documents: processedDocs, failures },
    });
  } catch (err) {
    next(err);
  }
}

export async function listDocuments(req, res, next) {
  try {
    const documents = await db.getDocuments(req.user.id);
    res.json({
      success: true,
      data: { documents: documents.map(mapDocument) },
    });
  } catch (err) {
    next(err);
  }
}

export async function deleteDocument(req, res, next) {
  try {
    const deleted = await db.deleteDocument(req.params.id, req.user.id);
    if (!deleted) {
      throw new AppError('Document not found.', 404, 'DOCUMENT_NOT_FOUND');
    }
    res.json({ success: true, message: 'Document deleted successfully.' });
  } catch (err) {
    next(err);
  }
}
