export interface TextChunk {
  content: string;
  tokenCount: number;
}

export interface ChunkOptions {
  /** Approximate characters per chunk (4 chars ~ 1 token). Default 3200 (~800 tokens). */
  maxChars?: number;
  /** Characters repeated from the end of the previous chunk. Default 400 (~100 tokens). */
  overlapChars?: number;
}

const SENTENCE_SPLIT = /(?<=[.!?。！？])\s+/;

function hardSplit(text: string, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) {
    const piece = text.slice(i, i + size).trim();
    if (piece) out.push(piece);
  }
  return out;
}

function splitLongPiece(piece: string, maxChars: number): string[] {
  if (piece.length <= maxChars) return [piece];

  const out: string[] = [];
  const sentences = piece.split(SENTENCE_SPLIT);
  let buffer = "";

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;

    if (sentence.length > maxChars) {
      if (buffer) {
        out.push(buffer);
        buffer = "";
      }
      out.push(...hardSplit(sentence, maxChars));
    } else if (buffer && buffer.length + 1 + sentence.length > maxChars) {
      out.push(buffer);
      buffer = sentence;
    } else {
      buffer = buffer ? `${buffer} ${sentence}` : sentence;
    }
  }

  if (buffer) out.push(buffer);
  return out;
}

function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function chunkText(raw: string, options: ChunkOptions = {}): TextChunk[] {
  const maxChars = Math.max(200, options.maxChars ?? 3200);
  const overlapChars = Math.max(
    0,
    Math.min(options.overlapChars ?? 400, Math.floor(maxChars / 2)),
  );

  const text = normalizeText(raw);
  if (!text) return [];

  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const units: string[] = [];
  for (const paragraph of paragraphs) {
    units.push(...splitLongPiece(paragraph, maxChars));
  }

  const chunkContents: string[] = [];
  let current = "";

  for (const unit of units) {
    if (!current) {
      current = unit;
      continue;
    }

    if (current.length + 2 + unit.length <= maxChars) {
      current = `${current}\n\n${unit}`;
      continue;
    }

    chunkContents.push(current);

    // Carry a tail of the previous chunk so context is not cut abruptly.
    let overlap = overlapChars > 0 ? current.slice(-overlapChars).trim() : "";
    const room = maxChars - unit.length - 2;
    if (overlap && room <= 0) overlap = "";
    if (overlap && overlap.length > room) overlap = overlap.slice(-room).trim();

    current = overlap ? `${overlap}\n\n${unit}` : unit;
  }

  if (current) chunkContents.push(current);

  return chunkContents
    .map((content) => content.trim())
    .filter(Boolean)
    .map((content) => ({
      content,
      tokenCount: estimateTokens(content),
    }));
}
