# SmartPrep 🎓

SmartPrep is a full-stack AI-powered academic exam preparation platform built with **React 18, TypeScript, Node.js, Express, MySQL 8+, and Google Gemini**. It enables students to upload syllabi, lecture notes, textbooks, and previous-year question papers (PYQs), ask grounded questions with inline page citations over Server-Sent Events (SSE), and run deterministic cross-document analysis to identify high-frequency topics, notes coverage gaps, and explainable study priorities.

---

## 🌟 Main Features

### 1. Grounded Hybrid RAG & Streaming Chat
- **Multi-Format Document Ingestion:** Supports `.pdf`, `.docx`, `.txt`, and `.md` with extension, MIME, filename sanitization, and magic-byte validation (`%PDF-`, ZIP `504b0304`, non-null UTF-8).
- **Page-Aware Extraction & Vision OCR Fallback:** Uses `pdf-parse` and `mammoth` for text extraction while preserving `pageNumber`. For scanned/handwritten PDFs with no selectable text, falls back to Gemini Vision OCR with bounded concurrency (`2` pages at a time).
- **Sliding-Window Chunking & 768-Dim Embeddings:** Splits pages into `600`-character overlapping chunks (`100`-character overlap) and generates native `768`-dimensional unit-normalized embeddings via `gemini-embedding-001` (`outputDimensionality: 768`) with a deterministic `local-hash-v2` offline fallback.
- **Hybrid Retrieval & MMR Diversity:** Combines dense cosine similarity (`0.65`) with BM25 lexical scoring (`0.35`) and an exact-phrase bonus (`+0.12`), removes near-duplicates (Jaccard $\ge 0.88$), and applies Maximal Marginal Relevance ($\lambda = 0.72$, max `2` chunks per document, `topK = 5`).
- **Fast-Path Router & SSE Streaming:** Sub-millisecond deterministic router bypasses vector search for casual greetings. Streams grounded responses via SSE (`meta`, `sources`, `chunk`, `done`, `error` + `15s` heartbeat) with disconnect cleanup and `[Document name, p. PAGE]` citations.

### 2. Deterministic Academic Intelligence Engine
- **Syllabus Analyzer:** Parses units/modules, weightages, topic lists, and explicit prerequisites from uploaded syllabi.
- **Advanced PYQ Analyzer:** Splits past papers into individual questions, extracts exam years, classifies question types (`theory`, `numerical`, `derivation`, `diagram`), computes unit-wise question distributions and year-by-year topic trends, and marks partial matches as `uncertain`.
- **Cross-Document Intelligence Matrix:** Correlates **Syllabus + Notes + PYQs** into a 5-category matrix (`high-freq-adequate-notes`, `high-freq-insufficient-notes`, `low-freq-adequate-notes`, `low-freq-insufficient-notes`, `not-observed-in-pyqs`) with years appeared and representative PYQ previews.
- **Explainable Exam Priority Matrix:** Ranks topics using a transparent weighted heuristic—PYQ frequency (`50%`), notes coverage gap (`20%`), syllabus unit position (`15%`), and recency (`15%`)—with `High`/`Medium`/`Low` tiers and evidence strings.

### 3. Security & Reliability
- **Authentication & Isolation:** `scrypt` password hashing, `crypto.timingSafeEqual` checks, HMAC-SHA256 bearer tokens, strict `user_id` scoping across all queries, and startup rejection of missing/weak `AUTH_SECRET` in `NODE_ENV=production`.
- **Resilient Gemini Client:** Bounded exponential backoff with `Retry-After` support, `30s` timeouts, safety/empty-response checks, and model fallback (`gemini-3.5-flash-lite` $\rightarrow$ `gemini-3.8-flash`).

---

## 🛠️ Technology Stack

- **Frontend:** React 18, TypeScript, Vite, Axios, React Markdown, Remark GFM, Vitest, Testing Library, ESLint.
- **Backend:** Node.js ($\ge 18$), Express 4, Multer 2, `pdf-parse`, `mammoth`, `mysql2`, Zod 4, `@google/generative-ai`, ESLint.
- **Database:** MySQL 8+ (connection pool, foreign keys, composite indexes, versioned `schema_migrations`, SQL transactions) with atomic JSON fallback for local/offline development.
- **DevOps & CI:** Docker, Docker Compose, GitHub Actions (`.github/workflows/ci.yml`), Vercel (`frontend/vercel.json`).

---

## 🏗️ System Architecture

```text
Frontend (React 18 + TypeScript + Vite)
   │  ▲  REST + Bearer Auth + SSE Stream (/api/chat/stream)
   ▼  │
Backend (Express.js)
   ├── Middleware Chain (securityHeaders -> requestLogger -> cors -> requireAuth -> rateLimit -> validateBody)
   ├── Ingestion Pipeline (magic-byte + filename check -> pdf-parse/mammoth/Vision OCR -> chunker -> embeddings)
   ├── Hybrid RAG Engine (router -> cosine + BM25 + Jaccard dedup + MMR -> grounded Gemini SSE)
   └── Deterministic Analysis Engine (parseSyllabus -> splitQuestions -> crossDocMatrix -> priorityMatrix)
   │
Storage Layer (database.js Facade)
   ├── Production / Configured: MySQL 8+ Pool (6 tables, FKs, transactions, schema_migrations)
   └── Local/Offline Dev: Atomic JSON Fallback (server/data/db.json)
```

