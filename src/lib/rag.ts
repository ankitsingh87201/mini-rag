// src/lib/rag.ts
// Core retrieval-augmented generation logic.
// All external API calls (Jina AI, Pinecone, Groq) run here, server-side only.

import { randomUUID } from "crypto";
import { Pinecone } from "@pinecone-database/pinecone";

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export const CHUNK_SIZE = Number(process.env.CHUNK_SIZE ?? "1000");
export const CHUNK_OVERLAP = Number(process.env.CHUNK_OVERLAP ?? "150");
export const RETRIEVAL_TOP_K = Number(process.env.RETRIEVAL_TOP_K ?? "15");
export const RERANK_TOP_N = Number(process.env.RERANK_TOP_N ?? "4");

export const EMBEDDING_DIMENSIONS = Number(
  process.env.EMBEDDING_DIMENSIONS ?? "1024"
);
export const PINECONE_INDEX_NAME =
  process.env.PINECONE_INDEX_NAME ?? "mini-rag";
export const EMBEDDING_MODEL =
  process.env.EMBEDDING_MODEL ?? "jina-embeddings-v3";
export const RERANK_MODEL =
  process.env.RERANK_MODEL ?? "jina-reranker-v3.5";
export const GROQ_MODEL =
  process.env.GROQ_MODEL ?? "openai/gpt-oss-120b";

export const JINA_API_BASE = "https://api.jina.ai/v1";
export const GROQ_API_BASE = "https://api.groq.com/openai/v1";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TextChunk {
  text: string;
  position: number;
}

export interface Citation {
  id: number;
  chunkId: string;
  text: string;
  score: number;
  metadata: Record<string, unknown>;
}

export interface QuerySource {
  chunkId: string;
  title: string;
  source: string;
  text: string;
}

export interface Timings {
  retrievalMs: number;
  rerankMs: number;
  llmMs: number;
  totalMs: number;
}

export interface QueryResponse {
  answer: string;
  citations: Citation[];
  sources: QuerySource[];
  timings: Timings;
}

interface JinaEmbeddingItem {
  index: number;
  embedding: number[];
  object: string;
}

interface JinaEmbeddingsResponse {
  model: string;
  data: JinaEmbeddingItem[];
  usage?: { total_tokens?: number };
}

interface PineconeMatch {
  id: string;
  score: number;
  metadata?: Record<string, unknown>;
}

interface RerankResult {
  index: number;
  relevance_score: number;
  document?: { text?: string };
}

// ---------------------------------------------------------------------------
// Chunking
// ---------------------------------------------------------------------------

/**
 * Split text into overlapping chunks of roughly `size` characters.
 * Attempts to break on whitespace so words are not split mid-word.
 */
export function chunkText(
  text: string,
  size = CHUNK_SIZE,
  overlap = CHUNK_OVERLAP
): TextChunk[] {
  if (!text) return [];
  const chunks: TextChunk[] = [];
  let start = 0;
  let position = 0;
  const len = text.length;

  while (start < len) {
    let end = Math.min(start + size, len);
    if (end < len) {
      const lastSpace = text.lastIndexOf(" ", end);
      if (lastSpace > start) end = lastSpace;
    }
    const slice = text.slice(start, end).trim();
    if (slice) {
      chunks.push({ text: slice, position });
      position += 1;
    }
    if (end >= len) break;
    start = Math.max(end - overlap, 0);
    if (overlap >= size) break;
  }
  return chunks;
}

// ---------------------------------------------------------------------------
// Jina AI embeddings
// ---------------------------------------------------------------------------

async function fetchJinaEmbeddings(
  inputs: string[],
  task: "retrieval.query" | "retrieval.passage" | "text-matching" = "text-matching"
): Promise<number[][]> {
  const apiKey = process.env.JINA_API_KEY;
  if (!apiKey) throw new Error("JINA_API_KEY is not configured on the server");

  const embeddings: number[][] = [];
  const BATCH = 96;
  for (let i = 0; i < inputs.length; i += BATCH) {
    const batch = inputs.slice(i, i + BATCH);
    const res = await fetch(`${JINA_API_BASE}/embeddings`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: EMBEDDING_MODEL,
        input: batch,
        normalized: true,
        embedding_type: "float",
        dimensions: EMBEDDING_DIMENSIONS,
        task,
      }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { detail?: string };
      throw new Error(
        `Jina embeddings API error (${res.status}): ${err.detail ?? res.statusText}`
      );
    }
    const data = (await res.json()) as JinaEmbeddingsResponse;
    if (!Array.isArray(data.data) || data.data.length !== batch.length) {
      throw new Error("Jina embeddings API returned an unexpected response");
    }
    // Preserve input order using the `index` field.
    [...data.data]
      .sort((a, b) => a.index - b.index)
      .forEach((item) => embeddings.push(item.embedding));
  }
  return embeddings;
}

