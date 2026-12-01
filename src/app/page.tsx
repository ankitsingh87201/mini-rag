"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Theme = "light" | "dark";

interface Citation {
  id: number;
  chunkId: string;
  text: string;
  score: number;
  metadata: Record<string, unknown>;
}

interface QuerySource {
  chunkId: string;
  title: string;
  source: string;
  text: string;
}

interface Timings {
  retrievalMs: number;
  rerankMs: number;
  llmMs: number;
  totalMs: number;
}

interface IngestResponse {
  upsertedCount: number;
  chunkCount: number;
  sources: QuerySource[];
}

interface DocumentsResponse {
  sources: QuerySource[];
}

interface QueryResponse {
  answer: string;
  citations: Citation[];
  sources: QuerySource[];
  timings: Timings;
}

function mergeSources(
  current: QuerySource[],
  incoming: QuerySource[]
): QuerySource[] {
  const incomingIds = new Set(incoming.map((source) => source.chunkId));
  return [
    ...incoming,
    ...current.filter((source) => !incomingIds.has(source.chunkId)),
  ];
}

export default function Home() {
  const [theme, setTheme] = useState<Theme>("light");
  const [sourceText, setSourceText] = useState("");
  const [docTitle, setDocTitle] = useState("");
  const [question, setQuestion] = useState("");
  const [activeQuestion, setActiveQuestion] = useState("");
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [ingesting, setIngesting] = useState(false);
  const [querying, setQuerying] = useState(false);
  const [documentsLoading, setDocumentsLoading] = useState(true);
  const [answer, setAnswer] = useState("");
  const [citations, setCitations] = useState<Citation[]>([]);
  const [sources, setSources] = useState<QuerySource[]>([]);
  const [selectedChunkIds, setSelectedChunkIds] = useState<string[]>([]);
  const [timings, setTimings] = useState<Timings | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  useEffect(() => {
    const controller = new AbortController();
    const loadDocuments = async () => {
      try {
        const response = await fetch("/api/documents", {
          signal: controller.signal,
        });
        if (!response.ok) {
          const result = (await response.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(result.error || "Failed to load saved sources");
        }
        const result: DocumentsResponse = await response.json();
        setSources((current) => mergeSources(current, result.sources));
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "Failed to load sources");
        }
      } finally {
        if (!controller.signal.aborted) setDocumentsLoading(false);
      }
    };

    void loadDocuments();
    return () => controller.abort();
  }, []);

  const toggleTheme = () => {
    setTheme((current) => (current === "dark" ? "light" : "dark"));
  };

  const handleIngest = useCallback(async () => {
    const submittedTitle = docTitle.trim();
    if (!submittedTitle) {
      setError("Enter a document title before adding it.");
      return;
    }

    if (!sourceText.trim() && !uploadedFile) {
      setError("Paste some text or choose a PDF or TXT file to add.");
      return;
    }

    setError("");
    setStatus("");
    setIngesting(true);
    try {
      let response: Response;
      if (uploadedFile) {
        const formData = new FormData();
        formData.append("file", uploadedFile);
        formData.append("title", submittedTitle);
        response = await fetch("/api/ingest", {
          method: "POST",
          body: formData,
        });
      } else {
        response = await fetch("/api/ingest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: submittedTitle,
            text: sourceText,
          }),
        });
      }

      if (!response.ok) {
        const result = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(result.error || "Ingest failed");
      }

      const result: IngestResponse = await response.json();
      setSources((current) => mergeSources(current, result.sources));
      setSelectedChunkIds([]);
      setActiveQuestion("");
      setAnswer("");
      setCitations([]);
      setTimings(null);
      setSourceText("");
      setDocTitle("");
      setUploadedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setStatus(`Added "${submittedTitle}" as ${result.chunkCount} source chunk(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ingest failed");
    } finally {
      setIngesting(false);
    }
  }, [sourceText, docTitle, uploadedFile]);

  const handleQuery = useCallback(async () => {
    const submittedQuestion = question.trim();
    if (!submittedQuestion) {
      setError("Enter a question before asking.");
      return;
    }

    setError("");
    setStatus("");
    setActiveQuestion(submittedQuestion);
    setAnswer("");
    setCitations([]);
    setTimings(null);
    setQuerying(true);

    try {
      const response = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: submittedQuestion,
          selectedChunkIds,
        }),
      });

      if (!response.ok) {
        const result = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(result.error || "Query failed");
      }

      const result: QueryResponse = await response.json();
      setSources((current) => mergeSources(current, result.sources));
      setAnswer(result.answer);
      setCitations(result.citations);
      setTimings(result.timings);
      setStatus(
        result.citations.length
          ? `Generated an answer using ${result.citations.length} source chunk(s).`
          : "No matching sources found. Try another question or add more content."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Query failed");
    } finally {
      setQuerying(false);
    }
  }, [question, selectedChunkIds]);

  const handleGenerateAnswer = handleQuery;

  const toggleSource = (chunkId: string, checked: boolean) => {
    setSelectedChunkIds((current) =>
      checked
        ? current.includes(chunkId)
          ? current
          : [...current, chunkId]
        : current.filter((id) => id !== chunkId)
    );
    setAnswer("");
    setCitations([]);
    setTimings(null);
  };

  const renderAnswer = () =>
    answer.split(/(\[\d+\])/g).map((part, index) => {
      const citationMatch = part.match(/^\[(\d+)\]$/);
      if (!citationMatch) {
        return (
          <span key={index} className="whitespace-pre-wrap">
            {part}
          </span>
        );
      }

      const citationId = Number(citationMatch[1]);
      const citation = citations.find((item) => item.id === citationId);
      const sourceIndex = citation
        ? sources.findIndex((source) => source.chunkId === citation.chunkId)
        : -1;
      const className =
        "mx-0.5 inline-flex rounded-md border border-cyan-600/20 bg-cyan-500/10 px-1.5 py-0.5 text-xs font-semibold text-cyan-800 align-middle transition-colors dark:border-cyan-300/20 dark:bg-cyan-300/10 dark:text-cyan-200";

      return sourceIndex >= 0 ? (
        <a
          key={index}
          href={`#source-${sourceIndex + 1}`}
          className={`${className} hover:bg-cyan-500/20 dark:hover:bg-cyan-300/20`}
          aria-label={`Jump to source ${citationId}`}
        >
          {part}
        </a>
      ) : (
        <span key={index} className={className}>
          {part}
        </span>
      );
    });

  const canGenerateAnswer = !!question.trim() && !querying;

  return (
    <main className="flex h-screen min-h-0 flex-col overflow-hidden bg-slate-50 text-slate-900 transition-colors duration-200 dark:bg-slate-950 dark:text-slate-100 lg:flex-row">
      <section className="flex min-h-0 flex-1 flex-col lg:w-[70%] lg:flex-none">
        <header className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white/85 px-5 py-4 transition-colors duration-200 dark:border-slate-800 dark:bg-slate-950/85 sm:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500 font-bold text-white shadow-lg shadow-cyan-900/20 dark:bg-cyan-400 dark:text-slate-950">
              M
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-wide text-slate-900 dark:text-white">
                Mini RAG
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your AI research workspace
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 sm:flex">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
              Jina · Pinecone · Groq
            </span>
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-sm transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            >
              {theme === "dark" ? "☀ Light" : "☾ Dark"}
            </button>
          </div>
        </header>

        {(error || status) && (
          <div className="shrink-0 space-y-2 px-5 pt-4 sm:px-8">
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200"
              >
                {error}
              </div>
            )}
            {status && (
              <div
                role="status"
                className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-200"
              >
                {status}
              </div>
            )}
          </div>
        )}

        <details className="mx-5 mt-4 shrink-0 rounded-2xl border border-slate-200 bg-white shadow-lg shadow-slate-900/5 transition-colors duration-200 dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-black/10 sm:mx-8">
          <summary className="cursor-pointer list-none px-5 py-4 [&::-webkit-details-marker]:hidden">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Add to your knowledge base
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Paste text or upload a PDF or TXT file
                </p>
              </div>
              <span className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">
                {ingesting ? "Processing…" : "Add content"}
              </span>
            </div>
          </summary>
          <div className="border-t border-slate-200 px-5 pb-5 pt-4 dark:border-slate-800">
            <div className="grid gap-3 sm:grid-cols-2">
              <textarea
                className="min-h-24 resize-y rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-cyan-500/60 focus:ring-2 focus:ring-cyan-500/10 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-cyan-400/60"
                value={sourceText}
                onChange={(event) => setSourceText(event.target.value)}
                placeholder="Paste text to add…"
                aria-label="Text to ingest"
              />
              <input
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-cyan-500/60 dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-cyan-400/60"
                value={docTitle}
                onChange={(event) => setDocTitle(event.target.value)}
                placeholder="Document title"
                aria-label="Document title"
                required
              />
              <div className="flex min-w-0 flex-col gap-3 sm:col-span-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <input
                    type="file"
                    accept=".pdf,.txt"
                    ref={fileInputRef}
                    className="block w-full text-xs text-slate-500 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-200 dark:text-slate-400 dark:file:bg-slate-800 dark:file:text-slate-200 dark:hover:file:bg-slate-700"
                    onChange={(event) =>
                      setUploadedFile(event.target.files?.[0] ?? null)
                    }
                    aria-label="Upload a PDF or TXT file"
                  />
                  {uploadedFile && (
                    <p className="mt-1 truncate text-xs text-cyan-700 dark:text-cyan-200">
                      Selected: {uploadedFile.name}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-500">
                    The document title is required and will be saved as the source name.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleIngest}
                  disabled={
                    ingesting || (!sourceText.trim() && !uploadedFile)
                  }
                  className="shrink-0 rounded-xl bg-cyan-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-cyan-900/10 transition hover:bg-cyan-500 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500 disabled:shadow-none dark:bg-cyan-400 dark:text-slate-950 dark:shadow-cyan-950/20 dark:hover:bg-cyan-300 dark:disabled:bg-slate-700 dark:disabled:text-slate-400"
                >
                  {ingesting
                    ? uploadedFile?.name.toLowerCase().endsWith(".pdf")
                      ? "Processing PDF…"
                      : uploadedFile
                        ? "Processing TXT…"
                        : "Adding text…"
                    : "UPLOAD / ADD TEXT"}
                </button>
              </div>
            </div>
          </div>
        </details>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-7 sm:px-8">
          {answer ? (
            <div className="mx-auto max-w-3xl space-y-6">
              <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-slate-200 px-5 py-4 text-sm leading-6 text-slate-900 shadow-sm dark:bg-slate-800 dark:text-slate-100">
                {activeQuestion}
              </div>
              <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xl shadow-slate-900/5 transition-colors duration-200 dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-black/10 sm:p-7">
                <div className="mb-4 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-cyan-700 dark:text-cyan-300">
                  <span className="h-2 w-2 rounded-full bg-cyan-500 dark:bg-cyan-300" />
                  Answer
                </div>
                <div className="text-sm leading-7 text-slate-700 dark:text-slate-200 sm:text-base">
                  {renderAnswer()}
                </div>
                {timings && (
                  <div className="mt-6 flex flex-wrap gap-2 border-t border-slate-200 pt-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <span className="rounded-full bg-slate-100 px-3 py-1.5 dark:bg-slate-800">
                      Retrieval {timings.retrievalMs} ms
                    </span>
                    <span className="rounded-full bg-slate-100 px-3 py-1.5 dark:bg-slate-800">
                      Rerank {timings.rerankMs} ms
                    </span>
                    <span className="rounded-full bg-slate-100 px-3 py-1.5 dark:bg-slate-800">
                      LLM {timings.llmMs} ms
                    </span>
                    <span className="rounded-full bg-slate-100 px-3 py-1.5 dark:bg-slate-800">
                      Total {timings.totalMs} ms
                    </span>
                  </div>
                )}
              </article>
            </div>
          ) : querying ? (
            <div className="mx-auto flex max-w-3xl items-center gap-3 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-cyan-500 dark:border-slate-600 dark:border-t-cyan-300" />
              Finding relevant source chunks…
            </div>
          ) : (
            <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center pb-8 text-center">
              <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-cyan-500/20 bg-cyan-500/10 text-2xl font-semibold text-cyan-700 dark:border-cyan-300/20 dark:bg-cyan-300/10 dark:text-cyan-200">
                M
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white sm:text-3xl">
                What would you like to understand?
              </h2>
              <p className="mt-3 max-w-lg text-sm leading-6 text-slate-600 dark:text-slate-400">
                Search your knowledge base, review the matching chunks, then
                choose which sources should inform the answer.
              </p>
            </div>
          )}
        </div>

        <form
          className="shrink-0 border-t border-slate-200 bg-white/90 px-5 py-4 transition-colors duration-200 dark:border-slate-800 dark:bg-slate-950/95 sm:px-8"
          onSubmit={(event) => {
            event.preventDefault();
            void handleQuery();
          }}
        >
          <div className="mx-auto flex max-w-3xl items-end gap-3 rounded-2xl border border-slate-300 bg-white p-2 shadow-xl shadow-slate-900/5 transition focus-within:border-cyan-500/50 dark:border-slate-700 dark:bg-slate-900 dark:shadow-black/20 dark:focus-within:border-cyan-400/50">
            <textarea
              className="max-h-36 min-h-11 flex-1 resize-y bg-transparent px-3 py-2.5 text-sm leading-6 text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="Ask a question about your sources…"
              rows={1}
              aria-label="Ask a question"
            />
            <button
              type="submit"
              disabled={querying || !question.trim()}
              className="mb-0.5 rounded-xl bg-cyan-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-cyan-500 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500 dark:bg-cyan-400 dark:text-slate-950 dark:hover:bg-cyan-300 dark:disabled:bg-slate-700 dark:disabled:text-slate-400"
            >
              {querying ? "Thinking…" : "Ask"}
            </button>
          </div>
          <p className="mx-auto mt-2 max-w-3xl text-center text-[11px] text-slate-500 dark:text-slate-500">
            Checked sources are used directly; with no selection, Mini RAG searches for relevant chunks.
          </p>
        </form>
      </section>

      <aside className="flex h-[40vh] min-h-0 shrink-0 flex-col border-t border-slate-200 bg-slate-100/80 transition-colors duration-200 dark:border-slate-800 dark:bg-slate-900/80 lg:h-screen lg:w-[30%] lg:border-l lg:border-t-0">
        <header className="shrink-0 border-b border-slate-200 p-5 dark:border-slate-800">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Sources
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {sources.length
                  ? `${sources.length} chunks available`
                  : documentsLoading
                    ? "Loading saved chunks…"
                    : "Your document chunks will appear here"}
              </p>
            </div>
            <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-300">
              {selectedChunkIds.length} selected
            </span>
          </div>
          {/* <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={handleGenerateAnswer}
              disabled={!canGenerateAnswer}
              className="flex-1 rounded-xl bg-cyan-600 px-3 py-2.5 text-sm font-semibold text-white transition hover:bg-cyan-500 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500 dark:bg-cyan-400 dark:text-slate-950 dark:hover:bg-cyan-300 dark:disabled:bg-slate-700 dark:disabled:text-slate-400"
            >
              {querying ? "Working…" : "Generate Answer"}
            </button>
          </div> */}
          {activeQuestion && (
            <p className="mt-3 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
              Question: {activeQuestion}
            </p>
          )}
          {sources.length > 0 && (
            <div className="mt-3 flex justify-end gap-3 text-xs">
              <button
                type="button"
                onClick={() => {
                  setSelectedChunkIds(sources.map((source) => source.chunkId))
                  setAnswer("");
                  setCitations([]);
                  setTimings(null);
                }}
                className="text-cyan-700 hover:text-cyan-800 dark:text-cyan-300 dark:hover:text-cyan-200"
              >
                Select all
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedChunkIds([]);
                  setAnswer("");
                  setCitations([]);
                  setTimings(null);
                }}
                className="text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
              >
                Clear
              </button>
            </div>
          )}
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {sources.length === 0 ? (
            <div className="flex h-full min-h-32 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 px-5 text-center dark:border-slate-800">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                {documentsLoading ? "Loading saved sources…" : "No sources yet"}
              </p>
              <p className="mt-1 text-xs leading-5 text-slate-500">
                {documentsLoading
                  ? "Fetching your existing chunks from Pinecone."
                  : "Add a document or ask a question to find relevant chunks."}
              </p>
            </div>
          ) : (
            sources.map((source, index) => {
              const isSelected = selectedChunkIds.includes(source.chunkId);
              return (
                <label
                  id={`source-${index + 1}`}
                  key={source.chunkId}
                  className={`block cursor-pointer rounded-2xl border p-4 transition-colors ${
                    isSelected
                      ? "border-cyan-500/30 bg-white shadow-lg shadow-slate-900/5 dark:border-cyan-300/25 dark:bg-slate-950/80 dark:shadow-black/10"
                      : "border-slate-200 bg-white/60 opacity-75 hover:opacity-100 dark:border-slate-800 dark:bg-slate-950/40"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 shrink-0 accent-cyan-600 dark:accent-cyan-300"
                      checked={isSelected}
                      onChange={(event) =>
                        toggleSource(source.chunkId, event.target.checked)
                      }
                      aria-label={`Select source ${index + 1}: ${source.title}`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold leading-5 text-cyan-800 dark:text-cyan-200">
                        [{index + 1}] Source: {source.title}
                      </p>
                      <p className="mt-2 max-h-20 overflow-hidden text-xs leading-5 text-slate-600 dark:text-slate-300">
                        {source.text}
                      </p>
                    </div>
                  </div>
                </label>
              );
            })
          )}
        </div>
      </aside>
    </main>
  );
}
