// Pictures as a GIF, for the clock (one pixel a cell) and for a person's export (larger), on the server and in a page.
import * as gifenc from "gifenc";
import { COLORS, HEIGHT, WIDTH } from "./board.ts";

// Node gives the package's CommonJS exports as the default; a page's build gives them by name.
const encoderOf = gifenc.GIFEncoder ?? gifenc.default.GIFEncoder;
const palette = COLORS.map((hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)));

/** `pixels` as palette indices, each cell `scale` pixels a side. */
function indices(pixels: string, scale: number): Uint8Array {
	const width = WIDTH * scale;
	const out = new Uint8Array(width * HEIGHT * scale);
	for (let i = 0; i < out.length; i++) {
		const x = Math.floor((i % width) / scale),
			y = Math.floor(i / width / scale);
		out[i] = Number.parseInt(pixels[y * WIDTH + x]!, 36);
	}
	return out;
}

/** `frames`, each shown `delay` ms; `loop`: played forever, else once, resting on the last. */
export function encodeGif(
	frames: readonly { readonly pixels: string; readonly delay: number }[],
	{ loop, scale }: { readonly loop: boolean; readonly scale: number },
): Uint8Array {
	const encoder = encoderOf();
	for (const [i, { pixels, delay }] of frames.entries())
		encoder.writeFrame(indices(pixels, scale), WIDTH * scale, HEIGHT * scale, {
			...(i === 0 ? { palette } : {}),
			delay,
			repeat: loop ? 0 : -1,
		});
	encoder.finish();
	return encoder.bytes();
}
