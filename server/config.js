import 'dotenv/config';

const isProduction = process.env.NODE_ENV === 'production';

function numberFromEnv(name, fallback) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const INSECURE_AUTH_SECRETS = new Set([
  'secret',
  'changeme',
  'change-me',
  'change_this_to_a_long_random_secret',
  'your_auth_secret_here',
  'smartprep-secret',
  'default',
]);

export function validateProductionConfig(cfg) {
  const secret = String(cfg.authSecret || '').trim();
  if (!secret) {
    throw new Error('AUTH_SECRET must be set in production.');
  }
  if (secret.length < 32) {
    throw new Error('AUTH_SECRET must be at least 32 characters long in production.');
  }
  if (INSECURE_AUTH_SECRETS.has(secret.toLowerCase())) {
    throw new Error('AUTH_SECRET cannot use a placeholder or insecure default value in production.');
  }
}

const generationModel =
  process.env.GEMINI_GENERATION_MODEL || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

export const config = {
  env: process.env.NODE_ENV || 'development',
  isProduction,
  port: Number(process.env.PORT || 8000),

  // AI
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: generationModel,
  geminiGenerationModel: generationModel,
  geminiFallbackModel: process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.8-flash',
  geminiOcrModel: process.env.GEMINI_OCR_MODEL || generationModel,
  embeddingModel:
    process.env.GEMINI_EMBEDDING_MODEL || process.env.EMBEDDING_MODEL || 'gemini-embedding-001',
  embeddingDimensions: numberFromEnv('EMBEDDING_DIMENSIONS', 768),
  geminiTimeoutMs: numberFromEnv('GEMINI_TIMEOUT_MS', 30_000),
  geminiMaxRetries: numberFromEnv('GEMINI_MAX_RETRIES', 2),

  // Auth
  authSecret: process.env.AUTH_SECRET || '',
  authTokenTtlSeconds: numberFromEnv('AUTH_TOKEN_TTL_SECONDS', 7 * 24 * 60 * 60),
  // Authentication can only be disabled in non-production environments.
  authRequired: isProduction ? true : process.env.AUTH_REQUIRED !== 'false',
  legacyOwnerEmail: (process.env.LEGACY_OWNER_EMAIL || '').trim().toLowerCase(),

  // HTTP
  corsOrigin: (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  trustProxy: process.env.TRUST_PROXY === 'true',
  maxFileSizeMb: numberFromEnv('MAX_FILE_SIZE_MB', 25),
  maxFiles: numberFromEnv('MAX_FILES', 15),

  // Retrieval / RAG
  retrievalTopK: numberFromEnv('RETRIEVAL_TOP_K', 5),
  retrievalCandidateLimit: numberFromEnv('RETRIEVAL_CANDIDATE_LIMIT', 40),
  retrievalMinScore: Number(process.env.RETRIEVAL_MIN_SCORE || 0.22),
  retrievalMinSemantic: Number(process.env.RETRIEVAL_MIN_SEMANTIC || 0.12),
  hybridSemanticWeight: Number(process.env.HYBRID_SEMANTIC_WEIGHT || 0.65),
  maxContextChars: numberFromEnv('MAX_CONTEXT_CHARS', 14000),
  maxHistoryMessages: numberFromEnv('MAX_HISTORY_MESSAGES', 8),

  // Analysis limits
  maxQuestionsPerPaper: numberFromEnv('MAX_QUESTIONS_PER_PAPER', 250),
  maxAnalysisTextChars: numberFromEnv('MAX_ANALYSIS_TEXT_CHARS', 120000),

  // JSON fallback storage location. Tests point this at a temporary directory.
  dataDir: process.env.SMARTPREP_DATA_DIR || '',
};

if (isProduction) {
  validateProductionConfig(config);
}
