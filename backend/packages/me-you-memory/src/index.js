import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Plugin } from "@opencode/plugin";

const DEFAULT_API_URL =
  "https://kmslwsdgndwdeknwjnuo.supabase.co/functions/v1/api";
const DEFAULT_API_KEY_FILE = "~/.config/opencode/.memory-api-key";
const DEFAULT_SERVER_NAME = "memory";
const require = createRequire(import.meta.url);
const moduleDir = path.dirname(fileURLToPath(import.meta.url));

function expandHome(value) {
  const input = String(value);
  if (input === "~") return os.homedir();
  if (input.startsWith("~/")) return path.join(os.homedir(), input.slice(2));
  return input;
}

function readFileIfPresent(file) {
  try {
    return readFileSync(expandHome(file), "utf8").trim();
  } catch {
    return "";
  }
}

function resolveSecret(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  const match =
    /^\{file:(.+)\}$/.exec(trimmed) || /^file:(.+)$/.exec(trimmed);
  if (match) return readFileIfPresent(match[1].trim());
  return trimmed;
}

function resolveApiKey(options) {
  const direct = resolveSecret(options.apiKey);
  if (direct) return direct;
  if (typeof options.apiKeyFile === "string" && options.apiKeyFile.trim()) {
    const fromFile = readFileIfPresent(options.apiKeyFile);
    if (fromFile) return fromFile;
  }
  const fromEnv = resolveSecret(process.env.MEMORY_API_KEY || "");
  if (fromEnv) return fromEnv;
  return readFileIfPresent(DEFAULT_API_KEY_FILE);
}

function resolveMcpBin(options) {
  const explicit = options.mcpBin || process.env.MEMORY_MCP_BIN;
  if (typeof explicit === "string" && explicit.trim()) {
    const resolved = expandHome(explicit.trim());
    if (existsSync(resolved)) return resolved;
  }
  // Sibling package first: works for the published plugin (dependency in the
  // same node_modules) and for a local checkout (avoids a stale global copy).
  const local = path.resolve(moduleDir, "../../memory-layer-mcp/bin/memory-layer-mcp.js");
  if (existsSync(local)) return local;
  try {
    const packageJson = require.resolve("memory-layer-mcp/package.json");
    const candidate = path.join(path.dirname(packageJson), "bin", "memory-layer-mcp.js");
    if (existsSync(candidate)) return candidate;
  } catch {
    // Dependency not installed (for example a linked local checkout).
  }
  return null;
}

function normalizeUrl(value) {
  const raw = String(value || DEFAULT_API_URL).trim() || DEFAULT_API_URL;
  return raw.replace(/\/+$/, "");
}

/**
 * Registers a local MCP server named `memory` (by default) that runs
 * memory-layer-mcp with the configured API URL and agent key.
 */
export default Plugin.define({
  id: "me-you-memory",
  async setup(ctx) {
    const options = ctx.options && typeof ctx.options === "object" ? ctx.options : {};
    const serverName =
      typeof options.serverName === "string" && options.serverName.trim()
        ? options.serverName.trim()
        : DEFAULT_SERVER_NAME;
    const apiUrl = normalizeUrl(options.apiUrl || process.env.MEMORY_API_URL || DEFAULT_API_URL);
    const apiKey = resolveApiKey(options);
    const bin = resolveMcpBin(options);
    const nodePath =
      typeof options.nodePath === "string" && options.nodePath.trim()
        ? options.nodePath.trim()
        : (process.env.MEMORY_MCP_NODE || "node");
    const command = bin ? [nodePath, bin] : ["npx", "-y", "memory-layer-mcp"];

    if (!apiKey) {
      console.error(
        `[me-you-memory] No agent API key found. Set options.apiKey, options.apiKeyFile, ` +
          `MEMORY_API_KEY, or create ${DEFAULT_API_KEY_FILE}. Tool calls will fail with 503.`,
      );
    }

    const environment = {
      MEMORY_API_URL: apiUrl,
      MEMORY_API_KEY: apiKey,
    };
    if (options.timeout !== undefined && options.timeout !== null) {
      environment.MEMORY_API_TIMEOUT = String(options.timeout);
    }

    const config = {
      type: "local",
      command,
      protocol: ["legacy", "auto", "2026-07-28"].includes(options.protocol)
        ? options.protocol
        : "legacy",
      environment,
    };
    const cwd = options.cwd || ctx.location?.directory;
    if (typeof cwd === "string" && cwd.trim()) config.cwd = expandHome(cwd.trim());
    if (options.disabled === true) config.disabled = true;

    const registration = await ctx.mcp.transform((editor) => {
      editor.set(serverName, config);
    });

    return async () => {
      await registration.dispose();
    };
  },
});
