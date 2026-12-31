import assert from "node:assert/strict";
import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, memoryLinkPair, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ids, type KindServer, kindServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { withChordHost } from "@earendil-works/pi-roam/v1/worker";
import { KindTools, type SessionObjects } from "@earendil-works/pi-roam/v1/worker/harness";
import { SIZE } from "../board.ts";
import { Board } from "../contract.ts";
import { dotjam } from "../plugin.ts";
import { server } from "../server.ts";
import { Mirror } from "../sync.ts";
import "./frames-folder.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const S1 = ids.session("s1");
const BY = { kind: "plugin", plugin: ids.plugin("test.dotjam") } as const;

let copied: string;
let k: KindServer<typeof Board>;
let workspace: WorkspaceId;
let worker: Awaited<ReturnType<KindServer<typeof Board>["worker"]>>;

// The plugin's folder with no node_modules of its own: this repository installs Pi Roam inside each plugin folder,
// where the build would find the API's published files under the plugin's own root.
before(async () => {
	copied = await mkdtemp(join(tmpdir(), "dotjam-plugin-"));
	await cp(ROOT, copied, {
		recursive: true,
		filter: (src) => !/(^|[/\\])(node_modules|test|assets)([/\\]|$)/.test(src.slice(ROOT.length)),
	});
	await symlink(join(ROOT, "node_modules"), join(copied, "node_modules"), "dir");
});
after(() => rm(copied, { recursive: true, force: true }));
beforeEach(async () => {
	k = await kindServer(
		{ name: dotjam.name, root: copied, server: server(() => new Mirror(async () => {})) },
		Board,
		context,
	);
	workspace = await k.workspace(S1);
	worker = await k.worker(S1);
	// Link the session's worker to the server, as a real worker is linked: the worker's requests are its own.
	const [atWorker, atServer] = memoryLinkPair();
	worker.host.connect(atWorker, { principal: { kind: "server" }, trusted: true }, context);
	k.host.connect(atServer, { principal: { kind: "worker", session: S1 }, trusted: true }, context);
});
afterEach(() => k.close());

/** Board `board` in the session's workspace, which the session's agent is Editor of. */
async function boardInWorkspace() {
	const store = await thingsStore(k.host, context);
	return store.make({ kind: Board.name, name: "DotJam", workspace, input: {}, by: BY }, context);
}

/** Runs the worker facet's tool `name` with `args`, as the session's agent. */
async function run(name: string, args: object) {
	const contributed = (await worker.contributions(KindTools)).flatMap(({ value }) => value);
	const entry = contributed.find(({ kind }) => kind === Board.name);
	assert.ok(entry !== undefined, "the worker facet declares the board kind's tools");
	const tool = entry.tools({} as SessionObjects).find((each) => each.name === name);
	assert.ok(tool !== undefined, `no tool ${name}`);
	return tool.execute(args as never, {} as never, withChordHost(worker.host, context));
}

it("declares its tools for agents", async () => {
	const contributed = (await worker.contributions(KindTools)).flatMap(({ value }) => value);
	const entry = contributed.find(({ kind }) => kind === Board.name);
	assert.ok(entry !== undefined);
	assert.deepEqual(
		entry.tools({} as SessionObjects).map(({ name }) => name),
		["view", "paint", "save-frame", "loop", "frames", "edit-frame"],
	);
	assert.match(entry.description, /DotJam/);
});

it("views and paints the board as the session's agent", async () => {
	const board = await boardInWorkspace();
	const before = await run("view", { board });
	const seen = before.structuredOutput as { pixels: string; status: string };
	assert.equal(seen.pixels.length, SIZE);
	assert.equal(typeof seen.status, "string");
	await run("paint", { board, cells: [0, 1, 52], color: 7 });
	const after = await run("view", { board });
	const expected = [...seen.pixels];
	for (const cell of [0, 1, 52]) expected[cell] = "7";
	assert.equal((after.structuredOutput as { pixels: string }).pixels, expected.join(""));
});

it("builds an animation from saved frames", async () => {
	const board = await boardInWorkspace();
	await run("paint", { board, cells: [0], color: 7 });
	await run("save-frame", { board });
	await run("paint", { board, cells: [0], color: 12 });
	await run("save-frame", { board });
	await run("loop", { board, frames: 2 });
	const seen = (await run("view", { board, reel: true })).structuredOutput as { loop: number; reel: string[] };
	assert.equal(seen.loop, 2);
	assert.deepEqual(
		seen.reel.map((frame) => frame[0]),
		["7", "c"],
	);
	const { frames } = (await run("frames", { board })).structuredOutput as {
		frames: { frame: string; pixels: string }[];
	};
	await run("edit-frame", { board, frame: frames.at(-1)!.frame, cells: [0], color: 9 });
	const after = (await run("view", { board, reel: true })).structuredOutput as { pixels: string; reel: string[] };
	assert.equal(after.reel[1]?.[0], "9");
	assert.equal(after.pixels[0], "c");
	await run("loop", { board, frames: 0 });
	assert.equal(((await run("view", { board })).structuredOutput as { loop: number }).loop, 0);
});

it("still views as a viewer and refuses paint", async () => {
	const board = await boardInWorkspace();
	const store = await thingsStore(k.host, context);
	await store.setRole(
		{ workspace, party: { kind: "agent", session: S1 }, role: "viewer", source: BY, by: BY },
		context,
	);
	const viewed = await run("view", { board });
	assert.equal(typeof (viewed.structuredOutput as { pixels?: string }).pixels, "string");
	await assert.rejects(run("paint", { board, cells: [0], color: 7 }), (error: Error) =>
		error.message.includes(`you may read ${board} but not draw it`),
	);
});
