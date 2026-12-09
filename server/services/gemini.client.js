import { GoogleGenerativeAI } from '@google/generative-ai';
import { config } from '../config.js';
import { AppError } from '../utils/errors.js';

export function normalizeModelName(model) {
  if (!model) return '';
  return String(model).trim().split('/').pop() || '';
}

export function getGenerationModels(primaryOverride) {
  const list = [
    normalizeModelName(primaryOverride),
    normalizeModelName(config.geminiGenerationModel),
    normalizeModelName(config.geminiFallbackModel),
  ].filter(Boolean);
  return [...new Set(list)];
}

export function getOcrModels(primaryOverride) {
  const list = [
    normalizeModelName(primaryOverride),
    normalizeModelName(config.geminiOcrModel),
    normalizeModelName(config.geminiGenerationModel),
    normalizeModelName(config.geminiFallbackModel),
  ].filter(Boolean);
  return [...new Set(list)];
}

function extractHttpStatus(err) {
  if (typeof err?.status === 'number') return err.status;
  if (typeof err?.statusCode === 'number') return err.statusCode;
  const msg = String(err?.message || '');
  const match = msg.match(/\[(\d{3})\s+[^\]]+\]/);
  if (match) return Number(match[1]);
  return null;
}

function parseRetryAfterMs(err) {
  const headerVal =
    err?.headers?.get?.('retry-after') ??
    err?.response?.headers?.['retry-after'] ??
    err?.retryAfter;
  if (!headerVal) return null;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 10_000);
  }
  return null;
}

export function classifyGeminiError(err) {
  if (err?.code === 'GEMINI_TIMEOUT' || err?.name === 'AbortError') {
    return { kind: 'timeout', status: 504, retryable: true, allowFallback: true };
  }
  if (err?.code === 'GEMINI_SAFETY_BLOCKED') {
    return { kind: 'safety', status: 422, retryable: false, allowFallback: false };
  }
  if (err?.code === 'GEMINI_EMPTY_RESPONSE') {
    return { kind: 'empty', status: 502, retryable: true, allowFallback: true };
  }
  if (err?.code === 'GEMINI_INVALID_JSON') {
    return { kind: 'malformed', status: 502, retryable: false, allowFallback: true };
  }

  const status = extractHttpStatus(err);
  if (status === 400) {
    return { kind: 'invalid_request', status: 400, retryable: false, allowFallback: false };
  }
  if (status === 401 || status === 403) {
    return { kind: 'auth', status: 401, retryable: false, allowFallback: false };
  }
  if (status === 404) {
    return { kind: 'model_not_found', status: 404, retryable: false, allowFallback: true };
  }
  if (status === 429) {
    return { kind: 'rate_limit', status: 429, retryable: true, allowFallback: true };
  }
  if (status && status >= 500) {
    return { kind: 'provider_error', status: 502, retryable: true, allowFallback: true };
  }

  // Network-level transient failures (ECONNRESET, ETIMEDOUT, fetch failed)
  const msg = String(err?.message || '').toLowerCase();
  if (
    msg.includes('fetch failed') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('socket')
  ) {
    return { kind: 'network', status: 502, retryable: true, allowFallback: true };
  }

  return { kind: 'unknown', status: 502, retryable: false, allowFallback: true };
}

export function sanitizeGeminiError(err, isProduction = config.isProduction) {
  if (err instanceof AppError) return err;
  const info = classifyGeminiError(err);

  const publicMessages = {
    auth: 'AI provider authentication failed. Please check server API key configuration.',
    invalid_request: 'The AI request was rejected as invalid.',
    model_not_found: 'The configured AI model is unavailable right now.',
    rate_limit: 'AI service rate limit reached. Please wait a moment and try again.',
    timeout: 'The AI service timed out while generating a response. Please try again.',
    safety: 'The AI response was blocked by safety filters for this input.',
    empty: 'The AI service returned an empty response. Please try again.',
    malformed: 'The AI service returned a malformed structured response.',
    provider_error: 'The AI service is temporarily unavailable. Please try again.',
    network: 'Could not reach the AI service. Please try again.',
    unknown: 'The AI answer could not be generated right now. Please try again.',
  };

  const baseMsg = publicMessages[info.kind] || publicMessages.unknown;
  const detail = !isProduction && err?.message ? ` (${String(err.message).slice(0, 200)})` : '';
  const httpStatus = info.kind === 'rate_limit' ? 429 : info.kind === 'timeout' ? 504 : 502;

  return new AppError(`${baseMsg}${detail}`, httpStatus, `GEMINI_${info.kind.toUpperCase()}`);
}

