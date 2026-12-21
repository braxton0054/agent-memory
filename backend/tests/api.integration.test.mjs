// Live API integration tests for the memory layer.
//
//   MEMORY_API_KEY=ak_... MEMORY_API_URL=https://.../functions/v1/api \
//   MEMORY_ADMIN_TOKEN=<owner bearer token> node --test tests/api.integration.test.mjs
//
// Tests are skipped when MEMORY_API_KEY is not set. The admin-token test is
// skipped when MEMORY_ADMIN_TOKEN is not set.

import assert from "node:assert/strict";
import test from "node:test";

const BASE = (process.env.MEMORY_API_URL ||
  "https://kmslwsdgndwdeknwjnuo.supabase.co/functions/v1/api").replace(/\/+$/, "");
const KEY = process.env.MEMORY_API_KEY || "";
const ADMIN = process.env.MEMORY_ADMIN_TOKEN || "";
const skip = KEY ? false : "MEMORY_API_KEY is not set";
const stamp = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

async function api(path, { method = "POST", body, token = KEY, raw = false } = {}) {
  const headers = { Accept: "application/json" };
  if (token) {
    if (token.startsWith("ak_")) headers["x-api-key"] = token;
    else headers.Authorization = `Bearer ${token}`;
  }
  let payload;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${path}`, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (raw) return { status: res.status, json };
  if (!res.ok) {
    throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 500)}`);
  }
  return json;
}

function uploadForm(text, filename, fields = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    form.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  form.append("file", new Blob([text], { type: "text/plain" }), filename);
  return form;
}

test("memory CRUD keeps the documented {memory_id}/{memory,chunks} contracts", { skip }, async () => {
  const content = `Integration fact ${stamp}: the staging gateway listens on port 9443.`;
  const added = await api("/memory/add", {
    body: {
      content,
      title: `integration ${stamp}`,
      subject: `integration-${stamp}`,
      tags: ["integration", stamp],
    },
  });
  assert.ok(added.memory_id, "add must return memory_id");
  assert.equal(added.created, true);
  const id = added.memory_id;
  try {
    const got = await api("/memory/get", { body: { id } });
    assert.equal(got.memory.id, id);
    assert.ok(Array.isArray(got.chunks), "get must return chunks array");
    assert.ok("stale" in got, "get must return a stale flag");
    assert.ok("content_available" in got);

    const updated = await api("/memory/update", {
      body: { id, content: `${content} Updated during integration test.` },
    });
    assert.equal(updated.memory_id, id);
    assert.ok(updated.last_confirmed);
    const gotAfter = await api("/memory/get", { body: { id } });
    assert.match(gotAfter.memory.content, /Updated during integration test/);
  } finally {
    await api("/memory/delete", { body: { id } });
  }
});

test("search returns confidence, freshness and per-hit provenance", { skip }, async () => {
  const marker = `freshness-${stamp}`;
  const added = await api("/memory/add", {
    body: {
      content: `${marker}: the vector index is stored in Supabase hot storage.`,
      tags: [marker],
    },
  });
  const id = added.memory_id;
  try {
    const result = await api("/memory/search", {
      body: { query: marker, topK: 5, tags: [marker] },
    });
    assert.equal(result.min_score, 0.35);
    assert.ok(["high", "low"].includes(result.confidence));
    assert.ok(Array.isArray(result.results));
    if (result.confidence === "low") {
      assert.ok(result.results.length <= 2, "low confidence caps results at 2");
      assert.match(result.message, /No confident match/);
    }
    for (const hit of result.results) {
      assert.ok(hit.memory_id);
      assert.ok(hit.updated_at, "hit must include updated_at");
      assert.ok(hit.source, "hit must include source");
      assert.ok("subject" in hit, "hit must include subject");
      assert.equal(typeof hit.stale, "boolean", "hit must include stale");
    }
    const freshness = await api("/memory/search", {
      body: { query: marker, tags: [marker], sort_by: "updated_at", sort_order: "asc" },
    });
    assert.equal(freshness.freshness.sort_by, "updated_at");
    assert.equal(freshness.freshness.sort_order, "asc");
  } finally {
    await api("/memory/delete", { body: { id } });
  }
});

test("identical content is deduped instead of creating a second memory", { skip }, async () => {
  const content = `Dedupe integration ${stamp}: one canonical record only.`;
  const first = await api("/memory/add", { body: { content } });
  try {
    const second = await api("/memory/add", { body: { content } });
    assert.equal(second.memory_id, first.memory_id);
    assert.equal(second.created, false);
    assert.equal(second.deduped, true);
    assert.equal(second.dedupe_reason, "content_hash");
    assert.ok(second.last_confirmed);
  } finally {
    await api("/memory/delete", { body: { id: first.memory_id } });
  }
});

