import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Keep this suite independent when it is run directly (outside npm test).
process.env.SMARTPREP_DATA_DIR ||= mkdtempSync(join(tmpdir(), 'smartprep-retrieval-test-'));
process.env.AUTH_SECRET ||= 'smartprep-test-secret-not-for-production';
process.env.GEMINI_API_KEY = '';

const { chunkDocumentPages } = await import('../services/chunker.service.js');
const {
  LOCAL_EMBEDDING_MODEL,
  generateEmbeddingWithMeta,
  generateLocalEmbedding,
} = await import('../services/embedding.service.js');
const {
  bm25Scores,
  cosineSimilarity,
  retrieveRelevantChunks,
  tokenizeForSearch,
} = await import('../services/retrieval.service.js');
const { buildGroundedPrompt, mapSources } = await import('../services/rag.service.js');
const { validateAnalysis } = await import('../schemas/analysis.schema.js');
const { db } = await import('../config/database.js');

const USER_A = 'retrieval-test-user-a';
const USER_B = 'retrieval-test-user-b';

async function indexDocument({ id, name, userId, pages, category = 'notes' }) {
  const rawChunks = chunkDocumentPages(pages, {
    documentId: id,
    documentName: name,
    chunkSize: 220,
    chunkOverlap: 30,
  });
  const embeddings = await Promise.all(rawChunks.map((chunk) => generateEmbeddingWithMeta(chunk.chunkText)));
  const chunks = rawChunks.map((chunk, index) => ({
    ...chunk,
    embedding: embeddings[index].embedding,
    embeddingModel: embeddings[index].model,
  }));

  await db.saveDocument(
    {
      id,
      originalName: name,
      mimeType: 'text/plain',
      category,
      fileSize: pages.reduce((sum, page) => sum + page.text.length, 0),
      totalPages: pages.length,
      totalChunks: chunks.length,
    },
    userId
  );
  await db.saveChunks(chunks);
  return chunks;
}

test('chunker keeps page metadata, filters empty pages and splits long text', () => {
  const longText = Array.from({ length: 24 }, (_, i) => `Sentence ${i + 1} explains a distinct revision concept.`).join(' ');
  const chunks = chunkDocumentPages(
    [
      { pageNumber: 3, text: longText },
      { pageNumber: 4, text: '   \n  ' },
      { pageNumber: 5, text: 'Short page about stacks.' },
    ],
    { documentId: 'doc-chunk', documentName: 'Chunk Notes', chunkSize: 90, chunkOverlap: 20 }
  );

  assert.ok(chunks.length >= 3, 'long text must be split into multiple chunks');
  assert.ok(chunks.every((chunk) => chunk.chunkText.length <= 90));
  assert.ok(chunks.every((chunk) => chunk.chunkText.length > 20));
  assert.ok(chunks.filter((chunk) => chunk.pageNumber === 3).length >= 2);
  assert.equal(chunks.filter((chunk) => chunk.pageNumber === 4).length, 0);
  assert.equal(chunks.filter((chunk) => chunk.pageNumber === 5).length, 1);
  assert.deepEqual(
    chunks.map((chunk) => chunk.chunkIndex),
    chunks.map((_, index) => index)
  );
  assert.ok(chunks.every((chunk) => chunk.documentId === 'doc-chunk' && chunk.documentName === 'Chunk Notes'));
});

test('tokenizer and BM25 reward exact terminology and report coverage', () => {
  const query = tokenizeForSearch('binary search time complexity');
  assert.deepEqual(query, ['binary', 'search', 'time', 'complexity']);

  const docs = [
    tokenizeForSearch('Binary search halves the interval and runs in logarithmic time.'),
    tokenizeForSearch('Database normalization removes redundant columns.'),
  ];
  const scores = bm25Scores(query, docs);

  assert.equal(scores.length, 2);
  assert.ok(scores[0].score > scores[1].score);
  assert.equal(scores[1].score, 0);
  assert.ok(scores[0].coverage >= 0.75);
  assert.ok(scores[0].matchedTerms.includes('binary'));
});

test('cosine similarity handles identical, orthogonal and malformed vectors', () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([0, 0], [0, 0]), 0);
  assert.equal(cosineSimilarity([1, 0], [1, 0, 0]), 0);
  assert.equal(cosineSimilarity(null, [1]), 0);
});

test('local embeddings are deterministic, normalized and semantically ordered', async () => {
  const first = generateLocalEmbedding('binary search algorithm');
  const second = generateLocalEmbedding('binary search algorithm');
  const related = generateLocalEmbedding('binary search tree traversal');
  const unrelated = generateLocalEmbedding('database normalization removes redundancy');

  assert.equal(first.length, 768);
  assert.deepEqual(first, second);
  assert.ok(Math.abs(Math.sqrt(first.reduce((sum, value) => sum + value * value, 0)) - 1) < 1e-9);
  assert.ok(cosineSimilarity(first, related) > cosineSimilarity(first, unrelated));

  const meta = await generateEmbeddingWithMeta('binary search algorithm');
  assert.equal(meta.model, LOCAL_EMBEDDING_MODEL);
  assert.equal(meta.embedding.length, 768);
});

