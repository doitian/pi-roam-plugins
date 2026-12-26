// The DotJam board on a session's worker: the board kind's tools for the agents. Each tool opens the board it acts
// on for its call, as the agents, and checks its tick then: `view` reads the pixels and clock status, `paint` sets
// cells. Clearing stays people's (the `reset` tick).

import { agentTool, defineFacet, obj, Workspace } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { COLORS, HEIGHT, SIZE, WIDTH } from "./board.ts";
import { Board, BoardId, PaintFields, state } from "./contract.ts";

export default defineFacet((_host, self) => {
	thingTools(self, Board, {
		description: "DotJam: a shared 52 × 16 pixel board people and you paint together, mirrored to an LED clock.",
		instructions: INSTRUCTIONS,
		tools: () => [view(), paint()],
	});
});

/** How to use the tools, on demand (`api("pi__dotjam__board")`). */
const INSTRUCTIONS = [
	`The board is ${WIDTH} × ${HEIGHT} = ${SIZE} cells in one row-major string: cell index = y * ${WIDTH} + x, x from 0 ` +
		`at the left to ${WIDTH - 1}, y from 0 at the top to ${HEIGHT - 1}.`,
	"view gives `{ pixels, status }`: the pixels string and the clock mirror's status. Each character is a base-36 " +
		"palette index; 0 is off/black (the eraser).",
	`Colors: ${COLORS.map((hex, i) => `${i} ${hex}`).join(", ")}.`,
	"paint sets cells to one color index in one call; color 0 erases. Paint small patches: people may be painting at " +
		"the same time, and the latest committed edit to each cell wins. View again to check what you painted.",
].join("\n");

/** Where a board's id comes from, as the tools' descriptions say it. */
const BOARD_FROM = `\`board\` from ${agentTool(Workspace.name, "things")}`;

/** `view`: the board's pixels and clock status. */
function view() {
	return defineTool({
		name: "view",
		description:
			`Reads the pixels of a DotJam board (${BOARD_FROM}) as JSON: \`{ pixels, status }\`. \`pixels\` is one ` +
			`${WIDTH} × ${HEIGHT} string of base-36 palette indices, row-major; see the namespace's instructions for the ` +
			"index from coordinates and the palette.",
		parameters: obj({ board: BoardId }),
		structuredOutputSchema: state,
		replay: "safe",
		execute: async ({ board }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await getThingWith(Board, board, "read", ctx);
					return { pixels: ref.pixels.value, status: ref.status.value };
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
