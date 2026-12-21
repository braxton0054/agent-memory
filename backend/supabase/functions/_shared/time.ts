// East African Time (EAT) presentation helpers.
//
// Postgres stores `timestamptz` as timezone-aware instants (UTC internally),
// which is the correct storage model. API responses expose every timestamp in
// East African Time (Africa/Nairobi, UTC+03:00, no DST) as an ISO-8601 string
// with a `+03:00` offset, plus a human-readable `*_eat` companion field.

export const EAST_AFRICA_TIME_ZONE = "Africa/Nairobi";
export const EAST_AFRICA_UTC_OFFSET = "+03:00";
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?$/;

function pad(value: number, length = 2): string {
  return String(value).padStart(length, "0");
}

function isTimestampKey(key: string): boolean {
  return key === "at" || key === "time" || key.endsWith("_at") ||
    key === "since" || key === "cutoff" || key === "from" || key === "to" ||
    key === "date_from" || key === "date_to" ||
    key === "last_confirmed" || key === "stale_after";
}

export function isIsoTimestamp(value: string): boolean {
  return ISO_TIMESTAMP_RE.test(value.trim()) &&
    Number.isFinite(Date.parse(value.includes("T") && /(Z|[+-]\d{2}:?\d{2})$/i.test(value)
      ? value
      : `${value}Z`));
}

function parseInstant(value: string): number | null {
  const text = value.trim();
  if (!isIsoTimestamp(text)) return null;
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(text);
  const ms = Date.parse(hasZone ? text : `${text}Z`);
  return Number.isFinite(ms) ? ms : null;
}

export function toEastAfricaIso(value: string): string {
  const ms = parseInstant(value);
  if (ms === null) return value;
  const shifted = new Date(ms + EAT_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${
    pad(shifted.getUTCDate())
  }T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${
    pad(shifted.getUTCSeconds())
  }.${pad(shifted.getUTCMilliseconds(), 3)}+03:00`;
}

export function toEastAfricaDateTime(value: string): string {
  const ms = parseInstant(value);
  if (ms === null) return value;
  const shifted = new Date(ms + EAT_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${
    pad(shifted.getUTCDate())
  } ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${
    pad(shifted.getUTCSeconds())
  } EAT`;
}

function transformValue(value: unknown, allowTimestampKeys: boolean): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => transformValue(item, allowTimestampKeys));
  }
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(source)) {
      // User-supplied metadata is preserved verbatim, including any values
      // that happen to look like timestamps.
      const allow = allowTimestampKeys && key !== "metadata";
      if (
        allow && isTimestampKey(key) && typeof raw === "string" &&
        isIsoTimestamp(raw)
      ) {
        const eatIso = toEastAfricaIso(raw);
        out[key] = eatIso;
        const displayKey = `${key}_eat`;
        if (!(displayKey in source)) {
          out[displayKey] = toEastAfricaDateTime(raw);
        }
        continue;
      }
      out[key] = transformValue(raw, allow);
    }
    return out;
  }
  return value;
}

/**
 * Convert all timestamp fields in an API payload to East African Time
 * (ISO-8601 `+03:00`) and add `<field>_eat` display strings
 * (`YYYY-MM-DD HH:mm:ss EAT`).
 */
export function toEastAfricaResponse<T>(data: T): T {
  const transformed = transformValue(data, true) as T;
  if (
    transformed && typeof transformed === "object" &&
    !Array.isArray(transformed) &&
    !("timezone" in (transformed as Record<string, unknown>))
  ) {
    return {
      ...(transformed as Record<string, unknown>),
      timezone: EAST_AFRICA_TIME_ZONE,
      timezone_offset: EAST_AFRICA_UTC_OFFSET,
    } as T;
  }
  return transformed;
}
