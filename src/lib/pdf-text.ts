// Extracts text lines from a PDF statement, rebuilding rows from the positions of text pieces.
// Supports password-protected statements (most PH credit card e-statements are).
import path from "node:path";
import { pathToFileURL } from "node:url";

export class PdfPasswordError extends Error {
  constructor(public readonly reason: "needed" | "wrong") {
    super(reason === "needed" ? "This PDF is password-protected. Enter its password." : "That PDF password is incorrect.");
  }
}

interface TextPiece {
  str: string;
  x: number;
  y: number;
  w: number;
}

export async function pdfToLines(data: Uint8Array, password?: string): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
      path.join(process.cwd(), "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"),
    ).href;
  }
  const task = pdfjs.getDocument({
      data,
      password: password || undefined,
      disableFontFace: true,
      useSystemFonts: false,
      verbosity: 0,
    });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    await task.destroy().catch(() => {});
    const err = e as { name?: string; code?: number };
    if (err?.name === "PasswordException") throw new PdfPasswordError(err.code === 2 ? "wrong" : "needed");
    throw new Error("Couldn't read this PDF. Try downloading the statement again, or use the CSV export.");
  }

  const lines: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const pieces: TextPiece[] = [];
    for (const item of content.items) {
      if (!("str" in item) || !item.str.trim()) continue;
      pieces.push({ str: item.str, x: item.transform[4], y: item.transform[5], w: item.width });
    }
    // Group pieces whose baselines are within 2.5 points into one row, top to bottom.
    pieces.sort((a, b) => b.y - a.y || a.x - b.x);
    const rows: TextPiece[][] = [];
    for (const piece of pieces) {
      const row = rows.find((r) => Math.abs(r[0].y - piece.y) <= 2.5);
      if (row) row.push(piece);
      else rows.push([piece]);
    }
    for (const row of rows) {
      row.sort((a, b) => a.x - b.x);
      let text = "";
      let end = -Infinity;
      for (const piece of row) {
        const gap = piece.x - end;
        text += text ? (gap > 12 ? "   " : gap > 1 ? " " : "") : "";
        text += piece.str;
        end = piece.x + piece.w;
      }
      lines.push(text.trim());
    }
    page.cleanup();
  }
  await task.destroy();
  return lines;
}
