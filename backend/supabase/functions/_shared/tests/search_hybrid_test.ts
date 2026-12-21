import assert from "node:assert/strict";
import {
  accessScore,
  analyzeQuery,
  evaluateEntitySignal,
  normalizeBm25,
  recencyScore,
  scoreHybridCandidate,
  weightsFor,
} from "../search-hybrid.ts";

const NOW = Date.parse("2026-12-21T12:00:00.000Z");

function baseCandidate(overrides: Record<string, unknown> = {}) {
  return {
    similarity: 0.6,
    keyword_score: 0,
    title: "Generic note",
    summary: "",
    content: "",
    tags: [],
    subject: null,
    last_confirmed: "2026-12-21T00:00:00.000Z",
    updated_at: "2026-12-21T00:00:00.000Z",
    created_at: "2026-12-21T00:00:00.000Z",
    stale_after: "2027-03-21T00:00:00.000Z",
    superseded_by: null,
    access_count: 0,
    last_accessed_at: null,
    ...overrides,
  };
}

Deno.test("analyzeQuery strips stopwords, detects identifiers and temporal intent", () => {
  const semantic = analyzeQuery("What model does the main agent use?");
  assert.equal(semantic.intent, "semantic");
  assert.equal(semantic.temporal_intent, false);
  assert.deepEqual(semantic.terms, ["model", "main", "agent", "use"]);
  assert.deepEqual(semantic.identifiers, []);

  const exact = analyzeQuery("pg_cron kb-hourly-heartbeat subq-savant-1.4-free");
  assert.equal(exact.intent, "exact");
  assert.deepEqual(exact.identifiers, [
    "pg_cron",
    "kb-hourly-heartbeat",
    "subq-savant-1.4-free",
  ]);

  const temporal = analyzeQuery("latest VPS storage usage");
  assert.equal(temporal.intent, "temporal");
  assert.equal(temporal.temporal_intent, true);
});

Deno.test("keyword and entity matches boost otherwise tied semantic candidates", () => {
  const analysis = analyzeQuery("TinyFish configuration");
  const generic = baseCandidate({
    similarity: 0.68,
    title: "Random automation notes",
    content: "Unrelated setup details",
  });
  const matching = baseCandidate({
    similarity: 0.66,
    keyword_score: 0.7,
    title: "TinyFish Configuration and Setup",
    summary: "TinyFish configuration in Hermes",
    tags: ["tinyfish"],
  });

  const genericScore = scoreHybridCandidate(generic, analysis, {
    threshold: 0.35,
    now: NOW,
  });
  const matchingScore = scoreHybridCandidate(matching, analysis, {
    threshold: 0.35,
    now: NOW,
  });
  assert.ok(matchingScore.score > genericScore.score);
  assert.ok(matchingScore.details.bm25_score > 0);
  assert.ok(matchingScore.details.entity_score > genericScore.details.entity_score);
  assert.match(
    matchingScore.details.matched_terms.join(" "),
    /tinyfish/,
  );
});

Deno.test("exact identifier recall scores strongly even with modest vector similarity", () => {
  const analysis = analyzeQuery("kmslwsdgndwdeknwjnuo");
  assert.equal(analysis.intent, "exact");
  const hit = baseCandidate({
    similarity: 0.28,
    keyword_score: 0.6,
    title: "Supabase project ref",
    content: "Project ref kmslwsdgndwdeknwjnuo for the memory layer",
  });
  const scored = scoreHybridCandidate(hit, analysis, {
    threshold: 0.35,
    now: NOW,
  });
  assert.ok(scored.score >= 0.35, `score ${scored.score} should pass threshold`);
  assert.deepEqual(scored.details.matched_identifiers, [
    "kmslwsdgndwdeknwjnuo",
  ]);
  assert.ok(weightsFor(analysis).entity > weightsFor(analyzeQuery("some notes")).entity);
});

