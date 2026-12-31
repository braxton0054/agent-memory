import assert from "node:assert/strict";
import {
  buildWebSearchHistoryPayload,
  WEB_SEARCH_HISTORY_KIND,
  WEB_SEARCH_HISTORY_TAG,
} from "../web-history.ts";
import type { TinyFishSearchResult } from "../tinyfish.ts";

function sampleResult(
  overrides: Partial<TinyFishSearchResult> = {},
): TinyFishSearchResult {
  return {
    provider: "tinyfish",
    query: "supabase edge functions",
    domain_type: "web",
    page: 0,
    count: 2,
    total_results: 12,
    results: [
      {
        position: 1,
        title: "Edge Functions | Supabase Docs",
        url: "https://supabase.com/docs/guides/functions",
        site_name: "supabase.com",
        snippet: "Deploy serverless functions at the edge.",
        date: "2026-12-20",
      },
      {
        position: 2,
        title: "Deno Deploy",
        url: "https://deno.com/deploy",
        snippet: "Global edge runtime.",
      },
    ],
    latency_ms: 345,
    request_id: "req-123",
    searched_at: "2026-12-31T10:15:00.000Z",
    rate_limit: { limit: 100, remaining: 98, reset: 1790000000 },
    ...overrides,
  };
}

Deno.test("web search history payload is a tagged, dated memory snapshot", async () => {
  const payload = await buildWebSearchHistoryPayload(sampleResult(), {
    query: "supabase edge functions",
    include_domains: ["supabase.com"],
    limit: 10,
  });
  assert.equal(payload.type, "document");
  assert.equal(payload.visibility, "shared");
  assert.equal(payload.source, "tool");
  assert.equal(payload.title, "Web search: supabase edge functions");
  assert.match(payload.tags.join(","), new RegExp(WEB_SEARCH_HISTORY_TAG));
  assert.ok(payload.tags.includes("web"));
  assert.equal(payload.metadata.kind, WEB_SEARCH_HISTORY_KIND);
  assert.equal(payload.metadata.query, "supabase edge functions");
  assert.equal(payload.metadata.domain_type, "web");
  assert.equal(payload.metadata.count, 2);
  assert.equal(payload.metadata.total_results, 12);
  assert.deepEqual(payload.metadata.filters, {
    include_domains: ["supabase.com"],
    limit: 10,
  });
  assert.match(payload.content, /Edge Functions \| Supabase Docs/);
  assert.match(payload.content, /https:\/\/supabase\.com\/docs\/guides\/functions/);
  assert.match(payload.content, /2026-12-31 13:15:00 EAT/);
  assert.match(payload.external_id, /^web-search:web:[0-9a-f]{40}$/);
});

Deno.test("web search history external id is stable per query/filter set", async () => {
  const a = await buildWebSearchHistoryPayload(sampleResult(), {
    query: "supabase edge functions",
    limit: 10,
  });
  const b = await buildWebSearchHistoryPayload(
    sampleResult({
      query: "  SUPABASE   edge functions ",
      searched_at: "2026-12-31T11:00:00.000Z",
    }),
    { query: "  SUPABASE   edge functions ", limit: 10 },
  );
  const otherPage = await buildWebSearchHistoryPayload(
    sampleResult({ page: 1 }),
    { query: "supabase edge functions", page: 1, limit: 10 },
  );
  assert.equal(a.external_id, b.external_id);
  assert.notEqual(a.external_id, otherPage.external_id);
  assert.match(otherPage.title, /\(page 2\)$/);
});