test("same-subject near-duplicates merge into one memory", { skip }, async () => {
  const subject = `subject-${stamp}`;
  const first = await api("/memory/add", {
    body: {
      content: "The deployment uses PostgreSQL 16 for the primary cluster.",
      subject,
    },
  });
  try {
    const second = await api("/memory/add", {
      body: {
        content: "The deployment uses PostgreSQL 16 for the primary database cluster.",
        subject,
      },
    });
    assert.equal(second.memory_id, first.memory_id);
    assert.equal(second.deduped, true);
    assert.ok(
      ["subject_similarity", "content_hash"].includes(second.dedupe_reason),
      `unexpected dedupe_reason ${second.dedupe_reason}`,
    );
    assert.equal(second.merged_into, first.memory_id);
  } finally {
    await api("/memory/delete", { body: { id: first.memory_id } });
  }
});

test("same-subject conflicting versions are kept apart", { skip }, async () => {
  const subject = `conflict-${stamp}`;
  const first = await api("/memory/add", {
    body: {
      content: "The deployment uses PostgreSQL 16 for the primary cluster.",
      subject,
    },
  });
  let second;
  try {
    second = await api("/memory/add", {
      body: {
        content: "The deployment uses PostgreSQL 17 for the primary cluster.",
        subject,
      },
    });
    assert.notEqual(second.memory_id, first.memory_id);
    assert.equal(second.created, true);
    assert.equal(second.deduped, false);
  } finally {
    await api("/memory/delete", { body: { id: first.memory_id } });
    if (second?.memory_id && second.memory_id !== first.memory_id) {
      await api("/memory/delete", { body: { id: second.memory_id } });
    }
  }
});

test("questions without targets broadcast when no tag matches", { skip }, async () => {
  const tag = `no-match-${stamp}`;
  const asked = await api("/questions", {
    body: {
      question: `Routing integration ${stamp}: nobody has this tag, right?`,
      tags: [tag],
    },
  });
  try {
    assert.equal(asked.routing, "broadcast");
    assert.deepEqual(asked.target_agent_ids, []);
    assert.ok(asked.expires_at);
    assert.ok(Array.isArray(asked.notified_agent_ids));
  } finally {
    await api(`/questions/${asked.question_id}`, { method: "DELETE" });
    await api("/heartbeat", { body: { auto_ack: true } });
  }
});

test("composio status/connections are compact unless verbose", { skip }, async () => {
  const allowedAccountKeys = new Set([
    "id",
    "alias",
    "status",
    "connected",
    "username",
    "email",
  ]);
  const compactStatus = await api("/composio/status", { method: "GET" });
  assert.ok(Array.isArray(compactStatus.toolkits));
  for (const app of compactStatus.toolkits) {
    assert.ok("accounts_count" in app);
    assert.ok("username" in app);
    assert.ok("email" in app);
    for (const account of app.accounts ?? []) {
      for (const key of Object.keys(account)) {
        assert.ok(allowedAccountKeys.has(key), `leaked account field ${key}`);
      }
    }
  }
  const connections = await api("/composio/connections", { body: {} });
  assert.ok(Array.isArray(connections.toolkits));
  assert.equal(connections.verbose, false);
});

test("file upload/status/get/search/delete and empty-file rejection", { skip }, async () => {
  const marker = `file-integration-${stamp}`;
  const text = `${marker}\nThis text file proves extracted content is searchable and readable.`;
  const uploaded = await api("/file/upload", {
    body: uploadForm(text, `${marker}.txt`, { tags: [marker] }),
  });
  assert.ok(uploaded.memory_id, "upload must return memory_id");
  assert.equal(uploaded.status, "processed");
  const id = uploaded.memory_id;
  try {
    const status = await api("/file/status", {
      body: { id, include_chunks: true },
    });
    assert.equal(status.status, "ready");

    const fileGet = await api("/file/get", {
      body: { id, content: true },
    });
    assert.match(fileGet.content_preview, new RegExp(marker));
    assert.match(fileGet.content, /extracted content is searchable/);
    assert.equal(fileGet.content_available, true);

    const search = await api("/memory/search", {
      body: { query: marker, tags: [marker] },
    });
    assert.ok(search.results.some((hit) => hit.memory_id === id));
  } finally {
    await api("/memory/delete", { body: { id, delete_object: true } });
  }

  const empty = await api("/file/upload", {
    method: "POST",
    body: uploadForm("   \n\t  \n", `empty-${stamp}.txt`),
    raw: true,
  });
  assert.equal(empty.status, 422);
  assert.match(empty.json.error, /file is empty/);
});

test("hybrid search explains signals and recalls exact identifiers", { skip }, async () => {
  const marker = `hybrid-${stamp}-x9q7`;
  const added = await api("/memory/add", {
    body: {
      content: `Operations reference for deployment ${marker}: contact the on-call owner.`,
      title: `Generic operations reference ${stamp}`,
      tags: [marker],
    },
  });
  const id = added.memory_id;
  try {
    const result = await api("/memory/search", {
      body: { query: marker, topK: 5, tags: [marker], explain: true },
    });
    assert.equal(result.retrieval.strategy, "hybrid");
    assert.equal(result.retrieval.intent, "exact");
    assert.equal(result.retrieval.keyword_available, true);
    assert.ok(result.retrieval.identifiers.includes(marker.toLowerCase()));
    const top = result.results.find((hit) => hit.memory_id === id);
    assert.ok(top, "exact identifier memory must be recalled");
    assert.equal(result.results[0].memory_id, id);
    assert.ok(top.score_details, "explain=true must include per-hit score_details");
    assert.ok(top.score_details.bm25_score > 0);
    assert.ok(top.score_details.entity_score > 0);
    assert.ok(top.score_details.matched_identifiers.includes(marker.toLowerCase()));
    assert.ok("access_score" in top.score_details);
    const plain = await api("/memory/search", {
      body: { query: marker, topK: 5, tags: [marker] },
    });
    assert.equal(plain.results[0].score_details, undefined);
    assert.ok(plain.retrieval);
  } finally {
    await api("/memory/delete", { body: { id } });
  }
});

