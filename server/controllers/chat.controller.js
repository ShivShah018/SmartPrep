import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { db } from '../config/database.js';
import { generateRAGAnswerStream } from '../services/rag.service.js';
import { AppError } from '../utils/errors.js';

export const chatRequestSchema = z.object({
  conversationId: z.string().uuid().optional().nullable(),
  query: z.string().trim().min(1, 'Query text cannot be empty.').max(4000, 'Query is too long.'),
  mode: z.enum(['rag', 'general']).default('rag'),
  documentIds: z.array(z.string().uuid()).max(50).optional().nullable(),
});

export const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional().default('New Conversation'),
});

function mapMessage(m) {
  return {
    id: m.id,
    sender: m.sender,
    content: m.content,
    mode: m.mode,
    sources: m.sources || [],
    createdAt: m.created_at || m.createdAt,
  };
}

async function resolveConversation(req, query) {
  if (req.body.conversationId) {
    const existing = await db.getConversation(req.body.conversationId, req.user.id);
    if (!existing) throw new AppError('Conversation not found.', 404, 'CONVERSATION_NOT_FOUND');
    return existing.id;
  }

  const conversationId = uuidv4();
  const title = query.slice(0, 40) + (query.length > 40 ? '...' : '');
  await db.createConversation(conversationId, title, req.user.id);
  return conversationId;
}

async function prepareTurn(req) {
  const { query, mode, documentIds } = req.body;
  const conversationId = await resolveConversation(req, query);
  const existingMessages = await db.getMessages(conversationId, req.user.id);
  const historyForPrompt = existingMessages.map((m) => ({ sender: m.sender, content: m.content }));

  const userMessage = {
    id: uuidv4(),
    conversationId,
    sender: 'user',
    content: query,
    mode,
    sources: [],
  };
  await db.saveMessage(userMessage);

  const documents = await db.getDocuments(req.user.id);

  return {
    conversationId,
    query,
    mode,
    documentIds,
    historyForPrompt,
    documents,
    userMessage,
  };
}

async function persistAssistant(message) {
  await db.saveMessage(message);
  return {
    ...message,
    createdAt: new Date().toISOString(),
  };
}

export async function createConversation(req, res, next) {
  try {
    const convId = uuidv4();
    const conv = await db.createConversation(convId, req.body.title, req.user.id);
    res.status(201).json({ success: true, data: { conversation: conv } });
  } catch (err) {
    next(err);
  }
}

export async function listConversations(req, res, next) {
  try {
    const conversations = await db.getConversations(req.user.id);
    res.json({
      success: true,
      data: {
        conversations: conversations.map((c) => ({
          id: c.id,
          title: c.title,
          createdAt: c.created_at || c.createdAt,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getConversation(req, res, next) {
  try {
    const conversation = await db.getConversation(req.params.id, req.user.id);
    if (!conversation) throw new AppError('Conversation not found.', 404, 'CONVERSATION_NOT_FOUND');

    const messages = await db.getMessages(req.params.id, req.user.id);
    res.json({
      success: true,
      data: {
        conversationId: req.params.id,
        title: conversation.title,
        messages: messages.map(mapMessage),
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function sendMessage(req, res, next) {
  try {
    const turn = await prepareTurn(req);

    const aiResponse = await generateRAGAnswerStream({
      query: turn.query,
      documentIds: turn.documentIds,
      conversationHistory: turn.historyForPrompt,
      mode: turn.mode,
      documentCount: turn.documents.length,
      userId: req.user.id,
    });

    const assistantMsg = await persistAssistant({
      id: uuidv4(),
      conversationId: turn.conversationId,
      sender: 'assistant',
      content: aiResponse.answer,
      mode: aiResponse.mode,
      sources: aiResponse.sources,
    });

    res.json({
      success: true,
      data: {
        conversationId: turn.conversationId,
        userMessage: turn.userMessage,
        assistantMessage: assistantMsg,
        route: aiResponse.route,
        timings: aiResponse.timings,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function sendMessageStream(req, res, next) {
  let heartbeat = null;
  let clientClosed = false;
  // IncomingMessage closes when its request body is consumed, not only
  // when the browser disconnects. Track the outgoing SSE response instead.
  res.once('close', () => {
    clientClosed = true;
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  });
  try {
    const turn = await prepareTurn(req);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const sendEvent = (event, data) => {
      if (clientClosed || res.writableEnded || res.destroyed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('meta', { conversationId: turn.conversationId, mode: turn.mode });

    heartbeat = setInterval(() => {
      if (!clientClosed && !res.writableEnded && !res.destroyed) res.write(': ping\n\n');
    }, 15_000);
    if (typeof heartbeat.unref === 'function') heartbeat.unref();

    const assistantMsgId = uuidv4();
    let fullAnswer = '';

    const aiResult = await generateRAGAnswerStream({
      query: turn.query,
      documentIds: turn.documentIds,
      conversationHistory: turn.historyForPrompt,
      mode: turn.mode,
      documentCount: turn.documents.length,
      userId: req.user.id,
      onSources: (sources, meta) => {
        sendEvent('sources', { sources, route: meta.route, routeReason: meta.reason });
      },
      onChunk: (chunkText) => {
        fullAnswer += chunkText;
        sendEvent('chunk', { text: chunkText });
      },
    });

    const assistantMsg = await persistAssistant({
      id: assistantMsgId,
      conversationId: turn.conversationId,
      sender: 'assistant',
      content: aiResult.answer || fullAnswer,
      mode: aiResult.mode,
      sources: aiResult.sources || [],
    });

    if (!clientClosed && !res.writableEnded && !res.destroyed) {
      sendEvent('done', {
        conversationId: turn.conversationId,
        assistantMessage: assistantMsg,
        route: aiResult.route,
        timings: aiResult.timings,
      });
      res.end();
    }
  } catch (err) {
    if (!res.headersSent) return next(err);

    try {
      if (!res.writableEnded && !res.destroyed) {
        res.write(`event: error\ndata: ${JSON.stringify({ message: err.message, code: err.code || 'STREAM_ERROR' })}\n\n`);
        res.end();
      }
    } catch {
      // The client disconnected; nothing else to do.
    }
  } finally {
    if (heartbeat) clearInterval(heartbeat);
  }
}

export async function deleteConversation(req, res, next) {
  try {
    const deleted = await db.deleteConversation(req.params.id, req.user.id);
    if (!deleted) throw new AppError('Conversation not found.', 404, 'CONVERSATION_NOT_FOUND');
    res.json({ success: true, message: 'Conversation deleted successfully.' });
  } catch (err) {
    next(err);
  }
}
