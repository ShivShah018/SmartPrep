# SmartPrep AI

[![SmartPrep CI](https://github.com/ShivShah018/SmartPrep/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ShivShah018/SmartPrep/actions/workflows/ci.yml)
![Release](https://img.shields.io/badge/release-v1.0.0-blue)

**Live Demo:** [smartprep-web-6snm.onrender.com](https://smartprep-web-6snm.onrender.com)

The live demo uses a free-tier backend; the first request after inactivity may take longer while it starts up.

SmartPrep AI is an academic intelligence and semester examination preparation platform built with **React 18, TypeScript, Node.js, Express, MySQL 8+, and Google Gemini**. It transforms a student's uploaded syllabus, lecture notes, and previous-year question papers (PYQs) into a unified learning, practice, assessment, and study-planning workspace.

---

## Problem Statement & Solution

University students preparing for semester examinations typically spend significant time manually cross-referencing fragmented syllabi, lecture notes, and past papers without a systematic way to spot coverage gaps or schedule revision.

SmartPrep AI automates this workflow by:
1. Extracting and indexing uploaded academic materials (`.pdf`, `.docx`, `.txt`, `.md`) with page-aware chunking and Gemini Vision OCR fallback for scanned PDFs.
2. Correlating syllabus topics, notes coverage, and historical PYQ frequencies deterministically to rank preparation priorities.
3. Connecting those insights directly to grounded RAG chat, guided AI tutoring, structured note generation, practice quizzes, spaced-repetition flashcards, timed mock exams, and deadline-aware study scheduling.

---

## Key Features

- **Document Library & Grounded RAG Chat:** Multi-format ingestion with magic-byte validation, `600`-character page-aware chunking (`100`-char overlap), `768`-dimensional `gemini-embedding-001` vectors, hybrid BM25 + cosine retrieval, Jaccard deduplication, MMR reranking, and Server-Sent Events (SSE) streaming with `[Document, p. PAGE]` citations.
- **Academic Intelligence Engine:** Deterministic Syllabus Analyzer (units, topics, weightage, prerequisites), Advanced PYQ Analyzer (unit distribution, year trends, question types, uncertain mapping flags), 5-category Cross-Document Coverage Matrix, and explainable Exam Priority Matrix.
- **Teach Me Mode:** Guided Beginner, Intermediate, and Advanced tutoring sessions grounded in uploaded materials with follow-up dialogue and session persistence.
- **AI Notes & Summarization:** Generates 8 note formats (Topic, Chapter, Unit, Definitions, Concepts, Formula Sheet, Quick Revision, Exam-Oriented) with SHA-256 content-key deduplication to reuse saved notes, plus rename, copy, and Markdown export.
- **Question Generator, Quizzes & Timed Mock Exams:** Generates Zod-validated, Jaccard-deduplicated MCQs, True/False, Short/Long Answer, and Numerical questions; grades objective answers deterministically on the backend (answers hidden until submission); supports timed mock exams with server-validated deadlines, progress saving, and incorrect-question retries.
- **Flashcards & Spaced Repetition:** Generates topic decks with interactive flip-card review and deterministic SM-2-inspired Easy/Medium/Hard interval scheduling.
- **Personalized Study Planner:** Uses Kahn's topological sort (with cycle detection) over syllabus prerequisites and priority-based greedy time allocation to schedule topics before the exam date within daily minute budgets.
- **Performance Analytics & Weak-Topic Intelligence:** Computes real accuracy denominators across quizzes and mock exams, tracks study tasks and due flashcards, and surfaces weak topics with direct links to Teach Me, Notes, Quizzes, and Flashcards.

---

## Architecture & Data Flow

```mermaid
flowchart LR
    UI["React 18 + TypeScript SPA"] -->|REST + Bearer Auth + SSE| API["Express.js API (41 Endpoints)"]
    API --> MW["Security Headers + Rate Limit + Zod Validation"]
    MW --> SVC["24 Backend Service Modules"]
    SVC --> RAG["Hybrid RAG (BM25 + 768-dim Cosine + Jaccard + MMR)"]
    SVC --> ENG["Deterministic Analysis & Kahn/Greedy Planner"]
    SVC --> LEARN["Teach Me, Notes, Questions, Quizzes, Flashcards"]
    RAG --> GEM["Google Gemini API (3.5-flash-lite / embedding-001)"]
    LEARN --> GEM
    SVC --> DB["MySQL 8+ Pool (12 Domain Tables + Migrations) / JSON Dev Fallback"]
```

### Hybrid RAG Pipeline
1. **Ingestion:** Uploaded files are validated by extension, MIME type, and magic bytes, then parsed into page-numbered text (`pdf-parse`, `mammoth`, or UTF-8) with Gemini Vision OCR fallback for low-text/scanned PDFs.
2. **Chunking & Embedding:** Text is split into `600`-character sliding windows with `100`-character overlap and embedded into `768`-dimensional vectors (`gemini-embedding-001`, or deterministic `local-hash-v2` in offline dev; incompatible model vectors are never mixed).
3. **Retrieval & Reranking:** Queries are scored using `0.65 * cosine + 0.35 * normalizedBM25 + 0.12 * phraseBonus`, filtered for near-duplicates via Jaccard similarity (`>= 0.88`), and selected via Maximal Marginal Relevance (`lambda = 0.72`, `topK = 5`, per-document diversity cap).
4. **Grounded Generation:** Retrieved chunks and conversation history are streamed over SSE using Gemini with explicit `[Document, p. PAGE]` citations and an extractive fallback if the LLM is unavailable.

### Database Architecture
12 MySQL domain tables managed via versioned `schema_migrations` (`v1`–`v3`) with cascading foreign keys, user-level ownership scoping, and SQL transactions (plus atomic JSON fallback for local/offline development when `MYSQL_REQUIRED` is not enabled):
- **Core Platform:** `users`, `documents`, `document_chunks`, `conversations`, `messages`, `analysis_results`
- **V1.0 Study & Assessment:** `learning_sessions`, `generated_notes`, `question_sets`, `quiz_attempts`, `flashcard_decks`, `study_plans`

---

## Engineering Highlights (v1.0.0)

- **41 REST/SSE endpoints** across 6 route modules and health/readiness probes (`GET /health`, `GET /health/ready`).
- **24 backend service modules** with clean separation of ingestion, retrieval, deterministic analysis, and learning workflows.
- **12 MySQL domain tables** plus `schema_migrations` verified against real MySQL 8.0 in CI.
- **Security & Isolation:** `scrypt` password hashing, HMAC-SHA256 bearer tokens, strict production `AUTH_SECRET` validation (`>= 32` chars), Zod request/response schemas, security headers, rate limiting, and user-level isolation across all queries and retrievals.
- **61 individual automated tests** (40 backend `node --test` unit/E2E tests, 1 live MySQL 8 integration test, 20 frontend Vitest tests) plus 3 standalone backend suites (`router`, `ocr`, `rag`).

---

## Technology Stack

- **Frontend:** React 18, TypeScript, Vite, Axios, React Markdown, Remark GFM, Vitest, Testing Library, ESLint.
- **Backend:** Node.js (>= 18), Express 4, Multer 2, `pdf-parse`, `mammoth`, `mysql2`, Zod 4, `@google/generative-ai`, ESLint.
- **Database:** MySQL 8+.
- **DevOps & CI:** Docker, Docker Compose, GitHub Actions (`.github/workflows/ci.yml`), Render Blueprint (`render.yaml`), and optional Vercel configuration (`frontend/vercel.json`).

---

## Local Setup

```bash
# 1. Backend
cd server
cp .env.example .env
npm install
npm run dev

# 2. Frontend (in a separate terminal)
cd frontend
npm install
npm run dev
```

### Environment Variables (`server/.env`)

Configure values in `server/.env` based on `server/.env.example` (never commit real secrets):

| Variable | Description | Default / Notes |
|---|---|---|
| `PORT` | Backend HTTP port | `8000` |
| `AUTH_SECRET` | HMAC token signing secret | Required in production (`>= 32` random chars) |
| `GEMINI_API_KEY` | Google Gemini API key | Required for live LLM, embeddings, and Vision OCR |
| `GEMINI_GENERATION_MODEL` | Primary generation model | `gemini-3.5-flash-lite` |
| `GEMINI_FALLBACK_MODEL` | Fallback generation model | `gemini-3.8-flash` |
| `GEMINI_OCR_MODEL` | Vision OCR model | `gemini-3.5-flash-lite` |
| `GEMINI_EMBEDDING_MODEL` | Embedding model | `gemini-embedding-001` (`768` dims) |
| `CORS_ORIGIN` | Allowed frontend origin(s) | `http://localhost:5173` |
| `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` | MySQL 8 connection settings | Falls back to `server/data/db.json` in local dev if omitted |

---

## Docker Setup

Run the backend API and MySQL 8 together using Docker Compose (ensure `AUTH_SECRET` is set in `.env` or exported in your shell):

```bash
docker compose up --build
```

---

## Testing & Verification

```bash
# Backend lint, unit/integration suites, RAG eval, and high/critical audit
cd server
npm run lint
npm test
npm audit --omit=dev --audit-level=high

# Frontend lint, TypeScript check, production build, Vitest, and audit
cd frontend
npm run lint
npm run build
npm test
npm audit --omit=dev --audit-level=high
```

---

## Known Limitations & Deployment Status

- **Deployment Status:** SmartPrep AI is deployed publicly on Render, with a React static frontend, Dockerized Express backend, managed MySQL-compatible TiDB Cloud database, and Google Gemini integration. [Launch the live demo](https://smartprep-web-6snm.onrender.com).
- **Vector Search Scaling:** Retrieval performs an in-memory per-user scan; suitable for student/course workloads, while large multi-tenant scale would benefit from a dedicated vector index.
- **Rate Limiting:** The built-in rate limiter uses per-process memory (use a shared store such as Redis for multi-instance horizontal scaling).
- **Offline Mode:** When `GEMINI_API_KEY` is omitted, AI modules gracefully fall back to deterministic local extraction and templates rather than LLM synthesis.
- **Dependencies:** Backend production dependencies currently carry 2 moderate `qs` advisories (transitive via `express`), with 0 high or critical advisories.

---

## Roadmap

- Add exportable PDF study reports and mock exam performance breakdowns.
- Evaluate optional vector index backing for larger multi-course document libraries.

---

## Release & Author

- **Current Release:** `v1.0.0` (see [CHANGELOG.md](CHANGELOG.md))
- **Author:** Shivam Shah — B.Tech ECE, National Institute of Technology, Rourkela ([GitHub](https://github.com/ShivShah018))