// ---------------------------------------------------------------------------
// Pinecone
// ---------------------------------------------------------------------------

let pineconeClient: Pinecone | null = null;
let indexHost: string | null = null;
let pineconeIndex: any = null;

function getPinecone(): Pinecone {
  if (!pineconeClient) {
    const apiKey = process.env.PINECONE_API_KEY;
    if (!apiKey) throw new Error("PINECONE_API_KEY is not configured on the server");
    pineconeClient = new Pinecone({ apiKey });
  }
  return pineconeClient;
}

async function resolveIndexHost(): Promise<string> {
  if (indexHost) return indexHost;
  const configured = process.env.PINECONE_HOST;
  if (configured) {
    indexHost = configured;
    return indexHost;
  }
  const pc = getPinecone();
  const indexes = await pc.listIndexes();
  const found = indexes.indexes?.find((i) => i.name === PINECONE_INDEX_NAME);
  if (!found?.host) {
    throw new Error(
      `Pinecone index "${PINECONE_INDEX_NAME}" not found. Create it in the Pinecone console ` +
        `(${PINECONE_INDEX_NAME}, ${EMBEDDING_DIMENSIONS} dimensions, cosine metric) or set PINECONE_HOST.`
    );
  }
  indexHost = found.host;
  return indexHost;
}

async function getIndex() {
  if (!pineconeIndex) {
    const host = await resolveIndexHost();
    const pc = getPinecone();
    pineconeIndex = pc.index(PINECONE_INDEX_NAME, host);
  }
  return pineconeIndex;
}

export async function ingestText(params: {
  title: string;
  source: string;
  text: string;
}): Promise<{
  upsertedCount: number;
  chunkCount: number;
  sources: QuerySource[];
}> {
  const { title, source, text } = params;
  const chunks = chunkText(text);
  if (chunks.length === 0) {
    return { upsertedCount: 0, chunkCount: 0, sources: [] };
  }

  const embeddings = await fetchJinaEmbeddings(
    chunks.map((c) => c.text),
    "retrieval.passage"
  );
  const index = await getIndex();

  const vectors = chunks.map((chunk, i) => {
    const id = `${source}::${chunk.position}::${randomUUID()}`;
    return {
      id,
      values: embeddings[i],
      metadata: {
        title,
        text: chunk.text,
        chunkId: id,
      },
    };
  });

  await index.upsert(vectors);
  return {
    upsertedCount: vectors.length,
    chunkCount: chunks.length,
    sources: vectors.map((vector, index) => ({
      chunkId: vector.id,
      title,
      source,
      text: chunks[index].text,
    })),
  };
}

export async function retrieveChunks(
  queryEmbedding: number[],
  topK = RETRIEVAL_TOP_K
): Promise<PineconeMatch[]> {
  const index = await getIndex();
  const res = await index.query({
    vector: queryEmbedding,
    topK,
    includeMetadata: true,
    includeValues: false,
  });
  const matches = (res as any).matches || [];
  return matches.map((m: any) => ({
    id: m.id,
    score: m.score ?? 0,
    metadata: m.metadata || {},
  }));
}

export async function fetchChunksByIds(ids: string[]): Promise<PineconeMatch[]> {
  const index = await getIndex();
  const response = await index.fetch(ids);

  return ids.flatMap((id) => {
    const record = response.records?.[id];
    if (!record) return [];
    return [{
      id: record.id,
      score: 0,
      metadata: record.metadata ?? {},
    }];
  });
}

function toQuerySource(match: PineconeMatch): QuerySource {
  const metadata = match.metadata ?? {};
  return {
    chunkId: match.id,
    title:
      typeof metadata.title === "string" && metadata.title.trim()
        ? metadata.title
        : "Untitled",
    source:
      typeof metadata.source === "string"
        ? metadata.source
        : typeof metadata.title === "string"
          ? metadata.title
          : "",
    text: typeof metadata.text === "string" ? metadata.text : "",
  };
}

export async function listAllChunks(): Promise<QuerySource[]> {
  const index = await getIndex();
  const sources: QuerySource[] = [];
  let paginationToken: string | undefined;

  do {
    const page = await index.listPaginated({
      limit: 100,
      ...(paginationToken ? { paginationToken } : {}),
    });
    const ids = (page.vectors ?? []).flatMap((vector: { id?: string }) =>
      typeof vector.id === "string" ? [vector.id] : []
    );
    const matches = await fetchChunksByIds(ids);
    sources.push(...matches.map(toQuerySource));
    paginationToken = page.pagination?.next;
  } while (paginationToken);

  return sources;
}

// ---------------------------------------------------------------------------
// Jina AI reranker
// ---------------------------------------------------------------------------

