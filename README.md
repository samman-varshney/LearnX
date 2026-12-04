# LearnX

Personalized adaptive learning platform built with **React + Tailwind CSS + shadcn/ui**, **Node.js/Express**, **Python/FastAPI + LangChain + Google Gemini API**, and a unified **Neon PostgreSQL + `pgvector` database**.

## Project Structure

- `db/schema.sql` — Unified PostgreSQL + `pgvector` schema (relational tables + `document_chunks` vector store)
- `server/` — Express product API (JWT auth, subjects, PDF uploads, topic management)
- `ai-service/` — FastAPI + LangChain microservice (PDF extraction, topic detection, Gemini embeddings, `pgvector` indexing)
- `client/` — React + Vite + Tailwind CSS + `shadcn/ui` minimalist frontend

## Environment Setup

Copy `.env.example` to `.env` at the project root (or per service) and fill in:

- `DATABASE_URL` — Neon PostgreSQL connection string (`?sslmode=require`)
- `GEMINI_API_KEY` — Google Gemini API key
- `JWT_SECRET` — Secret for signing user JWT tokens
- `AI_SERVICE_KEY` — Shared internal secret between Express and FastAPI

## Running Locally

1. **AI Service (FastAPI):**

   ```powershell
   .\.venv\Scripts\uvicorn app.main:app --port 8000 --reload
   ```

2. **Product API (Express):**

   ```powershell
   npm.cmd run dev
   ```

3. **Frontend (React + Vite):**

   ```powershell
   npm.cmd run dev
   ```
