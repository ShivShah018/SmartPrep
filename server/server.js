import app from './app.js';
import { config } from './config.js';
import { initDatabase, closeDatabase } from './config/database.js';

async function startServer() {
  await initDatabase();

  const server = app.listen(config.port, () => {
    console.log(`[SmartPrep] Server listening on http://localhost:${config.port}`);
    console.log(`[SmartPrep] Gemini ${config.geminiApiKey ? 'configured' : 'NOT configured (set GEMINI_API_KEY)'}`);
  });

  const shutdown = async (signal) => {
    console.log(`[SmartPrep] Received ${signal}, shutting down gracefully...`);
    server.close(async () => {
      try {
        await closeDatabase();
      } finally {
        process.exit(0);
      }
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});