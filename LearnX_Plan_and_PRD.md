# LearnX — Product Plan, 4-Phase Roadmap & PRD (v4)

> **Project Root:** `d:\WebProjects\LearnX`
> **Stack:**
>
> - **Frontend:** `React` + `Vite` + `Tailwind CSS` + `shadcn/ui`
> - **Product API:** `Node.js` + `Express`
> - **Single Unified Database:** `Neon PostgreSQL` + `pgvector` (relational app tables + vector chunks in one DB)
> - **AI Service:** `Python` + `FastAPI` + `LangChain` + **Provider-Agnostic LLM & Embedding Abstraction** (default: `Google Gemini API`; extensible to OpenAI-compatible, Anthropic, Groq, Ollama; no LangGraph)
>   **Design Philosophy:** Minimalist web design — high whitespace, calm neutral palette with Light/Dark mode support, focused single-purpose study surfaces, clear typography, zero visual clutter.

---

## Part 1: Every Feature in Detail (User Perspective)

### 1. Account Access, Workspaces & Minimalist Shell

- **How it works for the user:**
  - A student lands on a clean, distraction-free login/signup screen (single student account model for v1 — no multi-role switching).
  - After signing in, the user enters a minimalist workspace with a collapsible left sidebar (`Subjects`, `Daily Revision`, `AI Tutor`, `Analytics`, `Settings`), a Light/Dark mode theme toggle (persisted in `localStorage` with system-preference fallback), and a single primary canvas.
  - Students organize their study material into **Subjects** (e.g., _Operating Systems_, _Database Systems_, _Machine Learning_). Each Subject acts as a scoped container for PDFs, topics, quizzes, tutor threads, mastery scores, and revision schedules.

### 2. PDF Upload & Topic-Wise Knowledge Ingestion

