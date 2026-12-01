# Mini RAG

A production-ready Retrieval-Augmented Generation (RAG) application built with **Next.js 14 (App Router)**, **TypeScript**, **Tailwind CSS**, **Pinecone**, **Jina AI** (embeddings + reranker) and **Groq** (LLM).

## Stack

| Layer      | Technology                                                  |
| ---------- | ----------------------------------------------------------- |
| Framework  | Next.js 14 (App Router) + TypeScript                        |
| Styling    | Tailwind CSS 3                                              |
| Vector DB  | Pinecone (index `mini-rag`, 1536 dimensions, cosine metric) |
| Embeddings | Jina AI `jina-embeddings-v3`                                |
| Reranker   | Jina AI `jina-reranker-v3.5`                                |
| LLM        | Groq `openai/gpt-oss-120b`                                  |
| Hosting    | Vercel                                                      |

## Prerequisites

- Node.js 18+
- A [Pinecone](https://pinecone.io) account with an index named `mini-rag` (1536 dimensions, cosine metric)
- A [Jina AI](https://jina.ai) API key
- A [Groq](https://groq.com) API key

## Local development

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy the example environment file and fill in your keys:

   ```bash
   cp .env.example .env.local
   ```

   Edit `.env.local` with your `PINECONE_API_KEY`, `JINA_API_KEY` and `GROQ_API_KEY`.

3. Create the Pinecone index (if it does not exist yet):
   - Name: `mini-rag`
   - Dimensions: `1024`
   - Metric: `cosine`
   - (Serverless) choose a cloud region close to you.

4. Run the dev server:

   ```bash
   npm run dev
   ```

5. Open [http://localhost:3000](http://localhost:3000).

> **Note on embedding dimensions:** `jina-embeddings-v3` natively outputs **1024**-dimensional vectors and supports Matryoshka truncation _down_ to 32/64/128/256/512/768/1024 � it cannot produce 1536 dims. The `.env.example` defaults follow the assignment spec (1536). To actually run against `jina-embeddings-v3`, set `EMBEDDING_DIMENSIONS=1024` and `PINECONE_DIMENSIONS=1024` (and create the Pinecone index with 1024 dims), or use a Jina model that supports 1536 dims. Both values are wired through env vars so they stay aligned.

## Production build

```bash
npm run build
npm run start
```

## Deploy to Vercel (free tier)

1. Push this repository to GitHub.
2. Import the repo in [Vercel](https://vercel.com).
3. Add the same environment variables from `.env.local` in **Vercel Project Settings ? Environment Variables**:
   - `PINECONE_API_KEY`, `PINECONE_INDEX_NAME`, `PINECONE_DIMENSIONS`
   - `JINA_API_KEY`, `EMBEDDING_MODEL`, `RERANK_MODEL`, `EMBEDDING_DIMENSIONS`
   - `GROQ_API_KEY`, `GROQ_MODEL`
   - `CHUNK_SIZE`, `CHUNK_OVERLAP`, `RETRIEVAL_TOP_K`, `RERANK_TOP_N`
4. Deploy. All API keys are used server-side only inside Next.js API routes, so they never reach the browser.

## Project structure

```
src/
  lib/rag.ts            # chunking, Jina embed/rerank, Pinecone upsert/query, Groq answer, timings
  app/
    page.tsx            # UI (ingest form, query form, answer + citations, timings)
    api/ingest/route.ts # POST /api/ingest � chunk + embed + upsert to Pinecone
    api/query/route.ts  # POST /api/query � embed query, search, rerank, answer
    layout.tsx
    globals.css
```

## License

MIT
