export const WIDTH = 52;
export const HEIGHT = 16;
export const SIZE = WIDTH * HEIGHT;
// The order is part of the storage format. A cell is one base-36 palette index.
export const COLORS = [
	"#000000",
	"#334066",
	"#818ab1",
	"#c3d5f6",
	"#fff8e7",
	"#ffffff",
	"#b73651",
	"#ff4855",
	"#ff823e",
	"#ffd33e",
	"#fff39b",
	"#c2f458",
	"#30c46a",
	"#63ffb4",
	"#17a8ac",
	"#54ecff",
	"#369bff",
	"#364bee",
	"#442683",
	"#8756ff",
	"#c695ff",
	"#ff65b4",
	"#ffad97",
	"#99504a",
];
export const BLANK = "0".repeat(SIZE);
export type Patch = { cells: number[]; color: number };
export function paint(pixels: string, { cells, color }: Patch): string {
	const next = pixels.split("");
	for (const cell of cells) next[cell] = color.toString(36);
	return next.join("");
}

/** The most frames a loop plays. */
export const FRAMES_MAX = 24;
/** How long a loop shows each frame, in milliseconds, on the page and on the clock. */
export const FRAME_MS = 180;

// Fill gaps between pointer events, including fast diagonal strokes.
export function line(from: number, to: number) {
	const x = from % WIDTH,
		y = Math.floor(from / WIDTH),
		dx = (to % WIDTH) - x,
		dy = Math.floor(to / WIDTH) - y;
	const steps = Math.max(1, Math.abs(dx), Math.abs(dy));
	return Array.from(
		{ length: steps + 1 },
		(_, i) => Math.round(x + (dx * i) / steps) + WIDTH * Math.round(y + (dy * i) / steps),
	);
}

/** First light: a little rocket and a ringed planet. */
function launch() {
	const rows = Array.from({ length: HEIGHT }, () => BLANK.slice(0, WIDTH).split(""));
	const stamp = (x: number, y: number, ...art: string[]) => {
		for (const [j, row] of art.entries())
			for (const [i, c] of [...row].entries()) if (c !== ".") rows[y + j]![x + i] = c;
	};
	for (let x = 0; x < 23; x++)
		stamp(x, [6, 6, 6, 6, 5, 5, 5, 4, 4, 4, 4, 5, 5, 5, 6, 6, 6, 6, 5, 5, 5, 5, 5][x]!, "7", "8", "9", "d", "g", "j");
	stamp(
		20,
		2,
		".....77.........",
		"......777.......",
		".......7777.....",
		"....133444447...",
		"..981455114447..",
		"9a421451fg14477.",
		"..981431gg1337..",
		"....123311337...",
		".......7777.....",
		"......77........",
		".....7..........",
	);
	stamp(
		39,
		7,
		"....jjk.....",
		"...jkkjk...4",
		"..jkkjjjk.4a",
		"..jjjjj4aa..",
		"..jj4aaaj...",
		"..4aaaiii...",
		".aaiiiii....",
		"44..iii.....",
	);
	stamp(37, 1, ".f.", "f5f", ".f.");
	stamp(8, 12, ".9.", "949", ".9.");
	stamp(48, 3, ".l.", "l4l", ".l.");
	for (const [x, y, c] of [
		[1, 1, "5"],
		[5, 3, "k"],
		[12, 1, "d"],
		[19, 2, "9"],
		[29, 0, "l"],
		[32, 12, "f"],
		[36, 8, "4"],
		[43, 4, "5"],
		[46, 0, "9"],
		[50, 14, "d"],
		[2, 14, "f"],
		[14, 13, "5"],
		[20, 14, "l"],
		[27, 14, "4"],
		[37, 13, "k"],
	] as const)
		stamp(x, y, c);
	return rows.flat().join("");
}
export const FIRST_LIGHT = launch();
