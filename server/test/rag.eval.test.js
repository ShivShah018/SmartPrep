import test from 'node:test';
import assert from 'node:assert/strict';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../config/database.js';
import { chunkDocumentPages } from '../services/chunker.service.js';
import { generateEmbeddingsWithMeta } from '../services/embedding.service.js';
import { retrieveRelevantChunks } from '../services/retrieval.service.js';
import { buildGroundedPrompt, generateRAGAnswerStream } from '../services/rag.service.js';

const EVAL_CORPUS = [
  {
    name: 'DSA_Notes.pdf',
    pages: [
      {
        pageNumber: 1,
        text: 'Stacks follow LIFO (Last In First Out) ordering. Push inserts an element at the top in O(1) time; pop removes the top element in O(1) time. Stacks are used in expression evaluation, balanced parentheses checking, and recursion call frames.',
      },
      {
        pageNumber: 2,
        text: 'A Binary Search Tree (BST) maintains the invariant that left subtree keys are smaller than the root key and right subtree keys are larger. Average search and insertion take O(log n) time, while worst-case skewed trees degrade to O(n).',
      },
      {
        pageNumber: 3,
        text: 'Dijkstra shortest path algorithm computes single-source shortest paths on weighted graphs with non-negative edge weights using a min-priority queue in O((V + E) log V) time.',
      },
      {
        pageNumber: 4,
        text: 'AVL trees are height-balanced binary search trees where the balance factor of every node is in {-1, 0, 1}, maintained via LL, RR, LR, and RL rotations after insertion or deletion.',
      },
    ],
  },
  {
    name: 'CN_Notes.pdf',
    pages: [
      {
        pageNumber: 1,
        text: 'TCP (Transmission Control Protocol) is connection-oriented and provides reliable, ordered byte-stream delivery with three-way handshake (SYN, SYN-ACK, ACK), sliding window flow control, and congestion control.',
      },
      {
        pageNumber: 2,
        text: 'UDP (User Datagram Protocol) is connectionless and lightweight without retransmission or congestion control, making it suitable for real-time DNS queries, VoIP, and live video streaming.',
      },
      {
        pageNumber: 3,
        text: 'ARP (Address Resolution Protocol) maps an IPv4 network address to a link-layer MAC hardware address on a local area network via broadcast request and unicast reply.',
      },
    ],
  },
  {
    name: 'OS_Notes.pdf',
    pages: [
      {
        pageNumber: 1,
        text: 'Deadlock occurs when four Coffman conditions hold simultaneously: mutual exclusion, hold and wait, no preemption, and circular wait. Banker algorithm avoids deadlock by checking safe state.',
      },
      {
        pageNumber: 2,
        text: 'Virtual memory uses paging and TLB (Translation Lookaside Buffer) to map virtual pages to physical frames. Page replacement policies include FIFO, LRU (Least Recently Used), and Optimal.',
      },
    ],
  },
  {
    name: 'DBMS_Syllabus.txt',
    pages: [
      {
        pageNumber: 1,
        text: 'Unit 3 Normalization: Functional dependencies, 1NF, 2NF, 3NF, and Boyce-Codd Normal Form (BCNF) to eliminate update anomalies and transitive dependencies. Unit 4: ACID transactions and two-phase locking (2PL).',
      },
    ],
  },
];

const EVAL_QUERIES = [
  { query: 'What is the time complexity of push and pop in a stack?', expectedDoc: 'DSA_Notes.pdf', expectedPage: 1 },
  { query: 'Explain Binary Search Tree invariant and worst-case search complexity', expectedDoc: 'DSA_Notes.pdf', expectedPage: 2 },
  { query: 'How does Dijkstra algorithm find shortest paths?', expectedDoc: 'DSA_Notes.pdf', expectedPage: 3 },
  { query: 'Which rotations restore balance in an AVL tree?', expectedDoc: 'DSA_Notes.pdf', expectedPage: 4 },
  { query: 'Explain TCP three-way handshake and reliability', expectedDoc: 'CN_Notes.pdf', expectedPage: 1 },
  { query: 'Why is UDP used for DNS and real-time streaming?', expectedDoc: 'CN_Notes.pdf', expectedPage: 2 },
  { query: 'How does ARP resolve an IP address to a MAC address?', expectedDoc: 'CN_Notes.pdf', expectedPage: 3 },
  { query: 'List the four Coffman conditions for deadlock and Banker algorithm', expectedDoc: 'OS_Notes.pdf', expectedPage: 1 },
  { query: 'What is the role of TLB and LRU in virtual memory paging?', expectedDoc: 'OS_Notes.pdf', expectedPage: 2 },
  { query: 'Explain BCNF, transitive dependencies, and two-phase locking', expectedDoc: 'DBMS_Syllabus.txt', expectedPage: 1 },
  // Harder / paraphrased queries
  { query: 'How do operating systems prevent circular wait resource stalls?', expectedDoc: 'OS_Notes.pdf', expectedPage: 1 },
  { query: 'Which protocol avoids retransmission overhead for voice calls?', expectedDoc: 'CN_Notes.pdf', expectedPage: 2 },
];

