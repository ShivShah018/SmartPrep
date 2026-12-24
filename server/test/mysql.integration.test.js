import test from 'node:test';
import assert from 'node:assert/strict';
import { v4 as uuidv4 } from 'uuid';
import { initDatabase, closeDatabase, db } from '../config/database.js';
import { hashPassword } from '../services/auth.service.js';
import { generateLocalEmbedding } from '../services/embedding.service.js';
import { getQuizAttemptById, startQuizOrMockAttempt, submitQuizAttempt } from '../services/quiz.service.js';
import { computeStudentAnalytics } from '../services/analytics.service.js';

const hasMysqlEnv = Boolean(process.env.MYSQL_HOST && process.env.MYSQL_DATABASE);

test('MySQL integration: migrations, FKs, transactions, isolation & readiness', async (t) => {
  if (!hasMysqlEnv) {
    t.skip('MYSQL_HOST / MYSQL_DATABASE not configured; skipping live MySQL integration test.');
    return;
  }

  await initDatabase();
  assert.equal(db.isMysql(), true, 'Expected active MySQL connection');

  try {
    const readiness = await db.checkReadiness();
    assert.deepEqual(readiness, { ready: true, storage: 'mysql' });

    // 1. Create two isolated users concurrently
    const u1 = { id: uuidv4(), email: `u1-${Date.now()}@example.com`, name: 'User One', passwordHash: await hashPassword('Password123!') };
    const u2 = { id: uuidv4(), email: `u2-${Date.now()}@example.com`, name: 'User Two', passwordHash: await hashPassword('Password123!') };
    await Promise.all([db.createUser(u1), db.createUser(u2)]);

    // 2. Foreign key integrity: inserting chunk for non-existent document must fail
    await assert.rejects(
      db.saveChunks([
        {
          id: uuidv4(),
          documentId: uuidv4(),
          documentName: 'orphan.txt',
          pageNumber: 1,
          chunkIndex: 0,
          chunkText: 'orphan text',
          embedding: generateLocalEmbedding('orphan text'),
          embeddingModel: 'local-hash-v2',
        },
      ])
    );

    // 3. Transaction rollback: partial failure inside withTransaction must leave 0 rows
    const rollbackDocId = uuidv4();
    await assert.rejects(
      db.withTransaction(async (conn) => {
        await conn.query(
          `INSERT INTO documents (id, user_id, original_name, mime_type, category, file_size, total_pages, total_chunks)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [rollbackDocId, u1.id, 'rollback.txt', 'text/plain', 'notes', 10, 1, 1]
        );
        throw new Error('Simulated mid-transaction failure');
      })
    );
    assert.equal(await db.getDocument(rollbackDocId, u1.id), null);

    // 4. Transactional saveDocumentWithChunks & user isolation
    const docId = uuidv4();
    const chunkText = 'Binary search runs in O(log n) time.';
    await db.saveDocumentWithChunks(
      {
        id: docId,
        originalName: 'notes.txt',
        mimeType: 'text/plain',
        category: 'notes',
        fileSize: chunkText.length,
        totalPages: 1,
        totalChunks: 1,
      },
      [
        {
          id: uuidv4(),
          documentId: docId,
          documentName: 'notes.txt',
          pageNumber: 1,
          chunkIndex: 0,
          chunkText,
          embedding: generateLocalEmbedding(chunkText),
          embeddingModel: 'local-hash-v2',
        },
      ],
      u1.id
    );

    assert.equal((await db.getDocuments(u1.id)).length, 1);
    assert.equal((await db.getDocuments(u2.id)).length, 0);
    assert.equal((await db.getAllChunks([docId], u2.id)).length, 0);
    assert.equal(await db.deleteDocument(docId, u2.id), false);

    // 5. Conversations, messages & analysis isolation
    const convId = uuidv4();
    await db.createConversation(convId, 'Test Chat', u1.id);
    await db.saveMessage({
      id: uuidv4(),
      conversationId: convId,
      sender: 'user',
      content: 'Explain binary search',
      mode: 'rag',
      sources: [],
    });
    assert.equal((await db.getMessages(convId, u1.id)).length, 1);
    assert.equal((await db.getMessages(convId, u2.id)).length, 0);

    // 6. Submitted quiz review, retry, and objective analytics survive SQL reloads.
    const questionSetId = uuidv4();
    const questions = [
      { id: uuidv4(), questionText: 'Is a sorted array required?', questionType: 'true_false', options: ['True', 'False'], correctAnswer: 'True', explanation: 'Binary search needs sorted order.', topic: 'Binary Search', marks: 1 },
      { id: uuidv4(), questionText: 'Worst-case time complexity?', questionType: 'mcq', options: ['O(log n)', 'O(n)'], correctAnswer: 'O(log n)', explanation: 'The search space halves.', topic: 'Binary Search', marks: 1 },
    ];
    await db.saveQuestionSet({ id: questionSetId, subject: 'DSA', topic: 'Binary Search', questions }, u1.id);
    const attempt = await startQuizOrMockAttempt({ questionSetId, userId: u1.id });
    assert.equal(attempt.questions[0].correctAnswer, undefined);
    await submitQuizAttempt({
      attemptId: attempt.id,
      answers: { [questions[0].id]: 'True', [questions[1].id]: 'O(n)' },
      userId: u1.id,
    });

    const reloaded = await getQuizAttemptById(attempt.id, u1.id);
    assert.equal(reloaded.questionResults.length, 2);
    assert.equal(reloaded.questionResults[0].isCorrect, true);
    assert.equal(reloaded.questionResults[1].isCorrect, false);
    const analytics = await computeStudentAnalytics(u1.id);
    assert.equal(analytics.summary.objectiveDenominator, '1/2');
    assert.equal(analytics.summary.overallObjectiveAccuracy, 50);
    const retry = await startQuizOrMockAttempt({ incorrectOnlyFromAttemptId: attempt.id, userId: u1.id });
    assert.deepEqual(retry.questions.map((q) => q.id), [questions[1].id]);
    assert.equal(retry.questions[0].correctAnswer, undefined);

    // 7. Clean transactional deletes
    assert.equal(await db.deleteConversation(convId, u1.id), true);
    assert.equal(await db.deleteDocument(docId, u1.id), true);
  } finally {
    await closeDatabase();
  }
});