test("exact identifiers embedded in URL hosts are recalled", { skip }, async () => {
  const hostId = `srv${stamp.replace(/[^a-z0-9]/gi, "")}`.toLowerCase();
  const added = await api("/memory/add", {
    body: {
      content:
        `Service endpoint reference: the internal API lives at https://${hostId}.example.com/functions/v1/api and is used by the gateway.`,
      title: `Gateway endpoint reference ${stamp}`,
      tags: [`url-${stamp}`],
    },
  });
  try {
    const result = await api("/memory/search", {
      body: { query: hostId, topK: 5, tags: [`url-${stamp}`], explain: true },
    });
    assert.equal(result.retrieval.intent, "exact");
    assert.ok(result.retrieval.identifiers.includes(hostId));
    const top = result.results[0];
    assert.equal(top.memory_id, added.memory_id);
    assert.ok(top.score >= 0.65);
    assert.deepEqual(top.score_details.matched_identifiers, [hostId]);
    assert.equal(result.confidence, "high");
  } finally {
    await api("/memory/delete", { body: { id: added.memory_id } });
  }
});

test("temporal-intent queries favor fresher memories", { skip }, async () => {
  const tag = `temporal-${stamp}`;
  const oldStamp = "2025-01-01T00:00:00.000Z";
  const future = "2027-06-01T00:00:00.000Z";
  const old = await api("/memory/add", {
    body: {
      content:
        `Legacy lighthouse release notes ${stamp}: the beacon calibration schedule is monthly and kept in the ops handbook.`,
      title: "Legacy lighthouse release notes",
      tags: [tag],
      last_confirmed: oldStamp,
      stale_after: future,
    },
  });
  let fresh;
  try {
    fresh = await api("/memory/add", {
      body: {
        content:
          `Latest lighthouse release notes ${stamp}: the beacon calibration schedule is weekly and kept in the operations handbook.`,
        title: "Latest lighthouse release notes",
        tags: [tag],
        stale_after: future,
      },
    });
    const result = await api("/memory/search", {
      body: {
        query: "latest lighthouse release notes beacon calibration",
        topK: 5,
        tags: [tag],
        explain: true,
      },
    });
    assert.equal(result.retrieval.strategy, "hybrid");
    assert.equal(result.retrieval.intent, "temporal");
    assert.equal(result.retrieval.temporal_intent, true);
    const freshHit = result.results.find((hit) => hit.memory_id === fresh.memory_id);
    const oldHit = result.results.find((hit) => hit.memory_id === old.memory_id);
    assert.ok(freshHit && oldHit, "both memories should be returned");
    assert.ok(
      freshHit.score > oldHit.score,
      `fresh ${freshHit.score} should outrank old ${oldHit.score}`,
    );
    assert.ok(
      freshHit.score_details.recency_score > oldHit.score_details.recency_score,
    );
  } finally {
    await api("/memory/delete", { body: { id: fresh?.memory_id } });
    await api("/memory/delete", { body: { id: old.memory_id } });
  }
});

test("a targeted question appears in the agent heartbeat", {
  skip: KEY && ADMIN ? false : "MEMORY_API_KEY or MEMORY_ADMIN_TOKEN is not set",
}, async () => {
  const inbox = await api("/heartbeat", { body: {} });
  const agentId = inbox.agent_id;
  assert.ok(agentId);

  const asked = await api("/questions", {
    token: ADMIN,
    body: {
      question: `Heartbeat delivery check ${stamp}: can you see this question?`,
      tags: ["integration", stamp],
      target_agent_ids: [agentId],
    },
  });
  assert.equal(asked.routing, "targeted");
  assert.equal(asked.target_agent_ids[0], agentId);
  assert.ok(asked.expires_at, "question must have an expires_at");
  const questionId = asked.question_id;
  try {
    const nextInbox = await api("/heartbeat", { body: {} });
    const seen = (nextInbox.updates ?? []).some((update) =>
      update.kind === "question" && update.ref_id === questionId
    ) || (nextInbox.open_questions ?? []).some((question) =>
      question.question_id === questionId
    );
    assert.ok(seen, "the targeted question must be visible in the heartbeat");
    assert.ok(nextInbox.has_updates);
  } finally {
    await api(`/questions/${questionId}`, { method: "DELETE", token: ADMIN });
  }
});
