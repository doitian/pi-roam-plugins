// The inbox on a real server host against a stand-in hc-inbox server: the lists live from its events, the connection made
// again, how many messages wait for the person, the configuration's changes, and nothing left running after a reload.

import assert from "node:assert/strict";
import fs, { type FSWatcher } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type Reference, type ThingId, until } from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { InboxKind } from "../contract.ts";
import { InboxFollower } from "../follower.ts";
import { endpointKey, forgetConfig } from "../hc.ts";
import { hcInboxPlugin } from "../plugin.ts";
import inboxServer from "../server.ts";
import type { Lists } from "../tabs.ts";
import type { InboxDelta, Message, Snapshot } from "../types.ts";
import { HcServer, type Version } from "./hc-server.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const linear = { id: "l1", identifier: "ABC-1", url: "https://linear.app/x/ABC-1", linked: true };

const message = (id: string, more: Partial<Message> = {}): Message => ({
	id,
	version: 1,
	status: "pending",
	source: "cli",
	subscribers: [],
	title: id,
	body: "",
	payload: { secret: id },
	labels: [],
	questions: [],
	answers: [],
	created: "2026-01-01T00:00:00Z",
	updated: "2026-01-01T00:00:00Z",
	...more,
});

let folder: string;
let hc: HcServer;
let k: KindServer<typeof InboxKind> | undefined;
const VARIABLES = ["XDG_CONFIG_HOME", "XDG_RUNTIME_DIR", "HC_INBOX_SOCKET", "HC_INBOX_URL"] as const;
const before = new Map(VARIABLES.map((name) => [name, process.env[name]]));

beforeEach(async () => {
	// Short: a Unix socket's path has at most about 100 characters.
	folder = await mkdtemp(path.join(os.tmpdir(), "hci-"));
	for (const name of VARIABLES) delete process.env[name];
	process.env.XDG_CONFIG_HOME = folder;
	// Else a test without a configured socket reaches the hc-inbox server of whoever runs it.
	process.env.XDG_RUNTIME_DIR = folder;
	process.env.HC_INBOX_SOCKET = path.join(folder, "a.sock");
});
afterEach(async () => {
	mock.restoreAll();
	syncBuiltinESMExports();
	await k?.close();
	k = undefined;
	await hc.stop();
	for (const [name, value] of before) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
	await rm(folder, { recursive: true, force: true });
});

async function start(version: Version, messages: Message[] = [], listening = true) {
	hc = new HcServer(path.join(folder, "a.sock"), version);
	hc.messages = messages;
	if (listening) await hc.listen();
	k = await kindServer({ name: hcInboxPlugin.name, root, server: inboxServer }, InboxKind, context);
	return k;
}

type Ref = Reference<typeof InboxKind.contract>;

async function seededThing(server: KindServer<typeof InboxKind>): Promise<ThingId> {
	return server.host.root(async (ctx) => {
		const one = await ctx.get(OneThing, { kind: InboxKind.name });
		return until(one.thing, (thing) => thing !== "", within("the seeded inbox", ctx));
	}, context);
}

/** Runs `fn` with the inbox held by a person: `lists` waits for lists that fit, `heard` has the events. */
async function holding(
	server: KindServer<typeof InboxKind>,
	fn: (view: {
		ref: Ref;
		heard: InboxDelta[];
		inbox: (what: string, fits: (now: Snapshot | null) => boolean) => Promise<Snapshot | null>;
		lists: (what: string, fits: (now: Lists) => boolean) => Promise<Lists>;
		refresh: () => Promise<Snapshot>;
		waiting: (wanted: number) => Promise<unknown>;
	}) => Promise<void>,
) {
	const ann = await server.person("Ann");
	await server.holding(ann, server.pi, await seededThing(server), async (ref, ctx) => {
		const heard: InboxDelta[] = [];
		await ref.changed!.on(({ value }) => heard.push(value as InboxDelta), ctx);
		const inbox = async (what: string, fits: (now: Snapshot | null) => boolean) =>
			(await until(ref.inbox!, (now) => fits(now as Snapshot | null), within(what, ctx))) as Snapshot | null;
		await fn({
			ref,
			heard,
			inbox,
			lists: async (what, fits) => (await inbox(what, (now) => now?.ok === true && fits(now))) as Lists,
			refresh: async () => (await ref.snapshot!({}, ctx)) as Snapshot,
			waiting: (wanted) => until(ref.waiting!, (now) => now === wanted, within(`${wanted} waiting`, ctx)),
		});
	});
}

