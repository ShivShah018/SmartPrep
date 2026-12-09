import mysql from 'mysql2/promise';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from '../config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = config.dataDir
  ? path.resolve(config.dataDir)
  : path.join(__dirname, '../data');
const JSON_DB_PATH = path.join(DATA_DIR, 'db.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const EMPTY_DB = {
  users: [],
  documents: [],
  document_chunks: [],
  conversations: [],
  messages: [],
  analysis_results: [],
};

let fallbackDb = structuredClone(EMPTY_DB);

if (fs.existsSync(JSON_DB_PATH)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(JSON_DB_PATH, 'utf-8'));
    fallbackDb = { ...structuredClone(EMPTY_DB), ...parsed };
    for (const key of Object.keys(EMPTY_DB)) {
      if (!Array.isArray(fallbackDb[key])) fallbackDb[key] = [];
    }
  } catch {
    console.warn('Could not parse local db.json fallback, starting fresh.');
  }
}

// Serialize writes so concurrent requests cannot interleave and corrupt the
// JSON fallback file. The temp-file + rename makes each write atomic.
let writeChain = Promise.resolve();
function saveFallbackDb() {
  writeChain = writeChain
    .then(async () => {
      const tmpPath = `${JSON_DB_PATH}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmpPath, JSON.stringify(fallbackDb, null, 2), 'utf-8');
      await fs.promises.rename(tmpPath, JSON_DB_PATH);
    })
    .catch((err) => {
      console.error('Failed to save fallback DB:', err.message);
    });
  return writeChain;
}

let mysqlPool = null;
let isMysqlActive = false;

async function withTransaction(fn) {
  if (!mysqlPool) throw new Error('MySQL pool is not initialized.');
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      // Ignore rollback errors after a connection failure.
    }
    throw err;
  } finally {
    conn.release();
  }
}

async function ensureConstraint(conn, database, table, constraintName, alterSql) {
  const [rows] = await conn.query(
    `SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = ? LIMIT 1`,
    [database, table, constraintName]
  );
  if (rows.length === 0) {
    await conn.query(alterSql);
  }
}

async function ensureIndex(conn, database, table, indexName, alterSql) {
  const [rows] = await conn.query(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
    [database, table, indexName]
  );
  if (rows.length === 0) {
    await conn.query(alterSql);
  }
}

async function runMigrations(database) {
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INT PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const [appliedRows] = await mysqlPool.query(`SELECT version FROM schema_migrations`);
  const applied = new Set(appliedRows.map((r) => Number(r.version)));

  if (!applied.has(1)) {
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(64) PRIMARY KEY,
        email VARCHAR(255) NOT NULL UNIQUE,
        name VARCHAR(120) DEFAULT '',
        password_hash VARCHAR(255) NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS documents (
        id VARCHAR(64) PRIMARY KEY,
        user_id VARCHAR(64) NOT NULL,
        original_name VARCHAR(255) NOT NULL,
        mime_type VARCHAR(100),
        category VARCHAR(20) DEFAULT 'other',
        file_size INT,
        total_pages INT DEFAULT 1,
        total_chunks INT DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_documents_user (user_id)
      );
    `);
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS document_chunks (
        id VARCHAR(64) PRIMARY KEY,
        document_id VARCHAR(64) NOT NULL,
        document_name VARCHAR(255) NOT NULL,
        page_number INT DEFAULT 1,
        chunk_index INT NOT NULL,
        chunk_text TEXT NOT NULL,
        embedding JSON,
        embedding_model VARCHAR(80) DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_doc_id (document_id)
      );
    `);
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS conversations (
        id VARCHAR(64) PRIMARY KEY,
        user_id VARCHAR(64) NOT NULL,
        title VARCHAR(255) NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_conversations_user (user_id)
      );
    `);
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS messages (
        id VARCHAR(64) PRIMARY KEY,
        conversation_id VARCHAR(64) NOT NULL,
        sender VARCHAR(20) NOT NULL,
        content TEXT NOT NULL,
        mode VARCHAR(20) DEFAULT 'rag',
        sources JSON,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_conv_id (conversation_id)
      );
    `);
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS analysis_results (
        id VARCHAR(64) PRIMARY KEY,
        user_id VARCHAR(64) NOT NULL,
        result_json JSON NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_analysis_user (user_id)
      );
    `);

    for (const statement of [
      `ALTER TABLE documents ADD COLUMN category VARCHAR(20) DEFAULT 'other'`,
      `ALTER TABLE document_chunks ADD COLUMN embedding_model VARCHAR(80) DEFAULT NULL`,
    ]) {
      try {
        await mysqlPool.query(statement);
      } catch (err) {
        if (err.code !== 'ER_DUP_FIELDNAME') throw err;
      }
    }

    await mysqlPool.query(
      `INSERT INTO schema_migrations (version, name) VALUES (?, ?)`,
      [1, 'baseline_schema']
    );
  }

  if (!applied.has(2)) {
    // Clean up any pre-existing orphaned rows before enforcing foreign keys.
    await mysqlPool.query(`DELETE FROM document_chunks WHERE document_id NOT IN (SELECT id FROM documents)`);
    await mysqlPool.query(`DELETE FROM messages WHERE conversation_id NOT IN (SELECT id FROM conversations)`);
    await mysqlPool.query(`DELETE FROM documents WHERE user_id NOT IN (SELECT id FROM users)`);
    await mysqlPool.query(`DELETE FROM conversations WHERE user_id NOT IN (SELECT id FROM users)`);
    await mysqlPool.query(`DELETE FROM analysis_results WHERE user_id NOT IN (SELECT id FROM users)`);

    await ensureConstraint(
      mysqlPool,
      database,
      'documents',
      'fk_documents_user',
      `ALTER TABLE documents ADD CONSTRAINT fk_documents_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE`
    );
    await ensureConstraint(
      mysqlPool,
      database,
      'document_chunks',
      'fk_chunks_document',
      `ALTER TABLE document_chunks ADD CONSTRAINT fk_chunks_document FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE ON UPDATE CASCADE`
    );
    await ensureConstraint(
      mysqlPool,
      database,
      'conversations',
      'fk_conversations_user',
      `ALTER TABLE conversations ADD CONSTRAINT fk_conversations_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE`
    );
    await ensureConstraint(
      mysqlPool,
      database,
      'messages',
      'fk_messages_conversation',
      `ALTER TABLE messages ADD CONSTRAINT fk_messages_conversation FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE ON UPDATE CASCADE`
    );
    await ensureConstraint(
      mysqlPool,
      database,
      'analysis_results',
      'fk_analysis_user',
      `ALTER TABLE analysis_results ADD CONSTRAINT fk_analysis_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE`
    );

    await ensureIndex(
      mysqlPool,
      database,
      'documents',
      'idx_documents_user_created',
      `CREATE INDEX idx_documents_user_created ON documents (user_id, created_at)`
    );
    await ensureIndex(
      mysqlPool,
      database,
      'document_chunks',
      'idx_chunks_doc_page_idx',
      `CREATE INDEX idx_chunks_doc_page_idx ON document_chunks (document_id, page_number, chunk_index)`
    );
    await ensureIndex(
      mysqlPool,
      database,
      'conversations',
      'idx_conversations_user_created',
      `CREATE INDEX idx_conversations_user_created ON conversations (user_id, created_at)`
    );
    await ensureIndex(
      mysqlPool,
      database,
      'messages',
      'idx_messages_conv_created',
      `CREATE INDEX idx_messages_conv_created ON messages (conversation_id, created_at)`
    );
    await ensureIndex(
      mysqlPool,
      database,
      'analysis_results',
      'idx_analysis_user_created',
      `CREATE INDEX idx_analysis_user_created ON analysis_results (user_id, created_at)`
    );

    await mysqlPool.query(
      `INSERT INTO schema_migrations (version, name) VALUES (?, ?)`,
      [2, 'foreign_keys_and_composite_indexes']
    );
  }
}

