import assert from "node:assert/strict";
import {
  assessSearchConfidence,
  freshnessFields,
  isMemoryStale,
} from "../memory-service.ts";
import { DEFAULT_SEARCH_MIN_SCORE, parseThreshold } from "../validation.ts";
import {
  defaultQuestionExpiresAt,
  QUESTION_EXPIRY_DAYS,
} from "../questions.ts";
import { toEastAfricaResponse } from "../time.ts";

Deno.test("search threshold defaults to 0.35 and still accepts explicit values", () => {
  assert.equal(DEFAULT_SEARCH_MIN_SCORE, 0.35);
  assert.equal(parseThreshold(undefined), 0.35);
  assert.equal(parseThreshold(0.25), 0.25);
  assert.throws(() => parseThreshold(1.5), /between 0 and 1/);
});

Deno.test("confidence is high only for a strong, unambiguous top hit", () => {
  const strong = assessSearchConfidence([{ score: 0.91 }, { score: 0.62 }]);
  assert.equal(strong.confidence, "high");
  assert.equal(strong.max_results, null);
  assert.equal(strong.message, null);

  const weak = assessSearchConfidence([{ score: 0.5 }, { score: 0.2 }]);
  assert.equal(weak.confidence, "low");
  assert.equal(weak.max_results, 2);
  assert.match(weak.message ?? "", /No confident match/);

  // Two strong, close hits are corroboration, not ambiguity.
  const closeStrong = assessSearchConfidence([{ score: 0.83 }, { score: 0.81 }]);
  assert.equal(closeStrong.confidence, "high");
  assert.equal(closeStrong.score_gap, 0.02);

  const twoRelevant = assessSearchConfidence([{ score: 0.671 }, { score: 0.65 }]);
  assert.equal(twoRelevant.confidence, "high");

  // A close gap where the runner-up is weak is still ambiguous.
  const weakRunnerUp = assessSearchConfidence([{ score: 0.63 }, { score: 0.6 }]);
  assert.equal(weakRunnerUp.confidence, "low");

  const singleWeak = assessSearchConfidence([{ score: 0.61 }]);
  assert.equal(singleWeak.confidence, "low");

  const empty = assessSearchConfidence([]);
  assert.equal(empty.confidence, "low");
  assert.equal(empty.top_score, 0);
});

Deno.test("freshness fields default to a 90-day stale window", () => {
  const now = "2026-12-20T00:00:00.000Z";
  const fields = freshnessFields(now);
  assert.equal(fields.last_confirmed, now);
  assert.equal(fields.stale_after, "2027-03-20T00:00:00.000Z");
  assert.equal(isMemoryStale({ stale_after: fields.stale_after }, Date.parse(now)), false);
  assert.equal(
    isMemoryStale(
      { stale_after: fields.stale_after },
      Date.parse("2027-03-21T00:00:00.000Z"),
    ),
    true,
  );
  assert.equal(isMemoryStale({ stale_after: null }), false);

  const custom = freshnessFields(now, { stale_after: "2026-12-25T00:00:00.000Z" });
  assert.equal(custom.stale_after, "2026-12-25T00:00:00.000Z");
});

Deno.test("freshness timestamps get EAT companions in API responses", () => {
  const out = toEastAfricaResponse({
    last_confirmed: "2026-12-20T00:00:00.000Z",
    stale_after: "2027-03-20T00:00:00.000Z",
    expires_at: "2026-12-27T00:00:00.000Z",
  }) as Record<string, string>;
  assert.equal(out.last_confirmed, "2026-12-20T03:00:00.000+03:00");
  assert.equal(out.last_confirmed_eat, "2026-12-20 03:00:00 EAT");
  assert.equal(out.stale_after, "2027-03-20T03:00:00.000+03:00");
  assert.ok(out.stale_after_eat.endsWith("EAT"));
  assert.ok(out.expires_at_eat.endsWith("EAT"));
});

Deno.test("questions default to a 7-day expiry", () => {
  assert.equal(QUESTION_EXPIRY_DAYS, 7);
  assert.equal(
    defaultQuestionExpiresAt(new Date("2026-01-01T00:00:00.000Z")),
    "2026-01-08T00:00:00.000Z",
  );
});