/** Waits for something no reference tells of. */
async function eventually(what: string, holds: () => boolean | Promise<boolean>) {
	const end = Date.now() + 20_000;
	while (!(await holds())) {
		assert.ok(Date.now() < end, `waited for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

const ids = (list: Message[]) => list.map(({ id }) => id);
const streamed = () => hc.requests.filter((url) => url.startsWith("/v1/events"));

for (const version of ["0.8.0", "0.7.0"] as const) {
	describe(`with hc-inbox-server ${version}`, () => {
		it("has the lists and follows what happens to messages", async () => {
			const server = await start(version, [message("a"), message("b", { status: "triage" })]);
			await holding(server, async ({ lists, heard, ref }) => {
				const first = await lists("the lists", () => true);
				assert.deepEqual([ids(first.pending), ids(first.triage)], [["a"], ["b"]]);
				assert.ok(!("payload" in first.pending[0]!) && !("history" in first.pending[0]!));
				await eventually("the stream", () => hc.streams.size === 1);

				hc.put(message("c"), { event: "created" });
				const created = await lists("the new message", (now) => now.pending.length === 2);
				assert.deepEqual([ids(created.pending), created.health.counts.pending], [["c", "a"], 2]);
				assert.ok(!("payload" in created.pending[0]!) && !("history" in created.pending[0]!));

				hc.put(message("a", { status: "done", version: 2, resolution: "answered" }), {
					event: "answered",
					done: true,
				});
				const done = await lists("the answered message", (now) => now.done.length === 1);
				assert.deepEqual([ids(done.pending), ids(done.done)], [["c"], ["a"]]);
				assert.deepEqual([done.health.counts.pending, done.health.counts.done], [1, 1]);

				hc.put(message("a", { status: "done", version: 2 }), { event: "delivered", ok: true });
				await eventually("the delivery", () => heard.length === 3);
				assert.deepEqual(
					heard.map((delta) => delta.kind === "message" && [delta.message.id, delta.change.event]),
					[
						["c", "created"],
						["a", "answered"],
						["a", "delivered"],
					],
				);
				assert.ok(ref.granted.has("read"));
			});
			assert.equal(
				hc.requests.some((url) => url.includes("omit_payload")),
				version === "0.8.0",
			);
			assert.deepEqual(server.world.errors, []);
		});

		it("tells how many messages wait, without the lists, to who asks for that alone", async () => {
			const server = await start(version, [message("tracked", { linear })]);
			const principal = await server.person("Ann");
			const thing = await seededThing(server);
			// Held as the rail's badge does: `holding` follows every member.
			const asBadge = async (fn: (ref: Ref, ctx: typeof context) => Promise<void>) =>
				server.host.root(
					async (ctx) => fn((await ctx.get(InboxKind.contract, { workspace: server.pi, thing })) as Ref, ctx),
					context,
					{ principal },
				);
			await asBadge(async (ref, ctx) => {
				const waiting = (wanted: number) =>
					until(ref.waiting!, (now) => now === wanted, within(`${wanted} waiting`, ctx));
				await eventually("the stream", () => hc.streams.size === 1);
				await waiting(0);
				hc.put(message("a"), { event: "created" });
				hc.put(message("b"), { event: "created" });
				await waiting(2);
				hc.put(message("a", { linear, version: 2 }), { event: "linear" });
				await waiting(1);
				hc.put(message("b", { status: "done", version: 2 }), { event: "answered", done: true });
				await waiting(0);
				hc.put(message("c"), { event: "created" });
				await waiting(1);
				// Nothing has followed the lists here, so none came.
				assert.throws(() => ref.inbox!.value, /only while something follows it/);
				await until(ref.inbox!, (now) => (now as Snapshot | null)?.ok === true, within("the lists", ctx));

				await hc.stop();
				await until(ref.inbox!, (now) => (now as Snapshot | null)?.ok === false, within("the server away", ctx));
				assert.equal(ref.waiting!.value, 1, "what waited still does");
			});
			assert.deepEqual(server.world.errors, []);
		});
	});
}

it("drops messages deleted for good, and counts them no more", async () => {
	const server = await start("0.8.0", [message("a"), message("b", { status: "done" })]);
	await holding(server, async ({ lists, heard, waiting }) => {
		await waiting(1);
		await eventually("the stream", () => hc.streams.size === 1);
		hc.purge("a", "b");
		const now = await lists("the purge", ({ pending }) => pending.length === 0);
		assert.deepEqual([now.done, now.health.last_seq], [[], 1]);
		await eventually("the event", () => heard.length === 1);
		assert.deepEqual(heard, [{ kind: "purged", seq: 1, ids: ["a", "b"] }]);
		await waiting(0);
	});
});

it("misses nothing that happens while the lists are read", async () => {
	const gate = Promise.withResolvers<void>();
	hc = new HcServer(path.join(folder, "a.sock"), "0.8.0");
	hc.gate = gate.promise;
	await hc.listen();
	k = await kindServer({ name: hcInboxPlugin.name, root, server: inboxServer }, InboxKind, context);
	await holding(k, async ({ lists }) => {
		await eventually("the lists asked for", () => hc.requests.some((url) => url.startsWith("/v1/messages")));
		hc.put(message("a"), { event: "created" });
		gate.resolve();
		const now = await lists("the message", ({ health }) => health.last_seq === 1);
		assert.deepEqual([ids(now.pending), streamed()], [["a"], ["/v1/events?after=0&omit_payload=true"]]);
	});
});

it("goes on after the last event once the stream drops, and tells what it missed", async () => {
	const server = await start("0.8.0");
	await holding(server, async ({ lists, heard }) => {
		await eventually("the stream", () => hc.streams.size === 1);
		hc.put(message("a"), { event: "created" });
		await lists("the first message", ({ pending }) => pending.length === 1);
		hc.dropStreams();
		await eventually("the drop", () => hc.streams.size === 0);
		hc.put(message("b"), { event: "created" });
		await lists("the second message", ({ pending }) => pending.length === 2);
		await eventually("both events", () => heard.length === 2);
		assert.deepEqual(streamed(), ["/v1/events?after=0&omit_payload=true", "/v1/events?after=1&omit_payload=true"]);
	});
});

it("says that the server can't be reached, and comes back with it", async () => {
	const server = await start("0.8.0", [message("a")], false);
	await holding(server, async ({ inbox, lists, refresh, waiting }) => {
		const down = await inbox("the failure", (now) => now?.ok === false);
		assert.match(down?.ok === false ? down.error : "", /cannot reach hc-inbox/);
		await hc.listen();
		await lists("the lists", ({ pending }) => pending.length === 1);
		await waiting(1);
		await hc.stop();
		await inbox("the failure again", (now) => now?.ok === false);
		await waiting(1);
		await hc.listen();
		const refreshed = await refresh();
		assert.ok(refreshed.ok && refreshed.pending.length === 1, "a refresh doesn't wait for the next try");
	});
});

it("reads the lists again when asked", async () => {
	const server = await start("0.8.0");
	await holding(server, async ({ refresh, lists }) => {
		await eventually("the stream", () => hc.streams.size === 1);
		hc.messages = [message("unannounced")];
		const answers = await Promise.all([refresh(), refresh()]);
		for (const answer of answers) assert.deepEqual(answer.ok && ids(answer.pending), ["unannounced"]);
		await lists("the same in the state", ({ pending }) => pending.length === 1);
		await eventually("one stream", () => hc.streams.size === 1);
	});
});

it("follows the configuration: the bots to forward to, and another server", async () => {
	delete process.env.HC_INBOX_SOCKET;
	const config = path.join(folder, "hc-inbox");
	const settings = (name: string) =>
		writeFile(path.join(config, "server.toml"), `socket = "${path.join(folder, name)}"\n`);
	await mkdir(config);
	await settings("a.sock");
	const server = await start("0.8.0", [message("a")]);
	const other = new HcServer(path.join(folder, "b.sock"), "0.8.0");
	other.messages = [message("elsewhere")];
	await other.listen();
	try {
		await holding(server, async ({ lists }) => {
			await lists("the lists", ({ pending }) => pending[0]?.id === "a");
			const bot = path.join(config, "bots", "triage");
			await mkdir(bot, { recursive: true });
			await writeFile(path.join(bot, "bot.toml"), "");
			await writeFile(path.join(bot, "SOUL.md"), "");
			await lists("the bot", ({ suggestions }) => suggestions.includes("bot:triage"));
			await settings("b.sock");
			await lists("the other server", ({ pending }) => pending[0]?.id === "elsewhere");
			await eventually("the first one left", () => hc.streams.size === 0);
		});
	} finally {
		await k?.close();
		k = undefined;
		await other.stop();
	}
});

it("starts with server.toml as it is, not as it was read before", async () => {
	delete process.env.HC_INBOX_SOCKET;
	forgetConfig();
	await endpointKey();
	await mkdir(path.join(folder, "hc-inbox"));
	await writeFile(path.join(folder, "hc-inbox", "server.toml"), `socket = "${path.join(folder, "a.sock")}"\n`);
	hc = new HcServer(path.join(folder, "a.sock"), "0.8.0");
	await hc.listen();
	const published: Snapshot[] = [];
	const output = { publish: (now: Snapshot) => void published.push(now), emit: () => {}, report: () => {} };
	const stop = new AbortController();
	const running = new InboxFollower(output).run(stop.signal);
	try {
		await eventually("an answer", () => published.length > 0);
		assert.equal(published[0]?.ok, true);
	} finally {
		stop.abort();
		await running;
	}
});

it("follows a server.toml that is a link", async () => {
	delete process.env.HC_INBOX_SOCKET;
	const target = path.join(folder, "dotfiles", "inbox.toml");
	const settings = (name: string) => writeFile(target, `socket = "${path.join(folder, name)}"\n`);
	await mkdir(path.dirname(target));
	await mkdir(path.join(folder, "hc-inbox"));
	await settings("a.sock");
	await symlink(target, path.join(folder, "hc-inbox", "server.toml"));
	const server = await start("0.8.0", [message("a")]);
	await holding(server, async ({ lists, inbox }) => {
		await lists("the lists", ({ pending }) => pending[0]?.id === "a");
		await eventually("the stream", () => hc.streams.size === 1);
		await settings("nowhere.sock");
		await inbox("the other server", (now) => now?.ok === false);
	});
});

it("counts right what happens while the lists of 0.7 are read", async () => {
	const gate = Promise.withResolvers<void>();
	hc = new HcServer(path.join(folder, "a.sock"), "0.7.0");
	hc.gate = gate.promise;
	await hc.listen();
	k = await kindServer({ name: hcInboxPlugin.name, root, server: inboxServer }, InboxKind, context);
	await holding(k, async ({ lists }) => {
		await eventually("the lists asked for", () => hc.requests.some((url) => url.startsWith("/v1/messages")));
		hc.put(message("a"), { event: "created" });
		gate.resolve();
		const now = await lists("the message", ({ pending }) => pending.length === 1);
		assert.deepEqual([now.health.last_seq, now.health.counts.pending], [1, 1]);
	});
});

it("finds out what 0.7 deleted for good without telling", async () => {
	hc = new HcServer(path.join(folder, "a.sock"), "0.7.0");
	hc.messages = [message("a"), message("b")];
	await hc.listen();
	const published: Snapshot[] = [];
	const output = { publish: (now: Snapshot) => void published.push(now), emit: () => {}, report: () => {} };
	const stop = new AbortController();
	const running = new InboxFollower(output, 50).run(stop.signal);
	try {
		await eventually("the stream", () => hc.streams.size === 1);
		hc.purge("a");
		await eventually("the lists read again", () => {
			const now = published.at(-1);
			return now?.ok === true && ids(now.pending).join() === "b" && now.health.counts.pending === 1;
		});
	} finally {
		stop.abort();
		await running;
	}
});

it("leaves no stream behind after a reload, nor once stopped", async () => {
	await mkdir(path.join(folder, "hc-inbox", "bots"), { recursive: true });
	const opened: FSWatcher[] = [];
	const closed = new Set<FSWatcher>();
	const { watch } = fs;
	mock.method(fs, "watch", (...args: Parameters<typeof watch>) => {
		const watcher = watch(...args);
		opened.push(watcher);
		watcher.once("close", () => closed.add(watcher));
		return watcher;
	});
	syncBuiltinESMExports();
	const server = await start("0.8.0", [message("a")]);
	await eventually("the stream", () => hc.streams.size === 1);
	for (const times of [2, 3]) {
		await server.reload();
		await eventually("the next stream", () => streamed().length === times && hc.streams.size === 1);
	}
	await server.close();
	k = undefined;
	await eventually("no stream", () => hc.streams.size === 0);
	const asked = hc.requests.length;
	await new Promise((resolve) => setTimeout(resolve, 700));
	assert.equal(hc.requests.length, asked, "nothing connects again");
	assert.ok(opened.length >= 6, "each generation watched both folders");
	assert.equal(closed.size, opened.length);
	assert.deepEqual(server.world.errors, []);
});