function mapChunkRow(r) {
  return {
    id: r.id,
    documentId: r.document_id,
    documentName: r.document_name,
    pageNumber: r.page_number,
    chunkIndex: r.chunk_index,
    chunkText: r.chunk_text,
    embedding: typeof r.embedding === 'string' ? JSON.parse(r.embedding) : r.embedding,
    embeddingModel: r.embedding_model || null,
  };
}

export async function initDatabase() {
  const host = process.env.MYSQL_HOST || 'localhost';
  const user = process.env.MYSQL_USER || 'root';
  const password = process.env.MYSQL_PASSWORD || '';
  const database = process.env.MYSQL_DATABASE || 'smartprep';
  const port = Number(process.env.MYSQL_PORT || 3306);

  try {
    const tempConnection = await mysql.createConnection({ host, user, password, port });
    await tempConnection.query(`CREATE DATABASE IF NOT EXISTS \`${database}\`;`);
    await tempConnection.end();

    mysqlPool = mysql.createPool({
      host,
      user,
      password,
      database,
      port,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
    });

    await runMigrations(database);

    isMysqlActive = true;
    console.log('✅ Connected to MySQL database successfully.');
  } catch (err) {
    if (config.isProduction || process.env.MYSQL_REQUIRED === 'true') {
      isMysqlActive = false;
      throw new Error(`MySQL initialization failed in required mode: ${err.message}`, { cause: err });
    }
    console.log(`ℹ️ MySQL connection unconfigured or unavailable (${err.message}). Using resilient local JSON store.`);
    isMysqlActive = false;
  }
}

