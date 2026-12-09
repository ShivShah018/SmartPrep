import { upload, validateUploadedFiles, getMaxFiles, getMaxFileSizeMb } from '../middleware/upload.js';
import { runAnalysis, listAnalyses, getAnalysis } from '../services/analysis.service.js';

function multerMiddleware(req, res, next) {
  upload.any()(req, res, (err) => {
    if (!err) return next();

    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? `File too large. Maximum size is ${getMaxFileSizeMb()}MB per file.`
        : err.code === 'LIMIT_FILE_COUNT'
          ? `Too many files. Maximum is ${getMaxFiles()} files per analysis session.`
          : err.message;

    return res.status(err.statusCode || 400).json({
      success: false,
      error: { code: err.code || 'UPLOAD_ERROR', message },
    });
  });
}

export const analyzePapers = [
  multerMiddleware,
  async (req, res, next) => {
    try {
      const files = req.files || [];
      validateUploadedFiles(files);

      const meta = {
        subjectName: req.body?.subjectName || '',
        courseName: req.body?.courseName || '',
        userId: req.user.id,
      };

      const pyqFiles = files.filter((f) => f.fieldname === 'pyqFiles' || f.fieldname === 'papers' || f.fieldname === 'files');
      const syllabusFiles = files.filter((f) => f.fieldname === 'syllabusFiles');
      const notesFiles = files.filter((f) => f.fieldname === 'notesFiles');

      const filesToAnalyze =
        pyqFiles.length > 0 || syllabusFiles.length > 0 || notesFiles.length > 0
          ? { pyqFiles, syllabusFiles, notesFiles }
          : files;

      const result = await runAnalysis(filesToAnalyze, meta);

      res.json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  },
];

export async function listAnalysisHistory(req, res, next) {
  try {
    const results = await listAnalyses(req.user.id);
    res.json({
      success: true,
      data: {
        results: results.map((result) => ({
          id: result.id,
          createdAt: result.createdAt,
          subjectName: result.subjectName || '',
          courseName: result.courseName || '',
          summary: result.summary,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getAnalysisById(req, res, next) {
  try {
    const result = await getAnalysis(req.params.id, req.user.id);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}