test('RAG evaluation: Hit@3, Hit@5, MRR, and grounded citation correctness across 12-query multi-subject corpus', async () => {
  const userId = `rag-eval-${uuidv4()}`;

  for (const doc of EVAL_CORPUS) {
    const docId = uuidv4();
    const chunks = chunkDocumentPages(doc.pages, {
      documentId: docId,
      documentName: doc.name,
      chunkSize: 400,
      chunkOverlap: 60,
    });
    const metas = await generateEmbeddingsWithMeta(chunks.map((c) => c.chunkText));
    const enriched = chunks.map((c, idx) => ({
      ...c,
      embedding: metas[idx].embedding,
      embeddingModel: metas[idx].model,
    }));
    await db.saveDocumentWithChunks(
      {
        id: docId,
        originalName: doc.name,
        mimeType: 'application/pdf',
        category: 'notes',
        fileSize: 1024,
        totalPages: doc.pages.length,
        totalChunks: enriched.length,
      },
      enriched,
      userId
    );
  }

  let hitsAt3 = 0;
  let hitsAt5 = 0;
  let reciprocalRankSum = 0;

  for (const item of EVAL_QUERIES) {
    const retrieved = await retrieveRelevantChunks({
      query: item.query,
      userId,
      topK: 5,
    });

    assert.ok(retrieved.length > 0, `Expected retrieved chunks for "${item.query}"`);

    const matchIndex = retrieved.findIndex(
      (r) => r.chunk.documentName === item.expectedDoc && r.chunk.pageNumber === item.expectedPage
    );

    if (matchIndex !== -1) {
      hitsAt5 += 1;
      if (matchIndex < 3) hitsAt3 += 1;
      reciprocalRankSum += 1 / (matchIndex + 1);
    }

    const prompt = buildGroundedPrompt(item.query, retrieved, []);
    for (const r of retrieved) {
      assert.ok(
        prompt.includes(`Document: "${r.chunk.documentName}", Page: ${r.chunk.pageNumber}`),
        'Prompt must cite retrieved document and page'
      );
    }

    const rag = await generateRAGAnswerStream({
      query: item.query,
      mode: 'rag',
      documentCount: EVAL_CORPUS.length,
      userId,
    });
    assert.equal(rag.mode, 'rag');
    assert.ok(rag.sources.length > 0);
    for (const src of rag.sources) {
      const validDoc = EVAL_CORPUS.find((d) => d.name === src.documentName);
      assert.ok(validDoc, `Source document "${src.documentName}" must exist in corpus`);
      assert.ok(
        validDoc.pages.some((p) => p.pageNumber === src.pageNumber),
        `Source page ${src.pageNumber} must exist in "${src.documentName}"`
      );
    }
  }

  const hitRateAt3 = hitsAt3 / EVAL_QUERIES.length;
  const hitRateAt5 = hitsAt5 / EVAL_QUERIES.length;
  const mrr = reciprocalRankSum / EVAL_QUERIES.length;
  console.log(
    `[RAG Eval] Queries=${EVAL_QUERIES.length} Docs=${EVAL_CORPUS.length} Hit@3=${(hitRateAt3 * 100).toFixed(1)}% Hit@5=${(hitRateAt5 * 100).toFixed(1)}% MRR=${mrr.toFixed(3)}`
  );

  assert.ok(hitRateAt3 >= 0.75, `Expected Hit@3 >= 0.75, got ${hitRateAt3}`);
  assert.ok(hitRateAt5 >= 0.80, `Expected Hit@5 >= 0.80, got ${hitRateAt5}`);
  assert.ok(mrr >= 0.60, `Expected MRR >= 0.60, got ${mrr}`);

  // Out-of-corpus negative query must refuse without fabricating citations
  const outOfCorpus = await generateRAGAnswerStream({
    query: 'What is the capital of Antarctica in medieval history?',
    mode: 'rag',
    documentCount: EVAL_CORPUS.length,
    userId,
  });
  assert.equal(outOfCorpus.sources.length, 0);
  assert.ok(outOfCorpus.answer.includes("couldn't find enough information"));
});
