# Changelog

All notable changes to SmartPrep AI are documented in this file.

## [1.0.0] - 2026-12-10

### Added
- **Teach Me Mode:** Guided Beginner, Intermediate, and Advanced concept tutoring grounded in uploaded documents with follow-up dialogue and persisted `learning_sessions`.
- **AI Notes & Summarization:** Eight structured note formats (Topic, Chapter, Unit, Definitions, Concepts, Formula Sheet, Quick Revision, Exam-Oriented) with SHA-256 deduplication, rename, copy, and Markdown export (`generated_notes`).
- **Question Generator, Quizzes & Timed Mock Exams:** Zod-validated, Jaccard-deduplicated question generation (`question_sets`), deterministic backend grading with hidden pre-submission answers (`quiz_attempts`), server-validated timed mock exam deadlines, and incorrect-question retry mode.
- **Flashcards & Spaced Repetition:** Interactive flip-card decks (`flashcard_decks`) with deterministic SM-2-inspired Easy/Medium/Hard scheduling.
- **Personalized Study Planner:** Kahn's topological sorting over syllabus prerequisites (with cycle detection) and deadline-aware greedy scheduling within daily minute budgets (`study_plans`).
- **Performance Analytics & Weak-Topic Intelligence:** Real accuracy metrics across quizzes/mocks, study progress tracking, and weak-topic action links.
- **MySQL 8 Schema & Migrations:** Versioned `schema_migrations` (`v1`–`v3`) across 12 domain tables with cascading foreign keys, SQL transactions, and `GET /health/ready`.

### Fixed & Hardened
- Fixed `server/test/rag.test.js` foreign key failure (`fk_documents_user`) under live MySQL 8 by creating `'test-user'` before saving documents and closing the DB pool cleanly.
- Isolated `server/test/mysql.integration.test.js` in `server/test/run-tests.js` so MySQL pool lifecycle stays independent of JSON-fallback suites.
- Hardened Gemini model configuration (`gemini-3.5-flash-lite`, `gemini-3.8-flash`, `gemini-embedding-001`), bounded retries/timeouts, production `AUTH_SECRET` validation, magic-byte upload checks, and user-level isolation across all 41 REST/SSE endpoints.

## [1.0.0-rc.1]
- Initial release candidate prior to MySQL CI isolation fix and V1.0 documentation finalization.