test('hybrid retrieval returns grounded, deduplicated, source-diverse chunks', async () => {
  const documentA = await indexDocument({
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Algorithms Notes.txt',
    userId: USER_A,
    pages: [
      {
        pageNumber: 1,
        text: 'Binary search is an efficient algorithm for finding an item in a sorted array. It compares the target with the middle element.',
      },
      {
        pageNumber: 2,
        text: 'Binary search time complexity is O(log n) because the search interval halves on every comparison. The array must be sorted.',
      },
      {
        pageNumber: 3,
        text: 'Binary search time complexity is O(log n) because the search interval halves on every comparison. The array must be sorted.',
      },
      {
        pageNumber: 4,
        text: 'Breadth first search visits every vertex level by level using a queue.',
      },
    ],
  });
  const documentB = await indexDocument({
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Database Notes.txt',
    userId: USER_A,
    pages: [
      {
        pageNumber: 1,
        text: 'Database normalization removes redundancy by organizing columns and tables into normal forms.',
      },
    ],
  });
  await indexDocument({
    id: '33333333-3333-4333-8333-333333333333',
    name: 'Other Student Notes.txt',
    userId: USER_B,
    pages: [
      {
        pageNumber: 1,
        text: 'Binary search time complexity is O(log n). This belongs to another user and must never be retrieved.',
      },
    ],
  });

  const results = await retrieveRelevantChunks({
    query: 'binary search time complexity',
    userId: USER_A,
    topK: 4,
    maxPerDocument: 2,
  });

  assert.ok(results.length >= 2);
  assert.equal(results[0].chunk.documentId, documentA[0].documentId);
  assert.equal(results[0].chunk.pageNumber, 2);
  assert.ok(results.every((item) => item.chunk.documentId !== '33333333-3333-4333-8333-333333333333'));
  assert.ok(results.filter((item) => item.chunk.documentId === documentA[0].documentId).length <= 2);
  assert.equal(new Set(results.map((item) => item.chunk.id)).size, results.length);
  assert.ok(results.every((item) => item.score >= 0 && item.score <= 1));
  assert.ok(results[0].semanticScore >= 0 && results[0].keywordScore >= 0);

  const databaseOnly = await retrieveRelevantChunks({
    query: 'database normalization redundancy',
    userId: USER_A,
    documentIds: [documentB[0].documentId],
  });
  assert.ok(databaseOnly.length >= 1);
  assert.ok(databaseOnly.every((item) => item.chunk.documentId === documentB[0].documentId));

  const otherUser = await retrieveRelevantChunks({
    query: 'binary search time complexity',
    userId: 'retrieval-test-user-without-documents',
  });
  assert.deepEqual(otherUser, []);
});

test('grounded prompt and source mapping expose only retrieved evidence', () => {
  const retrieved = [
    {
      chunk: {
        documentId: 'doc-1',
        documentName: 'Networks.pdf',
        pageNumber: 42,
        chunkIndex: 7,
        chunkText: 'TCP provides reliable, ordered delivery using acknowledgements and retransmission.',
      },
      score: 0.87,
      semanticScore: 0.81,
      keywordScore: 0.64,
    },
    {
      chunk: {
        documentId: 'doc-2',
        documentName: 'Security.pdf',
        pageNumber: 3,
        chunkIndex: 1,
        chunkText: 'TLS runs above TCP and protects application data in transit.',
      },
      score: 0.72,
      semanticScore: 0.7,
      keywordScore: 0.5,
    },
  ];

  const prompt = buildGroundedPrompt('How does TCP deliver data reliably?', retrieved, [
    { sender: 'user', content: 'We are revising transport protocols.' },
  ]);

  assert.ok(prompt.includes('[SOURCE 1] Document: "Networks.pdf", Page: 42'));
  assert.ok(prompt.includes('[SOURCE 2] Document: "Security.pdf", Page: 3'));
  assert.ok(prompt.includes('Use ONLY the SOURCE MATERIAL EXCERPTS'));
  assert.ok(prompt.includes('I couldn\'t find enough information'));
  assert.ok(prompt.includes('PREVIOUS CONVERSATION CONTEXT'));
  assert.ok(prompt.includes('\\frac{numerator}{denominator}'));
  assert.ok(prompt.includes('\\begin{aligned}'));
  assert.ok(prompt.includes('USER QUESTION: How does TCP deliver data reliably?'));

  const sources = mapSources(retrieved);
  assert.equal(sources.length, 2);
  assert.deepEqual(sources[0], {
    documentId: 'doc-1',
    documentName: 'Networks.pdf',
    pageNumber: 42,
    chunkIndex: 7,
    excerpt: 'TCP provides reliable, ordered delivery using acknowledgements and retransmission.',
    score: 0.87,
    semanticScore: 0.81,
    keywordScore: 0.64,
  });
});

test('analysis schema rejects impossible frequency invariants', () => {
  const base = {
    summary: {
      papersUploaded: 1,
      papersAnalyzed: 1,
      papersFailed: 0,
      questionsDetected: 1,
      topicsDetected: 1,
      repeatedPatternsDetected: 0,
    },
    topics: [
      {
        name: 'Binary Search',
        unitName: 'Unit 1',
        frequency: 1,
        totalPapers: 1,
        papers: ['2024.pdf'],
        importance: 'high',
        questionPatterns: ['Explain binary search.'],
        reason: 'Appears in 1 of 1 paper.',
      },
    ],
    crossDocumentMatrix: [
      {
        topic: 'Binary Search',
        unitName: 'Unit 1',
        pyqFrequency: 1,
        totalPapers: 1,
        notesCovered: true,
        notesSources: [],
        status: 'covered',
      },
    ],
  };

  assert.doesNotThrow(() => validateAnalysis(base));

  assert.throws(
    () =>
      validateAnalysis({
        ...base,
        topics: [{ ...base.topics[0], frequency: 2, totalPapers: 1 }],
      }),
    /frequency exceeds total papers/
  );

  assert.throws(
    () =>
      validateAnalysis({
        ...base,
        crossDocumentMatrix: [{ ...base.crossDocumentMatrix[0], pyqFrequency: 2, totalPapers: 1 }],
      }),
    /frequency exceeds total papers/
  );
});
