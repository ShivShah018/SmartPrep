import express from 'express';
import { uploadDocuments, listDocuments, deleteDocument } from '../controllers/documents.controller.js';
import { upload } from '../middleware/upload.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = express.Router();

const uploadLimiter = rateLimit({
  windowMs: 60_000,
  max: 20,
  keyPrefix: 'documents-upload',
  message: 'Too many uploads. Please wait a moment before trying again.',
});

router.post('/upload', uploadLimiter, upload.array('files'), uploadDocuments);
router.get('/', listDocuments);
router.delete('/:id', deleteDocument);

export default router;
