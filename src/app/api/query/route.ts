import { NextResponse } from "next/server";
import { answerQuestion } from "@/lib/rag";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "question is required" }, { status: 400 });
    }

    const question =
      typeof body.question === "string" ? body.question.trim() : "";
    if (!question) {
      return NextResponse.json({ error: "question is required" }, { status: 400 });
    }

    let selectedChunkIds: string[] | undefined;
    if (body.selectedChunkIds !== undefined) {
      const ids = body.selectedChunkIds;
      if (
        !Array.isArray(ids) ||
        ids.length > 1000 ||
        !ids.every(
          (id): id is string =>
            typeof id === "string" && id.trim().length > 0 && id.length <= 512
        )
      ) {
        return NextResponse.json(
          { error: "selectedChunkIds must be an array of valid chunk IDs." },
          { status: 400 }
        );
      }
      selectedChunkIds = [...new Set(ids.map((id) => id.trim()))];
    }

    const result = await answerQuestion(question, selectedChunkIds);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Query failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}