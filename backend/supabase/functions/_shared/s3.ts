import { AwsClient } from "npm:aws4fetch@1.0.20";
import { errorMessage, HttpError } from "./http.ts";

export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface S3ObjectInfo {
  key: string;
  etag: string;
  size: number;
}

export interface S3Head {
  etag: string;
  contentType: string;
  size: number;
}

export interface S3ObjectData {
  bytes: Uint8Array;
  contentType: string;
  etag: string;
}

function requiredEnv(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new HttpError(500, `Server misconfigured: ${name} is not set`);
  return value;
}

export function getS3ConfigFromEnv(): S3Config {
  return {
    endpoint: requiredEnv("CONTABO_S3_ENDPOINT").replace(/\/+$/, ""),
    region: Deno.env.get("CONTABO_S3_REGION")?.trim() || "default",
    bucket: requiredEnv("CONTABO_S3_BUCKET"),
    accessKeyId: requiredEnv("CONTABO_S3_ACCESS_KEY_ID"),
    secretAccessKey: requiredEnv("CONTABO_S3_SECRET_ACCESS_KEY"),
  };
}

export function normalizeEtag(value: string | null | undefined): string {
  if (!value) return "";
  return value.trim().replace(/^W\//i, "").replace(/^"|"$/g, "").trim();
}

function encodeKey(key: string): string {
  return key
    .replace(/^\/+/, "")
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
}

function decodeXml(value: string): string {
  return value.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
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

function extractTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`));
  return match ? decodeXml(match[1]) : null;
}

export class S3Store {
  readonly bucket: string;
  private readonly client: AwsClient;
  private readonly baseUrl: string;

  constructor(config: S3Config) {
    this.bucket = config.bucket;
    this.client = new AwsClient({
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      service: "s3",
      region: config.region || "default",
      retries: 2,
    });
    // Contabo Object Storage uses path-style bucket addressing.
    this.baseUrl = `${config.endpoint}/${encodeURIComponent(config.bucket)}`;
  }

  async listObjects(prefix: string): Promise<S3ObjectInfo[]> {
    const objects: S3ObjectInfo[] = [];
    let continuationToken: string | undefined;
    let page = 0;

    do {
      if (++page > 100) {
        throw new HttpError(502, "Contabo S3 listing exceeded 100 pages; narrow the prefix");
      }

      let url = `${this.baseUrl}?list-type=2&prefix=${encodeURIComponent(prefix)}`;
      if (continuationToken) {
        url += `&continuation-token=${encodeURIComponent(continuationToken)}`;
      }

      const res = await this.client.fetch(url, { method: "GET" });
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new HttpError(
          502,
          `Contabo S3 list failed (HTTP ${res.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
        );
      }

      const xml = await res.text();
      for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const block = match[1];
        const key = extractTag(block, "Key");
        if (!key) continue;
        objects.push({
          key,
          etag: extractTag(block, "ETag") ?? "",
          size: Number(extractTag(block, "Size") ?? 0) || 0,
        });
      }

      const isTruncated = (extractTag(xml, "IsTruncated") ?? "false").toLowerCase() === "true";
      const nextToken = extractTag(xml, "NextContinuationToken") ?? undefined;
      continuationToken = isTruncated && nextToken ? nextToken : undefined;
    } while (continuationToken);

    return objects;
  }

  async headObject(key: string): Promise<S3Head | null> {
    const res = await this.client.fetch(`${this.baseUrl}/${encodeKey(key)}`, {
      method: "HEAD",
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new HttpError(502, `Contabo S3 HEAD failed for "${key}" (HTTP ${res.status})`);
    }
    return {
      etag: res.headers.get("etag") ?? "",
      contentType: res.headers.get("content-type") ?? "",
      size: Number(res.headers.get("content-length") ?? 0) || 0,
    };
  }

  async getObject(key: string): Promise<S3ObjectData> {
    const res = await this.client.fetch(`${this.baseUrl}/${encodeKey(key)}`, {
      method: "GET",
    });
    if (res.status === 404) {
      throw new HttpError(404, `Object not found in Contabo bucket "${this.bucket}": ${key}`);
    }
    if (!res.ok) {
      throw new HttpError(502, `Contabo S3 GET failed for "${key}" (HTTP ${res.status})`);
    }
    return {
      bytes: new Uint8Array(await res.arrayBuffer()),
      contentType: res.headers.get("content-type") ?? "",
      etag: res.headers.get("etag") ?? "",
    };
  }

  async putObject(
    key: string,
    bytes: Uint8Array,
    contentType?: string,
  ): Promise<{ etag: string }> {
    const headers: Record<string, string> = {};
    if (contentType) headers["content-type"] = contentType;
    const body = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(body).set(bytes);
    const res = await this.client.fetch(`${this.baseUrl}/${encodeKey(key)}`, {
      method: "PUT",
      body,
      headers,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new HttpError(
        502,
        `Object storage PUT failed for "${key}" (HTTP ${res.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`,
      );
    }
    return { etag: res.headers.get("etag") ?? "" };
  }

  async presignGetUrl(key: string, expiresInSeconds = 300): Promise<string> {
    const expires = Math.max(1, Math.min(Math.floor(expiresInSeconds), 604800));
    const url = new URL(`${this.baseUrl}/${encodeKey(key)}`);
    url.searchParams.set("X-Amz-Expires", String(expires));
    const signed = await this.client.sign(url.toString(), {
      method: "GET",
      aws: { signQuery: true },
    });
    return signed.url;
  }

  async deleteObject(key: string): Promise<void> {
    const res = await this.client.fetch(`${this.baseUrl}/${encodeKey(key)}`, {
      method: "DELETE",
    });
    if (!res.ok && res.status !== 404) {
      throw new HttpError(502, `Contabo S3 DELETE failed for "${key}" (HTTP ${res.status})`);
    }
  }
}

export interface RawFileUsage {
  provider: "contabo_s3";
  configured: boolean;
  bucket: string | null;
  prefix: string | null;
  objects: number;
  bytes: number;
  error: string | null;
}

/** Live byte/object total for raw files in Contabo (used by usage dashboard). */
export async function getContaboFileUsage(): Promise<RawFileUsage> {
  const rawPrefix = Deno.env.get("CONTABO_S3_PREFIX")?.trim() ?? "";
  const prefix = rawPrefix
    ? (rawPrefix.endsWith("/") ? rawPrefix : `${rawPrefix}/`)
    : "";
  let store: S3Store;
  try {
    store = new S3Store(getS3ConfigFromEnv());
  } catch (err) {
    return {
      provider: "contabo_s3",
      configured: false,
      bucket: null,
      prefix: prefix || null,
      objects: 0,
      bytes: 0,
      error: errorMessage(err),
    };
  }
  try {
    const listed = await store.listObjects(prefix);
    const files = listed.filter((object) => !object.key.endsWith("/"));
    return {
      provider: "contabo_s3",
      configured: true,
      bucket: store.bucket,
      prefix: prefix || null,
      objects: files.length,
      bytes: files.reduce((sum, object) => sum + object.size, 0),
      error: null,
    };
  } catch (err) {
    return {
      provider: "contabo_s3",
      configured: true,
      bucket: store.bucket,
      prefix: prefix || null,
      objects: 0,
      bytes: 0,
      error: errorMessage(err),
    };
  }
}

export function getArchiveS3ConfigFromEnv(): S3Config | null {
  const endpoint = Deno.env.get("ARCHIVE_S3_ENDPOINT")?.trim();
  const bucket = Deno.env.get("ARCHIVE_S3_BUCKET")?.trim();
  const accessKeyId = Deno.env.get("ARCHIVE_S3_ACCESS_KEY_ID")?.trim();
  const secretAccessKey = Deno.env.get("ARCHIVE_S3_SECRET_ACCESS_KEY")?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return {
    endpoint: endpoint.replace(/\/+$/, ""),
    region: Deno.env.get("ARCHIVE_S3_REGION")?.trim() || "auto",
    bucket,
    accessKeyId,
    secretAccessKey,
  };
}
