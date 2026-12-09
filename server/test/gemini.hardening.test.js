import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.SMARTPREP_DATA_DIR ||= mkdtempSync(join(tmpdir(), 'smartprep-hardening-test-'));
process.env.AUTH_SECRET ||= 'smartprep-test-secret-not-for-production-32chars';
process.env.GEMINI_API_KEY = '';

const { validateProductionConfig } = await import('../config.js');
const {
  assertSafeAndNonEmptyResponse,
  classifyGeminiError,
  executeWithRetryAndFallback,
  getGenerationModels,
  getOcrModels,
  normalizeModelName,
  sanitizeGeminiError,
  withTimeout,
} = await import('../services/gemini.client.js');
const { db } = await import('../config/database.js');
const { retrieveRelevantChunks } = await import('../services/retrieval.service.js');
const { generateLocalEmbedding, clearEmbeddingCache, EMBEDDING_STRATEGIES } = await import('../services/embedding.service.js');
const { sanitizeFilename } = await import('../middleware/upload.js');

test('[mocked] normalizeModelName and model list helpers deduplicate cleanly', () => {
  assert.equal(normalizeModelName('models/gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
  const genModels = getGenerationModels('models/gemini-3.5-flash-lite');
  assert.equal(genModels[0], 'gemini-3.5-flash-lite');
  assert.equal(new Set(genModels).size, genModels.length);

  const ocrModels = getOcrModels('gemini-3.5-flash-lite');
  assert.equal(ocrModels[0], 'gemini-3.5-flash-lite');
});

test('[mocked] classifyGeminiError distinguishes 400, 401/403, 404, 429, 5xx, timeout, safety, empty, malformed', () => {
  assert.equal(classifyGeminiError({ status: 400 }).kind, 'invalid_request');
  assert.equal(classifyGeminiError({ status: 400 }).retryable, false);

  assert.equal(classifyGeminiError({ status: 401 }).kind, 'auth');
  assert.equal(classifyGeminiError({ status: 403 }).kind, 'auth');
  assert.equal(classifyGeminiError({ status: 403 }).allowFallback, false);

  assert.equal(classifyGeminiError({ status: 404 }).kind, 'model_not_found');
  assert.equal(classifyGeminiError({ status: 404 }).retryable, false);
  assert.equal(classifyGeminiError({ status: 404 }).allowFallback, true);

  assert.equal(classifyGeminiError({ status: 429 }).kind, 'rate_limit');
  assert.equal(classifyGeminiError({ status: 429 }).retryable, true);

  assert.equal(classifyGeminiError({ status: 503 }).kind, 'provider_error');
  assert.equal(classifyGeminiError({ status: 503 }).retryable, true);

  assert.equal(classifyGeminiError({ code: 'GEMINI_TIMEOUT' }).kind, 'timeout');
  assert.equal(classifyGeminiError({ code: 'GEMINI_SAFETY_BLOCKED' }).kind, 'safety');
  assert.equal(classifyGeminiError({ code: 'GEMINI_EMPTY_RESPONSE' }).kind, 'empty');
  assert.equal(classifyGeminiError({ code: 'GEMINI_INVALID_JSON' }).kind, 'malformed');
});

test('[mocked] executeWithRetryAndFallback falls back on 404 without retrying same model', async () => {
  const calls = [];
  const result = await executeWithRetryAndFallback({
    models: ['gemini-missing', 'gemini-3.5-flash-lite'],
    maxRetries: 2,
    sleep: async () => {},
    runFn: async (modelName) => {
      calls.push(modelName);
      if (modelName === 'gemini-missing') {
        const err = new Error('[404 Not Found] model missing');
        err.status = 404;
        throw err;
      }
      return 'ok-from-fallback';
    },
  });

  assert.equal(result, 'ok-from-fallback');
  assert.deepEqual(calls, ['gemini-missing', 'gemini-3.5-flash-lite']);
});

test('[mocked] executeWithRetryAndFallback retries 429 with bounded backoff and respects Retry-After', async () => {
  const delays = [];
  let attempts = 0;

  const result = await executeWithRetryAndFallback({
    models: ['gemini-3.5-flash-lite'],
    maxRetries: 2,
    baseDelayMs: 100,
    sleep: async (ms) => delays.push(ms),
    runFn: async () => {
      attempts += 1;
      if (attempts === 1) {
        const err = new Error('Rate limited');
        err.status = 429;
        err.retryAfter = '1';
        throw err;
      }
      if (attempts === 2) {
        const err = new Error('Still rate limited');
        err.status = 429;
        throw err;
      }
      return 'recovered';
    },
  });

  assert.equal(result, 'recovered');
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [1000, 200]);
});

test('[mocked] executeWithRetryAndFallback never retries 401 auth errors or post-emission stream errors', async () => {
  let authCalls = 0;
  await assert.rejects(
    executeWithRetryAndFallback({
      models: ['m1', 'm2'],
      maxRetries: 2,
      sleep: async () => {},
      runFn: async () => {
        authCalls += 1;
        const err = new Error('Invalid API key');
        err.status = 401;
        throw err;
      },
    })
  );
  assert.equal(authCalls, 1);

  let streamCalls = 0;
  await assert.rejects(
    executeWithRetryAndFallback({
      models: ['m1', 'm2'],
      maxRetries: 2,
      sleep: async () => {},
      hasEmitted: () => true,
      runFn: async () => {
        streamCalls += 1;
        const err = new Error('Mid-stream drop');
        err.status = 503;
        throw err;
      },
    })
  );
  assert.equal(streamCalls, 1);
});

test('[mocked] withTimeout rejects slow promises and assertSafeAndNonEmptyResponse catches safety/empty', async () => {
  await assert.rejects(
    withTimeout(new Promise((resolve) => setTimeout(resolve, 200)), 15),
    (err) => err.code === 'GEMINI_TIMEOUT'
  );

  assert.throws(
    () => assertSafeAndNonEmptyResponse({ promptFeedback: { blockReason: 'SAFETY' } }, 'ignored'),
    (err) => err.code === 'GEMINI_SAFETY_BLOCKED'
  );
  assert.throws(
    () => assertSafeAndNonEmptyResponse({ candidates: [{ finishReason: 'STOP' }] }, '   '),
    (err) => err.code === 'GEMINI_EMPTY_RESPONSE'
  );

  const sanitized = sanitizeGeminiError({ status: 429, message: 'Quota exceeded' }, true);
  assert.equal(sanitized.statusCode, 429);
  assert.equal(sanitized.code, 'GEMINI_RATE_LIMIT');
  assert.ok(!sanitized.message.includes('Quota exceeded'));
});

test('incompatible embedding models are never mixed in retrieval', async () => {
  const userId = 'embed-compat-user';
  const docId = '22222222-2222-4222-8222-222222222222';
  await db.saveDocument(
    {
      id: docId,
      originalName: 'Legacy.txt',
      mimeType: 'text/plain',
      category: 'notes',
      fileSize: 40,
      totalPages: 1,
      totalChunks: 1,
    },
    userId
  );
  await db.saveChunks([
    {
      id: 'legacy-chunk-1',
      documentId: docId,
      documentName: 'Legacy.txt',
      pageNumber: 1,
      chunkIndex: 0,
      chunkText: 'Binary search trees store ordered keys.',
      embedding: generateLocalEmbedding('Binary search trees store ordered keys.'),
      embeddingModel: 'some-incompatible-model-v0',
    },
  ]);

  const results = await retrieveRelevantChunks({
    query: 'Binary search trees',
    userId,
    topK: 3,
  });
  assert.equal(results.length, 0);
});

test('validateProductionConfig rejects missing, short, or placeholder AUTH_SECRET', () => {
  assert.throws(() => validateProductionConfig({ authSecret: '' }), /must be set/);
  assert.throws(() => validateProductionConfig({ authSecret: 'too-short-secret' }), /at least 32/);
  assert.throws(
    () => validateProductionConfig({ authSecret: 'change_this_to_a_long_random_secret' }),
    /placeholder|insecure/
  );
  assert.doesNotThrow(() =>
    validateProductionConfig({ authSecret: 'a'.repeat(48) })
  );
});

test('sanitizeFilename strips path traversal and control characters', () => {
  assert.equal(sanitizeFilename('../../etc/passwd'), '.._.._etc_passwd'.replace(/\.\./g, '.'));
  assert.equal(sanitizeFilename('..\\evil\x00file.pdf'), '._evilfile.pdf');
  assert.equal(sanitizeFilename(''), 'document');
  assert.ok(sanitizeFilename('a'.repeat(300)).length <= 200);
});

test('retrieval supports dependency injection and embedding cache', async () => {
  clearEmbeddingCache();
  let calls = 0;
  const mockEmbedder = async (text) => {
    calls += 1;
    return EMBEDDING_STRATEGIES.local(text);
  };
  const mockStore = {
    getAllChunks: async () => [
      {
        id: 'c1',
        documentId: 'd1',
        documentName: 'Injected.txt',
        pageNumber: 1,
        chunkIndex: 0,
        chunkText: 'Dijkstra shortest path algorithm uses a min-priority queue.',
        embedding: generateLocalEmbedding('Dijkstra shortest path algorithm uses a min-priority queue.'),
        embeddingModel: 'local-hash-v2',
      },
    ],
  };

  const results = await retrieveRelevantChunks({
    query: 'Dijkstra shortest path',
    userId: 'di-user',
    embedder: mockEmbedder,
    store: mockStore,
  });
  assert.equal(calls, 1);
  assert.equal(results.length, 1);
  assert.equal(results[0].chunk.documentName, 'Injected.txt');
});
