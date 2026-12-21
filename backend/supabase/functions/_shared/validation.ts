import { HttpError } from "./http.ts";
import type {
  MemorySource,
  MemoryType,
  Visibility,
} from "./tiers/types.ts";

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MAX_NOTE_CHARS = 500_000;
export const MAX_QUERY_CHARS = 8_000;

export const MEMORY_TYPES: MemoryType[] = ["fact", "document", "file"];
export const MEMORY_SOURCES: MemorySource[] = ["chat", "upload", "tool", "import"];
export const VISIBILITIES: Visibility[] = ["shared", "private", "restricted"];

export function optionalString(
  value: unknown,
  name: string,
  maxLength: number,
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new HttpError(400, `\`${name}\` must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new HttpError(400, `\`${name}\` must be at most ${maxLength} characters`);
  }
  return trimmed;
}

export function requiredString(
  value: unknown,
  name: string,
  maxLength: number,
): string {
  if (typeof value !== "string") {
    throw new HttpError(400, `\`${name}\` is required and must be a string`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new HttpError(400, `\`${name}\` must not be empty`);
  }
  if (trimmed.length > maxLength) {
    throw new HttpError(400, `\`${name}\` must be at most ${maxLength} characters`);
  }
  return trimmed;
}

export function parseTags(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new HttpError(400, "`tags` must be an array of strings");
  }
  const tags = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") {
      throw new HttpError(400, "`tags` must be an array of strings");
    }
    const tag = item.trim();
    if (!tag) continue;
    if (tag.length > 100) {
      throw new HttpError(400, "Each tag must be at most 100 characters");
    }
    tags.add(tag);
    if (tags.size > 50) {
      throw new HttpError(400, "`tags` supports at most 50 values");
    }
  }
  return [...tags];
}

export function parseMetadata(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "`metadata` must be a JSON object");
  }
  const serialized = JSON.stringify(value);
  if (serialized.length > 20_000) {
    throw new HttpError(400, "`metadata` must be at most 20000 characters when serialized");
  }
  return value as Record<string, unknown>;
}

export function parseUuid(value: unknown, name: string): string {
  if (typeof value !== "string" || !UUID_RE.test(value.trim())) {
    throw new HttpError(400, `\`${name}\` must be a valid UUID`);
  }
  return value.trim();
}

export function parseUuidArray(value: unknown, name: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new HttpError(400, `\`${name}\` must be an array of UUIDs`);
  }
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !UUID_RE.test(item.trim())) {
      throw new HttpError(400, `\`${name}\` must contain only valid UUIDs`);
    }
    result.push(item.trim());
  }
  return [...new Set(result)];
}

export function parseVisibility(value: unknown): Visibility {
  if (value === undefined || value === null || value === "") return "shared";
  if (typeof value !== "string" || !VISIBILITIES.includes(value as Visibility)) {
    throw new HttpError(400, "`visibility` must be one of: shared, private, restricted");
  }
  return value as Visibility;
}

export function parseType(value: unknown): MemoryType {
  if (typeof value !== "string" || !MEMORY_TYPES.includes(value as MemoryType)) {
    throw new HttpError(400, "`type` must be one of: fact, document, file");
  }
  return value as MemoryType;
}

export function parseTypes(value: unknown, single?: unknown): MemoryType[] {
  const raw = value ?? (single !== undefined && single !== null ? [single] : []);
  if (!Array.isArray(raw)) {
    throw new HttpError(400, "`types` must be an array of memory types");
  }
  const types: MemoryType[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !MEMORY_TYPES.includes(item as MemoryType)) {
      throw new HttpError(400, "`types` may contain only: fact, document, file");
    }
    if (!types.includes(item as MemoryType)) types.push(item as MemoryType);
  }
  return types;
}

export function parseSource(
  value: unknown,
  fallback: MemorySource,
): MemorySource {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string" || !MEMORY_SOURCES.includes(value as MemorySource)) {
    throw new HttpError(400, "`source` must be one of: chat, upload, tool, import");
  }
  return value as MemorySource;
}

export function parseInteger(
  value: unknown,
  name: string,
  opts: { default: number; min: number; max: number },
): number {
  if (value === undefined || value === null || value === "") return opts.default;

  let parsed: number;
  if (typeof value === "number") {
    parsed = value;
  } else if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    parsed = Number(value.trim());
  } else {
    throw new HttpError(400, `\`${name}\` must be an integer`);
  }

  if (!Number.isInteger(parsed) || parsed < opts.min || parsed > opts.max) {
    throw new HttpError(
      400,
      `\`${name}\` must be an integer between ${opts.min} and ${opts.max}`,
    );
  }
  return parsed;
}

export const DEFAULT_SEARCH_MIN_SCORE = 0.35;

export function parseThreshold(
  value: unknown,
  fallback = DEFAULT_SEARCH_MIN_SCORE,
): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new HttpError(400, "`threshold` must be a number between 0 and 1");
  }
  if (value < 0 || value > 1) {
    throw new HttpError(400, "`threshold` must be between 0 and 1");
  }
  return value;
}

export function parseDate(value: unknown, name: string): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" && typeof value !== "number") {
    throw new HttpError(400, `\`${name}\` must be an ISO timestamp`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new HttpError(400, `\`${name}\` must be a valid ISO timestamp`);
  }
  return date.toISOString();
}

export function parseBoolean(value: unknown, fallback = false): boolean {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["1", "true", "yes", "on"].includes(normalized)) return true;
    if (["0", "false", "no", "off"].includes(normalized)) return false;
  }
  throw new HttpError(400, "Expected a boolean value");
}

export function parseAllowedAgentIds(
  body: Record<string, unknown>,
): string[] {
  const raw = body.allowed_agent_ids ?? body.allowedAgentIds ?? [];
  return parseUuidArray(raw, "allowed_agent_ids");
}
