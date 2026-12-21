import { DEFAULT_API_URL, DEFAULT_TIMEOUT_SECONDS } from "./constants.js";

/** Error surfaced to MCP clients as `{error, status, details?}` with isError=true. */
export class ToolError extends Error {
  constructor(message, status = null, details = null) {
    super(message);
    this.name = "ToolError";
    this.status = status;
    this.details = details;
  }
}

/** Drop nullish/blank values so requests stay minimal and valid. */
export function compact(payload) {
  const out = {};
  for (const [key, value] of Object.entries(payload)) {
    if (value === null || value === undefined) continue;
    if (typeof value === "string" && value === "") continue;
    if (Array.isArray(value) && value.length === 0) continue;
    out[key] = value;
  }
  return out;
}

export function pick(args, ...names) {
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(args, name) && args[name] !== null && args[name] !== undefined) {
      return args[name];
    }
  }
  return null;
}

function buildQuery(params) {
  const search = new URLSearchParams();
  for (const [key, raw] of Object.entries(params || {})) {
    if (raw === null || raw === undefined) continue;
    let value = raw;
    if (typeof value === "boolean") value = value ? "true" : "false";
    if (Array.isArray(value)) value = value.map((item) => String(item)).join(",");
    search.append(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
}

function timeoutSignal(seconds) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), seconds * 1000);
  if (typeof timer.unref === "function") timer.unref();
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

/**
 * Create an API client bound to an API URL, agent key and timeout.
 * Configuration is read once by the CLI entrypoint but injectable for tests.
 */
export function createClient({
  apiUrl = process.env.MEMORY_API_URL || DEFAULT_API_URL,
  apiKey = process.env.MEMORY_API_KEY || "",
  timeout = Number(process.env.MEMORY_API_TIMEOUT || DEFAULT_TIMEOUT_SECONDS) || DEFAULT_TIMEOUT_SECONDS,
} = {}) {
  const base = String(apiUrl).replace(/\/+$/, "");
  const key = String(apiKey || "").trim();

  async function apiCall(method, path, options = {}) {
    if (!key) {
      throw new ToolError("MEMORY_API_KEY is not set for the memory MCP server", 503);
    }
    const { jsonBody = null, body: rawBody = null, contentType = null, query = null, timeoutSeconds = null } = options;
    const url = base + path + (query ? buildQuery(query) : "");
    const headers = { "x-api-key": key, Accept: "application/json" };
    let body = rawBody;
    if (jsonBody !== null) {
      body = JSON.stringify(jsonBody);
      headers["Content-Type"] = "application/json";
    } else if (contentType) {
      headers["Content-Type"] = contentType;
    }

    const seconds = timeoutSeconds ?? timeout;
    const { signal, clear } = timeoutSignal(seconds);
    let response;
    try {
      response = await fetch(url, { method, headers, body, signal });
    } catch (err) {
      if (signal.aborted) {
        throw new ToolError(`Memory API request timed out after ${seconds}s`, 0);
      }
      const reason = err?.cause?.message || err?.message || String(err);
      throw new ToolError(`Memory API unreachable: ${reason}`, 0);
    }

    let raw;
    try {
      raw = await response.text();
    } catch (err) {
      if (signal.aborted) {
        throw new ToolError(`Memory API request timed out after ${seconds}s`, 0);
      }
      throw new ToolError(`Memory API unreachable: ${err?.message || String(err)}`, 0);
    } finally {
      clear();
    }

    let payload = null;
    if (raw) {
      try {
        payload = JSON.parse(raw);
      } catch {
        payload = null;
      }
    }

    if (!response.ok) {
      let message;
      if (payload && typeof payload === "object" && typeof payload.error === "string") {
        message = payload.error;
      } else if (payload && typeof payload === "object" && typeof payload.message === "string") {
        message = payload.message;
      } else {
        message = raw.trim().slice(0, 500) || `HTTP ${response.status}`;
      }
      const details = payload && typeof payload === "object" ? payload : null;
      throw new ToolError(message, response.status, details);
    }

    if (!raw) return {};
    return payload ?? { raw };
  }

  return { apiCall, apiUrl: base, timeout, hasKey: Boolean(key) };
}