- **How it works for the user:**
  - Inside a Subject, the user drags and drops one or more PDF files (lecture slides, textbooks, typed notes).
  - A subtle, non-blocking status pipeline shows real-time progress per file:
    `Uploading` → `Extracting Text` → `Detecting Topics & Chunking` → `Indexing Vectors (pgvector)` → `Ready`.
  - Once ready, the user sees a clean **Topic Outline** automatically extracted via LangChain + the configured LLM provider's structured output (e.g., _1. Process Scheduling (pp. 1–8)_, _2. Deadlocks (pp. 9–16)_, _3. Virtual Memory (pp. 17–28)_).
  - The Topic Outline supports **server-side search by topic name**, **server-side filtering by PDF file name**, and **server-side pagination** (`page`, `limit`) backed by PostgreSQL `ILIKE` + `LIMIT`/`OFFSET` queries.
  - The user can freely **rename or merge** auto-detected topics in the UI at any time with **zero vector re-indexing**, because `document_chunks` in PostgreSQL stores only `document_id` and `page_number` (and queries map dynamically to each topic's `page_start`–`page_end` range).
  - If a PDF is successfully uploaded to storage (`storage_path`) but fails during AI processing (`status = 'failed'`), the user can click **Retry** (`POST /api/documents/:id/retry`) to clean up any partial state and re-run ingestion without re-uploading the file.
  - Deleting a PDF or Subject automatically cascades cleanly across `topics`, `user_topic_progress`, and `document_chunks` inside the single PostgreSQL database.
  - If a PDF is scanned/image-only with no selectable text, the UI clearly notifies the user instead of silently failing.

### 3. Topic-Wise AI Quiz Generation & Adaptive Quiz Engine (MCQ-Only v1)

- **How it works for the user:**
  - From a Subject or specific Topic, the user clicks **Start Quiz** and chooses a mode:
    - **Adaptive Practice (Recommended):** Automatically selects topics weighted inversely by mastery score, prioritizing weak and unassessed topics.
    - **Topic-Focused Quiz:** Targets a single chosen topic (fetching chunks from `document_chunks` via `document_id` and `page_number BETWEEN page_start AND page_end`).
    - **Quiz Length:** User picks question count (`5`, `10`, or `15` MCQs).
  - All v1 questions are **4-option Multiple Choice Questions (MCQs)**, ensuring instant, deterministic, zero-cost grading on submission.
  - During the quiz, the screen enters a **focused distraction-free mode**: one question at a time, clean progress bar, and zero sidebar/button clutter (no confidence toggles or post-question rating popups).
  - When the user submits the quiz:
    - Grading happens instantaneously on the Express server.
    - Each question reveals the **correct answer**, a concise **AI-generated explanation**, and a verified **Source Reference badge** (e.g., `OS_Notes.pdf · p. 14`). Clicking the badge opens the exact source excerpt from the student's notes (guaranteed valid via Python integer-index chunk mapping `[1], [2], [3]` rather than LLM-generated IDs).
    - A **Session Summary** displays overall accuracy, time spent, **Mastery Score changes per topic** (e.g., `Deadlocks: 42% → 56% (+14%)`), and updated next review dates.

### 4. Grounded RAG AI Tutor (Doubt Solver with Citations)

- **How it works for the user:**
  - The user opens **AI Tutor** from the sidebar or directly from a quiz explanation ("Ask Tutor about this topic").
  - At the top of the chat, a clean scope selector lets the student filter context to **All Notes in Subject**, a **Specific PDF**, or a **Specific Topic** (translated cleanly to `document_id` + `page_number BETWEEN page_start AND page_end` in PostgreSQL `pgvector`).
  - The student types a doubt (e.g., _"Why does Belady's anomaly happen in FIFO page replacement?"_).
  - A **LangChain RAG chain** retrieves the top matching chunks via `pgvector` cosine similarity, checks a similarity threshold in Python, numbers passing chunks `[1], [2], ...`, and calls Gemini to generate a concise, structured explanation.
  - **Strict Grounding & Verified Citations:**
    - Inline citations (`[1]`, `[2]`) are mapped deterministically in Python to the real chunk metadata. Clicking a citation opens a clean right-hand **Source Drawer** showing the PDF name, page number, and highlighted source passage.
    - If the student asks something _not present_ in the uploaded PDFs (similarity below threshold or insufficient context), the AI service explicitly states that the topic is not covered in the uploaded notes instead of hallucinating.
  - Chat threads are saved per Subject in PostgreSQL so students can revisit past doubts.

### 5. Unified Mastery Scoring & SM-2 Spaced-Repetition Scheduler

- **How it works for the user:**
  - Every topic has a per-user progress record (`user_topic_progress`) separate from the PDF topic definition (`topics`).
  - **Single Score-Driven Rule (Zero Clutter):** After every quiz or revision session, the topic's quiz score (`newScore`, `0–100%`) drives both mastery and spaced repetition automatically—no manual Hard/Good/Easy buttons or confidence toggles:
    - **Mastery Update:**
      - First attempt: `mastery_score = newScore`
      - Subsequent attempts: `mastery_score = round(0.7 * oldMastery + 0.3 * newScore)`
      - Status bands: **Unassessed** (0 attempts), **Needs Focus** (`< 50%`), **Developing** (`50% – 79%`), **Mastered** (`≥ 80%`).
    - **SM-2 Scheduling Update (from `newScore`):**
      - `< 60%` _(Reset)_: `repetitions = 0`, `interval_days = 1`, `easiness_factor` decreases (clamped at `1.3`).
      - `60% – 79%` _(Normal step)_: standard SM-2 progression (`1d → 6d → round(interval * EF)`), slight `EF` adjustment.
      - `≥ 80%` _(Boost step)_: advances SM-2 repetition with boosted `EF` (longer interval growth).
      - `next_review_date` is set to `today + interval_days`.
  - **Daily Revision Queue:**
    - Opening **Daily Revision** shows **Overdue**, **Due Today**, and **Upcoming (7 days)** topic cards.
    - Clicking **Revise Now** launches a quick 5-question MCQ micro-quiz for that topic; submitting it automatically updates mastery and pushes the topic to its next SM-2 review date.

### 6. Learning Analytics Dashboard & Read-Only Progress Share Link

- **Student Dashboard:**
  - **Minimalist KPI Strip:** Overall Mastery %, Study Streak (consecutive active days), Revisions Due Today, and Rolling Quiz Accuracy.
  - **Topic Mastery Breakdown:** Clean progress bars & status pills filterable by Subject (highlighting weakest topics first).
  - **Performance & Accuracy Trend:** Minimal line/area chart showing quiz accuracy over the last 14/30 days.
  - **Upcoming Revision Load:** 7-day forecast bar strip showing upcoming daily reviews.
- **Read-Only Share Link (Lightweight Gap Visibility):**
  - A student can click **Share Progress** on any Subject to generate a **read-only share link** displaying that Subject's Topic Mastery Breakdown and Learning Gaps—allowing an educator/mentor to inspect gaps clearly without multi-role auth complexity in v1.

---

## Part 2: Development Order & 4-Phase Roadmap

We will build **LearnX** sequentially in **4 self-contained, testable phases** inside `d:\WebProjects\LearnX`.

```mermaid
flowchart LR
    P1["Phase 1: Foundation, Unified Neon DB & Ingestion"] --> P2["Phase 2: LangChain MCQ Quizzes & RAG Tutor"]
    P2 --> P3["Phase 3: Unified Mastery & SM-2 Revision"]
    P3 --> P4["Phase 4: Analytics Dashboard, Share Link & Polish"]
```

### Phase 1 — Core Foundation, Minimalist UI Shell & Unified PostgreSQL Ingestion Pipeline _(Completed)_

- **Goal:** Stand up the decoupled services (`React` + `Express` + `FastAPI/LangChain`) sharing a **single Neon PostgreSQL + `pgvector` database**, student auth, minimalist `shadcn/ui` shell with Light/Dark mode, and PDF upload → page-indexed vector storage + topic outline extraction.
- **Order of work:**
  1. Initialize project structure at `d:\WebProjects\LearnX` (`client/`, `server/`, `ai-service/`, `db/`).
  2. Create unified PostgreSQL + `pgvector` SQL schema (`users`, `subjects`, `documents`, `topics`, `user_topic_progress`, `quizzes`, `quiz_attempts`, `tutor_sessions`, `tutor_messages`, `study_logs`, and `document_chunks` with `(document_id, page_number)` B-tree index and HNSW cosine vector index).
  3. Configure React + Vite + Tailwind CSS + `shadcn/ui` with minimalist theme tokens (neutral palette, crisp typography, persisted Light/Dark mode toggle).
  4. Build Node/Express core (`pg` pool): Student JWT auth, `Subject`, `Document` (including `POST /api/documents/:id/retry` for failed processing recovery), and `Topic` CRUD with server-side search, file-name filtering, and pagination (`GET /api/topics/subject/:subjectId?search=&documentId=&page=&limit=`), PDF file upload handling (`multer` + Cloudinary), and internal FastAPI HTTP client.
  5. Build Python/FastAPI AI Service with **LangChain** and an **LLM & Embedding Abstraction Layer** (`BaseLLMProvider` / `BaseEmbeddingProvider` supporting Gemini by default plus OpenAI-compatible, Groq, OpenRouter, Ollama, and Anthropic via `LLM_PROVIDER`):
     - `/health` (checks active LLM provider configuration & Neon PostgreSQL connectivity)
     - `/api/ai/ingest` (`PyMuPDF` page extraction → LangChain `RecursiveCharacterTextSplitter` preserving `page_number` → `BaseLLMProvider` `.with_structured_output` topic boundary detection → `BaseEmbeddingProvider` → `psycopg` bulk insert into `document_chunks`).
  6. Build frontend pages: Auth screens, minimalist App Shell with Light/Dark toggle, Subject Workspace, PDF Upload dropzone with status polling and Retry button for failed documents, and paginated/searchable/filterable Topic Outline viewer (supporting topic rename, cross-page merge, and chunk preview cleanly in PostgreSQL without touching vector chunks).
- **Phase 1 Exit Criteria:** A student can sign up, toggle light/dark mode, create a Subject, upload a PDF, watch it process into Neon PostgreSQL + `pgvector` (or retry failed processing), and search, filter, paginate, view, rename, or merge extracted topics with page previews.

### Phase 2 — LangChain MCQ Quiz Generation & Grounded RAG AI Tutor

- **Goal:** Turn page-ranged `pgvector` chunks into instant-graded MCQ quizzes and a strictly grounded, citation-backed AI tutor using deterministic integer chunk mapping and the `BaseLLMProvider` / `BaseEmbeddingProvider` abstraction.
- **Order of work:**
  1. FastAPI `/api/ai/quiz/generate` (LangChain): Queries Neon `document_chunks` by `document_id` + `page_number BETWEEN page_start AND page_end`, formats chunks as `[1], [2], [3]...`, invokes `invoke_with_fallback(..., schema=...)` via `BaseLLMProvider` returning 4-option MCQs + `source_ref_index`, and resolves `source_ref_index` in Python to exact `{ documentId, documentName, pageNumber, excerpt }`.
  2. FastAPI `/api/ai/tutor/query` (LangChain LCEL): Embeds user query via `BaseEmbeddingProvider` (`embed_query`), runs `pgvector` cosine similarity search scoped by `subject_id` (and optional `document_id` + `page_start..page_end`), checks similarity threshold in Python (returning grounded refusal if below cutoff), formats numbered chunks `[1], [2]...`, invokes the active `BaseLLMProvider` LCEL chain, and maps `[n]` citations back to exact chunk metadata.
  3. Express APIs & PostgreSQL persistence: `quizzes`, `quiz_attempts` (deterministic instant MCQ grading), and `tutor_sessions` / `tutor_messages` endpoints.
  4. Frontend Distraction-Free MCQ Quiz Runner (clean question card, instant results, explanation + clickable source badge) and AI Tutor split-pane UI (chat + slide-over Source Citation Drawer).
- **Phase 2 Exit Criteria:** A student can generate topic-wise MCQ quizzes, submit for instant grading with valid source citations, and ask doubts in the AI Tutor with clickable source excerpts.

### Phase 3 — Unified Mastery Engine, Adaptive Quiz Selection & SM-2 Spaced Repetition

- **Goal:** Close the adaptive learning loop using a single score-driven rule stored cleanly in `user_topic_progress`.
- **Order of work:**
  1. Implement the unified score-driven Mastery (`0.7 * old + 0.3 * newScore`) & SM-2 Scheduler (`<60%` reset, `60–79%` normal step, `≥80%` boost step) as pure, unit-tested helper functions in Express, updating `user_topic_progress` and `study_logs` inside a PostgreSQL transaction on quiz submission.
  2. Implement Adaptive Quiz Selector: queries `user_topic_progress` joined with `topics` for a Subject, weights topics inversely to mastery (prioritizing unassessed and `< 50%` topics), and sends weighted page-range targets to FastAPI `/api/ai/quiz/generate`.
  3. Build Daily Revision Queue API (`overdue`, `dueToday`, `upcoming`) and Study Streak calculation via SQL queries.
  4. Build Frontend Daily Revision Queue view, 5-question Revision micro-quiz flow, and post-quiz Mastery Delta + Next Review Date summary cards.
- **Phase 3 Exit Criteria:** Quiz submissions update `user_topic_progress`, Adaptive Practice visibly prioritizes weak topics, and topics populate and advance through the Daily Revision Queue on SM-2 intervals.

### Phase 4 — Analytics Dashboard, Read-Only Share Link & Production Hardening

- **Goal:** Present unified learning analytics, add lightweight read-only gap sharing, and polish reliability and tests.
- **Order of work:**
  1. Build PostgreSQL SQL aggregation endpoints for analytics: overall mastery, topic mastery breakdown, 14/30-day accuracy trend, study streak calendar, and 7-day upcoming revision load.
  2. Build **Read-Only Subject Share Link** (`share_token` on `subjects` + public unauthenticated read-only endpoint returning only Subject title and aggregated topic mastery/gap status — no private notes or personal info).
  3. Build Frontend Analytics Dashboard using minimalist charts (`recharts` + `shadcn/ui` cards) and a clean Share Progress dialog + public read-only view.
  4. Edge-case hardening & tests: unit tests for Mastery & SM-2 math, FastAPI `pytest` tests for chunking/integer-citation mapping/schema validation, empty/scanned PDF handling, and setup documentation (`README.md`, `.env.example`).
- **Phase 4 Exit Criteria:** Complete student analytics dashboard, functional read-only progress share link, passing unit/API test suite, and clean end-to-end verification.

---

## Part 3: Product Requirements Document (PRD)

### 1. Overview & Motivation

- **Product Name:** LearnX
- **Workspace Path:** `d:\WebProjects\LearnX`
- **Problem Statement:** Students study primarily from their own lecture notes and PDFs, yet most quiz tools rely on generic question banks and provide no guidance on _what_ to revise and _when_.
- **Solution:** A decoupled full-stack platform combining a React + Node/Express product layer with a Python/FastAPI AI microservice powered by **LangChain** and a **provider-agnostic LLM/Embedding abstraction layer** (defaulting to **Google Gemini API**), backed by a **single Neon PostgreSQL + `pgvector` database** for all relational data and vector embeddings.

### 2. Target User (v1 Scope)

- **Student (Primary User):** Uploads course PDFs, practices adaptive MCQ quizzes, resolves doubts via the grounded RAG tutor, follows daily SM-2 revision queues, and tracks topic mastery.
- **Educator / Mentor (Read-Only Consumer via Share Link):** Opens an optional read-only Subject progress link shared by a student to clearly inspect topic-wise mastery gaps without requiring a separate role or enrollment system in v1.

### 3. System Architecture (Single Database, Decoupled Compute)

```mermaid
flowchart TB
    User["Student Browser (React + shadcn/ui + Tailwind)"]
    API["Product API (Node.js + Express)"]
    AI["AI Microservice (Python + FastAPI + LangChain)"]
    Neon[("Single Neon PostgreSQL + pgvector DB\n(App Tables + document_chunks Vectors)")]
    LLM["Abstracted LLM / Embedding Provider\n(Default: Google Gemini · Extensible to OpenAI/Anthropic/Ollama)"]

    User <-->|"REST / JSON + JWT"| API
    API <-->|"node-postgres (pg)"| Neon
    API <-->|"Internal HTTP (X-Service-Key)"| AI
    AI <-->|"psycopg + pgvector"| Neon
    AI <-->|"BaseLLMProvider / LangChain"| LLM
```

### 4. Functional Requirements

| ID        | Module                    | Requirement                                                                                                                                                                                                  | Priority |
| :-------- | :------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------- |
| **FR-1**  | Student Auth & Theme      | Register/login with JWT authentication (single student account model for v1) and persisted Light/Dark mode theme toggle.                                                                                     | P0       |
| **FR-2**  | Subjects & PDFs           | Create Subjects, upload PDFs, monitor ingestion status, **retry failed processing** when the PDF is already uploaded (`POST /api/documents/:id/retry`), and delete documents with `ON DELETE CASCADE`.       | P0       |
| **FR-3**  | LangChain Ingestion       | Extract text per page, detect topic page ranges (`page_start`–`page_end`) via `BaseLLMProvider`, embed chunks via `BaseEmbeddingProvider`, and store only `document_id` + `page_number` in `document_chunks`.| P0       |
| **FR-4**  | Topic Outline & Editing   | Server-side search by topic name, filter by file name, and pagination (`page`, `limit`) in PostgreSQL; users can rename or merge topics freely without any vector re-indexing.                               | P0       |
| **FR-5**  | MCQ Quiz Gen & Grading    | LangChain structured-output quiz generator (`BaseLLMProvider`) creates 4-option MCQs from chunks in a topic's page range; maps `[1], [2]...` integer refs to exact source metadata; Express grades deterministically. | P0 |
| **FR-6**  | LangChain RAG Tutor       | Retrieve top-$k$ chunks from `document_chunks` via `pgvector`, enforce similarity cutoff in Python, answer strictly from notes via `BaseLLMProvider` with verified `[n]` citations, and refuse unsupported queries. | P0 |
| **FR-7**  | Unified Mastery & SM-2    | Store per-user progress in `user_topic_progress` (`UNIQUE (user_id, topic_id)`); compute `0.7 * old + 0.3 * newScore` mastery and score-driven SM-2 intervals (`<60%` reset, `60–79%` normal, `≥80%` boost). | P0       |
| **FR-8**  | Adaptive & Revision Flows | Adaptive quizzes weight weak/unassessed topics higher; Daily Revision Queue shows Overdue, Due Today, and Upcoming topics with 5-MCQ review sessions.                                                        | P0       |
| **FR-9**  | Analytics Dashboard       | Show overall mastery, topic breakdown, accuracy trends, study streak, and 7-day revision load.                                                                                                               | P0       |
| **FR-10** | Read-Only Share Link      | Generate a revocable read-only share URL for a Subject's topic mastery & gap summary.                                                                                                                        | P1       |

### 5. Unified PostgreSQL + `pgvector` Schema (Neon)

All tables live in one Neon PostgreSQL database with strict foreign-key integrity:

- `users`: `id UUID PK`, `name`, `email UNIQUE`, `password_hash`, `streak_count`, `last_study_date`, `created_at`
- `subjects`: `id UUID PK`, `user_id FK -> users(id) CASCADE`, `title`, `description`, `share_token UNIQUE`, `share_enabled`, `created_at`
- `documents`: `id UUID PK`, `subject_id FK -> subjects(id) CASCADE`, `user_id FK -> users(id) CASCADE`, `filename`, `storage_path`, `page_count`, `status`, `error_message`, `created_at`
- `topics`: `id UUID PK`, `subject_id FK -> subjects(id) CASCADE`, `document_id FK -> documents(id) CASCADE`, `title`, `summary`, `page_start`, `page_end`, `chunk_count`, `created_at` _(purely PDF content — zero user progress fields)_
- `user_topic_progress`: `id UUID PK`, `user_id FK -> users(id) CASCADE`, `subject_id FK -> subjects(id) CASCADE`, `topic_id FK -> topics(id) CASCADE`, `mastery_score`, `status`, `attempts_count`, `easiness_factor`, `interval_days`, `repetitions`, `next_review_date`, `last_reviewed_at`, `UNIQUE (user_id, topic_id)`
- `quizzes`: `id UUID PK`, `subject_id FK -> subjects(id) CASCADE`, `user_id FK -> users(id) CASCADE`, `mode`, `questions JSONB`, `created_at`
- `quiz_attempts`: `id UUID PK`, `quiz_id FK -> quizzes(id) CASCADE`, `user_id FK -> users(id) CASCADE`, `subject_id FK -> subjects(id) CASCADE`, `selected_indices JSONB`, `score_percent`, `topic_deltas JSONB`, `time_spent_sec`, `completed_at`
- `tutor_sessions`: `id UUID PK`, `user_id FK -> users(id) CASCADE`, `subject_id FK -> subjects(id) CASCADE`, `scope_document_id FK -> documents(id) SET NULL`, `scope_topic_id FK -> topics(id) SET NULL`, `created_at`
- `tutor_messages`: `id UUID PK`, `session_id FK -> tutor_sessions(id) CASCADE`, `role`, `content`, `citations JSONB`, `created_at`
- `study_logs`: `id UUID PK`, `user_id FK -> users(id) CASCADE`, `date_key DATE`, `quizzes_completed`, `revisions_completed`, `questions_answered`, `UNIQUE (user_id, date_key)`
- `document_chunks` (`pgvector` table):

  ```sql
  CREATE EXTENSION IF NOT EXISTS vector;

  CREATE TABLE document_chunks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    document_name TEXT NOT NULL,
    page_number INTEGER NOT NULL,
    chunk_index INTEGER NOT NULL,
    content TEXT NOT NULL,
    embedding VECTOR(768) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE INDEX idx_chunks_doc_page ON document_chunks (document_id, page_number);
  CREATE INDEX idx_chunks_subject ON document_chunks (subject_id);
  CREATE INDEX idx_chunks_embedding ON document_chunks USING hnsw (embedding vector_cosine_ops);
  ```

  _(No `topic_id` or `topic_title` stored in `document_chunks`; topics map dynamically via `document_id` + `page_number BETWEEN page_start AND page_end`.)_

### 6. Internal AI Service API Contract (FastAPI + LangChain)

- `POST /api/ai/ingest` — Extracts pages, splits chunks via LangChain, detects topic page ranges via the configured `BaseLLMProvider` structured output, embeds chunks via `BaseEmbeddingProvider`, inserts into Neon `document_chunks`, and returns `topics[]` (`title`, `summary`, `page_start`, `page_end`, `chunk_count`).
- `POST /api/ai/quiz/generate` — Accepts `subjectId` and weighted topic targets (`topicId`, `documentId`, `pageStart`, `pageEnd`, `questionCount`); fetches chunks via SQL page-range filter, generates MCQs via `BaseLLMProvider` structured output with `[1], [2]...` integer refs, and returns Python-resolved citations.
- `POST /api/ai/tutor/query` — Accepts `subjectId`, optional `documentId` + `pageStart`/`pageEnd`, `query`, and recent messages; executes `pgvector` cosine similarity search + threshold gate in Python, runs LangChain grounded RAG prompt with `[1], [2]...` numbered chunks via `BaseLLMProvider`, and returns answer + Python-resolved citations.

### 7. Minimalist UI/UX Design Standards (`shadcn/ui` + `Tailwind CSS`)

- **Visual Tone:** Clean neutral canvas (`zinc`/`slate`) with full **Light and Dark mode** support via CSS custom properties and persisted preference, crisp 1px borders (`border-border`), single calm accent color, generous whitespace, tabular numerals (`tabular-nums`) for scores and dates.
- **Focused Workflows:** Distraction-free MCQ view without confidence toggles or extra rating steps; slide-over `Sheet` for viewing cited PDF excerpts; minimalist `recharts` analytics charts.

### 8. Non-Functional Requirements & Guardrails

- **Single Source of Truth:** One Neon PostgreSQL + `pgvector` instance eliminates cross-DB sync bugs; deleting a PDF or Subject cascades cleanly across relational and vector tables.
- **Model Portability:** All LLM and embedding calls flow through `BaseLLMProvider` and `BaseEmbeddingProvider` registries (`LLM_PROVIDER`, `LLM_MODEL`, `LLM_FALLBACK_MODELS`, `LLM_API_KEY`, `LLM_BASE_URL`, `EMBEDDING_PROVIDER`), enabling zero-refactor model/provider swaps across ingestion, quizzes, and tutoring.
- **Deterministic Grading & Citations:** 100% deterministic MCQ grading in Express; 100% deterministic integer-index citation resolution in Python (never trusting LLM-emitted IDs).
- **Zero-Stale-Vector Guarantee:** Topic renames/merges update only PostgreSQL `topics` (`title`, `page_start`, `page_end`) with zero vector mutations.
- **Hallucination Guardrail:** RAG tutor enforces cosine similarity cutoff and prompt restriction to uploaded notes only.
- **Security:** FastAPI sits behind Express authenticated via internal `X-Service-Key`; Express enforces JWT user ownership on every route; Neon connection uses SSL (`sslmode=require`).