export async function closeDatabase() {
  if (mysqlPool) {
    await mysqlPool.end();
    mysqlPool = null;
  }
  isMysqlActive = false;
}

export const db = {
  isMysql: () => isMysqlActive,
  getStorageMode: () => (isMysqlActive ? 'mysql' : 'json'),
  async checkReadiness() {
    if (!isMysqlActive) {
      return { ready: !config.isProduction, storage: 'json' };
    }
    try {
      await mysqlPool.query('SELECT 1');
      return { ready: true, storage: 'mysql' };
    } catch {
      return { ready: false, storage: 'mysql' };
    }
  },
  withTransaction,

  // Users
  async createUser({ id, email, name = '', passwordHash }) {
    if (isMysqlActive) {
      await mysqlPool.query(
        `INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)`,
        [id, email, name, passwordHash]
      );
      return { id, email, name };
    }
    const record = {
      id,
      email,
      name,
      password_hash: passwordHash,
      created_at: new Date().toISOString(),
    };
    fallbackDb.users.push(record);
    await saveFallbackDb();
    return { id, email, name };
  },

  async getUserByEmail(email) {
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(`SELECT * FROM users WHERE email = ? LIMIT 1`, [email]);
      return rows[0] || null;
    }
    return fallbackDb.users.find((u) => u.email === email) || null;
  },

  async getUserById(id) {
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(`SELECT id, email, name, created_at FROM users WHERE id = ? LIMIT 1`, [id]);
      return rows[0] || null;
    }
    const user = fallbackDb.users.find((u) => u.id === id);
    if (!user) return null;
    return { id: user.id, email: user.email, name: user.name, created_at: user.created_at };
  },

  // Analysis results (always user scoped)
  async saveAnalysisResult(res, userId) {
    if (!userId) throw new Error('saveAnalysisResult requires a userId');
    if (isMysqlActive) {
      await mysqlPool.query(
        `INSERT INTO analysis_results (id, user_id, result_json) VALUES (?, ?, ?)`,
        [res.id, userId, JSON.stringify(res)]
      );
    } else {
      fallbackDb.analysis_results.unshift({
        id: res.id,
        user_id: userId,
        result_json: res,
        created_at: new Date().toISOString(),
      });
      await saveFallbackDb();
    }
  },

  async getAnalysisResults(userId) {
    if (!userId) throw new Error('getAnalysisResults requires a userId');
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(
        `SELECT result_json FROM analysis_results WHERE user_id = ? ORDER BY created_at DESC`,
        [userId]
      );
      return rows.map((r) => (typeof r.result_json === 'string' ? JSON.parse(r.result_json) : r.result_json));
    }
    return fallbackDb.analysis_results
      .filter((a) => a.user_id === userId)
      .map((a) => a.result_json);
  },

  async getAnalysisResult(id, userId) {
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(
        `SELECT result_json FROM analysis_results WHERE id = ? AND user_id = ? LIMIT 1`,
        [id, userId]
      );
      if (!rows[0]) return null;
      return typeof rows[0].result_json === 'string' ? JSON.parse(rows[0].result_json) : rows[0].result_json;
    }
    const row = fallbackDb.analysis_results.find((a) => a.id === id && a.user_id === userId);
    return row ? row.result_json : null;
  },

  // Documents
  async saveDocument(doc, userId) {
    if (!userId) throw new Error('saveDocument requires a userId');
    if (isMysqlActive) {
      await mysqlPool.query(
        `INSERT INTO documents (id, user_id, original_name, mime_type, category, file_size, total_pages, total_chunks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          doc.id,
          userId,
          doc.originalName,
          doc.mimeType,
          doc.category || 'other',
          doc.fileSize,
          doc.totalPages,
          doc.totalChunks,
        ]
      );
    } else {
      fallbackDb.documents.push({
        id: doc.id,
        user_id: userId,
        original_name: doc.originalName,
        mime_type: doc.mimeType,
        category: doc.category || 'other',
        file_size: doc.fileSize,
        total_pages: doc.totalPages,
        total_chunks: doc.totalChunks,
        created_at: new Date().toISOString(),
      });
      await saveFallbackDb();
    }
  },

  async getDocuments(userId) {
    if (!userId) throw new Error('getDocuments requires a userId');
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(
        `SELECT * FROM documents WHERE user_id = ? ORDER BY created_at DESC`,
        [userId]
      );
      return rows;
    }
    return fallbackDb.documents
      .filter((d) => d.user_id === userId)
      .slice()
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  },

  async getDocument(id, userId) {
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(
        `SELECT * FROM documents WHERE id = ? AND user_id = ? LIMIT 1`,
        [id, userId]
      );
      return rows[0] || null;
    }
    return fallbackDb.documents.find((d) => d.id === id && d.user_id === userId) || null;
  },

  async getDocumentsByIds(ids, userId) {
    if (!Array.isArray(ids) || ids.length === 0) return [];
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(
        `SELECT * FROM documents WHERE user_id = ? AND id IN (?)`,
        [userId, ids]
      );
      return rows;
    }
    return fallbackDb.documents.filter((d) => d.user_id === userId && ids.includes(d.id));
  },

  async saveDocumentWithChunks(doc, chunks, userId) {
    if (!userId) throw new Error('saveDocumentWithChunks requires a userId');
    if (isMysqlActive) {
      return withTransaction(async (conn) => {
        await conn.query(
          `INSERT INTO documents (id, user_id, original_name, mime_type, category, file_size, total_pages, total_chunks)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            doc.id,
            userId,
            doc.originalName,
            doc.mimeType,
            doc.category || 'other',
            doc.fileSize,
            doc.totalPages,
            doc.totalChunks,
          ]
        );
        if (Array.isArray(chunks) && chunks.length > 0) {
          const rows = chunks.map((c) => [
            c.id,
            c.documentId,
            c.documentName,
            c.pageNumber,
            c.chunkIndex,
            c.chunkText,
            JSON.stringify(c.embedding),
            c.embeddingModel || null,
          ]);
          await conn.query(
            `INSERT INTO document_chunks
               (id, document_id, document_name, page_number, chunk_index, chunk_text, embedding, embedding_model)
             VALUES ?`,
            [rows]
          );
        }
      });
    }
    await db.saveDocument(doc, userId);
    await db.saveChunks(chunks);
  },

  async deleteDocument(id, userId) {
    if (!userId) throw new Error('deleteDocument requires a userId');
    if (isMysqlActive) {
      return withTransaction(async (conn) => {
        const [existing] = await conn.query(
          `SELECT id FROM documents WHERE id = ? AND user_id = ? LIMIT 1`,
          [id, userId]
        );
        if (!existing[0]) return false;
        await conn.query(`DELETE FROM document_chunks WHERE document_id = ?`, [id]);
        await conn.query(`DELETE FROM documents WHERE id = ? AND user_id = ?`, [id, userId]);
        return true;
      });
    }

    const owned = fallbackDb.documents.some((d) => d.id === id && d.user_id === userId);
    if (!owned) return false;
    fallbackDb.documents = fallbackDb.documents.filter((d) => !(d.id === id && d.user_id === userId));
    fallbackDb.document_chunks = fallbackDb.document_chunks.filter((c) => c.document_id !== id);
    await saveFallbackDb();
    return true;
  },

  // Chunks & embeddings
  async saveChunks(chunks) {
    if (!chunks || chunks.length === 0) return;
    if (isMysqlActive) {
      const rows = chunks.map((c) => [
        c.id,
        c.documentId,
        c.documentName,
        c.pageNumber,
        c.chunkIndex,
        c.chunkText,
        JSON.stringify(c.embedding),
        c.embeddingModel || null,
      ]);
      await mysqlPool.query(
        `INSERT INTO document_chunks
           (id, document_id, document_name, page_number, chunk_index, chunk_text, embedding, embedding_model)
         VALUES ?`,
        [rows]
      );
    } else {
      for (const c of chunks) {
        fallbackDb.document_chunks.push({
          id: c.id,
          document_id: c.documentId,
          document_name: c.documentName,
          page_number: c.pageNumber,
          chunk_index: c.chunkIndex,
          chunk_text: c.chunkText,
          embedding: c.embedding,
          embedding_model: c.embeddingModel || null,
        });
      }
      await saveFallbackDb();
    }
  },

  /**
   * Returns chunks that belong to a user. When `documentIds` is provided, the
   * query is still scoped by user_id, so another user's document id can never
   * be used to read data.
   */
  async getAllChunks(documentIds = null, userId) {
    if (!userId) throw new Error('getAllChunks requires a userId');
    if (isMysqlActive) {
      let query = `
        SELECT c.id, c.document_id, c.document_name, c.page_number, c.chunk_index,
               c.chunk_text, c.embedding, c.embedding_model
        FROM document_chunks c
        JOIN documents d ON d.id = c.document_id
        WHERE d.user_id = ?`;
      const params = [userId];
      if (Array.isArray(documentIds) && documentIds.length > 0) {
        query += ` AND c.document_id IN (?)`;
        params.push(documentIds);
      }
      const [rows] = await mysqlPool.query(query, params);
      return rows.map(mapChunkRow);
    }

    const ownedDocIds = new Set(
      fallbackDb.documents.filter((d) => d.user_id === userId).map((d) => d.id)
    );
    let chunks = fallbackDb.document_chunks.filter((c) => ownedDocIds.has(c.document_id));
    if (Array.isArray(documentIds) && documentIds.length > 0) {
      const requested = new Set(documentIds);
      chunks = chunks.filter((c) => requested.has(c.document_id));
    }
    return chunks.map((c) => ({
      id: c.id,
      documentId: c.document_id,
      documentName: c.document_name,
      pageNumber: c.page_number,
      chunkIndex: c.chunk_index,
      chunkText: c.chunk_text,
      embedding: c.embedding,
      embeddingModel: c.embedding_model || null,
    }));
  },

  async getChunksForDocument(documentId, userId) {
    const chunks = await db.getAllChunks([documentId], userId);
    return chunks.slice().sort((a, b) => {
      if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
      return a.chunkIndex - b.chunkIndex;
    });
  },

  // Conversations
  async createConversation(id, title, userId) {
    if (!userId) throw new Error('createConversation requires a userId');
    const now = new Date().toISOString();
    if (isMysqlActive) {
      await mysqlPool.query(
        `INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)`,
        [id, userId, title]
      );
    } else {
      fallbackDb.conversations.unshift({ id, user_id: userId, title, created_at: now, updated_at: now });
      await saveFallbackDb();
    }
    return { id, title, user_id: userId, created_at: now };
  },

  async getConversations(userId) {
    if (!userId) throw new Error('getConversations requires a userId');
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(
        `SELECT * FROM conversations WHERE user_id = ? ORDER BY created_at DESC`,
        [userId]
      );
      return rows;
    }
    return fallbackDb.conversations
      .filter((c) => c.user_id === userId)
      .slice()
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  },

  async getConversation(id, userId) {
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(
        `SELECT * FROM conversations WHERE id = ? AND user_id = ? LIMIT 1`,
        [id, userId]
      );
      return rows[0] || null;
    }
    return fallbackDb.conversations.find((c) => c.id === id && c.user_id === userId) || null;
  },

  async deleteConversation(id, userId) {
    if (!userId) throw new Error('deleteConversation requires a userId');

    if (isMysqlActive) {
      return withTransaction(async (conn) => {
        const [existing] = await conn.query(
          `SELECT id FROM conversations WHERE id = ? AND user_id = ? LIMIT 1`,
          [id, userId]
        );
        if (!existing[0]) return false;
        await conn.query(`DELETE FROM messages WHERE conversation_id = ?`, [id]);
        await conn.query(`DELETE FROM conversations WHERE id = ? AND user_id = ?`, [id, userId]);
        return true;
      });
    }
    const conversation = await db.getConversation(id, userId);
    if (!conversation) return false;
    fallbackDb.conversations = fallbackDb.conversations.filter(
      (c) => !(c.id === id && c.user_id === userId)
    );
    fallbackDb.messages = fallbackDb.messages.filter((m) => m.conversation_id !== id);
    await saveFallbackDb();
    return true;
  },

  // Messages
  async saveMessage(msg) {
    if (isMysqlActive) {
      await mysqlPool.query(
        `INSERT INTO messages (id, conversation_id, sender, content, mode, sources) VALUES (?, ?, ?, ?, ?, ?)`,
        [msg.id, msg.conversationId, msg.sender, msg.content, msg.mode || 'rag', JSON.stringify(msg.sources || [])]
      );
    } else {
      fallbackDb.messages.push({
        id: msg.id,
        conversation_id: msg.conversationId,
        sender: msg.sender,
        content: msg.content,
        mode: msg.mode || 'rag',
        sources: msg.sources || [],
        created_at: new Date().toISOString(),
      });
      await saveFallbackDb();
    }
  },

  async getMessages(conversationId, userId) {
    if (!userId) throw new Error('getMessages requires a userId');
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(
        `SELECT m.* FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE m.conversation_id = ? AND c.user_id = ?
         ORDER BY m.created_at ASC, m.id ASC`,
        [conversationId, userId]
      );
      return rows.map((r) => ({
        ...r,
        conversationId: r.conversation_id,
        sources: typeof r.sources === 'string' ? JSON.parse(r.sources) : r.sources,
      }));
    }
    const conversation = await db.getConversation(conversationId, userId);
    if (!conversation) return [];
    return fallbackDb.messages
      .filter((m) => m.conversation_id === conversationId)
      .map((m) => ({
        id: m.id,
        conversationId: m.conversation_id,
        sender: m.sender,
        content: m.content,
        mode: m.mode,
        sources: m.sources,
        created_at: m.created_at,
      }));
  },

  /**
   * One-time migration helper for deployments that predate authentication.
   * Only runs when LEGACY_OWNER_EMAIL matches the account being registered.
   */
  async claimLegacyData(userId) {
    if (isMysqlActive) {
      await withTransaction(async (conn) => {
        for (const table of ['documents', 'conversations', 'analysis_results']) {
          await conn.query(`UPDATE ${table} SET user_id = ? WHERE user_id = 'default-user'`, [userId]);
        }
      });
      return;
    }

    for (const doc of fallbackDb.documents) {
      if (doc.user_id === 'default-user') doc.user_id = userId;
    }
    for (const conv of fallbackDb.conversations) {
      if (conv.user_id === 'default-user') conv.user_id = userId;
    }
    for (const result of fallbackDb.analysis_results) {
      if (result.user_id === 'default-user') result.user_id = userId;
    }
    await saveFallbackDb();
  },
};
