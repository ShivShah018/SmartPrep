import { db } from '../config/database.js';
import { config } from '../config.js';
import { generateEmbeddingWithMeta, LOCAL_EMBEDDING_MODEL } from './embedding.service.js';

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'by', 'can', 'could', 'did', 'do',
  'does', 'for', 'from', 'had', 'has', 'have', 'he', 'her', 'his', 'how', 'i', 'if',
  'in', 'into', 'is', 'it', 'its', 'me', 'my', 'of', 'on', 'or', 'our', 'she', 'should',
  'so', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'to',
  'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who', 'why', 'will', 'with',
  'would', 'you', 'your', 'explain', 'describe', 'define', 'discuss', 'state', 'write',
  'give', 'list', 'show', 'mention', 'briefly', 'detail', 'details', 'concept', 'concepts',
  'question', 'questions', 'answer', 'according', 'uploaded', 'document', 'documents',
  'notes', 'note', 'material', 'materials', 'page', 'pages', 'pdf', 'file', 'files',
]);

function stem(token) {
  if (token.length <= 3) return token;
  return token
    .replace(/ies$/, 'y')
    .replace(/ing$/, '')
    .replace(/edly$/, '')
    .replace(/ed$/, '')
    .replace(/es$/, '')
    .replace(/s$/, '');
}

export function tokenizeForSearch(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, ' ')
    .split(/\s+/)
    .map((token) => token.replace(/^\.+|\.+$/g, ''))
    .filter((token) => token.length > 1 && !STOPWORDS.has(token))
    .map(stem);
}

