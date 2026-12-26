import {
	arr,
	type IdOf,
	int,
	method,
	nul,
	obj,
	PersonId,
	participant,
	Server,
	type Static,
	str,
	union,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { COLORS, SIZE } from "./board.ts";
import { dotjam } from "./plugin.ts";
export const messages = dotjam.messages({
	en: {
		title: "DotJam",
		read: "View board",
		draw: "Draw pixels",
		clear: "Clear board",
		open: "Open DotJam",
		share: "Share",
		loading: "Loading DotJam…",
		noBoard: "DotJam isn't shared with you.",
	},
});
/** The app that draws the board: DotJam's one screen, opened from Home or Switch app. */
export const DotJamApp = dotjam.app("app");
export const state = { pixels: str({ min: SIZE, max: SIZE }), status: str() };
export const PaintFields = {
	cells: arr(int({ min: 0, max: SIZE - 1 }), { min: 1, max: SIZE }),
	color: int({ min: 0, max: COLORS.length - 1 }),
};
export const PaintArgs = obj(PaintFields);
export const methods = {
	paint: method(PaintArgs),
	clear: method(),
};
export const Board = dotjam.thing("board", {
	version: 1,
	seed: { name: "DotJam", input: {} },
	state,
	methods,
	ticks: {
		read: { label: messages.message("read"), gives: ["pixels", "status"], atLeast: viewer },
		draw: { label: messages.message("draw"), gives: ["read", "paint"], atLeast: participant },
		reset: { label: messages.message("clear"), for: "people", gives: ["draw", "clear"] },
	},
});
/** A board's id: a thing of `Board`. */
export type BoardId = IdOf<typeof Board>;
/** A board's id's schema (see `BoardId`). */
export const BoardId = str<BoardId>();

/**
 * The id of Pi's one board (`""` while it isn't made), on the server: a guest of the board alone can't list Pi's things,
 * so the app asks here. An id opens nothing by itself: the board's own ticks still decide who reads it.
 */
export const TheBoard = dotjam.remote("the-board", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: { board: BoardId },
});

/** A person with a board open now: their id and name (as signed in). */
export const PresentPerson = obj({ person: PersonId, name: str() });
/** A person with a board open now (see `PresentPerson`). */
export type PresentPerson = Static<typeof PresentPerson>;

/** A cell a pointer is over: a row-major cell index (`0` to `SIZE - 1`). */
export const Cell = int({ min: 0, max: SIZE - 1 });

/**
 * A person's pointer on the board, as the others with the board open see it: who and their name (stamped by the server
 * from the call, never taken from it), and the cell it is over (`null`: off the board, or not over it).
 */
export const Cursor = obj({ who: PersonId, name: str(), cell: union([Cell, nul()]) });
/** A person's pointer on the board (see `Cursor`). */
export type Cursor = Static<typeof Cursor>;

/**
 * Who has board `board` open now, on the server: each open DotJam page holds it (whoever may read the board there), and
 * Chord's presence lists the holds: a closed tab, a dropped link or a lost role takes the person out. Nothing is stored
 * and no page's hold lingers (`linger: false`). The list is live, each person once however many tabs: whose pointers a page draws. Its
 * `cursor` event carries each person's pointer on the board to everyone holding it, never stored; `point` sends the
 * caller's own.
 */
export const BoardPresence = dotjam.remote(
	"presence",
	{
		version: 1,
		params: { workspace: WorkspaceId, board: BoardId },
		hostAddress: () => Server(),
		admission: obj({}),
		state: { here: arr(PresentPerson) },
		events: { cursor: Cursor },
		methods: {
			/** Shows the caller's pointer on `cell` (`null`: off the board) to everyone with the board open. */
			point: method(obj({ cell: union([Cell, nul()]) })),
		},
	},
	{ linger: false },
);
