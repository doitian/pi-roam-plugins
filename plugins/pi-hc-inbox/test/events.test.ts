// The event stream as data: frames however they are cut, events of both server versions, and the open message's history.

import assert from "node:assert/strict";
import { test } from "node:test";
import { withFull, withUpdate } from "../detail.ts";
import { deltaOf, eventOf, type Frame, frameReader, withEvent } from "../events.ts";
import type { Lists } from "../tabs.ts";
import type { HistoryEntry, Message } from "../types.ts";

const at = "2026-01-01T00:00:00Z";
const message = (id: string, version: number, more: Partial<Message> = {}): Message => ({
	id,
	version,
	status: "pending",
	source: "cli",
	subscribers: [],
	title: id,
	body: "",
	labels: [],
	questions: [],
	answers: [],
	created: at,
	updated: at,
	...more,
});
const entry = (version: number, event: string, more: object = {}): HistoryEntry => ({ at, version, event, ...more });

test("reads frames cut anywhere, with either line end, without comments", () => {
	const text =
		': keepalive\r\n\r\nevent: purged\r\nid: 7\r\ndata: {"a":\r\ndata: 1}\r\n\r\n:x\n\ndata: 2\n\ndata: cut';
	const whole = [
		{ event: "purged", id: "7", data: '{"a":\n1}' },
		{ event: "message", id: undefined, data: "2" },
	];
	for (let size = 1; size <= text.length; size++) {
		const frames: Frame[] = [];
		const read = frameReader((frame) => frames.push(frame));
		for (let i = 0; i < text.length; i += size) read(text.slice(i, i + size));
		assert.deepEqual(frames, whole, `in pieces of ${size}`);
	}
});

test("takes 0.7's events, and leaves out kinds it doesn't know", () => {
	const frame = (data: object, event = "message") => ({ event, id: undefined, data: JSON.stringify(data) });
	const old = eventOf(frame({ seq: 2, change: entry(1, "created"), message: message("a", 1) }));
	assert.equal(old?.kind, "message");
	assert.deepEqual(eventOf(frame({ seq: 3, ids: ["a"] }, "purged")), { seq: 3, ids: ["a"], kind: "purged" });
	assert.equal(eventOf(frame({ seq: 4, kind: "renamed", change: {}, message: {} })), undefined);
	assert.throws(() => eventOf({ event: "message", id: undefined, data: "{" }));
});

test("counts what 0.7 doesn't, and takes in no event twice", () => {
	const counts = { new: 0, triage: 0, pending: 1, done: 140 };
	const health = { version: "0.7.0", last_seq: 5, counts };
	const lists: Lists = { ok: true, health, pending: [message("a", 1)], triage: [], done: [], suggestions: [], at: 0 };
	const event = { kind: "message", seq: 6, change: entry(1, "created"), message: message("b", 1) } as const;
	const created = withEvent(lists, event);
	assert.deepEqual(created.health.counts, { ...counts, pending: 2 });
	assert.equal(withEvent(created, event), created);
	const reopened = withEvent(lists, { ...event, change: entry(9, "updated"), message: message("old", 9) });
	assert.deepEqual(reopened.health.counts, { ...counts, pending: 2, done: 139 });
});

test("tells views of a message without payload and history, and whether its payload changed", () => {
	const full = message("a", 2, { payload: { x: 1 }, history: [entry(1, "created")] });
	const told = (ops: object[]) =>
		deltaOf({ kind: "message", seq: 1, change: entry(2, "updated", { ops }), message: full });
	const payload = told([{ title: "a" }, { payload: { x: 1 } }]);
	assert.ok(payload.kind === "message" && payload.payloadChanged === true);
	assert.deepEqual(payload.message, message("a", 2));
	assert.ok("payloadChanged" in told([{ set_payload: { x: 1 } }]));
	assert.ok(!("payloadChanged" in told([{ set_title: "a" }])));
});

test("keeps the open message's payload, and each history entry once", () => {
	const created = entry(1, "created");
	const updated = entry(2, "updated", { ops: [{ title: "b" }] });
	const full = message("a", 1, { payload: "p", history: [created] });
	const now = withUpdate(full, message("a", 2, { title: "b" }), updated);
	assert.deepEqual([now.title, now.payload, now.history], ["b", "p", [created, updated]]);
	assert.deepEqual(withUpdate(now, message("a", 2, { title: "b" }), updated).history, [created, updated]);
	assert.equal(withUpdate(now, message("a", 1), created).title, "b", "an older event changes nothing");

	const heard = withUpdate(message("a", 1), message("a", 2, { title: "b" }), updated);
	const late = withFull(heard, full);
	assert.deepEqual([late.title, late.payload, late.history], ["b", "p", [created, updated]]);
});

test("an event from while the lists were read doesn't take a message back", () => {
	const counts = { new: 0, triage: 0, pending: 0, done: 1, waiting: 0 };
	const health = { version: "0.8.0", last_seq: 5, counts };
	const done = message("a", 3, { status: "done" });
	const lists: Lists = { ok: true, health, pending: [], triage: [], done: [done], suggestions: [], at: 0 };
	const next = withEvent(lists, {
		kind: "message",
		seq: 6,
		counts,
		change: entry(2, "updated"),
		message: message("a", 2),
	});
	assert.deepEqual([next.pending, next.done, next.health.last_seq], [[], [done], 6]);
});
