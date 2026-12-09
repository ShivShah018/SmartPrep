import multer from 'multer';
import { config } from '../config.js';
import { AppError } from '../utils/errors.js';

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.docx', '.txt', '.md']);
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/octet-stream', // Some browsers/clients send this for PDFs and DOCX files.
]);

const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  const ext = getExtension(file.originalname);
  if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
    return cb(
      new AppError(
        `Unsupported file type: "${file.originalname}". Only PDF, DOCX, TXT and MD files are accepted.`,
        400,
        'UNSUPPORTED_FILE_TYPE'
      )
    );
  }
  if (file.mimetype && !ALLOWED_MIME_TYPES.has(file.mimetype)) {
    return cb(
      new AppError(
        `Unsupported content type for "${file.originalname}". Upload a PDF, DOCX, TXT or MD file.`,
        400,
        'UNSUPPORTED_MIME_TYPE'
      )
    );
  }
  return cb(null, true);
};

export const upload = multer({
  storage,
  fileFilter,
  limits: {
    files: config.maxFiles,
    fileSize: config.maxFileSizeMb * 1024 * 1024,
    fields: 20,
    fieldSize: 1024 * 1024,
  },
});

export const uploadPapers = upload.any();

export const getMaxFiles = () => config.maxFiles;
export const getMaxFileSizeMb = () => config.maxFileSizeMb;

export function sanitizeFilename(filename = '') {
  const cleaned = [...String(filename)]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join('')
    .replace(/[/\\]+/g, '_')
    .replace(/\.\.+/g, '.')
    .trim();
  return (cleaned || 'document').slice(0, 200);
}

export function getExtension(filename = '') {
  const idx = filename.lastIndexOf('.');
  return idx === -1 ? '' : filename.slice(idx).toLowerCase();
}

/**
 * Verifies the bytes of an uploaded file, not just its name. This blocks files
 * that were renamed to .pdf/.docx but contain something else. DOCX is a ZIP
 * container, so the ZIP signature is the correct check for it.
 */
export function validateUploadedFiles(files) {
  if (!Array.isArray(files)) return;

  for (const file of files) {
    const ext = getExtension(file.originalname);
    const buf = file.buffer || Buffer.alloc(0);

    if (buf.length === 0) {
      throw new AppError(`"${file.originalname}" is empty.`, 400, 'EMPTY_FILE');
    }

    if (ext === '.pdf') {
      if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') {
        throw new AppError(`"${file.originalname}" is not a valid PDF file.`, 400, 'INVALID_FILE_CONTENT');
      }
    } else if (ext === '.docx') {
      const signature = buf.subarray(0, 4).toString('hex');
      if (signature !== '504b0304' && signature !== '504b0506') {
        throw new AppError(`"${file.originalname}" is not a valid DOCX (ZIP) file.`, 400, 'INVALID_FILE_CONTENT');
      }
    } else if (ext === '.txt' || ext === '.md') {
      if (buf.includes(0)) {
        throw new AppError(`"${file.originalname}" does not look like a text file.`, 400, 'INVALID_FILE_CONTENT');
      }
    }
  }
}