### Software Design Patterns Implemented
- **Facade:** `db` (`server/config/database.js`) and `gemini.client.js` hide storage/API retry/timeout complexity behind clean module interfaces.
- **Middleware / Chain of Responsibility:** Express pipeline (`securityHeaders`, `requestLogger`, `requireAuth`, `rateLimit`, `validateBody`, `errorHandler`).
- **Strategy & Dependency Injection:** `EMBEDDING_STRATEGIES` (`gemini` vs `local`) and injectable `{ embedder, store }` in `retrieveRelevantChunks`.
- **Custom Error Hierarchy:** `AppError extends Error` (`server/utils/errors.js`) separates operational HTTP errors from unexpected faults.

---

## 🗄️ Database Schema

Versioned via `schema_migrations` (`v1` baseline, `v2` foreign keys + composite indexes):
- `users` (`id` PK, `email` UNIQUE, `name`, `password_hash`, `created_at`)
- `documents` (`id` PK, `user_id` FK $\rightarrow$ `users.id` CASCADE, `original_name`, `mime_type`, `category`, `file_size`, `total_pages`, `total_chunks`, `created_at`)
- `document_chunks` (`id` PK, `document_id` FK $\rightarrow$ `documents.id` CASCADE, `document_name`, `page_number`, `chunk_index`, `chunk_text`, `embedding`, `embedding_model`, `created_at`)
- `conversations` (`id` PK, `user_id` FK $\rightarrow$ `users.id` CASCADE, `title`, `created_at`, `updated_at`)
- `messages` (`id` PK, `conversation_id` FK $\rightarrow$ `conversations.id` CASCADE, `sender`, `content`, `mode`, `sources`, `created_at`)
- `analysis_results` (`id` PK, `user_id` FK $\rightarrow$ `users.id` CASCADE, `result_json`, `created_at`)

---

## 🔌 API Overview (17 Endpoints)

- **Health:** `GET /health`, `GET /health/ready`
- **Auth:** `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`
- **Documents:** `POST /api/documents/upload`, `GET /api/documents`, `DELETE /api/documents/:id`
- **Chat & Conversations:** `POST /api/chat/conversations`, `GET /api/chat/conversations`, `GET /api/chat/conversations/:id`, `DELETE /api/chat/conversations/:id`, `POST /api/chat/message`, `POST /api/chat/stream`
- **Analysis:** `POST /api/analysis`, `GET /api/analysis`, `GET /api/analysis/:id`

---

## ⚙️ Environment Variables (`server/.env`)

See [server/.env.example](server/.env.example) for the complete template:
- `PORT=8000`
- `AUTH_SECRET` (required in production, $\ge 32$ random chars)
- `GEMINI_API_KEY` (required for live generation, embeddings, and Vision OCR)
- `GEMINI_GENERATION_MODEL=gemini-3.5-flash-lite`
- `GEMINI_FALLBACK_MODEL=gemini-3.8-flash`
- `GEMINI_OCR_MODEL=gemini-3.5-flash-lite`
- `GEMINI_EMBEDDING_MODEL=gemini-embedding-001`
- `EMBEDDING_DIMENSIONS=768`
- `CORS_ORIGIN=http://localhost:5173`
- `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` (required in production; optional in local dev)

---

## 🚀 Setup & Deployment

### Local Development
```bash
# Backend
cd server && cp .env.example .env && npm install && npm run dev

# Frontend
cd frontend && npm install && npm run dev
```

### Docker Compose (MySQL 8 + Backend)
```bash
docker compose up --build
```

### Production Hosting (Free-Tier Compatible)
- **Frontend (Vercel):** Root directory `frontend`, build command `npm run build`, output `dist`, env `VITE_API_URL=<backend-url>`. Uses `frontend/vercel.json` for SPA routing.
- **Backend (Render / Railway):** Build using `server/Dockerfile`, set `NODE_ENV=production`, `AUTH_SECRET`, `GEMINI_API_KEY`, `CORS_ORIGIN`, `TRUST_PROXY=true`, and managed `MYSQL_*` credentials. Health check path: `/health/ready`.

---

## 🧪 Testing & Verified Benchmarks

```bash
# Backend
cd server && npm run lint && npm test && npm audit --omit=dev --audit-level=high

# Frontend
cd frontend && npm run lint && npm run build && npm test && npm audit --omit=dev --audit-level=high
```

### Measured Local Benchmarks
- **Hybrid Retrieval Latency** (`retrieveRelevantChunks`, 25 iterations, offline `local-hash-v2` + BM25 + MMR on Node.js):
  - `200` chunks: **4.09 ms** median / **9.16 ms** p95
  - `1,000` chunks: **17.68 ms** median / **22.85 ms** p95
  - `5,000` chunks: **78.77 ms** median / **187.08 ms** p95
  - `10,000` chunks: **143.23 ms** median / **185.86 ms** p95
- **Deterministic Analysis Engine:** `28.92 ms` across 3 sample papers (`24` questions, `11` topics).

---

## ⚠️ Security & Known Limitations

- **Vector Search Scaling:** Retrieval performs an in-memory scan over user-owned chunks; suitable for single-student workspaces, and designed to swap cleanly to pgvector/MySQL vector behind `retrieveRelevantChunks` at larger scale.
- **Rate Limiter Scope:** The built-in fixed-window rate limiter is in-memory per Node process (move to Redis for multi-instance horizontal scaling).
- **Offline Fallback:** When `GEMINI_API_KEY` is unset, retrieval uses deterministic `local-hash-v2` lexical hashing and extractive excerpts instead of LLM synthesis.
- **Production Persistence:** Production mode (`NODE_ENV=production`) intentionally refuses to fall back to `db.json` if MySQL is unavailable to prevent ephemeral data loss.
