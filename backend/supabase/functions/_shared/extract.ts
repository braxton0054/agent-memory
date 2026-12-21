import JSZip from "npm:jszip@3.10.2";
import { extractText, getDocumentProxy } from "npm:unpdf@3.1.0";

export interface ExtractedDocument {
  text: string;
  mimeType: string;
  kind: "text" | "html" | "pdf" | "docx";
}

const TEXT_EXTENSIONS = new Set([
  "txt",
  "text",
  "md",
  "markdown",
  "mdx",
  "rst",
  "csv",
  "tsv",
  "json",
  "jsonl",
  "ndjson",
  "xml",
  "yaml",
  "yml",
  "toml",
  "ini",
  "cfg",
  "conf",
  "log",
  "sql",
  "js",
  "mjs",
  "cjs",
  "jsx",
  "ts",
  "tsx",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "kt",
  "swift",
  "php",
  "c",
  "h",
  "cc",
  "cpp",
  "hpp",
  "cs",
  "css",
  "scss",
  "sh",
  "bash",
  "zsh",
  "fish",
  "ps1",
  "bat",
]);

const HTML_EXTENSIONS = new Set(["html", "htm", "xhtml"]);

export function fileExtension(key: string): string {
  const base = key.split("/").filter(Boolean).pop() ?? key;
  if (!base.includes(".")) return "";
  return base.split(".").pop()?.toLowerCase() ?? "";
}

function decodeEntities(input: string): string {
  return input.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g,
    (match, code: string) => {
      switch (code) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        case "nbsp":
          return " ";
        default: {
          try {
            const codePoint = code.startsWith("#x")
              ? parseInt(code.slice(2), 16)
              : parseInt(code.slice(1), 10);
            return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
          } catch {
            return match;
          }
        }
      }
    },
  );
}

function stripHtml(html: string): string {
  return decodeEntities(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function docxXmlToText(xml: string): string {
  const paragraphs: string[] = [];
  const paragraphRegex = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;

  for (const match of xml.matchAll(paragraphRegex)) {
    const inner = match[1]
      .replace(/<w:br\b[^>]*\/>/g, "\n")
      .replace(/<w:tab\b[^>]*\/>/g, "\t");
    const pieces: string[] = [];
    for (const textMatch of inner.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)) {
      pieces.push(decodeEntities(textMatch[1]));
    }
    const line = pieces.join("").trim();
    if (line) paragraphs.push(line);
  }

  // Fallback for unusual documents without standard <w:p> markup.
  if (paragraphs.length === 0) {
    for (const textMatch of xml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)) {
      const value = decodeEntities(textMatch[1]).trim();
      if (value) paragraphs.push(value);
    }
  }

  return paragraphs.join("\n");
}

export async function extractDocumentText(
  key: string,
  contentType: string,
  bytes: Uint8Array,
): Promise<ExtractedDocument> {
  const ext = fileExtension(key);
  const mime = (contentType || "").toLowerCase().split(";")[0].trim();

  if (mime === "application/pdf" || ext === "pdf") {
    try {
      const pdf = await getDocumentProxy(bytes);
      const { text } = await extractText(pdf, { mergePages: true });
      return {
        text: text ?? "",
        mimeType: "application/pdf",
        kind: "pdf",
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed to extract PDF text: ${reason}`);
    }
  }

  if (
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    ext === "docx"
  ) {
    try {
      const zip = await JSZip.loadAsync(bytes);
      const entry = zip.file("word/document.xml");
      if (!entry) throw new Error("missing word/document.xml");
      const xml = await entry.async("string");
      return {
        text: docxXmlToText(xml),
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        kind: "docx",
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed to extract DOCX text: ${reason}`);
    }
  }

  if (mime === "application/msword" || ext === "doc") {
    throw new Error("Legacy .doc files are not supported; upload .docx or PDF instead");
  }

  if (HTML_EXTENSIONS.has(ext) || mime === "text/html" || mime === "application/xhtml+xml") {
    const raw = new TextDecoder("utf-8").decode(bytes);
    return {
      text: stripHtml(raw),
      mimeType: mime || "text/html",
      kind: "html",
    };
  }

  if (TEXT_EXTENSIONS.has(ext) || mime.startsWith("text/")) {
    return {
      text: new TextDecoder("utf-8").decode(bytes),
      mimeType: mime || "text/plain",
      kind: "text",
    };
  }

  const label = ext ? `.${ext}` : (mime || "unknown");
  throw new Error(`Unsupported file type: ${label}`);
}
