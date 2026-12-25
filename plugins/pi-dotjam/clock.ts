import { readFile } from "node:fs/promises";
import { isIPv4 } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import gifenc from "gifenc";
import { COLORS, HEIGHT, WIDTH } from "./board.ts";

export const APP = "DotJam";
export const TICK = 60;
export type Frame = { pixels: string; ticks: number };
const palette = COLORS.map((hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)));
export function gif(frames: Frame[]) {
	const encoder = gifenc.GIFEncoder();
	for (const [i, frame] of frames.entries()) {
		const cells = Uint8Array.from([...frame.pixels], (c) => Number.parseInt(c, 36));
		encoder.writeFrame(cells, WIDTH, HEIGHT, {
			...(i === 0 ? { palette } : {}),
			delay: frame.ticks * TICK,
			repeat: -1,
		});
	}
	encoder.finish();
	return Buffer.from(encoder.bytes());
}
const normalize = (mac: string) => mac.toLowerCase().replace(/[:-]/g, "");

// Same local cache as ulanzi-tc002. The page cannot supply a destination or a payload.
export async function upload(frames: Frame[], signal?: AbortSignal) {
	const dir =
		process.env.TC002_DATA_DIR ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "ulanzi-tc002");
	const config = JSON.parse(await readFile(join(dir, "device.json"), "utf8"));
	const ip = process.env.TC002_DEVICE_IP ?? config.ip;
	if (!isIPv4(ip) || !/^([0-9a-f]{12})$/i.test(normalize(config.mac))) throw new Error("Invalid device config");
	await publish(ip, config.mac, frames, signal);
}
export async function publish(ip: string, mac: string, frames: Frame[], signal?: AbortSignal, request = fetch) {
	const timeout = AbortSignal.timeout(3000);
	const options = { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: "error" as const };
	const base = `http://${ip}`;
	const info = await request(`${base}/getBase`, options);
	if (!info.ok || normalize((await info.json()).mac) !== normalize(mac)) throw new Error("Clock identity mismatch");
	const data = `data:image/gif;base64,${gif(frames).toString("base64")}`;
	const response = await request(`${base}/api/custom?name=${APP}`, {
		...options,
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ image: [{ data, position: [0, 0] }] }),
	});
	if (!response.ok || (await response.json()).code !== 200) throw new Error("Clock rejected upload");
}
