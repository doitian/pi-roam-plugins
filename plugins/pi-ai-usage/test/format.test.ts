// Whether the usage left lasts the time left.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { Limit } from "../contract.ts";
import { levelOf, paceOf, paceText } from "../format.ts";

const DAY = 86_400_000;

/** A 7-day limit with `percent` left. */
const week = (percent: number): Limit => ({
	key: "seven_day",
	percent,
	amount: null,
	currency: "",
	startsAt: 0 as EpochMs,
	resetsAt: (7 * DAY) as EpochMs,
});

/** The level `days` into the span, and the day the usage is gone. */
function at(percent: number, days: number) {
	const now = days * DAY;
	const pace = paceOf(week(percent), now);
	return [levelOf(week(percent), pace, now), pace?.runsOutAt == null ? null : pace.runsOutAt / DAY];
}

it("reads half the usage left by the day: gone soon on the first, plenty on the last", () => {
	assert.deepEqual(at(50, 1), ["out", 2]);
	assert.deepEqual(at(50, 3), ["low", 6]);
	assert.deepEqual(at(50, 6), ["fine", null]);
});

it("tells the pace as aiusage does: slow below 1×, to use from 1.5× on, but not of a limit of hours", () => {
	const told = (percent: number, days: number, limit = week(percent)) => {
		const pace = paceOf(limit, days * DAY)!;
		return paceText(pace, "en").join(" ").trim();
	};
	assert.equal(told(50, 1), "0.6× ↓");
	assert.equal(told(48, 3.5), "1.0×");
	assert.equal(told(47, 3.5), "0.9× ↓");
	assert.equal(told(70, 3.5), "1.4×");
	assert.equal(told(75, 3.5), "1.5× ↑");
	assert.equal(told(50, 6.9), ">9× ↑");
	assert.equal(told(0, 3.5), "0.0× ↓");
	const hours = { ...week(100), resetsAt: (5 * 3_600_000) as EpochMs };
	assert.equal(told(100, 0.1, hours), "1.9×");
	assert.deepEqual(at(0, 6.9), ["out", null]);
});

it("has no pace once the span is over or without one", () => {
	assert.equal(paceOf(week(50), 7 * DAY), null);
	assert.equal(paceOf({ ...week(50), startsAt: null }, DAY), null);
	assert.equal(levelOf({ ...week(20), startsAt: null }, null, DAY), "out");
});
