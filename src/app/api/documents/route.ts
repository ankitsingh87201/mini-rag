import { NextResponse } from "next/server";
import { listAllChunks } from "@/lib/rag";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const sources = await listAllChunks();
    return NextResponse.json({ sources }, { status: 200 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to fetch sources";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
