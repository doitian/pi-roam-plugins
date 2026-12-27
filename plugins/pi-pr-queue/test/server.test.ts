import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { constant, BACKGROUND_CONTEXT as context, defineFacet, until } from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { kindServer, owner, person, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { CARD_RETENTION, CardCache } from "../card-cache.ts";
import { type Bucket, type Queue, QueueTool, ReviewQueue } from "../contract.ts";
import { JIRA_FRESH, JIRA_RETENTION, JiraCache } from "../jira-cache.ts";
import { prQueue } from "../plugin.ts";
import { serve } from "../server.ts";
import { other, pr, queue, settings } from "./fixture.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const follow = () => constant(settings);
const forTab = (bucket: Bucket) => ({ ...queue, pulls: queue.pulls.filter((pull) => pull.bucket === bucket) });

it("seeds the tool and keeps owner-only data and ignores through plugin reload", async () => {
	const focused: string[][] = [];
	const reads: Bucket[] = [];
	const server = defineFacet((host) =>
		serve(host, {
			follow,
			risks: async () => ({ results: [], unavailable: false }),
			github: async (bucket) => {
				reads.push(bucket);
				return forTab(bucket);
			},
			jira: async (keys) => ({ results: keys.map((key) => ({ key, status: "Testing" })), unavailable: false }),
			herdr: async () => ({ available: true, rows: [] }),
			focus: async (pull, terminal) => {
				focused.push([`${pull.bucket}:${pull.repo}#${pull.number}`, terminal]);
				return null;
			},
		}),
	);
	const world = await kindServer({ name: prQueue.name, root, server }, QueueTool, context);
	const seeded = () =>
		world.host.root(async (ctx) => {
			const one = await ctx.get(OneThing, { kind: QueueTool.name });
			return until(one.thing, (thing) => thing !== "", within("Global PR Queue to be seeded", ctx));
		}, context);
	try {
		const entry = await seeded();
		assert.ok(entry);
		const guest = await person(world, { name: "Guest" }, context);
		await world.host.root((ctx) => refused(ctx.get(ReviewQueue, {}), "forbidden"), context, { principal: guest });
		assert.deepEqual(reads, []);
		const principal = await owner(world, context);
		assert.ok((await world.granted(principal, world.pi, entry)).includes("read"));
		await world.host.root(
			async (ctx) => {
				const held = await ctx.get(ReviewQueue, {});
				await held.load({ bucket: "mine", force: false }, ctx);
				assert.deepEqual(reads, ["mine"]);
				await held.load({ bucket: "review", force: false }, ctx);
				await Promise.all(
					[pr, other].map(({ id }) => held.setIgnored({ id, login: queue.login, ignored: true }, ctx)),
				);
				assert.equal(await held.focusAgent({ id: pr.id, login: queue.login, terminal: "t1" }, ctx), null);
				assert.equal(await held.focusAgent({ id: other.id, login: queue.login, terminal: "t2" }, ctx), null);
				assert.deepEqual(focused, [
					[`mine:${pr.repo}#${pr.number}`, "t1"],
					[`review:${other.repo}#${other.number}`, "t2"],
				]);
			},
			context,
			{ principal },
		);
		await world.reload();
		assert.equal(await seeded(), entry);
		await world.host.root(
			async (ctx) => {
				const held = await ctx.get(ReviewQueue, {});
				const stored = await until(
					held.ignored,
					(rows) => (rows[0]?.ids.length ?? 0) === 2,
					within("saved ignores", ctx),
				);
				assert.deepEqual(new Set(stored[0]?.ids), new Set([pr.id, other.id]));
				await held.load({ bucket: "mine", force: false }, ctx);
				await held.setIgnored({ id: pr.id, login: queue.login, ignored: false }, ctx);
				const restored = await until(held.ignored, (rows) => rows[0]?.ids.length === 1, within("restore", ctx));
				assert.deepEqual(restored[0]?.ids, [other.id]);
			},
			context,
			{ principal },
		);
	} finally {
		await world.close();
	}
});

it(
	"publishes GitHub cards early, enriches Jira and Herdr independently and lets another tab load meanwhile",
	{ timeout: 15_000 },
	async () => {
		const details = Promise.withResolvers<void>();
		const jira = Promise.withResolvers<void>();
		const herdr = Promise.withResolvers<void>();
		const reads: Bucket[] = [];
		const server = defineFacet((host) =>
			serve(host, {
				follow,
				risks: async () => ({ results: [], unavailable: false }),
				github: async (bucket, publish) => {
					reads.push(bucket);
					if (bucket === "review") return forTab(bucket);
					const provisional = { ...pr, detailsPending: true, jira: { key: "ABC-421", status: null } };
					await publish?.({ ...queue, pulls: [provisional] });
					await details.promise;
					return { ...queue, pulls: [{ ...provisional, detailsPending: false }] };
				},
				jira: async () => {
					await jira.promise;
					return { results: [{ key: "ABC-421", status: "Testing" }], unavailable: false };
				},
				herdr: async (pulls) => {
					if (pulls.some((pull) => pull.bucket === "mine")) await herdr.promise;
					return { available: true, rows: [] };
				},
			}),
		);
		const world = await kindServer({ name: prQueue.name, root, server }, QueueTool, context);
		try {
			const principal = await owner(world, context);
			await world.host.root(
				async (ctx) => {
					const held = await ctx.get(ReviewQueue, {});
					const myLoad = held.load({ bucket: "mine", force: false }, ctx);
					try {
						const preview = await until(
							held.mine,
							(tab) => !!tab.queue?.pulls[0]?.detailsPending,
							within("GitHub previews", ctx),
						);
						assert.equal(preview.githubLoading, true);
						assert.deepEqual(reads, ["mine"]);
						await held.load({ bucket: "review", force: false }, ctx);
						assert.deepEqual(
							held.review.value.queue?.pulls.map(({ id }) => id),
							[other.id],
						);
						details.resolve();
						const primary = await until(
							held.mine,
							(tab) => !tab.githubLoading && tab.herdrLoading,
							within("GitHub details", ctx),
						);
						assert.equal(primary.jiraLoading, true);
						assert.equal(primary.queue?.pulls[0]?.ci, "pass");
						herdr.resolve();
						const enriched = await until(
							held.mine,
							(tab) => tab.herdr?.available === true,
							within("Herdr result", ctx),
						);
						assert.equal(enriched.jiraLoading, true);
						assert.equal(enriched.queue?.pulls[0]?.jira?.status, null);
					} finally {
						details.resolve();
						herdr.resolve();
						jira.resolve();
						await myLoad;
					}
					assert.equal(held.mine.value.queue?.pulls[0]?.jira?.status, "Testing");
				},
				context,
				{ principal },
			);
		} finally {
			await world.close();
		}
	},
);

it(
	"paints cached Jira hits and misses first, refreshes stale data, and reuses the refreshed cache after reload",
	{ timeout: 15_000 },
	async () => {
		const clock = Date.now();
		const release = Promise.withResolvers<void>();
		const calls: string[][] = [];
		const one = { ...pr, jira: { key: "ABC-421", status: null } };
		const two = { ...one, id: `${pr.id}-two`, jira: { key: "ABC-22", status: null } };
		const server = defineFacet((host) =>
			serve(host, {
				follow,
				risks: async () => ({ results: [], unavailable: false }),
				now: () => clock,
				github: async (_bucket, publish) => {
					const snapshot = { ...queue, pulls: [one, two] };
					await publish?.(snapshot);
					return snapshot;
				},
				jira: async (keys) => {
					calls.push([...keys]);
					await release.promise;
					return {
						results: [
							{ key: "ABC-421", status: "Testing" },
							{ key: "ABC-22", status: null },
						],
						unavailable: false,
					};
				},
				herdr: async () => ({ available: true, rows: [] }),
			}),
		);
		const world = await kindServer({ name: prQueue.name, root, server }, QueueTool, context);
		try {
			await world.host.root(async (ctx) => {
				const cache = await ctx.get(JiraCache, {});
				await cache.put(
					{
						checkedAt: clock - JIRA_FRESH - 1,
						results: [
							{ key: "ABC-421", status: "To Do" },
							{ key: "ABC-22", status: null },
						],
					},
					ctx,
				);
			}, context);
			const principal = await owner(world, context);
			await world.host.root(
				async (ctx) => {
					const feed = await ctx.get(ReviewQueue, {});
					const running = feed.load({ bucket: "mine", force: false }, ctx);
					try {
						const early = await until(feed.mine, (tab) => Boolean(tab.queue), within("cached Jira rows", ctx));
						assert.equal(early.queue?.pulls[0]?.jira?.status, "To Do");
						assert.equal(early.queue?.pulls[1]?.jira?.missing, true);
					} finally {
						release.resolve();
						await running;
					}
					assert.equal(feed.mine.value.queue?.pulls[0]?.jira?.status, "Testing");
				},
				context,
				{ principal },
			);
			assert.deepEqual(calls, [["ABC-421", "ABC-22"]]);
			await world.reload();
			await world.host.root(
				async (ctx) => {
					const feed = await ctx.get(ReviewQueue, {});
					await feed.load({ bucket: "mine", force: false }, ctx);
					assert.equal(feed.mine.value.queue?.pulls[0]?.jira?.status, "Testing");
					assert.equal(feed.mine.value.queue?.pulls[1]?.jira?.missing, true);
				},
				context,
				{ principal },
			);
			assert.equal(calls.length, 1, "fresh hits and misses don't refetch on open");
		} finally {
			release.resolve();
			await world.close();
		}
	},
);

it("purges Jira cache rows by last use, for both found and missing tickets", async () => {
	const start = Date.now();
	let clock = start;
	const server = defineFacet((host) =>
		serve(host, {
			follow,
			now: () => clock,
		}),
	);
	const world = await kindServer({ name: prQueue.name, root, server }, QueueTool, context);
	try {
		await world.host.root(async (ctx) => {
			const cache = await ctx.get(JiraCache, {});
			await cache.put(
				{
					checkedAt: start,
					results: [
						{ key: "ABC-1", status: "In Progress" },
						{ key: "ABC-2", status: null },
						{ key: "ABC-3", status: "To Do" },
						{ key: "ABC-4", status: null },
					],
				},
				ctx,
			);
			clock = start + JIRA_RETENTION / 2;
			assert.equal((await cache.use({ keys: ["ABC-3", "ABC-4"] }, ctx)).length, 2);
			clock = start + JIRA_RETENTION + 1;
			await cache.purge({}, ctx);
			// Move the test clock back: if rows had only been filtered on read, they'd be visible again.
			clock = start;
			assert.deepEqual(
				(await cache.use({ keys: ["ABC-1", "ABC-2", "ABC-3", "ABC-4"] }, ctx)).map((row) => [row.key, row.status]),
				[
					["ABC-3", "To Do"],
					["ABC-4", null],
				],
			);
		}, context);
	} finally {
		await world.close();
	}
});

it(
	"restores the last complete card snapshot before GitHub answers, and keeps it when refresh fails",
	{ timeout: 15_000 },
	async () => {
		let nextRead: Promise<Queue> | undefined;
		const server = defineFacet((host) =>
			serve(host, {
				follow,
				risks: async () => ({ results: [], unavailable: false }),
				github: async (bucket) => nextRead ?? forTab(bucket),
				jira: async () => ({ results: [{ key: "ABC-421", status: "Testing" }], unavailable: false }),
				herdr: async () => ({ available: true, rows: [] }),
			}),
		);
		const world = await kindServer({ name: prQueue.name, root, server }, QueueTool, context);
		try {
			const principal = await owner(world, context);
			await world.host.root(
				async (ctx) => {
					const feed = await ctx.get(ReviewQueue, {});
					await feed.load({ bucket: "mine", force: false }, ctx);
					assert.equal(feed.mine.value.cached, false);
				},
				context,
				{ principal },
			);
			await world.reload();
			const failed = Promise.withResolvers<Queue>();
			nextRead = failed.promise;
			await world.host.root(
				async (ctx) => {
					const feed = await ctx.get(ReviewQueue, {});
					const refreshing = feed.load({ bucket: "mine", force: false }, ctx);
					try {
						const cached = await until(feed.mine, (tab) => tab.cached, within("cached cards before GitHub", ctx));
						assert.equal(cached.githubLoading, true);
						assert.equal(cached.queue?.pulls[0]?.id, pr.id);
						assert.equal(cached.queue?.pulls[0]?.ci, "pass");
						assert.equal(cached.queue?.pulls[0]?.jira?.status, "Testing");
						assert.equal(feed.review.value.queue, null);
					} finally {
						failed.reject(new Error("GitHub offline"));
						await refreshing;
					}
					assert.ok(feed.mine.value.githubError);
					assert.equal(feed.mine.value.cached, true);
					nextRead = Promise.resolve({ ...queue, updated: Date.now() as Queue["updated"], pulls: [] });
					await feed.load({ bucket: "mine", force: true }, ctx);
					assert.deepEqual(feed.mine.value.queue?.pulls, []);
					assert.equal(feed.mine.value.cached, false);
				},
				context,
				{ principal },
			);
			await world.host.root(async (ctx) => {
				const cache = await ctx.get(CardCache, {});
				assert.deepEqual((await cache.use({ person: principal.person, bucket: "mine" }, ctx))?.pulls, []);
			}, context);
		} finally {
			await world.close();
		}
	},
);

it("scopes card snapshots by owner and tab, and purges them after 30 days of inactivity", async () => {
	const start = Date.now();
	let clock = start;
	const server = defineFacet((host) =>
		serve(host, {
			follow,
			now: () => clock,
		}),
	);
	const world = await kindServer({ name: prQueue.name, root, server }, QueueTool, context);
	try {
		const { person: who } = await owner(world, context);
		const guest = await person(world, { name: "Another person" }, context);
		await world.host.root(async (ctx) => {
			const cards = await ctx.get(CardCache, {});
			await cards.put({ person: who, bucket: "mine", queue: forTab("mine") }, ctx);
			await cards.put({ person: who, bucket: "review", queue: forTab("review") }, ctx);
			assert.equal(await cards.use({ person: guest.person, bucket: "mine" }, ctx), null);
			assert.equal(await cards.use({ person: who, bucket: "mine", login: "new-account" }, ctx), null);
			clock += CARD_RETENTION / 2;
			assert.equal((await cards.use({ person: who, bucket: "review" }, ctx))?.pulls[0]?.id, other.id);
			clock = start + CARD_RETENTION + 1;
			await cards.purge({}, ctx);
			clock = start;
			assert.equal(await cards.use({ person: who, bucket: "mine" }, ctx), null);
			assert.equal((await cards.use({ person: who, bucket: "review" }, ctx))?.pulls[0]?.id, other.id);
		}, context);
	} finally {
		await world.close();
	}
});

it(
	"caches risk assessments across reload and manual refresh, refetching only when the level label changes",
	{ timeout: 15_000 },
	async () => {
		let calls = 0;
		const h = "approved" as const;
		let label: "L4" | "L5" | null = "L4";
		let waitJira: Promise<void> | undefined;
		const server = defineFacet((host) =>
			serve(host, {
				follow,
				github: async () => ({
					...queue,
					pulls: [
						{
							...pr,
							jira: { key: "ABC-421", status: null },
							...(label ? { risk: { level: label } } : {}),
							gateReviews: { L4: h, L5: "changes" },
						},
					],
				}),
				jira: async () => {
					await waitJira;
					return { results: [{ key: "ABC-421", status: "Testing" }], unavailable: false };
				},
				herdr: async () => ({ available: true, rows: [] }),
				risks: async (pulls, login) => {
					assert.equal(login, queue.login);
					assert.deepEqual(
						pulls.map(({ id }) => id),
						[pr.id],
					);
					calls++;
					const level = pulls[0]?.risk?.level;
					return {
						results: level ? [{ id: pr.id, assessment: { level, commentId: String(calls) } }] : [],
						unavailable: false,
					};
				},
			}),
		);
		const world = await kindServer({ name: prQueue.name, root, server }, QueueTool, context);
		try {
			const principal = await owner(world, context);
			await world.host.root(
				async (ctx) => {
					const feed = await ctx.get(ReviewQueue, {});
					const gate = Promise.withResolvers<void>();
					waitJira = gate.promise;
					const loading = feed.load({ bucket: "mine", force: false }, ctx);
					try {
						const riskFirst = await until(
							feed.mine,
							(tab) => tab.queue?.pulls[0]?.risk?.commentId === "1",
							within("risk before Jira", ctx),
						);
						assert.equal(riskFirst.jiraLoading, true);
						assert.equal(riskFirst.queue?.pulls[0]?.risk?.level, "L4");
						assert.equal(riskFirst.queue?.pulls[0]?.gateReviews?.L4, "approved");
					} finally {
						gate.resolve();
						await loading;
					}
					assert.deepEqual(feed.mine.value.queue?.pulls[0]?.risk, { level: "L4", commentId: "1" });
					assert.equal(feed.mine.value.queue?.pulls[0]?.jira?.status, "Testing");
				},
				context,
				{ principal },
			);
			await world.reload();
			await world.host.root(
				async (ctx) => {
					const feed = await ctx.get(ReviewQueue, {});
					await feed.load({ bucket: "mine", force: false }, ctx);
					assert.equal(calls, 1, "cache hit does not scan GitHub comments again");
					assert.deepEqual(feed.mine.value.queue?.pulls[0]?.risk, { level: "L4", commentId: "1" });
					await feed.load({ bucket: "mine", force: true }, ctx);
					assert.equal(calls, 1, "manual refresh does not refetch when the level label is unchanged");
					assert.deepEqual(feed.mine.value.queue?.pulls[0]?.risk, { level: "L4", commentId: "1" });
					label = "L5";
					await feed.load({ bucket: "mine", force: true }, ctx);
					assert.equal(calls, 2, "refetches comment link when the level label changes");
					assert.deepEqual(feed.mine.value.queue?.pulls[0]?.risk, { level: "L5", commentId: "2" });
					assert.equal(feed.mine.value.queue?.pulls[0]?.gateReviews?.L5, "changes");
					assert.equal(feed.mine.value.queue?.pulls[0]?.jira?.status, "Testing");
					label = null;
					await feed.load({ bucket: "mine", force: true }, ctx);
					assert.equal(calls, 2, "removing the level label does not scan comments");
					assert.equal(feed.mine.value.queue?.pulls[0]?.risk, undefined);
				},
				context,
				{ principal },
			);
			await world.reload();
			await world.host.root(
				async (ctx) => {
					const feed = await ctx.get(ReviewQueue, {});
					await feed.load({ bucket: "mine", force: false }, ctx);
					assert.equal(calls, 2, "removed label stays cleared without scanning comments");
					assert.equal(feed.mine.value.queue?.pulls[0]?.risk, undefined);
				},
				context,
				{ principal },
			);
		} finally {
			await world.close();
		}
	},
);
