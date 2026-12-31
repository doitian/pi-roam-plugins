import assert from "node:assert/strict";
import { it } from "node:test";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as context,
	deny,
	type FacetHost,
	type PersonId,
	type PiRoamPrincipal,
	ThingPlace,
} from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import {
	pageStandIns,
	type StandIn,
	type StandInValue,
	standIn,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { BLANK, paint, WIDTH } from "../board.ts";
import { Board, BoardPresence, type Cursor, DotJamApp, TheBoard } from "../contract.ts";
import web from "../web.tsx";

function Page() {
	return <PageView current page={usePageView()} />;
}

/** What a presence stand-in records: the cells the page pointed at, and the emitter of its cursor events. */
type PresenceStand = {
	readonly sent?: (number | null)[];
	readonly emit?: { current?: (cursor: Cursor) => void };
};

/** Who has the board open, and their pointers, as a page stand-in serves it. */
function presence(here: StandInValue<{ person: PersonId; name: string }[]>, stand: PresenceStand = {}): StandIn {
	return {
		serve: (host: FacetHost<PiRoamPrincipal>) =>
			void host.serve(
				BoardPresence,
				(_params, _principal, _admitted, self) => {
					const cursor = self.events<Cursor>();
					if (stand.emit !== undefined) stand.emit.current = (value) => cursor.emit(value);
					return {
						here: here.watch(self),
						cursor,
						point: async ({ cell }) => {
							stand.sent?.push(cell);
							return null;
						},
					};
				},
				{ admit: () => constant(allow({})) },
			),
	};
}

/** The saved frames, and how many of the last ones loop. */
type Film = { saved: string[]; loop: number };

/** A board with its pixels, clock status and who is here, standing in for the server. */
function boardStandIns(
	pixels: StandInValue<string>,
	status: StandInValue<string>,
	here: StandInValue<{ person: PersonId; name: string }[]>,
	presenceStand: PresenceStand = {},
	letIn = true,
	film: StandInValue<Film> = standInValue<Film>({ saved: [], loop: 0 }),
): StandIn[] {
	return [
		standIn(Board, ({ self }) => ({
			pixels: () => pixels.watch(self),
			status: () => status.watch(self),
			saved: () => self.derive([film.watch(self)], ([{ saved }]) => saved.length),
			loop: () => self.derive([film.watch(self)], ([{ loop }]) => loop),
			reel: () => self.derive([film.watch(self)], ([{ saved, loop }]) => (loop < 2 ? [] : saved.slice(-loop))),
			film: () =>
				self.derive([film.watch(self)], ([{ saved }]) =>
					saved.map((picture, i) => ({ frame: `f${i}`, pixels: picture })),
				),
			editFrame: async ({ frame, ...patch }) => {
				film.set({
					...film.value,
					saved: film.value.saved.map((picture, i) => (`f${i}` === frame ? paint(picture, patch) : picture)),
				});
				return null;
			},
			saveFrame: async () => {
				film.set({ ...film.value, saved: [...film.value.saved, pixels.value] });
				return null;
			},
			setLoop: async ({ frames }) => {
				film.set({ ...film.value, loop: frames });
				return null;
			},
			paint: async (patch) => {
				pixels.set(paint(pixels.value, patch));
				return null;
			},
			clear: async () => {
				pixels.set(BLANK);
				return null;
			},
		})),
		presence(here, presenceStand),
		{
			serve: (host: FacetHost<PiRoamPrincipal>) =>
				void host.serve(TheBoard, () => ({ board: constant(ids.thing("dotjam", Board)) })),
		},
		{
			serve: (host: FacetHost<PiRoamPrincipal>) =>
				void host.serve(ThingPlace, () => ({ workspace: constant(ids.workspace("pi")) }), {
					admit: () => constant(letIn ? allow({}) : deny("not let in")),
				}),
		},
	];
}

it("paints and erases, requires confirmation for reset and tracks permissions", async () => {
	const pi = ids.workspace("pi"),
		board = ids.thing("dotjam", Board);
	const pixels = standInValue(BLANK),
		status = standInValue("Synced"),
		here = standInValue<{ person: PersonId; name: string }[]>([]);
	const page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Global",
				things: [{ thing: board, kind: Board.name, name: "DotJam", ticks: ["read", "draw", "reset"] }],
			},
			serve: boardStandIns(pixels, status, here),
			builtIns: ["things", "home", "transcript", "mentions", "preferences"],
			facets: [{ name: "dotjam", facet: web }],
			address: `/?app=${DotJamApp}`,
		},
		context,
	);
	try {
		page.render(<Page />);
		const surface = await page.screen.findByRole("button", { name: /52 by 16/ });
		// An Admin shares it from here: the board's Settings face.
		const share = page.screen.getByRole("link", { name: "Share" }).getAttribute("href") ?? "";
		assert.ok(share.includes(board) && share.includes("settings"), share);
		surface.focus();
		await page.user.keyboard("{ArrowRight} ");
		await waitFor(() => assert.equal(pixels.value[1], "9"));
		const erase = page.screen.getByRole("button", { name: "Eraser" });
		await page.user.click(erase);
		surface.focus();
		await page.user.keyboard(" ");
		await waitFor(() => assert.equal(pixels.value, BLANK));
		await page.user.click(page.screen.getByRole("button", { name: "#ff4855" }));
		// The colors fold away on a small screen and come back.
		const hide = page.screen.getByRole("button", { name: "Hide colors" });
		assert.equal(hide.getAttribute("aria-expanded"), "true");
		await page.user.click(hide);
		assert.ok(page.screen.queryByRole("button", { name: "#ff4855" }) === null);
		const show = page.screen.getByRole("button", { name: "Colors" });
		assert.equal(show.getAttribute("aria-expanded"), "false");
		await page.user.click(show);
		assert.ok(page.screen.queryByRole("button", { name: "#ff4855" }) !== null);
		surface.focus();
		await page.user.keyboard(" ");
		await page.user.click(page.screen.getByRole("button", { name: "Clear…" }));
		assert.notEqual(pixels.value, BLANK);
		await page.user.click(page.screen.getByRole("button", { name: "Clear for everyone" }));
		await waitFor(() => assert.equal(pixels.value, BLANK));
		// Stand-ins don't lay out a page or emulate pointer capture. Drag fast across row 2.
		surface.getBoundingClientRect = () => new DOMRect(0, 0, 520, 160);
		surface.setPointerCapture = () => {};
		await page.user.pointer([
			{ keys: "[MouseLeft>]", target: surface, coords: { x: 5, y: 15 } },
			{ target: surface, coords: { x: 105, y: 15 } },
			{ keys: "[/MouseLeft]" },
		]);
		await waitFor(() => assert.equal(pixels.value.slice(52, 63), "7".repeat(11)));
		// Turn the editor clockwise: top right is the first cell; down advances X.
		const rotate = page.screen.getByRole("button", { name: "Rotate" });
		const before = pixels.value;
		await page.user.click(rotate);
		assert.equal(rotate.getAttribute("aria-pressed"), "true");
		assert.equal(pixels.value, before);
		surface.getBoundingClientRect = () => new DOMRect(30, 70, 160, 520);
		await page.user.pointer([
			{ keys: "[TouchA>]", target: surface, coords: { x: 185, y: 75 } },
			{ pointerName: "TouchA", target: surface, coords: { x: 185, y: 125 } },
			{ keys: "[/TouchA]" },
		]);
		await waitFor(() => assert.equal(pixels.value.slice(0, 6), "777777"));
		await page.user.pointer({ keys: "[TouchA]", target: surface, coords: { x: 35, y: 585 } });
		await waitFor(() => assert.equal(pixels.value.at(-1), "7"));
		await page.user.click(rotate);
		assert.equal(rotate.getAttribute("aria-pressed"), "false");
		page.behavior.setTicks(board, ["read"]);
		await waitFor(() => assert.ok(page.screen.queryByRole("button", { name: "Eraser" }) === null));
		assert.ok(page.screen.queryByRole("link", { name: "Share" }) === null);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("shows the others' pointers on the board, live, without rendering the board again", async () => {
	const pi = ids.workspace("pi"),
		board = ids.thing("dotjam", Board);
	const pixels = standInValue(BLANK),
		status = standInValue("Synced"),
		here = standInValue<{ person: PersonId; name: string }[]>([
			{ person: ids.person("anna"), name: "Anna" },
			{ person: ids.person("bo"), name: "Bo" },
		]);
	const sent: (number | null)[] = [];
	const emit: { current?: (cursor: Cursor) => void } = {};
	const page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Global",
				things: [{ thing: board, kind: Board.name, name: "DotJam", ticks: ["read", "draw"] }],
			},
			serve: boardStandIns(pixels, status, here, { sent, emit }),
			builtIns: ["things", "home", "transcript", "mentions", "preferences"],
			facets: [{ name: "dotjam", facet: web }],
			address: `/?app=${DotJamApp}`,
		},
		context,
	);
	try {
		page.render(<Page />);
		const surface = await page.screen.findByRole("button", { name: /52 by 16/ });
		// Subscribed once the presence is held.
		await waitFor(() => assert.ok(emit.current !== undefined));
		await new Promise((resolve) => setTimeout(resolve, 50));
		// No list of people: their names are on their pointers.
		assert.ok(page.screen.queryByRole("list") === null);
		// Bo points at a cell: the others see Bo's pointer there, named.
		const cell = 3 * WIDTH + 4;
		const marker = () => document.querySelector<HTMLElement>(`[data-dotjam-cursor="${ids.person("bo")}"]`);
		emit.current!({ who: ids.person("bo"), name: "Bo", cell });
		await waitFor(() => assert.ok(marker() !== null));
		assert.equal(marker()!.textContent, "Bo");
		assert.equal(marker()!.style.transform, "translate(400%, 300%)");
		// A burst of moves draws its last cell, in a render or two of the pointers alone: never the board or its page.
		for (const name of ["Studio", "Matrix", "Cursors"]) page.rendered(name);
		for (let i = 0; i < 200; i++) emit.current!({ who: ids.person("bo"), name: "Bo", cell: i });
		await waitFor(() => assert.equal(marker()?.style.transform, `translate(${(199 % WIDTH) * 100}%, 300%)`));
		assert.deepEqual(page.rendered("Studio"), []);
		assert.deepEqual(page.rendered("Matrix"), []);
		const drawn = page.rendered("Cursors").length;
		assert.ok(drawn >= 1 && drawn <= 3, `${drawn} renders for 200 moves`);
		// One's own pointer is not drawn.
		emit.current!({ who: ids.person("anna"), name: "Anna", cell: 0 });
		assert.ok(document.querySelector(`[data-dotjam-cursor="${ids.person("anna")}"]`) === null);
		// Bo leaves the board: Bo's pointer goes.
		emit.current!({ who: ids.person("bo"), name: "Bo", cell: null });
		await waitFor(() => assert.ok(marker() === null));
		// Bo points again, then closes the board: their pointer goes.
		emit.current!({ who: ids.person("bo"), name: "Bo", cell });
		await waitFor(() => assert.ok(marker() !== null));
		here.set([{ person: ids.person("anna"), name: "Anna" }]);
		await waitFor(() => assert.ok(marker() === null));
		// The page tells the others which cell its pointer is over.
		surface.getBoundingClientRect = () => new DOMRect(0, 0, 520, 160);
		await page.user.pointer({ target: surface, coords: { x: 5, y: 15 } });
		await waitFor(() => assert.deepEqual(sent, [WIDTH]));
		// Its own pointer moving never rebuilds the board either.
		assert.deepEqual(page.rendered("Matrix"), []);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("saves frames and plays the last ones, resting on the board while someone points at it", async () => {
	const pi = ids.workspace("pi"),
		board = ids.thing("dotjam", Board);
	const RED = "7".repeat(BLANK.length),
		GREEN = "c".repeat(BLANK.length);
	const pixels = standInValue(RED);
	const film = standInValue<Film>({ saved: [], loop: 0 });
	const page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Global",
				things: [{ thing: board, kind: Board.name, name: "DotJam", ticks: ["read", "draw"] }],
			},
			serve: boardStandIns(pixels, standInValue("Synced"), standInValue([]), {}, true, film),
			builtIns: ["things", "home", "transcript", "mentions", "preferences"],
			facets: [{ name: "dotjam", facet: web }],
			address: `/?app=${DotJamApp}`,
		},
		context,
	);
	try {
		page.render(<Page />);
		const save = await page.screen.findByRole("button", { name: "Save frame" });
		await page.user.click(save);
		await page.screen.findByText("1 saved");
		pixels.set(GREEN);
		await page.user.click(save);
		await page.screen.findByText("2 saved");
		assert.deepEqual(film.value.saved, [RED, GREEN]);
		// The board itself moves on: a loop shows the saved frames only.
		pixels.set(BLANK);
		const surface = page.screen.getByRole("button", { name: /52 by 16/ });
		const ink = () => surface.querySelector("path")?.getAttribute("fill");
		await waitFor(() => assert.equal(ink(), "#242336"));
		const select = page.screen.getByRole("combobox", { name: "Loop" });
		await page.user.selectOptions(select, "2");
		assert.equal(film.value.loop, 2);
		for (const color of ["#ff4855", "#30c46a", "#ff4855"]) await waitFor(() => assert.equal(ink(), color));
		surface.getBoundingClientRect = () => new DOMRect(0, 0, 520, 160);
		await page.user.pointer({ target: surface, coords: { x: 5, y: 15 } });
		await waitFor(() => assert.equal(ink(), "#242336"));
		// Edit the first frame: it rests on the surface and takes the paint; the board and the other frame don't.
		await page.user.click(page.screen.getByRole("button", { name: "Frame 1" }));
		await page.screen.findByText("Editing frame 1");
		await waitFor(() => assert.equal(ink(), "#ff4855"));
		assert.ok(page.screen.queryByRole("button", { name: "Save frame" }) === null);
		surface.focus();
		await page.user.keyboard("{ArrowRight} ");
		await waitFor(() => assert.equal(film.value.saved[0], paint(RED, { cells: [1], color: 9 })));
		assert.equal(film.value.saved[1], GREEN);
		assert.equal(pixels.value, BLANK);
		await page.user.click(page.screen.getByRole("button", { name: "Back to the board" }));
		surface.focus();
		await page.user.keyboard(" ");
		await waitFor(() => assert.equal(pixels.value, paint(BLANK, { cells: [0], color: 9 })));
		await page.user.selectOptions(select, "0");
		assert.equal(film.value.loop, 0);
		// A viewer isn't shown the frames.
		page.behavior.setTicks(board, ["read"]);
		await waitFor(() => assert.ok(page.screen.queryByRole("button", { name: "Frame 1" }) === null));
		// But saves what they see: the loop as a GIF, the board as a JPG. jsdom has neither blob addresses nor a canvas.
		film.set({ ...film.value, loop: 2 });
		const blobs: Blob[] = [];
		const names: string[] = [];
		const made = URL.createObjectURL;
		URL.createObjectURL = (blob) => `blob:${blobs.push(blob as Blob)}`;
		const { prototype: anchor } = window.HTMLAnchorElement;
		const { prototype: canvas } = window.HTMLCanvasElement;
		anchor.click = function () {
			names.push(this.download);
		};
		let cells = 0;
		canvas.getContext = (() => ({ fillRect: () => cells++ })) as never;
		canvas.toBlob = (done, type) => done(new Blob(["jpg"], { type: type ?? "" }));
		// The export's late clean-up doesn't keep the test running.
		const wait = globalThis.setTimeout;
		globalThis.setTimeout = ((run: () => void, ms?: number) => {
			const timer = wait(run, ms);
			return ms === 60_000 ? timer.unref() : timer;
		}) as typeof setTimeout;
		try {
			await page.screen.findByTitle("The looping frames, as an animation");
			await page.user.click(page.screen.getByRole("button", { name: "Export GIF" }));
			await waitFor(() => assert.equal(names.length, 1));
			const jpg = page.screen.getByRole("button", { name: "Export JPG" });
			await page.user.click(jpg);
			await waitFor(() => assert.equal(names.length, 2));
		} finally {
			URL.createObjectURL = made;
			globalThis.setTimeout = wait;
		}
		assert.match(names[0]!, /^dotjam-.*\.gif$/);
		assert.match(names[1]!, /^dotjam-.*\.jpg$/);
		assert.deepEqual(
			blobs.map(({ type }) => type),
			["image/gif", "image/jpeg"],
		);
		assert.ok(Buffer.from(await blobs[0]!.arrayBuffer()).includes("NETSCAPE"));
		assert.equal(cells, BLANK.length);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("says so to someone the board isn't shared with, and links into the app from the board's settings", async () => {
	const pi = ids.workspace("pi"),
		board = ids.thing("dotjam", Board);
	const tree = { workspace: pi, kind: ids.kind("pi.things.pi"), name: "Global" };
	const start = (
		things: { thing: typeof board; kind: typeof Board.name; name: string; ticks: string[] }[],
		address: string,
	) =>
		pageStandIns(
			{
				tree: { ...tree, things },
				serve: boardStandIns(standInValue(BLANK), standInValue("Synced"), standInValue([]), {}, things.length > 0),
				builtIns: ["things", "home", "transcript", "mentions", "preferences"],
				facets: [{ name: "dotjam", facet: web }],
				address,
			},
			context,
		);
	const outside = await start([], `/?app=${DotJamApp}`);
	try {
		outside.render(<Page />);
		await outside.screen.findByText("DotJam isn't shared with you.");
		assert.deepEqual(outside.errors, []);
	} finally {
		await outside.close(context);
	}
	// An Admin stays to share it, with the way into the app; a guest's link, old ones too, leads straight to the board.
	const admin = await start(
		[{ thing: board, kind: Board.name, name: "DotJam", ticks: ["read", "draw", "reset"] }],
		`/w/${pi}/t/${board}`,
	);
	try {
		admin.render(<Page />);
		const open = await admin.screen.findByRole("link", { name: "Open DotJam" });
		assert.equal(open.getAttribute("href"), `/?app=${DotJamApp}`);
		assert.deepEqual(admin.errors, []);
	} finally {
		await admin.close(context);
	}
	for (const old of ["", "?view=ian.dotjam.board"]) {
		const guest = await start(
			[{ thing: board, kind: Board.name, name: "DotJam", ticks: ["read", "draw"] }],
			`/w/${pi}/t/${board}${old}`,
		);
		try {
			guest.render(<Page />);
			await guest.screen.findByRole("button", { name: /52 by 16/ });
			assert.equal(guest.history.url, `/?app=${DotJamApp}`);
			assert.deepEqual(guest.errors, []);
		} finally {
			await guest.close(context);
		}
	}
});
