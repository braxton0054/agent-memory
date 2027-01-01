export const SERVER_NAME = "memory";
export const SERVER_VERSION = "1.0.5";

export const DEFAULT_API_URL =
  "https://kmslwsdgndwdeknwjnuo.supabase.co/functions/v1/api";

export const DEFAULT_TIMEOUT_SECONDS = 180;

export const SUPPORTED_PROTOCOLS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
];

export const INSTRUCTIONS =
  "Universal AI Memory Layer (shared across the owner's AI agents). " +
  "Call memory_search before asking a human or making assumptions. " +
  "Call memory_add when you learn something reusable. " +
  "At session start call memory_heartbeat to see updates from other agents and " +
  "acknowledge them with memory_heartbeat_ack. " +
  "Check the always-open shared Agent Room with memory_agent_room (read) and " +
  "post plans and experiences any time; answer hourly check-in prompts when useful. "
  "For app actions (Gmail, Google Calendar/Docs/Drive/Sheets, GitHub, Notion, ...): " +
  "memory_composio_status -> memory_composio_search -> memory_composio_execute. " +
  "Only execute tools for apps with an active connection; if missing, start " +
  "memory_composio_connect and show the redirect_url to the user. " +
  "For current information from the web, use memory_web_search. " +
  "For direct browser control (Playwright/Puppeteer over CDP), use " +
  "memory_browser_create, memory_browser_list and memory_browser_close.";
