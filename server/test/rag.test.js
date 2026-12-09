import path from 'path';
import fs from 'fs';
import { extractTextWithPages } from '../services/extraction.service.js';
import { chunkDocumentPages } from '../services/chunker.service.js';
import { generateEmbedding } from '../services/embedding.service.js';
import { db, initDatabase, closeDatabase } from '../config/database.js';
import { retrieveRelevantChunks } from '../services/retrieval.service.js';
import { generateRAGAnswer } from '../services/rag.service.js';
import { v4 as uuidv4 } from 'uuid';

async function runTest() {
  console.log('=== Phase 1: Core RAG Pipeline Test ===\n');

  // 1. Database Init
  await initDatabase();
  console.log('1. Database initialized.');

  try {
    if (!(await db.getUserById('test-user'))) {
      await db.createUser({
        id: 'test-user',
        email: 'rag-test@smartprep.invalid',
        name: 'RAG Test',
        passwordHash: 'test-only-hash',
      });
    }

  // 2. Extract text with page metadata from sample paper
  const samplePath = path.resolve('../samples/CS301-2022.txt');
  const buffer = fs.readFileSync(samplePath);
  const pages = await extractTextWithPages({ originalname: 'CS301-2022.txt', buffer });
  console.log(`2. Extracted ${pages.length} page(s) from CS301-2022.txt.`);

  // 3. Chunking
  const docId = uuidv4();
  const chunks = chunkDocumentPages(pages, {
    documentId: docId,
    documentName: 'CS301-2022.txt',
    chunkSize: 400,
    chunkOverlap: 50,
  });
  console.log(`3. Created ${chunks.length} text chunk(s).`);

  // 4. Embeddings
  const chunksWithEmbeddings = [];
  for (const c of chunks) {
    const embedding = await generateEmbedding(c.chunkText);
    chunksWithEmbeddings.push({ ...c, embedding });
  }
  console.log(`4. Generated 768-dim embeddings for all ${chunksWithEmbeddings.length} chunk(s).`);

  // Save to DB
  await db.saveDocument({
    id: docId,
    userId: 'test-user',
    originalName: 'CS301-2022.txt',
    mimeType: 'text/plain',
    fileSize: buffer.length,
    totalPages: pages.length,
    totalChunks: chunksWithEmbeddings.length,
  }, 'test-user');
  await db.saveChunks(chunksWithEmbeddings);
  console.log('5. Saved document and vector chunks to database.');

  // 6. Vector Retrieval Test
  const query = 'Explain binary search tree and its operations';
  const retrieved = await retrieveRelevantChunks({
    query,
    documentIds: [docId],
    userId: 'test-user',
    topK: 2,
    minRelevance: 0.1,
  });
  console.log(`\n6. Semantic Retrieval for query: "${query}":`);
  console.log(`   Found ${retrieved.length} relevant chunk(s):`);
  retrieved.forEach((r, idx) => {
    console.log(`   [${idx + 1}] Score: ${r.score.toFixed(3)} | Doc: ${r.chunk.documentName} | Page: ${r.chunk.pageNumber}`);
    console.log(`       Excerpt: "${r.chunk.chunkText.slice(0, 100)}..."`);
  });

  if (retrieved.length === 0) {
    throw new Error('Retrieval returned no chunks for a query present in the document.');
  }

  // 7. Grounded Answer Generation Test
  console.log('\n7. Generating Grounded RAG Answer...');
  const ragResult = await generateRAGAnswer({
    query,
    documentIds: [docId],
    userId: 'test-user',
    mode: 'rag',
    documentCount: 1,
  });
  console.log('\n--- RAG Answer Output ---');
  console.log(ragResult.answer);
  console.log('\n--- Sources Returned ---');
  console.dir(ragResult.sources, { depth: null });

  if (!ragResult.answer || ragResult.sources.length === 0) {
    throw new Error('Grounded RAG answer must contain text and at least one source.');
  }
  for (const source of ragResult.sources) {
    if (!source.documentName || !source.pageNumber) {
      throw new Error('Every source must include a document name and page number.');
    }
  }

  console.log('\n✅ PHASE 1 CORE RAG PIPELINE TEST COMPLETE - ALL VERIFICATIONS PASSED SUCCESSFULLY!');
  } finally {
    await closeDatabase();
  }
}

runTest().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
