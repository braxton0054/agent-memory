import { HttpError } from "../http.ts";
import { getArchiveS3ConfigFromEnv, S3Store, type S3ObjectInfo } from "../s3.ts";
import type { ArchiveService, ArchivedMemoryPayload } from "./types.ts";

async function gzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const stream = new Blob([buffer]).stream().pipeThrough(
    new CompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const stream = new Blob([buffer]).stream().pipeThrough(
    new DecompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function archivePrefix(): string {
  const prefix = Deno.env.get("ARCHIVE_S3_PREFIX")?.trim() ?? "archive/";
  if (!prefix) return "";
  return prefix.endsWith("/") ? prefix : `${prefix}/`;
}

export function archivePrefixForOwner(ownerId: string): string {
  const safeOwner = ownerId.replace(/[^A-Za-z0-9._-]/g, "_") || "owner";
  return `${archivePrefix()}${safeOwner}/`;
}

export function archivePathFor(ownerId: string, memoryId: string): string {
  return `${archivePrefixForOwner(ownerId)}${memoryId}.json.gz`;
}

export class ArchiveS3 implements ArchiveService {
  readonly name = "archive" as const;
  private readonly store: S3Store;

  constructor(store: S3Store) {
    this.store = store;
  }

  async put(
    archivePath: string,
    payload: ArchivedMemoryPayload,
  ): Promise<{ bytes: number }> {
    const json = new TextEncoder().encode(JSON.stringify(payload));
    const compressed = await gzipBytes(json);
    await this.store.putObject(archivePath, compressed, "application/gzip");
    return { bytes: compressed.byteLength };
  }

  async get(archivePath: string): Promise<ArchivedMemoryPayload> {
    let object;
    try {
      object = await this.store.getObject(archivePath);
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) {
        throw new HttpError(
          404,
          `Archived memory object is missing from storage: ${archivePath}`,
        );
      }
      throw err;
    }
    let payload: ArchivedMemoryPayload;
    try {
      const raw = await gunzipBytes(object.bytes);
      payload = JSON.parse(new TextDecoder().decode(raw)) as ArchivedMemoryPayload;
    } catch (err) {
      throw new HttpError(
        502,
        `Failed to read archived memory ${archivePath}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    if (
      !payload || payload.version !== 1 || !payload.memory || !Array.isArray(payload.chunks)
    ) {
      throw new HttpError(502, `Archived memory ${archivePath} has an unexpected format`);
    }
    return payload;
  }

  async delete(archivePath: string): Promise<void> {
    await this.store.deleteObject(archivePath);
  }

  async list(prefix?: string): Promise<S3ObjectInfo[]> {
    return await this.store.listObjects(prefix ?? archivePrefix());
  }

  async usage(prefix?: string): Promise<{ objects: number; bytes: number }> {
    const objects = await this.list(prefix);
    let bytes = 0;
    for (const object of objects) bytes += object.size;
    return { objects: objects.length, bytes };
  }
}

let archiveInstance: ArchiveS3 | null = null;

export function isArchiveConfigured(): boolean {
  return getArchiveS3ConfigFromEnv() !== null;
}

export function getArchiveService(): ArchiveS3 | null {
  const config = getArchiveS3ConfigFromEnv();
  if (!config) return null;
  if (!archiveInstance) archiveInstance = new ArchiveS3(new S3Store(config));
  return archiveInstance;
}

export function requireArchiveService(): ArchiveS3 {
  const service = getArchiveService();
  if (!service) {
    throw new HttpError(
      500,
      "Server misconfigured: ARCHIVE_S3_ENDPOINT, ARCHIVE_S3_BUCKET, ARCHIVE_S3_ACCESS_KEY_ID and ARCHIVE_S3_SECRET_ACCESS_KEY must be set",
    );
  }
  return service;
}
