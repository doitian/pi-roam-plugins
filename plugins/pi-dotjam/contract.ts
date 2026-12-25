import { arr, int, method, obj, participant, str, viewer } from "@earendil-works/pi-roam/v1";
import { COLORS, SIZE } from "./board.ts";
import { dotjam } from "./plugin.ts";
export const messages = dotjam.messages({
	en: { title: "DotJam", read: "View board", draw: "Draw pixels", clear: "Clear board" },
});
export const view = dotjam.view("board");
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
