import assert from "node:assert/strict";
import {
  normalizeRoomMessageType,
  roomHourStartIso,
  roomNextHourIso,
  roomTopicForHour,
  ROOM_MESSAGE_TYPES,
  ROOM_TOPICS,
} from "../agent-room.ts";

Deno.test("agent room hour boundaries are UTC hour buckets", () => {
  const now = new Date("2027-01-01T11:37:42.123Z");
  assert.equal(roomHourStartIso(now), "2027-01-01T11:00:00.000Z");
  assert.equal(roomNextHourIso(now), "2027-01-01T12:00:00.000Z");
  assert.equal(
    roomHourStartIso(new Date("2027-01-01T11:59:59.999Z")),
    "2027-01-01T11:00:00.000Z",
  );
});

Deno.test("agent room rotates hourly topics deterministically", () => {
  const hour = "2027-01-01T11:00:00.000Z";
  const first = roomTopicForHour(hour);
  assert.equal(roomTopicForHour(hour), first);
  assert.ok(ROOM_TOPICS.includes(first as (typeof ROOM_TOPICS)[number]));
  const next = roomTopicForHour("2027-01-01T12:00:00.000Z");
  assert.notEqual(next, first);
});

Deno.test("agent room message types normalize and reject unknown values", () => {
  assert.equal(normalizeRoomMessageType(undefined), "chat");
  assert.equal(normalizeRoomMessageType("PLAN"), "plan");
  for (const type of ROOM_MESSAGE_TYPES) {
    assert.equal(normalizeRoomMessageType(type), type);
  }
  assert.throws(
    () => normalizeRoomMessageType("system"),
    /message_type.*must be one of/,
  );
});