export function withTimeout(promise, timeoutMs = config.geminiTimeoutMs) {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`Gemini request timed out after ${timeoutMs}ms`);
      err.code = 'GEMINI_TIMEOUT';
      reject(err);
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export function assertSafeAndNonEmptyResponse(response, text) {
  const blockReason = response?.promptFeedback?.blockReason;
  const finishReason = response?.candidates?.[0]?.finishReason;
  if (blockReason || finishReason === 'SAFETY') {
    const err = new Error(`Response blocked by safety filter (${blockReason || finishReason}).`);
    err.code = 'GEMINI_SAFETY_BLOCKED';
    throw err;
  }
  if (!text || !String(text).trim()) {
    const err = new Error('Gemini returned an empty response.');
    err.code = 'GEMINI_EMPTY_RESPONSE';
    throw err;
  }
}

export function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes a Gemini operation across ordered compatible models with bounded
 * exponential-backoff retries for transient failures (429, 5xx, timeout, network).
 */
export async function executeWithRetryAndFallback({
  models,
  runFn,
  maxRetries = config.geminiMaxRetries,
  baseDelayMs = 350,
  sleep = defaultSleep,
  hasEmitted = () => false,
} = {}) {
  let lastError = null;

  for (const modelName of models) {
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        return await runFn(modelName, attempt);
      } catch (err) {
        lastError = err;
        // Never retry or fall back once partial tokens have been streamed to the client.
        if (hasEmitted()) throw err;

        const info = classifyGeminiError(err);
        if (!info.allowFallback && !info.retryable) {
          throw err;
        }

        if (info.retryable && attempt < maxRetries) {
          const retryAfterMs = parseRetryAfterMs(err);
          const backoffMs = retryAfterMs ?? Math.min(4000, baseDelayMs * 2 ** attempt);
          await sleep(backoffMs);
          continue;
        }

        console.warn(
          `[SmartPrep Gemini] Model "${modelName}" failed (${info.kind}: ${err.message}).`
        );
        if (!info.allowFallback) throw err;
        break;
      }
    }
  }

  throw lastError || new Error('No Gemini model was available.');
}

/**
 * Shared non-streaming / optional-JSON text generation helper used by
 * Teach Me, Notes, Question Generator, and Flashcards.
 */
export async function generateTextWithFallback({
  prompt,
  temperature = 0.25,
  maxOutputTokens = 2500,
  responseMimeType = null,
  primaryModel = config.geminiGenerationModel,
} = {}) {
  if (!config.geminiApiKey) {
    throw new AppError('GEMINI_API_KEY is not configured on the server.', 500, 'GEMINI_UNCONFIGURED');
  }
  const genAI = new GoogleGenerativeAI(config.geminiApiKey);
  const models = getGenerationModels(primaryModel);

  try {
    return await executeWithRetryAndFallback({
      models,
      runFn: async (modelName) => {
        const generationConfig = { temperature, maxOutputTokens };
        if (responseMimeType) generationConfig.responseMimeType = responseMimeType;
        const model = genAI.getGenerativeModel({ model: modelName, generationConfig });
        const result = await withTimeout(model.generateContent(prompt));
        const text = result.response?.text?.() || '';
        assertSafeAndNonEmptyResponse(result.response, text);
        return text;
      },
    });
  } catch (err) {
    throw sanitizeGeminiError(err);
  }
}
