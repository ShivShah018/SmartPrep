import test from 'node:test';
import assert from 'node:assert/strict';
import { v4 as uuidv4 } from 'uuid';
import { initDatabase, closeDatabase, db } from '../config/database.js';
import { hashPassword } from '../services/auth.service.js';
import { generateLocalEmbedding } from '../services/embedding.service.js';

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

    // 6. Clean transactional deletes
    assert.equal(await db.deleteConversation(convId, u1.id), true);
    assert.equal(await db.deleteDocument(docId, u1.id), true);
  } finally {
    await closeDatabase();
  }
});
