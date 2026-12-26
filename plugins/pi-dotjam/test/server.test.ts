import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	memoryLinkPair,
	type PersonId,
	type PiRoamPrincipal,
	ThingPlace,
	until,
} from "@earendil-works/pi-roam/v1";
import { callerKey } from "@earendil-works/pi-roam/v1/server";
import { ids, kindServer, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { FIRST_LIGHT } from "../board.ts";
import { Board, BoardPresence, type Cursor, TheBoard } from "../contract.ts";
import { dotjam } from "../plugin.ts";
import { server } from "../server.ts";
import { Mirror } from "../sync.ts";

it("merges two painters, mirrors their work, and denies writes to spectators", async () => {
	const sent: string[] = [];
	const k = await kindServer(
		{
			name: dotjam.name,
			root: fileURLToPath(new URL("../", import.meta.url)),
			server: server(
				() =>
					new Mirror(async (frames) => {
						sent.push(frames.at(-1)!.pixels);
					}),
			),
		},
		Board,
		context,
	);
	try {
		const board = await k.thingIn(k.pi);
		const a = await k.person("A"),
			b = await k.person("B"),
			v = await k.person("V");
		for (const who of [a, b, v])
			await k.role(k.pi, board, { kind: "person", person: who.person }, who === v ? "viewer" : "participant");
		await k.holding(v, k.pi, board, async (view, ctx) => {
			assert.equal(view.paint, undefined);
			await until(view.pixels!, (s) => s === FIRST_LIGHT, within("ready", ctx));
			await Promise.all(
				[a, b].map((who, i) =>
					k.holding(who, k.pi, board, async (ref, call) => {
						assert.equal(ref.clear, undefined);
						await ref.paint!({ cells: [i], color: 7 + i }, call);
					}),
				),
			);
			await until(view.pixels!, (s) => s.startsWith("78"), within("merged", ctx));
			await until(
				view.status!,
				(s) => s === "Synced" && sent.at(-1)?.startsWith("78") === true,
				within("sent", ctx),
			);
		});
	} finally {
		await k.close();
	}
});

it("gives a session's agent draw on a board but keeps clear people-only", async () => {
	const k = await kindServer(
		{
			name: dotjam.name,
			root: fileURLToPath(new URL("../", import.meta.url)),
			server: server(() => new Mirror(async () => {})),
		},
		Board,
		context,
	);
	try {
		const session = ids.session("s1");
		const workspace = await k.workspace(session);
		const board = await k.thingIn(workspace);
		const agent = { kind: "worker", session } as const;
		const ticks = await k.granted(agent, workspace, board);
		assert.ok(ticks.includes("paint"));
		assert.ok(!ticks.includes("clear"));
		await k.holding(agent, workspace, board, async (ref) => {
			assert.equal(typeof ref.paint, "function");
			assert.equal(ref.clear, undefined);
		});
	} finally {
		await k.close();
	}
});

it("lists who has the board open to its readers only", async () => {
	const k = await kindServer(
		{
			name: dotjam.name,
			root: fileURLToPath(new URL("../", import.meta.url)),
			server: server(() => new Mirror(async () => {})),
		},
		Board,
		context,
	);
	try {
		const board = await k.thingIn(k.pi);
		const ada = await k.person("Ada"),
			bo = await k.person("Bo"),
			vi = await k.person("Vi"),
			oz = await k.person("Oz");
		for (const [who, role] of [
			[ada, "participant"],
			[bo, "participant"],
			[vi, "viewer"],
			[oz, "none"],
		] as const)
			await k.role(k.pi, board, { kind: "person", person: who.person }, role);
		// A page of someone, on a host of its own linked to the server: holding the presence is being here.
		const pageErrors: unknown[] = [];
		const open = async (who: { readonly person: PersonId; readonly name: string }) => {
			const page = createHost<PiRoamPrincipal>({
				principalKey: callerKey,
				onError: (error) => void pageErrors.push(error),
			});
			const [toServer, fromPage] = memoryLinkPair();
			k.host.accept(fromPage, { principal: { kind: "person", person: who.person, name: who.name } }, context);
			page.connect(toServer, { principal: { kind: "server" } }, context);
			await page.load([], context);
			return page;
		};
		const a = await open(ada),
			b = await open(bo),
			v = await open(vi),
			o = await open(oz);
		let openBo = true;
		try {
			const seen = await a.get(BoardPresence, { workspace: k.pi, board }, context);
			await until(
				seen.here!,
				(rows) => rows.length === 1 && rows[0]!.person === ada.person && rows[0]!.name === "Ada",
				within("Ada here", context),
			);
			const fromBo = await b.get(BoardPresence, { workspace: k.pi, board }, context);
			await until(
				seen.here!,
				(rows) => rows.map((row) => row.name).join() === "Ada,Bo",
				within("Bo joins", context),
			);
			await until(fromBo.here!, (rows) => rows.length === 2, within("Bo sees both", context));
			// Bo's pointer goes to the others with the board open, who and where stamped by the server.
			const heard: Cursor[] = [];
			let wake: (() => void) | undefined;
			const subscription = await seen.cursor!.on(({ value }) => {
				heard.push(value);
				wake?.();
			}, context);
			const nextHeard = (count: number) =>
				heard.length >= count
					? Promise.resolve()
					: new Promise<void>((resolve) => {
							wake = () => {
								if (heard.length >= count) {
									wake = undefined;
									resolve();
								}
							};
						});
			await fromBo.point!({ cell: 42 }, context);
			await nextHeard(1);
			assert.deepEqual(heard[0], { who: bo.person, name: "Bo", cell: 42 });
			await fromBo.point!({ cell: null }, context);
			await nextHeard(2);
			assert.deepEqual(heard[1], { who: bo.person, name: "Bo", cell: null });
			subscription.stop();
			// A viewer reads the board, so is here too; someone with no role reads nothing, so is not.
			await v.get(BoardPresence, { workspace: k.pi, board }, context);
			await until(
				seen.here!,
				(rows) => rows.map((row) => row.name).join() === "Ada,Bo,Vi",
				within("Vi joins", context),
			);
			await refused(o.get(BoardPresence, { workspace: k.pi, board }, context));
			// Bo closes the board: Bo is gone, and the others stay.
			await b.close(context);
			openBo = false;
			await until(
				seen.here!,
				(rows) => rows.map((row) => row.name).join() === "Ada,Vi",
				within("Bo leaves", context),
			);
		} finally {
			if (openBo) await b.close(context);
			for (const page of [a, v, o]) await page.close(context);
		}
		assert.deepEqual(pageErrors, []);
	} finally {
		await k.close();
	}
});

it("lets a guest of the board alone find it from the app", async () => {
	const k = await kindServer(
		{
			name: dotjam.name,
			root: fileURLToPath(new URL("../", import.meta.url)),
			server: server(() => new Mirror(async () => {})),
		},
		Board,
		context,
	);
	try {
		// Someone with a role elsewhere, and in Pi on the board only, as an invite to it gives.
		const elsewhere = await k.workspace(ids.session("s1"));
		const guest = await k.person("Guest", elsewhere),
			other = await k.person("Other", elsewhere);
		const open = async (who: { readonly person: PersonId; readonly name: string }) => {
			const page = createHost<PiRoamPrincipal>({ principalKey: callerKey, onError: () => {} });
			const [toServer, fromPage] = memoryLinkPair();
			k.host.accept(fromPage, { principal: { kind: "person", person: who.person, name: who.name } }, context);
			page.connect(toServer, { principal: { kind: "server" } }, context);
			await page.load([], context);
			return page;
		};
		const a = await open(guest),
			b = await open(other);
		try {
			const the = await a.get(TheBoard, {}, context);
			const board = await until(the.board, (id) => id !== "", within("the seeded board", context));
			await k.role(k.pi, board, { kind: "person", person: guest.person }, "participant");
			const place = await a.get(ThingPlace, { thing: board }, context);
			assert.equal(place.workspace.value, k.pi);
			const held = await a.get(Board.contract, { workspace: place.workspace.value, thing: board }, context);
			assert.equal(typeof held.paint, "function");
			await refused(b.get(ThingPlace, { thing: board }, context));
		} finally {
			for (const page of [a, b]) await page.close(context);
		}
	} finally {
		await k.close();
	}
});
