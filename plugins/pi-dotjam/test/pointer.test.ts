import assert from "node:assert/strict";
import { it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { POINT_MS, pointerSender, whenIdle } from "../pointer.ts";

const SOON = POINT_MS * 1.5;

it("sends one move at a time and only the newest cell", async () => {
	const sent: (number | null)[] = [];
	let answer = () => {};
	const pointer = pointerSender((cell) => {
		sent.push(cell);
		return new Promise<void>((resolve) => {
			answer = resolve;
		});
	});
	for (let cell = 1; cell <= 100; cell++) pointer.point(cell);
	// Never in the pointer's own event.
	assert.deepEqual(sent, []);
	await sleep(SOON);
	assert.deepEqual(sent, [100]);
	// A slow link: nothing more goes until it answers, then the newest alone.
	for (let cell = 1; cell <= 50; cell++) pointer.point(cell);
	await sleep(SOON);
	assert.deepEqual(sent, [100]);
	answer();
	await sleep(SOON);
	assert.deepEqual(sent, [100, 50]);
	// Leaving the board is told too, and nothing goes once stopped.
	answer();
	pointer.point(null);
	await sleep(SOON);
	assert.deepEqual(sent, [100, 50, null]);
	answer();
	pointer.point(5);
	pointer.stop();
	await sleep(SOON);
	assert.deepEqual(sent, [100, 50, null]);
});

it("waits for as long as the browser is busy", async () => {
	const waiting = new Map<number, () => void>();
	const idle = {
		requestIdleCallback: (work: () => void) => {
			waiting.set(waiting.size + 1, work);
			return waiting.size;
		},
		cancelIdleCallback: (id: number) => void waiting.delete(id),
	};
	Object.assign(globalThis, idle);
	try {
		let ran = 0;
		const cancel = whenIdle(() => ran++);
		await sleep(SOON);
		assert.equal(ran, 0);
		waiting.get(1)!();
		assert.equal(ran, 1);
		cancel();
		assert.equal(waiting.size, 0);
	} finally {
		for (const name of Object.keys(idle)) Reflect.deleteProperty(globalThis, name);
	}
});
