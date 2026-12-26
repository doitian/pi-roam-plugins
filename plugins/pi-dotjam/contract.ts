import { arr, type IdOf, int, method, obj, participant, Server, str, viewer } from "@earendil-works/pi-roam/v1";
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
export const methods = {
	paint: method(
		obj({
			cells: arr(int({ min: 0, max: SIZE - 1 }), { min: 1, max: SIZE }),
			color: int({ min: 0, max: COLORS.length - 1 }),
		}),
	),
	clear: method(),
};
export const Board = dotjam.thing("board", {
	version: 1,
	seed: { name: "DotJam", input: {} },
	state,
	methods,
	ticks: {
		read: { label: messages.message("read"), gives: ["pixels", "status"], atLeast: viewer },
		draw: { label: messages.message("draw"), for: "people", gives: ["read", "paint"], atLeast: participant },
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