Deno.test("temporal intent weights recency much more than semantic queries", () => {
  const oldStamp = "2025-12-01T00:00:00.000Z";
  const temporal = analyzeQuery("latest cron job setup");
  const semantic = analyzeQuery("cron job setup");
  const old = baseCandidate({
    similarity: 0.7,
    title: "Cron job setup",
    last_confirmed: oldStamp,
    updated_at: oldStamp,
    created_at: oldStamp,
    stale_after: "2027-03-01T00:00:00.000Z",
  });
  const fresh = baseCandidate({
    similarity: 0.64,
    title: "Cron job setup",
    last_confirmed: "2026-12-20T00:00:00.000Z",
    updated_at: "2026-12-20T00:00:00.000Z",
    created_at: "2026-12-20T00:00:00.000Z",
    stale_after: "2027-03-20T00:00:00.000Z",
  });

  const temporalOld = scoreHybridCandidate(old, temporal, { threshold: 0.35, now: NOW });
  const temporalFresh = scoreHybridCandidate(fresh, temporal, { threshold: 0.35, now: NOW });
  const semanticOld = scoreHybridCandidate(old, semantic, { threshold: 0.35, now: NOW });
  const semanticFresh = scoreHybridCandidate(fresh, semantic, { threshold: 0.35, now: NOW });

  assert.ok(
    temporalFresh.score - temporalOld.score >
      semanticFresh.score - semanticOld.score,
  );
  assert.ok(temporalFresh.details.recency_score > temporalOld.details.recency_score);
  assert.equal(recencyScore(old, NOW).score < 0.2, true);
});

Deno.test("access frequency/recency adds a bounded popularity boost", () => {
  assert.equal(accessScore({ access_count: 0, last_accessed_at: null }, NOW), 0);
  const rare = accessScore(
    { access_count: 1, last_accessed_at: "2026-12-20T00:00:00.000Z" },
    NOW,
  );
  const frequent = accessScore(
    { access_count: 25, last_accessed_at: "2026-12-20T00:00:00.000Z" },
    NOW,
  );
  assert.ok(frequent > rare && frequent <= 1);

  const analysis = analyzeQuery("memory layer notes");
  const cold = scoreHybridCandidate(
    baseCandidate({ access_count: 0 }),
    analysis,
    { threshold: 0.35, now: NOW },
  );
  const hot = scoreHybridCandidate(
    baseCandidate({
      access_count: 25,
      last_accessed_at: "2026-12-20T00:00:00.000Z",
    }),
    analysis,
    { threshold: 0.35, now: NOW },
  );
  assert.ok(hot.score > cold.score);
  assert.ok(hot.details.access_score > cold.details.access_score);
});

Deno.test("stale and superseded memories receive penalties", () => {
  const analysis = analyzeQuery("agent model configuration");
  const current = scoreHybridCandidate(
    baseCandidate({
      title: "Main agent model configuration",
      stale_after: "2027-03-01T00:00:00.000Z",
    }),
    analysis,
    { threshold: 0.35, now: NOW },
  );
  const stale = scoreHybridCandidate(
    baseCandidate({
      title: "Main agent model configuration",
      stale_after: "2026-12-01T00:00:00.000Z",
    }),
    analysis,
    { threshold: 0.35, now: NOW },
  );
  const superseded = scoreHybridCandidate(
    baseCandidate({
      title: "Main agent model configuration",
      superseded_by: "00000000-0000-0000-0000-000000000001",
    }),
    analysis,
    { threshold: 0.35, now: NOW },
  );
  assert.equal(current.details.stale, false);
  assert.equal(stale.details.stale, true);
  assert.ok(stale.score < current.score);
  assert.equal(superseded.details.superseded, true);
  assert.ok(superseded.score < current.score);
});

