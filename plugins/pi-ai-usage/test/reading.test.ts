// What of a raw answer the page gets, what a failure keeps, and how often the providers are asked.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Usage } from "../contract.ts";
import { FRESH_MS, type Reading, THROTTLE_MS, UsageReader, usageOf } from "../reading.ts";
import type { RawProvider } from "../usage-client.d.ts";

const RESET = "2026-12-31T08:00:00.000Z";
/** Local login `provider`'s answer. */
const local = (provider: Reading["provider"], raw: RawProvider): Reading => ({
	id: provider,
	provider,
	source: "local",
	name: "",
	raw,
});
const CLAUDE = [
	local("claude", {
		accounts: [
			{
				email: "a@example.com",
				limits: {
					seven_day_fable: { remaining_percent: 91, resets_at: RESET },
					seven_day: { used_percent: 16, resets_at: RESET },
					five_hour: { remaining_percent: 120, resets_at: null },
				},
				reset_credits: 2,
				reset_expiries: [RESET],
			},
		],
	}),
];
const claude = (usage: Usage) => usage.providers.find((row) => row.provider === "claude")!;

describe("a reading", () => {
	it("orders the limits, clamps the percentages and takes the first saved reset's end", () => {
		const row = claude(usageOf(CLAUDE, null, 1));
		assert.deepEqual(
			row.limits.map(({ key, percent, resetsAt }) => [key, percent, resetsAt]),
			[
				["five_hour", 100, null],
				["seven_day", 84, Date.parse(RESET)],
				["seven_day_fable", 91, Date.parse(RESET)],
			],
		);
		assert.equal(row.savedResets, 2);
		assert.equal(row.savedResetExpiresAt, Date.parse(RESET));
		assert.equal(row.error, null);
	});

	it("keeps the last limits of a provider that fails, not of one signed out", () => {
		const before = usageOf(CLAUDE, null, 1);
		const failed = claude(usageOf([local("claude", { error: "rate_limited" })], before, 2));
		assert.equal(failed.error, "rate_limited");
		assert.equal(failed.limits.length, 3);
		const out = claude(usageOf([local("claude", { error: "auth_missing" })], before, 2));
		assert.deepEqual([out.error, out.limits, out.email], ["auth_missing", [], ""]);
	});

	it("passes no unknown error text and no link but https", () => {
		const raw = [
			local("codex", { error: "Bearer secret" }),
			local("radius", { accounts: [{}], url: "javascript:alert(1)" }),
		];
		const usage = usageOf(raw, null, 1);
		assert.equal(usage.providers.find((row) => row.provider === "codex")!.error, "request_failed");
		assert.equal(usage.providers.find((row) => row.provider === "radius")!.url, "https://radius.earendil.com/");
	});
});

describe("a limit's span", () => {
	const startOf = (key: string, reset: string, window_starts_at?: string) => {
		const limits = { [key]: { remaining_percent: 50, resets_at: reset, window_starts_at } };
		const at = claude(usageOf([local("claude", { accounts: [{ limits }] })], null, 1)).limits[0]!.startsAt;
		return at === null ? null : new Date(at).toISOString();
	};

	it("starts where the provider says, else by the limit's length", () => {
		assert.equal(startOf("monthly", RESET, "2026-12-12T00:00:00.000Z"), "2026-12-12T00:00:00.000Z");
		assert.equal(startOf("five_hour", RESET), "2026-12-31T03:00:00.000Z");
		assert.equal(startOf("seven_day_fable", RESET), "2026-12-24T08:00:00.000Z");
		assert.equal(startOf("window_7200s", RESET), "2026-12-31T06:00:00.000Z");
		assert.equal(startOf("monthly", "2027-01-02T03:00:00.000Z"), "2026-12-02T03:00:00.000Z");
		assert.equal(startOf("monthly", "2027-03-31T03:00:00.000Z"), "2027-02-28T03:00:00.000Z");
		assert.equal(startOf("balance", RESET), null);
	});
});

describe("the reader", () => {
	it("asks once for calls at once, never twice within the throttle, and again once a reading is old", async () => {
		let now = 0;
		let asked = 0;
		const reader = new UsageReader(
			async () => {
				asked++;
				return CLAUDE;
			},
			() => {},
			() => now,
		);
		await Promise.all([reader.refresh(FRESH_MS), reader.refresh(0)]);
		assert.equal(asked, 1);
		now = THROTTLE_MS - 1;
		await reader.refresh(0);
		assert.equal(asked, 1);
		now = THROTTLE_MS;
		await reader.refresh(FRESH_MS);
		assert.equal(asked, 1);
		await reader.refresh(0);
		assert.equal(asked, 2);
		now += FRESH_MS;
		await reader.refresh(FRESH_MS);
		assert.equal(asked, 3);
	});

	it("tries a reading that failed whole again after the throttle, not after half an hour", async () => {
		let now = 0;
		let asked = 0;
		const reader = new UsageReader(
			async () => {
				asked++;
				throw new Error("no providers");
			},
			() => {},
			() => now,
		);
		await assert.rejects(reader.refresh(FRESH_MS));
		now = THROTTLE_MS;
		await assert.rejects(reader.refresh(FRESH_MS));
		assert.equal(asked, 2);
	});

	it("tells two logins of one provider apart by their id", () => {
		const two = (["one", "two"] as const).map((id, at) => ({
			...local("codex", { accounts: [{ limits: { seven_day: { remaining_percent: at * 10 } } }] }),
			id,
		}));
		const before = usageOf(two, null, 1);
		const after = usageOf(
			two.map((row) => ({ ...row, raw: { error: "timeout" } })),
			before,
			2,
		);
		assert.deepEqual(
			after.providers.map((row) => row.limits[0]!.percent),
			[0, 10],
		);
	});
});
