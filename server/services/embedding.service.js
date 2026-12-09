import { GoogleGenerativeAI } from '@google/generative-ai';
import { config } from '../config.js';

export const LOCAL_EMBEDDING_MODEL = 'local-hash-v2';

const GEMINI_EMBEDDING_MODELS = [
  config.embeddingModel,
  'gemini-embedding-001',
  'gemini-embedding-2',
].filter((model, index, arr) => Boolean(model) && arr.indexOf(model) === index);

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'have',
  'in', 'is', 'it', 'its', 'of', 'on', 'or', 'that', 'the', 'their', 'this', 'to',
  'was', 'were', 'will', 'with', 'what', 'which', 'when', 'where', 'who', 'how',
]);

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

function hashToken(token) {
  // FNV-1a 32-bit
  let hash = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Deterministic offline embedding used when no Gemini key is configured or the
 * embedding API is unavailable. It is a feature-hashed bag of words/character
 * trigrams, not a replacement for a real embedding model, but it preserves
 * lexical similarity and makes local development and tests meaningful.
 */
export function generateLocalEmbedding(text, dimensions = config.embeddingDimensions) {
  const vector = new Array(dimensions).fill(0);
  const tokens = tokenize(text);
  if (tokens.length === 0) return vector;

  const addFeature = (feature, weight) => {
    const h = hashToken(feature);
    const idx = h % dimensions;
    const sign = (h & 0x80000000) === 0 ? 1 : -1;
    vector[idx] += sign * weight;
  };

  for (const token of tokens) {
    addFeature(token, 1);
    // Character trigrams help with typos and inflections.
    const padded = `#${token}#`;
    for (let i = 0; i < padded.length - 2; i++) {
      addFeature(padded.slice(i, i + 3), 0.25);
    }
  }
  for (let i = 0; i < tokens.length - 1; i++) {
    addFeature(`${tokens[i]}_${tokens[i + 1]}`, 0.6);
  }

  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vector.map((v) => v / norm);
}

function normalizeUnitVector(values, expectedDimensions) {
  if (!Array.isArray(values) || values.length !== expectedDimensions) {
    throw new Error(
      `Incompatible embedding dimensions: expected ${expectedDimensions}, got ${Array.isArray(values) ? values.length : 'none'}.`
    );
  }
  const norm = Math.sqrt(values.reduce((sum, v) => sum + v * v, 0)) || 1;
  return values.map((v) => v / norm);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function embedWithGemini(text) {
  const genAI = new GoogleGenerativeAI(config.geminiApiKey);

  for (const modelName of GEMINI_EMBEDDING_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const model = genAI.getGenerativeModel({ model: modelName });
        const result = await model.embedContent({
          content: { role: 'user', parts: [{ text }] },
          outputDimensionality: config.embeddingDimensions,
        });
        const values = result?.embedding?.values;
        if (Array.isArray(values) && values.length === config.embeddingDimensions) {
          return {
            embedding: normalizeUnitVector(values, config.embeddingDimensions),
            model: modelName,
          };
        }
        if (Array.isArray(values) && values.length > 0) {
          console.warn(
            `[SmartPrep Gemini] Embedding model "${modelName}" returned ${values.length} dims (expected ${config.embeddingDimensions}). Skipping incompatible model.`
          );
          break;
        }
      } catch (err) {
        const retryable = err?.status === 429 || err?.status >= 500;
        if (retryable && attempt === 0) {
          await sleep(400);
          continue;
        }
        console.warn(
          `[SmartPrep Gemini] Embedding model "${modelName}" unavailable (${err.message}). Trying fallback...`
        );
        break;
      }
    }
  }

  return null;
}

export const EMBEDDING_STRATEGIES = {
  gemini: async (text) => embedWithGemini(text),
  local: async (text) => ({
    embedding: generateLocalEmbedding(text, config.embeddingDimensions),
    model: LOCAL_EMBEDDING_MODEL,
  }),
};

const QUERY_CACHE_MAX = 100;
const QUERY_CACHE_TTL_MS = 5 * 60_000;
const embeddingCache = new Map();

export function clearEmbeddingCache() {
  embeddingCache.clear();
}

export function getEmbeddingBackend() {
  return config.geminiApiKey ? config.embeddingModel : LOCAL_EMBEDDING_MODEL;
}

/**
 * Generates a normalized embedding and reports which backend produced it so
 * chunks stored under different models can be detected during retrieval.
 * Uses a bounded TTL cache keyed by active backend + normalized text.
 *
 * @param {string} text
 * @returns {Promise<{embedding: number[], model: string}>}
 */
export async function generateEmbeddingWithMeta(text) {
  const normalized = String(text || '').trim();
  if (!normalized) {
    return { embedding: new Array(config.embeddingDimensions).fill(0), model: getEmbeddingBackend() };
  }

  const backend = getEmbeddingBackend();
  const cacheKey = `${backend}:${normalized}`;
  const cached = embeddingCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  let value = null;
  if (config.geminiApiKey) {
    value = await EMBEDDING_STRATEGIES.gemini(normalized);
  }
  if (!value) {
    value = await EMBEDDING_STRATEGIES.local(normalized);
  }

  if (embeddingCache.size >= QUERY_CACHE_MAX) {
    const oldestKey = embeddingCache.keys().next().value;
    embeddingCache.delete(oldestKey);
  }
  embeddingCache.set(cacheKey, { value, expiresAt: Date.now() + QUERY_CACHE_TTL_MS });
  return value;
}

export async function generateEmbedding(text) {
  const { embedding } = await generateEmbeddingWithMeta(text);
  return embedding;
}

/**
 * Generates embeddings for an array of texts with bounded concurrency.
 *
 * @param {string[]} texts
 * @param {{concurrency?: number}} [options]
 * @returns {Promise<number[][]>}
 */
export async function generateBatchEmbeddings(texts, { concurrency = 3 } = {}) {
  const results = await generateEmbeddingsWithMeta(texts, { concurrency });
  return results.map((r) => r.embedding);
}

export async function generateEmbeddingsWithMeta(texts, { concurrency = 3 } = {}) {
  const results = new Array(texts.length);
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, concurrency), texts.length || 1);

  async function worker() {
    while (true) {
      const index = cursor++;
      if (index >= texts.length) return;
      results[index] = await generateEmbeddingWithMeta(texts[index]);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, worker));
  return results;
}