export async function rerank(params: {
  query: string;
  documents: string[];
  topN: number;
}): Promise<{ results: RerankResult[]; usage?: unknown }> {
  const apiKey = process.env.JINA_API_KEY;
  if (!apiKey) throw new Error("JINA_API_KEY is not configured on the server");

  const res = await fetch(`${JINA_API_BASE}/rerank`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: RERANK_MODEL,
      query: params.query,
      documents: params.documents,
      top_n: params.topN,
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string };
    throw new Error(
      `Jina reranker API error (${res.status}): ${err.detail ?? res.statusText}`
    );
  }
  return (await res.json()) as { results: RerankResult[]; usage?: unknown };
}

// ---------------------------------------------------------------------------
// Groq LLM
// ---------------------------------------------------------------------------

interface GroqMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export async function generateAnswer(params: {
  question: string;
  context: string;
}): Promise<{ answer: string; usage?: unknown }> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY is not configured on the server");

  const system = `You are a helpful assistant. Answer the user's question using ONLY the provided context.
- Cite sources using inline markers like [1], [2], [3] that correspond to the numbered context snippets.
- If the answer is not contained in the context, say exactly: "I don't have enough information in the provided text to answer that question."
- Be concise and accurate. Do not invent citations.`;

  const user = `Context:\n${params.context}\n\nQuestion: ${params.question}\n\nAnswer:`;

  const res = await fetch(`${GROQ_API_BASE}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: 0.2,
      max_tokens: 1000,
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new Error(
      `Groq API error (${res.status}): ${err.error?.message ?? res.statusText}`
    );
  }
  const data = await res.json();
  return {
    answer: data.choices?.[0]?.message?.content ?? "",
    usage: data.usage,
  };
}

// ---------------------------------------------------------------------------
// End-to-end query pipeline
// ---------------------------------------------------------------------------

export async function answerQuestion(
  question: string,
  selectedChunkIds?: string[]
): Promise<QueryResponse> {
  const totalStart = performance.now();
  const retrievalStart = performance.now();

  let matches: PineconeMatch[];
  if (selectedChunkIds?.length) {
    matches = await fetchChunksByIds(selectedChunkIds);
  } else {
    const queryEmbeddings = await fetchJinaEmbeddings(
      [question],
      "retrieval.query"
    );
    matches = await retrieveChunks(queryEmbeddings[0], RETRIEVAL_TOP_K);
  }
  const retrievalMs = Math.round(performance.now() - retrievalStart);

  if (matches.length === 0) {
    const totalMs = Math.round(performance.now() - totalStart);
    return {
      answer:
        "I couldn't find any relevant information in the ingested text to answer your question.",
      citations: [],
      sources: [],
      timings: { retrievalMs, rerankMs: 0, llmMs: 0, totalMs },
    };
  }

  let rerankMs = 0;
  const reranked: { match: PineconeMatch; relevance_score: number }[] = [];
  if (selectedChunkIds?.length) {
    reranked.push(...matches.map((match) => ({ match, relevance_score: 0 })));
  } else {
    const documents = matches.map(
      (match) => (match.metadata?.text as string) ?? ""
    );
    const rerankStart = performance.now();
    const { results } = await rerank({
      query: question,
      documents,
      topN: RERANK_TOP_N,
    });
    rerankMs = Math.round(performance.now() - rerankStart);

    for (const result of results ?? []) {
      const match = matches[result.index];
      if (match) {
        reranked.push({
          match,
          relevance_score: result.relevance_score ?? 0,
        });
      }
    }
  }

  if (reranked.length === 0) {
    const totalMs = Math.round(performance.now() - totalStart);
    return {
      answer:
        "I couldn't find any relevant information in the ingested text to answer your question.",
      citations: [],
      sources: matches.map(toQuerySource),
      timings: { retrievalMs, rerankMs, llmMs: 0, totalMs },
    };
  }

  const context = reranked
    .map((item, index) => `[${index + 1}] ${item.match.metadata?.text ?? ""}`)
    .join("\n\n");
  const llmStart = performance.now();
  const { answer } = await generateAnswer({ question, context });
  const llmMs = Math.round(performance.now() - llmStart);
  const totalMs = Math.round(performance.now() - totalStart);

  const citations: Citation[] = reranked.map((item, index) => ({
    id: index + 1,
    chunkId: item.match.id,
    text:
      typeof item.match.metadata?.text === "string"
        ? item.match.metadata.text
        : "",
    score: item.relevance_score,
    metadata: item.match.metadata ?? {},
  }));
  const rankedIds = new Set(reranked.map(({ match }) => match.id));
  const orderedMatches = [
    ...reranked.map(({ match }) => match),
    ...matches.filter((match) => !rankedIds.has(match.id)),
  ];

  return {
    answer,
    citations,
    sources: orderedMatches.map(toQuerySource),
    timings: { retrievalMs, rerankMs, llmMs, totalMs },
  };
}