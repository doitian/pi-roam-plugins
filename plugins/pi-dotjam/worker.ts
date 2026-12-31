// The DotJam board on a session's worker: the board kind's tools for the agents. Each tool opens the board it acts
// on for its call, as the agents, and checks its tick then: `view` reads the board, `paint` sets cells,
// `save-frame` keeps the board as a frame, `loop` plays the last ones, `frames` reads them and `edit-frame` paints one. Clearing stays people's (the `reset` tick).

import { agentTool, arr, bool, defineFacet, int, obj, opt, str, Workspace } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { COLORS, FRAME_MS, FRAMES_MAX, HEIGHT, SIZE, WIDTH } from "./board.ts";
import { Board, BoardId, EditFields, Loop, PaintFields, SavedFrame } from "./contract.ts";

export default defineFacet((_host, self) => {
	thingTools(self, Board, {
		description: "DotJam: a shared 52 × 16 pixel board people and you paint together, mirrored to an LED clock.",
		instructions: INSTRUCTIONS,
		tools: () => [view(), paint(), saveFrame(), loop(), frames(), editFrame()],
	});
});

/** How to use the tools, on demand (`api("pi__dotjam__board")`). */
const INSTRUCTIONS = [
	`The board is ${WIDTH} × ${HEIGHT} = ${SIZE} cells in one row-major string: cell index = y * ${WIDTH} + x, x from 0 ` +
		`at the left to ${WIDTH - 1}, y from 0 at the top to ${HEIGHT - 1}.`,
	"view gives `{ pixels, status, saved, loop }`: the pixels string, the clock mirror's status, " +
		"how many frames are saved and how many of them loop. Each character is a base-36 palette index; 0 is off/black (the eraser).",
	`Colors: ${COLORS.map((hex, i) => `${i} ${hex}`).join(", ")}.`,
	"paint sets cells to one color index in one call; color 0 erases. Paint small patches: people may be painting at " +
		"the same time, and the latest committed edit to each cell wins. View again to check what you painted.",
	"An animation is built from saved frames: paint a picture, save_frame, paint what changes, save_frame, and so on; " +
		`then loop plays the last 2 to ${FRAMES_MAX} saved frames over and over, ${FRAME_MS} ms each, for everyone and on the ` +
		"clock. Saving another while a loop plays moves it on; painting alone doesn't show on the clock until loop is 0 again. " +
		"frames reads the saved frames with their ids, and edit_frame paints one as paint does the board.",
].join("\n");

/** Where a board's id comes from, as the tools' descriptions say it. */
const BOARD_FROM = `\`board\` from ${agentTool(Workspace.name, "things")}`;

/** `view`: the board's pixels and clock status. */
function view() {
	return defineTool({
		name: "view",
		description:
			`Reads the pixels of a DotJam board (${BOARD_FROM}) as JSON: \`{ pixels, status, saved, loop }\`, with \`reel: true\` also the looping frames. \`pixels\` is one ` +
			`${WIDTH} × ${HEIGHT} string of base-36 palette indices, row-major; see the namespace's instructions for the ` +
			"index from coordinates and the palette.",
		parameters: obj({ board: BoardId, reel: opt(bool()) }),
		structuredOutputSchema: obj({ pixels: str(), status: str(), saved: int(), loop: Loop, reel: opt(arr(str())) }),
		replay: "safe",
		execute: async ({ board, reel }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await getThingWith(Board, board, "read", ctx);
					const seen = {
						pixels: ref.pixels.value,
						status: ref.status.value,
						saved: ref.saved.value,
						loop: ref.loop.value,
					};
					return reel === true ? { ...seen, reel: [...ref.reel.value] } : seen;
				}, context),
			),
	});
}

/** `paint`: cells painted one color, via the board's `paint` method. */
function paint() {
	return defineTool({
		name: "paint",
		description:
			`Paints cells of a DotJam board you may draw on (${BOARD_FROM}), in one color: \`{ cells, color }\` with cell ` +
			"indices (see the namespace's instructions) and a palette index (0 erases). Answers `{}`. Cells are " +
			"overwritten, including other people's (palette index 0 erases).",
		parameters: obj({ board: BoardId, ...PaintFields }),
		structuredOutputSchema: obj({}),
		execute: async ({ board, cells, color }, _api, context) => {
			await chord(
				async (ctx) => (await getThingWith(Board, board, "draw", ctx)).paint({ cells, color }, ctx),
				context,
			);
			return answered({});
		},
	});
}

/** `save-frame`: the board as it is, kept as a frame. */
function saveFrame() {
	return defineTool({
		name: "save-frame",
		description:
			`Saves a DotJam board you may draw on (${BOARD_FROM}) as it is now as the newest frame, a file in a folder of ` +
			"Pi's machine. Answers `{}`. Play the last ones with loop.",
		parameters: obj({ board: BoardId }),
		structuredOutputSchema: obj({}),
		execute: async ({ board }, _api, context) => {
			await chord(async (ctx) => (await getThingWith(Board, board, "draw", ctx)).saveFrame(ctx), context);
			return answered({});
		},
	});
}

/** `frames`: the saved frames, with their ids. */
function frames() {
	return defineTool({
		name: "frames",
		description:
			`Reads the last ${FRAMES_MAX} saved frames of a DotJam board you may draw on (${BOARD_FROM}), oldest first: ` +
			"`{ frames: [{ frame, pixels }] }`, `frame` the id edit_frame takes, `pixels` as view gives them.",
		parameters: obj({ board: BoardId }),
		structuredOutputSchema: obj({ frames: arr(SavedFrame) }),
		replay: "safe",
		execute: async ({ board }, _api, context) =>
			answered({
				frames: await chord(
					async (ctx) => [...(await getThingWith(Board, board, "draw", ctx)).film.value],
					context,
				),
			}),
	});
}

/** `edit-frame`: cells of a saved frame painted one color. */
function editFrame() {
	return defineTool({
		name: "edit-frame",
		description:
			`Paints cells of a saved frame (\`frame\` from frames) of a DotJam board you may draw on (${BOARD_FROM}) in one ` +
			"color, as paint does the board's; the board stays as it is. A loop playing the frame shows the change. Answers `{}`.",
		parameters: obj({ board: BoardId, ...EditFields }),
		structuredOutputSchema: obj({}),
		execute: async ({ board, ...edit }, _api, context) => {
			await chord(async (ctx) => (await getThingWith(Board, board, "draw", ctx)).editFrame(edit, ctx), context);
			return answered({});
		},
	});
}

/** `loop`: the last frames played over and over, or stopped. */
function loop() {
	return defineTool({
		name: "loop",
		description:
			`Loops the last \`frames\` saved frames (2 to ${FRAMES_MAX}) of a DotJam board you may draw on (${BOARD_FROM}) as an ` +
			"animation, for everyone and on the clock; 0 stops it. Answers `{}`.",
		parameters: obj({ board: BoardId, frames: Loop }),
		structuredOutputSchema: obj({}),
		execute: async ({ board, frames }, _api, context) => {
			await chord(async (ctx) => (await getThingWith(Board, board, "draw", ctx)).setLoop({ frames }, ctx), context);
			return answered({});
		},
	});
}
