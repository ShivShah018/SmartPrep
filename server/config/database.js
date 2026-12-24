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
  learning_sessions: [],
  generated_notes: [],
  question_sets: [],
  quiz_attempts: [],
  flashcard_decks: [],
  study_plans: [],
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

  if (!applied.has(3)) {
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS learning_sessions (
        id VARCHAR(64) PRIMARY KEY,
        user_id VARCHAR(64) NOT NULL,
        subject VARCHAR(160) DEFAULT '',
        unit_name VARCHAR(200) DEFAULT '',
        topic VARCHAR(200) NOT NULL,
        level VARCHAR(32) DEFAULT 'intermediate',
        messages JSON NOT NULL,
        sources JSON NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_learn_user_created (user_id, created_at),
        CONSTRAINT fk_learn_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);

    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS generated_notes (
        id VARCHAR(64) PRIMARY KEY,
        user_id VARCHAR(64) NOT NULL,
        subject VARCHAR(160) DEFAULT '',
        unit_name VARCHAR(200) DEFAULT '',
        topic VARCHAR(200) NOT NULL,
        mode VARCHAR(40) NOT NULL,
        title VARCHAR(255) NOT NULL,
        content LONGTEXT NOT NULL,
        sources JSON NOT NULL,
        source_hash VARCHAR(64) NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_notes_user_created (user_id, created_at),
        INDEX idx_notes_dedup (user_id, source_hash),
        CONSTRAINT fk_notes_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);

    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS question_sets (
        id VARCHAR(64) PRIMARY KEY,
        user_id VARCHAR(64) NOT NULL,
        subject VARCHAR(160) DEFAULT '',
        unit_name VARCHAR(200) DEFAULT '',
        topic VARCHAR(200) NOT NULL,
        difficulty VARCHAR(24) DEFAULT 'mixed',
        question_type VARCHAR(32) DEFAULT 'mixed',
        source_type VARCHAR(32) DEFAULT 'syllabus',
        questions JSON NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_qsets_user_created (user_id, created_at),
        CONSTRAINT fk_qsets_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);

    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS quiz_attempts (
        id VARCHAR(64) PRIMARY KEY,
        user_id VARCHAR(64) NOT NULL,
        question_set_id VARCHAR(64) DEFAULT NULL,
        mode VARCHAR(16) DEFAULT 'quiz',
        subject VARCHAR(160) DEFAULT '',
        title VARCHAR(255) NOT NULL,
        questions JSON NOT NULL,
        answers JSON NOT NULL,
        marked_for_review JSON NOT NULL,
        duration_seconds INT DEFAULT 0,
        started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME DEFAULT NULL,
        submitted_at DATETIME DEFAULT NULL,
        status VARCHAR(24) DEFAULT 'in_progress',
        score DOUBLE DEFAULT 0,
        total_marks DOUBLE DEFAULT 0,
        accuracy DOUBLE DEFAULT 0,
        topic_breakdown JSON NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_attempts_user_created (user_id, created_at),
        CONSTRAINT fk_attempts_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
        CONSTRAINT fk_attempts_qset FOREIGN KEY (question_set_id) REFERENCES question_sets(id) ON DELETE SET NULL ON UPDATE CASCADE
      );
    `);

    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS flashcard_decks (
        id VARCHAR(64) PRIMARY KEY,
        user_id VARCHAR(64) NOT NULL,
        subject VARCHAR(160) DEFAULT '',
        unit_name VARCHAR(200) DEFAULT '',
        topic VARCHAR(200) NOT NULL,
        title VARCHAR(255) NOT NULL,
        cards JSON NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_decks_user_created (user_id, created_at),
        CONSTRAINT fk_decks_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);

    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS study_plans (
        id VARCHAR(64) PRIMARY KEY,
        user_id VARCHAR(64) NOT NULL,
        subject VARCHAR(160) DEFAULT '',
        exam_date VARCHAR(32) NOT NULL,
        daily_hours DOUBLE NOT NULL,
        session_minutes INT DEFAULT 45,
        tasks JSON NOT NULL,
        unscheduled_topics JSON NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_plans_user_created (user_id, created_at),
        CONSTRAINT fk_plans_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);

    await mysqlPool.query(
      `INSERT INTO schema_migrations (version, name) VALUES (?, ?)`,
      [3, 'v1_learning_assessment_planning_tables']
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

  // Managed MySQL providers may require verified TLS over the public endpoint.
  const ssl = process.env.MYSQL_SSL === 'true'
    ? { minVersion: 'TLSv1.2', rejectUnauthorized: true, verifyIdentity: true }
    : undefined;
  // mysql2 now disables unencrypted RSA-key retrieval. Only permit it for
  // local development/CI loopback or an explicitly opted-in local Docker network.
  // Public managed database connections must use verified TLS instead.
  const isLoopback = ['localhost', '127.0.0.1', '::1'].includes(host);
  const allowPublicKeyRetrieval = !ssl && (
    (!config.isProduction && isLoopback) ||
    (process.env.MYSQL_ALLOW_LOCAL_KEY_RETRIEVAL === 'true' && host === 'mysql')
  );
  const connectionOptions = { host, user, password, port, ssl, allowPublicKeyRetrieval };

  try {
    // Allow a provisioned database and scoped user without CREATE DATABASE privileges.
    if (process.env.MYSQL_SKIP_CREATE_DATABASE !== 'true') {
      const tempConnection = await mysql.createConnection(connectionOptions);
      try {
        await tempConnection.query(`CREATE DATABASE IF NOT EXISTS ??;`, [database]);
      } finally {
        await tempConnection.end();
      }
    }

    mysqlPool = mysql.createPool({
      ...connectionOptions,
      database,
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

  // Learning Sessions (Teach Me)
  async saveLearningSession(session, userId) {
    if (!userId) throw new Error('saveLearningSession requires a userId');
    const now = new Date().toISOString();
    if (isMysqlActive) {
      await mysqlPool.query(
        `INSERT INTO learning_sessions (id, user_id, subject, unit_name, topic, level, messages, sources)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE messages = VALUES(messages), sources = VALUES(sources), level = VALUES(level), updated_at = CURRENT_TIMESTAMP`,
        [
          session.id,
          userId,
          session.subject || '',
          session.unitName || '',
          session.topic,
          session.level || 'intermediate',
          JSON.stringify(session.messages || []),
          JSON.stringify(session.sources || []),
        ]
      );
    } else {
      const idx = fallbackDb.learning_sessions.findIndex((s) => s.id === session.id && s.userId === userId);
      const record = { ...session, userId, updatedAt: now, createdAt: session.createdAt || now };
      if (idx >= 0) fallbackDb.learning_sessions[idx] = record;
      else fallbackDb.learning_sessions.unshift(record);
      await saveFallbackDb();
    }
    return session;
  },

  async getLearningSessions(userId) {
    if (!userId) throw new Error('getLearningSessions requires a userId');
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(
        `SELECT * FROM learning_sessions WHERE user_id = ? ORDER BY updated_at DESC`,
        [userId]
      );
      return rows.map((r) => ({
        id: r.id,
        subject: r.subject,
        unitName: r.unit_name,
        topic: r.topic,
        level: r.level,
        messages: typeof r.messages === 'string' ? JSON.parse(r.messages) : r.messages,
        sources: typeof r.sources === 'string' ? JSON.parse(r.sources) : r.sources,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    }
    return fallbackDb.learning_sessions.filter((s) => s.userId === userId);
  },

  async getLearningSession(id, userId) {
    const all = await db.getLearningSessions(userId);
    return all.find((s) => s.id === id) || null;
  },

  async deleteLearningSession(id, userId) {
    if (!userId) throw new Error('deleteLearningSession requires a userId');
    if (isMysqlActive) {
      const [res] = await mysqlPool.query(`DELETE FROM learning_sessions WHERE id = ? AND user_id = ?`, [id, userId]);
      return res.affectedRows > 0;
    }
    const before = fallbackDb.learning_sessions.length;
    fallbackDb.learning_sessions = fallbackDb.learning_sessions.filter((s) => !(s.id === id && s.userId === userId));
    if (fallbackDb.learning_sessions.length === before) return false;
    await saveFallbackDb();
    return true;
  },

  // Generated Notes
  async saveGeneratedNote(note, userId) {
    if (!userId) throw new Error('saveGeneratedNote requires a userId');
    const now = new Date().toISOString();
    if (isMysqlActive) {
      await mysqlPool.query(
        `INSERT INTO generated_notes (id, user_id, subject, unit_name, topic, mode, title, content, sources, source_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE title = VALUES(title), content = VALUES(content), sources = VALUES(sources), updated_at = CURRENT_TIMESTAMP`,
        [
          note.id,
          userId,
          note.subject || '',
          note.unitName || '',
          note.topic,
          note.mode,
          note.title,
          note.content,
          JSON.stringify(note.sources || []),
          note.sourceHash,
        ]
      );
    } else {
      const idx = fallbackDb.generated_notes.findIndex((n) => n.id === note.id && n.userId === userId);
      const record = { ...note, userId, createdAt: note.createdAt || now, updatedAt: now };
      if (idx >= 0) fallbackDb.generated_notes[idx] = record;
      else fallbackDb.generated_notes.unshift(record);
      await saveFallbackDb();
    }
    return note;
  },

  async getGeneratedNotes(userId) {
    if (!userId) throw new Error('getGeneratedNotes requires a userId');
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(
        `SELECT * FROM generated_notes WHERE user_id = ? ORDER BY updated_at DESC`,
        [userId]
      );
      return rows.map((r) => ({
        id: r.id,
        subject: r.subject,
        unitName: r.unit_name,
        topic: r.topic,
        mode: r.mode,
        title: r.title,
        content: r.content,
        sources: typeof r.sources === 'string' ? JSON.parse(r.sources) : r.sources,
        sourceHash: r.source_hash,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    }
    return fallbackDb.generated_notes.filter((n) => n.userId === userId);
  },

  async findNoteByHash(sourceHash, userId) {
    const notes = await db.getGeneratedNotes(userId);
    return notes.find((n) => n.sourceHash === sourceHash) || null;
  },

  async renameGeneratedNote(id, title, userId) {
    if (!userId) throw new Error('renameGeneratedNote requires a userId');
    if (isMysqlActive) {
      const [res] = await mysqlPool.query(
        `UPDATE generated_notes SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
        [title, id, userId]
      );
      return res.affectedRows > 0;
    }
    const note = fallbackDb.generated_notes.find((n) => n.id === id && n.userId === userId);
    if (!note) return false;
    note.title = title;
    note.updatedAt = new Date().toISOString();
    await saveFallbackDb();
    return true;
  },

  async deleteGeneratedNote(id, userId) {
    if (!userId) throw new Error('deleteGeneratedNote requires a userId');
    if (isMysqlActive) {
      const [res] = await mysqlPool.query(`DELETE FROM generated_notes WHERE id = ? AND user_id = ?`, [id, userId]);
      return res.affectedRows > 0;
    }
    const before = fallbackDb.generated_notes.length;
    fallbackDb.generated_notes = fallbackDb.generated_notes.filter((n) => !(n.id === id && n.userId === userId));
    if (fallbackDb.generated_notes.length === before) return false;
    await saveFallbackDb();
    return true;
  },

  // Question Sets
  async saveQuestionSet(qset, userId) {
    if (!userId) throw new Error('saveQuestionSet requires a userId');
    const now = new Date().toISOString();
    if (isMysqlActive) {
      await mysqlPool.query(
        `INSERT INTO question_sets (id, user_id, subject, unit_name, topic, difficulty, question_type, source_type, questions)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          qset.id,
          userId,
          qset.subject || '',
          qset.unitName || '',
          qset.topic,
          qset.difficulty || 'mixed',
          qset.questionType || 'mixed',
          qset.sourceType || 'syllabus',
          JSON.stringify(qset.questions || []),
        ]
      );
    } else {
      fallbackDb.question_sets.unshift({ ...qset, userId, createdAt: qset.createdAt || now });
      await saveFallbackDb();
    }
    return qset;
  },

  async getQuestionSets(userId) {
    if (!userId) throw new Error('getQuestionSets requires a userId');
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(
        `SELECT * FROM question_sets WHERE user_id = ? ORDER BY created_at DESC`,
        [userId]
      );
      return rows.map((r) => ({
        id: r.id,
        subject: r.subject,
        unitName: r.unit_name,
        topic: r.topic,
        difficulty: r.difficulty,
        questionType: r.question_type,
        sourceType: r.source_type,
        questions: typeof r.questions === 'string' ? JSON.parse(r.questions) : r.questions,
        createdAt: r.created_at,
      }));
    }
    return fallbackDb.question_sets.filter((q) => q.userId === userId);
  },

  async getQuestionSet(id, userId) {
    const sets = await db.getQuestionSets(userId);
    return sets.find((s) => s.id === id) || null;
  },

  // Quiz & Mock Exam Attempts
  async saveQuizAttempt(attempt, userId) {
    if (!userId) throw new Error('saveQuizAttempt requires a userId');
    const now = new Date().toISOString();
    if (isMysqlActive) {
      await mysqlPool.query(
        `INSERT INTO quiz_attempts
           (id, user_id, question_set_id, mode, subject, title, questions, answers, marked_for_review, duration_seconds, started_at, expires_at, submitted_at, status, score, total_marks, accuracy, topic_breakdown)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           answers = VALUES(answers), marked_for_review = VALUES(marked_for_review), submitted_at = VALUES(submitted_at),
           status = VALUES(status), score = VALUES(score), total_marks = VALUES(total_marks), accuracy = VALUES(accuracy), topic_breakdown = VALUES(topic_breakdown)`,
        [
          attempt.id,
          userId,
          attempt.questionSetId || null,
          attempt.mode || 'quiz',
          attempt.subject || '',
          attempt.title,
          JSON.stringify(attempt.questions || []),
          JSON.stringify(attempt.answers || {}),
          JSON.stringify(attempt.markedForReview || []),
          attempt.durationSeconds || 0,
          attempt.startedAt ? new Date(attempt.startedAt) : new Date(),
          attempt.expiresAt ? new Date(attempt.expiresAt) : null,
          attempt.submittedAt ? new Date(attempt.submittedAt) : null,
          attempt.status || 'in_progress',
          attempt.score || 0,
          attempt.totalMarks || 0,
          attempt.accuracy || 0,
          JSON.stringify(attempt.topicBreakdown || {}),
        ]
      );
    } else {
      const idx = fallbackDb.quiz_attempts.findIndex((a) => a.id === attempt.id && a.userId === userId);
      const record = { ...attempt, userId, createdAt: attempt.createdAt || now };
      if (idx >= 0) fallbackDb.quiz_attempts[idx] = record;
      else fallbackDb.quiz_attempts.unshift(record);
      await saveFallbackDb();
    }
    return attempt;
  },

  async getQuizAttempts(userId) {
    if (!userId) throw new Error('getQuizAttempts requires a userId');
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(
        `SELECT * FROM quiz_attempts WHERE user_id = ? ORDER BY created_at DESC`,
        [userId]
      );
      return rows.map((r) => ({
        id: r.id,
        questionSetId: r.question_set_id,
        mode: r.mode,
        subject: r.subject,
        title: r.title,
        questions: typeof r.questions === 'string' ? JSON.parse(r.questions) : r.questions,
        answers: typeof r.answers === 'string' ? JSON.parse(r.answers) : r.answers,
        markedForReview: typeof r.marked_for_review === 'string' ? JSON.parse(r.marked_for_review) : r.marked_for_review,
        durationSeconds: r.duration_seconds,
        startedAt: r.started_at,
        expiresAt: r.expires_at,
        submittedAt: r.submitted_at,
        status: r.status,
        score: r.score,
        totalMarks: r.total_marks,
        accuracy: r.accuracy,
        topicBreakdown: typeof r.topic_breakdown === 'string' ? JSON.parse(r.topic_breakdown) : r.topic_breakdown,
        createdAt: r.created_at,
      }));
    }
    return fallbackDb.quiz_attempts.filter((a) => a.userId === userId);
  },

  async getQuizAttempt(id, userId) {
    const attempts = await db.getQuizAttempts(userId);
    return attempts.find((a) => a.id === id) || null;
  },

  // Flashcard Decks
  async saveFlashcardDeck(deck, userId) {
    if (!userId) throw new Error('saveFlashcardDeck requires a userId');
    const now = new Date().toISOString();
    if (isMysqlActive) {
      await mysqlPool.query(
        `INSERT INTO flashcard_decks (id, user_id, subject, unit_name, topic, title, cards)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE cards = VALUES(cards), title = VALUES(title)`,
        [deck.id, userId, deck.subject || '', deck.unitName || '', deck.topic, deck.title, JSON.stringify(deck.cards || [])]
      );
    } else {
      const idx = fallbackDb.flashcard_decks.findIndex((d) => d.id === deck.id && d.userId === userId);
      const record = { ...deck, userId, createdAt: deck.createdAt || now };
      if (idx >= 0) fallbackDb.flashcard_decks[idx] = record;
      else fallbackDb.flashcard_decks.unshift(record);
      await saveFallbackDb();
    }
    return deck;
  },

  async getFlashcardDecks(userId) {
    if (!userId) throw new Error('getFlashcardDecks requires a userId');
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(
        `SELECT * FROM flashcard_decks WHERE user_id = ? ORDER BY created_at DESC`,
        [userId]
      );
      return rows.map((r) => ({
        id: r.id,
        subject: r.subject,
        unitName: r.unit_name,
        topic: r.topic,
        title: r.title,
        cards: typeof r.cards === 'string' ? JSON.parse(r.cards) : r.cards,
        createdAt: r.created_at,
      }));
    }
    return fallbackDb.flashcard_decks.filter((d) => d.userId === userId);
  },

  async getFlashcardDeck(id, userId) {
    const decks = await db.getFlashcardDecks(userId);
    return decks.find((d) => d.id === id) || null;
  },

  async deleteFlashcardDeck(id, userId) {
    if (!userId) throw new Error('deleteFlashcardDeck requires a userId');
    if (isMysqlActive) {
      const [res] = await mysqlPool.query(`DELETE FROM flashcard_decks WHERE id = ? AND user_id = ?`, [id, userId]);
      return res.affectedRows > 0;
    }
    const before = fallbackDb.flashcard_decks.length;
    fallbackDb.flashcard_decks = fallbackDb.flashcard_decks.filter((d) => !(d.id === id && d.userId === userId));
    if (fallbackDb.flashcard_decks.length === before) return false;
    await saveFallbackDb();
    return true;
  },

  // Study Plans
  async saveStudyPlan(plan, userId) {
    if (!userId) throw new Error('saveStudyPlan requires a userId');
    const now = new Date().toISOString();
    if (isMysqlActive) {
      await mysqlPool.query(
        `INSERT INTO study_plans (id, user_id, subject, exam_date, daily_hours, session_minutes, tasks, unscheduled_topics)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE tasks = VALUES(tasks), unscheduled_topics = VALUES(unscheduled_topics), daily_hours = VALUES(daily_hours), updated_at = CURRENT_TIMESTAMP`,
        [
          plan.id,
          userId,
          plan.subject || '',
          plan.examDate,
          plan.dailyHours,
          plan.sessionMinutes || 45,
          JSON.stringify(plan.tasks || []),
          JSON.stringify(plan.unscheduledTopics || []),
        ]
      );
    } else {
      const idx = fallbackDb.study_plans.findIndex((p) => p.id === plan.id && p.userId === userId);
      const record = { ...plan, userId, createdAt: plan.createdAt || now, updatedAt: now };
      if (idx >= 0) fallbackDb.study_plans[idx] = record;
      else fallbackDb.study_plans.unshift(record);
      await saveFallbackDb();
    }
    return plan;
  },

  async getStudyPlans(userId) {
    if (!userId) throw new Error('getStudyPlans requires a userId');
    if (isMysqlActive) {
      const [rows] = await mysqlPool.query(
        `SELECT * FROM study_plans WHERE user_id = ? ORDER BY updated_at DESC`,
        [userId]
      );
      return rows.map((r) => ({
        id: r.id,
        subject: r.subject,
        examDate: r.exam_date,
        dailyHours: r.daily_hours,
        sessionMinutes: r.session_minutes,
        tasks: typeof r.tasks === 'string' ? JSON.parse(r.tasks) : r.tasks,
        unscheduledTopics: typeof r.unscheduled_topics === 'string' ? JSON.parse(r.unscheduled_topics) : r.unscheduled_topics,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    }
    return fallbackDb.study_plans.filter((p) => p.userId === userId);
  },

  async getStudyPlan(id, userId) {
    const plans = await db.getStudyPlans(userId);
    return plans.find((p) => p.id === id) || null;
  },
};
