// Saving what the board shows as a picture file, made in the page: nothing is asked of the server, so whoever sees it
// may save it.

import { ErrorLine, type Owned, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import c from "./board.module.css";
import { COLORS, FRAME_MS, HEIGHT, WIDTH } from "./board.ts";
import { messages } from "./contract.ts";
import { encodeGif } from "./gif.ts";

/** How many pixels a side a cell gets: 1040 × 320 in all. */
const SCALE = 20;

/** `pixels` as a JPEG. */
function jpg(pixels: string): Promise<Blob> {
	const canvas = document.createElement("canvas");
	canvas.width = WIDTH * SCALE;
	canvas.height = HEIGHT * SCALE;
	const pen = canvas.getContext("2d");
	if (pen === null) throw new Error("dotjam: this browser gives no canvas to draw on");
	for (let i = 0; i < pixels.length; i++) {
		pen.fillStyle = COLORS[Number.parseInt(pixels[i]!, 36)]!;
		pen.fillRect((i % WIDTH) * SCALE, Math.floor(i / WIDTH) * SCALE, SCALE, SCALE);
	}
	return new Promise((resolve, reject) =>
		canvas.toBlob(
			(blob) => (blob === null ? reject(new Error("dotjam: the browser made no JPEG")) : resolve(blob)),
			"image/jpeg",
			0.95,
		),
	);
}

/** Hands `blob` to the browser to save, named by the local time. */
function download(blob: Blob, ending: string) {
	const now = new Date();
	const time = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = `dotjam-${time.replaceAll(":", "-")}.${ending}`;
	link.click();
	// A browser may read it a moment after the click.
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Export as GIF (the loop while one is on, else the picture) and as JPG (the picture). */
export function Export({
	of,
	picture,
	reel,
}: {
	readonly of: Owned;
	readonly picture: string;
	readonly reel: readonly string[];
}) {
	const { t } = useMessages(messages);
	const action = useAction(of);
	const loop = reel.length > 1;
	return (
		<>
			<div className={`${c.bar} ${c.export}`}>
				<b>{t("export")}</b>
				<button
					type="button"
					className={c.control}
					disabled={action.pending}
					title={t(loop ? "exportLoop" : "exportPicture")}
					aria-label={t("exportAs", "GIF")}
					onClick={() =>
						void action.run(async () => {
							const frames = (loop ? reel : [picture]).map((pixels) => ({ pixels, delay: FRAME_MS }));
							const bytes = encodeGif(frames, { loop, scale: SCALE });
							download(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/gif" }), "gif");
						})
					}
				>
					GIF
				</button>
				<button
					type="button"
					className={c.control}
					disabled={action.pending}
					title={t("exportPicture")}
					aria-label={t("exportAs", "JPG")}
					onClick={() => void action.run(async () => download(await jpg(picture), "jpg"))}
				>
					JPG
				</button>
			</div>
			<ErrorLine text={action.error} />
		</>
	);
}
