import express from 'express';
import {
  createConversation,
  listConversations,
  getConversation,
  sendMessage,
  sendMessageStream,
  deleteConversation,
  chatRequestSchema,
  createConversationSchema,
} from '../controllers/chat.controller.js';
import { validateBody } from '../middleware/validate.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = express.Router();

const chatLimiter = rateLimit({
  windowMs: 60_000,
  max: 40,
  keyPrefix: 'chat',
  message: 'Too many chat requests. Please wait a moment before sending another message.',
});

router.post('/conversations', validateBody(createConversationSchema), createConversation);
router.get('/conversations', listConversations);
router.get('/conversations/:id', getConversation);
router.delete('/conversations/:id', deleteConversation);
router.post('/message', chatLimiter, validateBody(chatRequestSchema), sendMessage);
router.post('/stream', chatLimiter, validateBody(chatRequestSchema), sendMessageStream);

export default router;
