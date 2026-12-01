import { NextResponse } from "next/server";
import { ingestText } from "@/lib/rag";
import { extractText } from "unpdf";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const contentType = req.headers.get("content-type") ?? "";

    let text: string | undefined;
    let title = "";

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const titleValue = formData.get("title");
      title = typeof titleValue === "string" ? titleValue.trim() : "";
      const fileValue = formData.get("file");
      const file = fileValue instanceof File ? fileValue : null;

      if (file) {
        const arrayBuffer = await file.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);
        const fileName = file.name.toLowerCase();

        if (fileName.endsWith(".pdf")) {
          try {
            const pdfData = await extractText(buffer, { mergePages: true });
            text = pdfData.text || "";
          } catch {
            return NextResponse.json(
              { error: "Failed to parse PDF. It may be password-protected or corrupted." },
              { status: 400 }
            );
          }
        } else if (fileName.endsWith(".txt")) {
          text = buffer.toString("utf-8");
        } else {
          return NextResponse.json(
            { error: "Only .pdf and .txt files are supported." },
            { status: 400 }
          );
        }

      } else {
        const textValue = formData.get("text");
        text = typeof textValue === "string" ? textValue : undefined;
      }
    } else {
      const body = (await req.json()) as Record<string, unknown> | null;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return NextResponse.json(
          { error: "title and text are required" },
          { status: 400 }
        );
      }
      title = typeof body.title === "string" ? body.title.trim() : "";
      text = typeof body.text === "string" ? body.text : undefined;
    }

    if (!title) {
      return NextResponse.json(
        { error: "Document title is required." },
        { status: 400 }
      );
    }

    if (!text || typeof text !== "string" || !text.trim()) {
      return NextResponse.json({ error: "text is required" }, { status: 400 });
    }

    const result = await ingestText({
      title,
      source: title,
      text: text.trim(),
    });

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Ingest failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}