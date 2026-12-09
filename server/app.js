import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import analysisRoutes from './routes/analysis.routes.js';
import authRoutes from './routes/auth.routes.js';
import documentRoutes from './routes/documents.routes.js';
import chatRoutes from './routes/chat.routes.js';
import studyRoutes from './routes/study.routes.js';
import assessmentRoutes from './routes/assessment.routes.js';
import { notFound, errorHandler } from './utils/errors.js';
import { requireAuth } from './middleware/auth.js';
import { requestLogger, securityHeaders } from './middleware/security.js';
import { db } from './config/database.js';

const app = express();

if (config.trustProxy) app.set('trust proxy', 1);

app.disable('x-powered-by');
app.use(securityHeaders);
app.use(requestLogger);
app.use(
  cors({
    origin: config.corsOrigin,
    credentials: false,
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

app.get('/health', (req, res) => {
  res.json({
    success: true,
    data: {
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
      geminiConfigured: Boolean(config.geminiApiKey),
      geminiModel: config.geminiModel,
      storage: db.getStorageMode(),
      authRequired: config.authRequired,
    },
  });
});

// Readiness differs from liveness: checks live storage connectivity.
app.get('/health/ready', async (req, res) => {
  const readiness = await db.checkReadiness();
  if (!readiness.ready) {
    return res.status(503).json({
      success: false,
      error: { code: 'NOT_READY', message: 'Storage layer is not ready.' },
    });
  }
  return res.json({
    success: true,
    data: { status: 'ready', storage: readiness.storage },
  });
});

app.use('/api/auth', authRoutes);
app.use('/api', requireAuth, analysisRoutes);
app.use('/api/documents', requireAuth, documentRoutes);
app.use('/api/chat', requireAuth, chatRoutes);
app.use('/api/study', requireAuth, studyRoutes);
app.use('/api/assessment', requireAuth, assessmentRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;
