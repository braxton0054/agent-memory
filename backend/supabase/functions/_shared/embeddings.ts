import { HttpError } from "./http.ts";

const BATCH_SIZE = 16;

interface CloudflareResponse {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  messages?: string[];
  result?: {
    shape?: number[];
    data?: number[][];
  };
}

function formatCloudflareError(json: CloudflareResponse | null, status: number): string {
  if (json?.errors?.length) {
    const details = json.errors
      .map((e) => e?.message ?? (e?.code !== undefined ? `code ${e.code}` : ""))
      .filter(Boolean)
      .join("; ");
    if (details) return `Cloudflare Workers AI error: ${details}`;
  }
  if (json?.success === false) return `Cloudflare Workers AI error (HTTP ${status})`;
  return `Cloudflare Workers AI request failed (HTTP ${status})`;
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const accountId = Deno.env.get("CLOUDFLARE_ACCOUNT_ID");
  const apiToken = Deno.env.get("CLOUDFLARE_API_TOKEN");
  if (!accountId || !apiToken) {
    throw new HttpError(
      500,
      "Server misconfigured: CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN is not set",
    );
  }

  const model = Deno.env.get("EMBEDDING_MODEL")?.trim() || "@cf/baai/bge-m3";
  const expectedDimensions = Number(
    Deno.env.get("EMBEDDING_DIMENSIONS")?.trim() || "1024",
  );
  if (!Number.isInteger(expectedDimensions) || expectedDimensions <= 0) {
    throw new HttpError(
      500,
      "Server misconfigured: EMBEDDING_DIMENSIONS must be a positive integer",
    );
  }

  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;
  const all: number[][] = [];

  for (let start = 0; start < texts.length; start += BATCH_SIZE) {
    const batch = texts.slice(start, start + BATCH_SIZE);
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: batch }),
    });

    let json: CloudflareResponse | null = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }

    if (!res.ok || json?.success === false) {
      throw new HttpError(502, formatCloudflareError(json, res.status));
    }

    const data = json?.result?.data;
    if (!Array.isArray(data) || data.length !== batch.length) {
      throw new HttpError(
        502,
        "Cloudflare Workers AI returned an unexpected embedding response",
      );
    }

    for (const vector of data) {
      if (
        !Array.isArray(vector) ||
        vector.length !== expectedDimensions ||
        !vector.every((v) => typeof v === "number" && Number.isFinite(v))
      ) {
        throw new HttpError(
          502,
          `Embedding dimension mismatch: expected ${expectedDimensions} values per chunk from ${model}. ` +
            "Make sure EMBEDDING_DIMENSIONS matches the model and the database vector column.",
        );
      }
      all.push(vector);
    }
  }

  return all;
}