Deno.test("entity signal recognizes subject match and identifier in metadata", () => {
  const analysis = analyzeQuery("OpenWA WhatsApp number");
  const entity = evaluateEntitySignal(analysis, {
    title: "OpenWA WhatsApp number",
    subject: "openwa whatsapp number",
    tags: ["openwa", "whatsapp"],
    content: "The OpenWA number is +254700000000",
  });
  assert.equal(entity.score, 1);
  assert.ok(entity.matched_terms.includes("openwa"));

  const idHit = evaluateEntitySignal(analyzeQuery("external_id:config:main-agent-model"), {
    title: "Main agent model configuration",
    content: "external_id config:main-agent-model points at the main model",
  });
  assert.ok(idHit.matched_identifiers.length > 0);
  assert.equal(idHit.score, 1);

  // Sharing generic words with an identifier must not masquerade as a match.
  const idMiss = evaluateEntitySignal(analyzeQuery("config:main-agent-model"), {
    title: "Random agent model configuration notes",
    content: "Generic config for the agent model with no matching id",
  });
  assert.equal(idMiss.matched_identifiers.length, 0);
  assert.ok(idMiss.score <= 0.25, `miss score ${idMiss.score} should be gated`);

  // The stored external_id/metadata fields are part of the entity match.
  const externalHit = evaluateEntitySignal(analyzeQuery("config:main-agent-model"), {
    title: "Main agent model configuration",
    external_id: "config:main-agent-model",
    metadata: { subject: "config", provider: "subq" },
    content: "The main agent runs on the configured model.",
  });
  assert.deepEqual(externalHit.matched_identifiers, ["config:main-agent-model"]);
  assert.equal(externalHit.score, 1);

  // A stripped field prefix may only match the identifier suffix, not one
  // generic segment such as "config" or "external_id".
  const prefixMiss = evaluateEntitySignal(
    analyzeQuery("external_id:config:main-agent-model"),
    {
      title: "Generic config notes",
      content: "external_id config values are documented in the handbook",
    },
  );
  assert.equal(prefixMiss.matched_identifiers.length, 0);
  assert.ok(prefixMiss.score <= 0.25);

  const partial = evaluateEntitySignal(analyzeQuery("pg_cron kb-hourly-heartbeat"), {
    title: "pg_cron notes",
    content: "This only mentions pg_cron, not the heartbeat job.",
  });
  assert.equal(partial.matched_identifiers.length, 1);
  assert.ok(partial.score < 1 && partial.score >= 0.4);
});

Deno.test("exact identifier match has a recall floor even with weak similarity", () => {
  const analysis = analyzeQuery("project-ref:rare-identifier-42");
  const hit = baseCandidate({
    similarity: 0.02,
    keyword_score: 0.1,
    title: "Old deployment notes",
    content: "Identifier rare-identifier-42 was recorded here.",
    last_confirmed: "2024-01-01T00:00:00.000Z",
    updated_at: "2024-01-01T00:00:00.000Z",
    created_at: "2024-01-01T00:00:00.000Z",
    stale_after: "2027-01-01T00:00:00.000Z",
  });
  const scored = scoreHybridCandidate(hit, analysis, {
    threshold: 0.35,
    now: NOW,
  });
  assert.ok(scored.score >= 0.65, `score ${scored.score} should hit the recall floor`);
  assert.deepEqual(scored.details.matched_identifiers, [
    "project-ref:rare-identifier-42",
  ]);
});

Deno.test("queries with no meaningful terms stay semantic without lexical boosts", () => {
  const analysis = analyzeQuery("what is the");
  assert.deepEqual(analysis.terms, []);
  assert.deepEqual(analysis.identifiers, []);
  const scored = scoreHybridCandidate(
    baseCandidate({
      similarity: 0.5,
      access_count: 25,
      last_accessed_at: "2026-12-20T00:00:00.000Z",
    }),
    analysis,
    { threshold: 0.35, now: NOW },
  );
  assert.equal(scored.score, 0.5);
});

Deno.test("normalizeBm25 maps ts_rank_cd output into [0, 1]", () => {
  assert.equal(normalizeBm25(null), 0);
  assert.equal(normalizeBm25(0), 0);
  assert.equal(normalizeBm25(0.25), 0.25);
  assert.ok(normalizeBm25(0.25) < normalizeBm25(0.75));
  assert.equal(normalizeBm25(100), 1);
});
