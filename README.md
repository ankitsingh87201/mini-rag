# Mini RAG

A production-ready Retrieval-Augmented Generation (RAG) application built with **Next.js 14 (App Router)**, **TypeScript**, **Tailwind CSS**, **Pinecone**, **Jina AI** (embeddings + reranker) and **Groq** (LLM).

## Links
- **Live URL:** [https://mini-rag-wine.vercel.app/](https://mini-rag-wine.vercel.app/)
- **GitHub Repo:** https://github.com/ankitsingh87201/mini-rag
- **Resume Link:** [https://drive.google.com/file/d/1xbVtegBSrJVcW4yFeAtqJI4m-DdrIUSM/view?usp=drive_link] <!-- Yahan apna resume link daalein -->

## Stack

| Layer      | Technology                                                  |
| ---------- | ----------------------------------------------------------- |
| Framework  | Next.js 14 (App Router) + TypeScript                        |
| Styling    | Tailwind CSS 3                                              |
| Vector DB  | Pinecone (index `mini-rag`, 1024 dimensions, cosine metric) |
| Embeddings | Jina AI `jina-embeddings-v3`                                |
| Reranker   | Jina AI `jina-reranker-v3.5`                                |
| LLM        | Groq `openai/gpt-oss-120b`                                  |
| Hosting    | Vercel                                                      |

## Prerequisites & Local Development

1. Install dependencies:
   ```bash
   npm install



---

### part 2: How it works & Evaluation (Iske thik niche paste karein)

```markdown
```
### How it Works (Architecture)
1. **Ingestion:** User uploads a PDF or pastes text. The backend extracts text, chunks it (1000 chars with 150 overlap), and generates embeddings using Jina AI.
2. **Storage:** The embeddings and metadata (title, text) are upserted into Pinecone.
3. **Retrieval & Reranking:** When a query is asked, it's embedded, and Pinecone retrieves the top 15 chunks. Jina Reranker narrows this down to the top 4 most relevant chunks.
4. **Generation:** The selected chunks (with a Human-in-the-loop checkbox UI) are sent to Groq LLM to generate a grounded answer with inline citations `[1], [2]`.
5. **Performance Tracking:** The UI displays exact timings for Retrieval, Reranking, and LLM generation.

   ## How it Works (Architecture)

```mermaid
graph TD
    A[User Input: PDF/Text or Query] --> B(Next.js API)
    B --> C[Jina AI Embeddings]
    C --> D[(Pinecone Vector DB)]
    D --> E[Jina AI Reranker]
    E --> F[Groq LLM]
    F --> G[Answer with Citations]

```
## Minimal Evaluation (5 Q/A Gold Set)

**Test Document:** *The Mystery of the Missing Emerald* (Uploaded as PDF/Text)

| # | Question | Expected Answer | Output / Result | Status |
|---|----------|-----------------|-----------------|--------|
| 1 | What was stolen from Mr. Blackwood's study? | A 50-carat emerald necklace | "A 50-carat emerald necklace [1]" | ✅ Pass |
| 2 | Who stole the emerald and where did they hide it? | The butler, Mr. Higgins, hid it in the kitchen's flour jar | "The thief was the butler, Mr. Higgins, and he concealed the emerald inside the kitchen’s flour jar [2]." | ✅ Pass |
| 3 | What clue did Detective Sarah find in the study? | The smell of expensive cigar smoke | "Sarah noticed a faint smell of expensive cigar smoke near the desk [1]." | ✅ Pass |
| 4 | What was Clara doing when the theft occurred? | Reading a book in the library | "Clara stated she was reading a book in the library [3]." | ✅ Pass |
| 5 | Who is the CEO of Predusk Technology? *(Negative Test)* | Not in context | "I cannot answer based on the provided text." | ✅ Pass |

**Success Rate:** 5/5 (100%). 
*Note: The system successfully handled a negative test (Question 5) by gracefully stating it could not answer, preventing any hallucination.*

## Deploy to Vercel (free tier)

1. Push this repository to GitHub.
2. Import the repo in [Vercel](https://vercel.com).
3. Add the same environment variables from `.env.local` in **Vercel Project Settings -> Environment Variables**:
   - `PINECONE_API_KEY`, `PINECONE_INDEX_NAME`, `PINECONE_HOST`
   - `JINA_API_KEY`, `GROQ_API_KEY`
4. Deploy. All API keys are used server-side only inside Next.js API routes, so they never reach the browser.

## Project structure


## Remarks & Trade-offs
- **Human-in-the-loop:** Implemented a custom source-selection sidebar. Users can uncheck irrelevant sources to force the LLM to answer only from specific chunks.
- **Limitations:** Used Groq and Jina free tiers. Rate limits might apply on heavy concurrent usage. PDF extraction is limited by Vercel's 4.5MB payload limit.
- **Next Steps:** If given more time, I would add streaming responses (Server-Sent Events) for the LLM to make the UI feel faster, and implement chat history memory.

## License

MIT
