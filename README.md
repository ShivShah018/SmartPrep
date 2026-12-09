# SmartPrep AI

SmartPrep AI is an academic intelligence and examination preparation platform built with **React 18, TypeScript, Node.js, Express, MySQL 8+, and Google Gemini**. It transforms a student's uploaded syllabus, lecture notes, and previous-year question papers (PYQs) into an interconnected learning, practice, assessment, and study-planning workspace.

---

## Overview

Preparing for university semester examinations typically requires manually cross-referencing fragmented syllabi, lecture notes, and past papers. SmartPrep AI automates this workflow by extracting and indexing study materials, analyzing historical PYQ patterns against notes coverage, and connecting those insights directly to grounded AI tutoring, note generation, practice quizzes, spaced-repetition flashcards, timed mock exams, and deterministic study scheduling.

## Key Features

- **Document Library & Hybrid RAG Chat:** Multi-format ingestion (`.pdf`, `.docx`, `.txt`, `.md`) with magic-byte validation, Gemini Vision OCR fallback for scanned PDFs, `600`-char page-aware chunking, `768`-dim `gemini-embedding-001` vectors, hybrid BM25 + cosine + MMR retrieval, and SSE streaming with `[Document, p. PAGE]` citations.
- **Academic Intelligence Engine:** Deterministic Syllabus Analyzer, Advanced PYQ Analyzer (unit distribution, year trends, question types, uncertain mapping flags), 5-category Cross-Document Coverage Matrix, and weighted Exam Priority Matrix.
- **Teach Me Mode:** Guided Beginner/Intermediate/Advanced tutoring sessions grounded in uploaded notes with follow-up dialogue and session persistence.
- **AI Notes & Summarization:** Generates 8 note formats (Topic, Chapter, Unit, Definitions, Concepts, Formula Sheet, Quick Revision, Exam-Oriented) with SHA-256 deduplication to reuse saved notes, plus rename, copy, and Markdown export.
- **Question Generator, Quizzes & Timed Mock Exams:** Generates Zod-validated, Jaccard-deduplicated MCQs, True/False, Short/Long Answer, and Numerical questions; grades objective answers deterministically on the backend (answers hidden until submission); supports timed mock exams with server-validated deadlines, progress saving, and incorrect-question retries.
- **Flashcards & Spaced Repetition:** Generates decks with interactive flip-card review and deterministic SM-2-inspired Easy/Medium/Hard interval scheduling.
- **Personalized Study Planner:** Uses Kahn's topological sort (with cycle detection) and priority-based greedy time allocation to schedule topics before the exam date without exceeding daily study hours.
- **Performance Analytics & Weak-Topic Intelligence:** Computes real accuracy denominators across quizzes/mocks, tracks study tasks and due flashcards, and surfaces weak topics with 1-click links to Teach Me, Notes, Quizzes, and Flashcards.

## Architecture

```mermaid
flowchart LR
    UI["React 18 + TypeScript SPA"] -->|REST + Bearer Auth + SSE| API["Express.js API (41 Endpoints)"]
    API --> MW["Security Headers + Rate Limit + Zod Validation"]
    MW --> RAG["Hybrid RAG (BM25 + 768-dim Cosine + MMR)"]
    MW --> ENG["Deterministic Analysis & Planner Engine"]
    MW --> LEARN["Teach Me, Notes, Questions, Quizzes, Flashcards"]
    RAG --> GEM["Google Gemini API (3.5-flash-lite / embedding-001)"]
    LEARN --> GEM
    API --> DB["MySQL 8+ Pool (12 Tables + Migrations) / JSON Dev Fallback"]
```

## Technology Stack

- **Frontend:** React 18, TypeScript, Vite, Axios, React Markdown, Remark GFM, Vitest, Testing Library, ESLint.
- **Backend:** Node.js ($\ge 18$), Express 4, Multer 2, `pdf-parse`, `mammoth`, `mysql2`, Zod 4, `@google/generative-ai`, ESLint.
- **Database:** MySQL 8+ with versioned `schema_migrations`, cascading foreign keys, and SQL transactions (plus atomic JSON fallback for local/offline dev).
- **DevOps & CI:** Docker, Docker Compose, Vercel (`frontend/vercel.json`), GitHub Actions (`.github/workflows/ci.yml`).

## Core Algorithms

- **Hybrid Retrieval:** `0.65 * cosine + 0.35 * normalizedBM25 + 0.12 * phraseBonus`, Jaccard ($\ge 0.88$) deduplication, and MMR ($\lambda = 0.72$, `topK = 5`).
- **Exam Priority Scoring:** `0.50 * frequencyRatio + 0.20 * (1 - notesCovered) + 0.15 * unitFactor + 0.15 * recency`.
- **Study Planning:** Kahn's topological sort over syllabus prerequisites (with cycle detection) + deadline-aware greedy allocation into daily minute budgets.
- **Spaced Repetition:** Deterministic interval/ease-factor updates on Easy (`+0.1` ease, $\times$ ease interval), Medium (`1.5x`), and Hard (`1d` reset, `-0.2` ease).

## Database Design

12 MySQL tables managed via `schema_migrations` (`v1`–`v3`) with cascading foreign keys:
- **Core:** `users`, `documents`, `document_chunks`, `conversations`, `messages`, `analysis_results`
- **V1.0 Workspace:** `learning_sessions`, `generated_notes`, `question_sets`, `quiz_attempts`, `flashcard_decks`, `study_plans`

## Getting Started

```bash
# 1. Backend
cd server
cp .env.example .env   # Configure GEMINI_API_KEY, AUTH_SECRET, and MYSQL_*
npm install
npm run dev

# 2. Frontend
cd frontend
npm install
npm run dev
```

Or run Backend + MySQL 8 via Docker Compose:
```bash
docker compose up --build
```

## Testing

```bash
# Backend lint, unit/integration tests, RAG eval, and high/critical audit
cd server && npm run lint && npm test && npm audit --omit=dev --audit-level=high

# Frontend lint, typecheck, production build, Vitest, and audit
cd frontend && npm run lint && npm run build && npm test && npm audit --omit=dev --audit-level=high
```

## Deployment

- **Frontend:** Deploy `frontend/` to Vercel (`frontend/vercel.json` handles SPA routing; set `VITE_API_URL` to the backend URL).
- **Backend:** Deploy `server/` using `server/Dockerfile` to Render or Railway with `NODE_ENV=production`, `AUTH_SECRET` ($\ge 32$ chars), `GEMINI_API_KEY`, `CORS_ORIGIN`, `TRUST_PROXY=true`, and managed `MYSQL_*` credentials. Health check: `GET /health/ready`.

## Known Limitations

- Vector search performs an in-memory per-user scan (`4.09 ms` median at 200 chunks, `143.23 ms` at 10,000 chunks); large multi-tenant scale would require pgvector or a dedicated vector index.
- The built-in rate limiter uses per-process memory (use Redis for multi-instance horizontal scaling).
- When `GEMINI_API_KEY` is omitted, AI modules fall back to deterministic local extraction/templates rather than LLM synthesis.

## Author

**Shivam Shah**  
B.Tech, Electronics and Communication Engineering  
National Institute of Technology, Rourkela  
GitHub: https://github.com/ShivShah018
