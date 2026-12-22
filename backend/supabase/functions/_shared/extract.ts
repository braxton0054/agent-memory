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

const ZIP_EXTENSIONS = new Set(["zip"]);
const ZIP_MAX_ENTRIES = 200;
const ZIP_MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const ZIP_MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const ZIP_MAX_DEPTH = 2;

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

async function extractZipText(
  bytes: Uint8Array,
  depth: number,
): Promise<ExtractedDocument> {
  if (depth > ZIP_MAX_DEPTH) {
    throw new Error("ZIP nesting is too deep");
  }
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files).filter((name) => {
    const entry = zip.files[name];
    if (!entry || entry.dir) return false;
    if (name.startsWith("__MACOSX/")) return false;
    return !name.split("/").some((part) => part.startsWith("."));
  });
  if (names.length > ZIP_MAX_ENTRIES) {
    throw new Error(
      `ZIP contains ${names.length} files; maximum is ${ZIP_MAX_ENTRIES}`,
    );
  }
  const parts: string[] = [];
  let total = 0;
  for (const name of names) {
    const entry = zip.files[name];
    // JSZip keeps the declared uncompressed size on its internal data.
    const declared =
      (entry as unknown as { _data?: { uncompressedSize?: number } })._data
        ?.uncompressedSize ?? 0;
    if (declared > ZIP_MAX_ENTRY_BYTES) continue;
    const data = new Uint8Array(await entry.async("uint8array"));
    if (data.byteLength > ZIP_MAX_ENTRY_BYTES) continue;
    total += data.byteLength;
    if (total > ZIP_MAX_TOTAL_BYTES) {
      throw new Error("ZIP expands to more than 100 MB");
    }
    try {
      const extracted = await extractDocumentText(name, "", data, depth + 1);
      const text = extracted.text.trim();
      if (text) parts.push(`--- ${name} ---\n${text}`);
    } catch {
      // Skip unsupported entries (images, binaries, malformed nested files).
    }
  }
  return {
    text: parts.join("\n\n"),
    mimeType: "application/zip",
    kind: "text",
  };
}

export async function extractDocumentText(
  key: string,
  contentType: string,
  bytes: Uint8Array,
  depth = 0,
): Promise<ExtractedDocument> {
  const ext = fileExtension(key);
  const mime = (contentType || "").toLowerCase().split(";")[0].trim();

  if (
    ZIP_EXTENSIONS.has(ext) || mime === "application/zip" ||
    mime === "application/x-zip-compressed"
  ) {
    try {
      return await extractZipText(bytes, depth);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed to extract ZIP text: ${reason}`);
    }
  }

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