export function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length || vecA.length === 0) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function normalizedPhrase(text) {
  return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * BM25 scores for a query over a list of tokenized chunks.
 * Returns per-chunk scores normalized to [0, 1], plus query term coverage.
 */
export function bm25Scores(queryTokens, docsTokens, { k1 = 1.5, b = 0.75 } = {}) {
  const uniqueQuery = [...new Set(queryTokens)];
  const N = docsTokens.length;
  if (N === 0 || uniqueQuery.length === 0) {
    return docsTokens.map(() => ({ score: 0, coverage: 0, matchedTerms: [] }));
  }

  const avgDocLength = docsTokens.reduce((sum, tokens) => sum + tokens.length, 0) / N || 1;
  const docFrequencies = new Map();
  for (const tokens of docsTokens) {
    const unique = new Set(tokens);
    for (const term of uniqueQuery) {
      if (unique.has(term)) docFrequencies.set(term, (docFrequencies.get(term) || 0) + 1);
    }
  }

  const idf = new Map(
    uniqueQuery.map((term) => {
      const df = docFrequencies.get(term) || 0;
      return [term, Math.log(1 + (N - df + 0.5) / (df + 0.5))];
    })
  );

  const raw = docsTokens.map((tokens) => {
    const termFrequency = new Map();
    for (const token of tokens) termFrequency.set(token, (termFrequency.get(token) || 0) + 1);

    let score = 0;
    const matchedTerms = [];
    for (const term of uniqueQuery) {
      const tf = termFrequency.get(term) || 0;
      if (tf === 0) continue;
      matchedTerms.push(term);
      const denominator = tf + k1 * (1 - b + b * (tokens.length / avgDocLength));
      score += idf.get(term) * ((tf * (k1 + 1)) / denominator);
    }
    return { score, matchedTerms };
  });

  const maxScore = Math.max(...raw.map((r) => r.score), 0);
  return raw.map((r) => ({
    score: maxScore > 0 ? r.score / maxScore : 0,
    coverage: uniqueQuery.length > 0 ? r.matchedTerms.length / uniqueQuery.length : 0,
    matchedTerms: r.matchedTerms,
  }));
}

function jaccard(tokensA, tokensB) {
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  for (const token of setA) if (setB.has(token)) intersection += 1;
  return intersection / (setA.size + setB.size - intersection);
}

/**
 * Hybrid retrieval:
 * 1. Dense semantic score (cosine) from Gemini/local embeddings.
 * 2. Sparse lexical score (BM25) to catch exact terminology, acronyms and
 *    numbers that dense embeddings can miss.
 * 3. Reranking with a phrase bonus.
 * 4. Near-duplicate removal and MMR-style source diversity.
 */
export async function retrieveRelevantChunks({
  query,
  documentIds = null,
  userId,
  topK = config.retrievalTopK,
  minRelevance = config.retrievalMinScore,
  minSemantic = config.retrievalMinSemantic,
  maxPerDocument = 2,
  embedder = generateEmbeddingWithMeta,
  store = db,
} = {}) {
  if (!userId) throw new Error('retrieveRelevantChunks requires a userId');
  if (!query || !query.trim()) return [];

  const { embedding: queryEmbedding, model: queryModel } = await embedder(query);
  const allChunks = await store.getAllChunks(documentIds, userId);
  if (allChunks.length === 0) return [];

  const queryTokens = tokenizeForSearch(query);
  const queryPhrase = normalizedPhrase(query);

  // Embeddings generated by different models are not comparable. Never mix
  // offline hash vectors with live Gemini embeddings (or different Gemini models).
  const compatibleChunks = allChunks.filter(
    (chunk) =>
      chunk.embeddingModel === queryModel ||
      (!chunk.embeddingModel && queryModel === LOCAL_EMBEDDING_MODEL)
  );
  if (compatibleChunks.length < allChunks.length) {
    console.warn(
      `[SmartPrep Retrieval] Skipped ${allChunks.length - compatibleChunks.length} chunk(s) embedded with a different model. Re-upload them to enable retrieval.`
    );
  }
  if (compatibleChunks.length === 0) return [];

  const docsTokens = compatibleChunks.map((chunk) => tokenizeForSearch(chunk.chunkText));
  const lexical = bm25Scores(queryTokens, docsTokens);

  const scored = compatibleChunks.map((chunk, index) => {
    const semanticScore = Math.max(0, cosineSimilarity(queryEmbedding, chunk.embedding));
    const keywordScore = lexical[index].score;
    const phraseBonus = queryPhrase.length >= 8 && normalizedPhrase(chunk.chunkText).includes(queryPhrase)
      ? 0.12
      : 0;
    const score = Math.min(
      1,
      config.hybridSemanticWeight * semanticScore +
        (1 - config.hybridSemanticWeight) * keywordScore +
        phraseBonus
    );

    return {
      chunk,
      index,
      score,
      semanticScore,
      keywordScore,
      coverage: lexical[index].coverage,
      matchedTerms: lexical[index].matchedTerms,
      tokens: docsTokens[index],
    };
  });

  const filtered = scored
    .filter((item) => {
      const hasLexicalSignal = item.keywordScore >= 0.15 || item.coverage >= 0.34;
      return item.score >= minRelevance && (item.semanticScore >= minSemantic || hasLexicalSignal);
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, config.retrievalCandidateLimit);

  if (filtered.length === 0) return [];

  // Remove exact/near duplicates before diversity selection.
  const deduped = [];
  for (const item of filtered) {
    const duplicate = deduped.some(
      (existing) =>
        existing.chunk.documentId === item.chunk.documentId &&
        existing.chunk.pageNumber === item.chunk.pageNumber &&
        (normalizedPhrase(existing.chunk.chunkText).slice(0, 200) === normalizedPhrase(item.chunk.chunkText).slice(0, 200) ||
          jaccard(existing.tokens, item.tokens) >= 0.88)
    );
    if (!duplicate) deduped.push(item);
  }

  // MMR selection with a per-document cap for source diversity.
  const selected = [];
  const perDocumentCount = new Map();
  const lambda = 0.72;

  while (selected.length < topK && deduped.length > 0) {
    let bestIndex = -1;
    let bestMmR = -Infinity;

    for (let i = 0; i < deduped.length; i++) {
      const item = deduped[i];
      const count = perDocumentCount.get(item.chunk.documentId) || 0;
      if (count >= maxPerDocument && selected.length < topK) continue;

      const maxSimilarity = selected.length === 0
        ? 0
        : Math.max(
            ...selected.map((chosen) => {
              const dense = cosineSimilarity(item.chunk.embedding, chosen.chunk.embedding);
              const lexicalSim = jaccard(item.tokens, chosen.tokens);
              return Math.max(0, Math.max(dense, lexicalSim));
            })
          );

      const mmr = lambda * item.score - (1 - lambda) * maxSimilarity;
      if (mmr > bestMmR) {
        bestMmR = mmr;
        bestIndex = i;
      }
    }

    if (bestIndex === -1) break;
    const chosen = deduped.splice(bestIndex, 1)[0];
    selected.push(chosen);
    perDocumentCount.set(chosen.chunk.documentId, (perDocumentCount.get(chosen.chunk.documentId) || 0) + 1);
  }

  return selected.map(({ chunk, score, semanticScore, keywordScore, coverage, matchedTerms }) => ({
    chunk,
    score: Math.round(score * 1000) / 1000,
    semanticScore: Math.round(semanticScore * 1000) / 1000,
    keywordScore: Math.round(keywordScore * 1000) / 1000,
    coverage: Math.round(coverage * 1000) / 1000,
    matchedTerms,
  }));
}

/**
 * Convenience wrapper used by evaluation scripts/tests to retrieve without
 * leaking the selection internals.
 */
export async function evaluateRetrieval({ queries, userId, documentIds = null, topK = 5 }) {
  const results = [];
  for (const testCase of queries) {
    const retrieved = await retrieveRelevantChunks({
      query: testCase.query,
      userId,
      documentIds: testCase.documentIds || documentIds,
      topK,
    });
    results.push({
      ...testCase,
      retrieved: retrieved.map((r) => ({
        documentName: r.chunk.documentName,
        pageNumber: r.chunk.pageNumber,
        score: r.score,
      })),
    });
  }
  return results;
}
