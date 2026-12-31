import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BLANK, COLORS, FIRST_LIGHT, line, paint, SIZE } from "../board.ts";
import { type Frame, gif, publish } from "../clock.ts";
import { Frames } from "../frames.ts";
import { encodeGif } from "../gif.ts";
import { compress, Mirror } from "../sync.ts";

it("sends a loop once as a GIF that repeats, retries it, and sends the still once it stops", async () => {
	assert.equal(gif([{ pixels: BLANK, ticks: 3 }], true).includes("NETSCAPE"), true);
	const sent: { frames: Frame[]; loop: boolean }[] = [];
	let reel = [BLANK, FIRST_LIGHT];
	let offline = true;
	const mirror = new Mirror(async (frames, _signal, loop = false) => {
		if (offline) {
			offline = false;
			throw Error("offline");
		}
		sent.push({ frames, loop });
	});
	const follow = () =>
		mirror.follow(
			() => BLANK,
			() => {},
			undefined,
			() => reel,
		);
	await follow();
	await follow();
	assert.equal(sent.length, 1);
	assert.equal(sent[0]?.loop, true);
	assert.deepEqual(
		sent[0]?.frames.map((f) => f.pixels),
		reel,
	);
	reel = [];
	await follow();
	assert.equal(sent.length, 2);
	assert.equal(sent[1]?.loop, false);
	assert.equal(sent[1]?.frames[0]?.pixels, BLANK);
});
it("exports a larger GIF of the same colors, looping only when asked", () => {
	const frames = [BLANK, FIRST_LIGHT].map((pixels) => ({ pixels, delay: 180 }));
	const large = Buffer.from(encodeGif(frames, { loop: true, scale: 20 }));
	assert.equal(large.readUInt16LE(6), 1040);
	assert.equal(large.readUInt16LE(8), 320);
	assert.equal(large.includes("NETSCAPE"), true);
	assert.equal(Buffer.from(encodeGif(frames.slice(1), { loop: false, scale: 20 })).includes("NETSCAPE"), false);
});
it("reads frames back in the order saved, and leaves out files that hold no picture", async () => {
	const folder = await mkdtemp(join(tmpdir(), "dotjam-clock-"));
	try {
		const frames = new Frames(join(folder, "made"));
		assert.deepEqual(await frames.read(), { count: 0, frames: [] });
		const pictures = Array.from({ length: 26 }, (_, i) => paint(BLANK, { cells: [i], color: 7 }));
		for (const picture of pictures) await frames.save(picture);
		await writeFile(join(folder, "made", "zz.txt"), "not a picture");
		const all = await frames.read();
		assert.equal(all.count, 26);
		assert.deepEqual(
			all.frames.map(({ pixels }) => pixels),
			pictures.slice(-24),
		);
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
});

it("covers every crossed column and stores only palette indices", () => {
	assert.deepEqual(line(52, 56), [52, 53, 54, 55, 56]);
	assert.deepEqual(line(106, 0), [106, 53, 0]);
	assert.equal(FIRST_LIGHT.length, SIZE);
	assert.ok([...FIRST_LIGHT].every((c) => COLORS[Number.parseInt(c, 36)]));
});
it("squashes holds, caps repeats at five and preserves nonconsecutive frames", () => {
	const frames = compress([...Array(8).fill(BLANK), FIRST_LIGHT, BLANK]);
	assert.deepEqual(
		frames.map((f) => f.ticks),
		[5, 1, 1],
	);
	const bytes = gif(frames);
	assert.equal(bytes.toString("ascii", 0, 6), "GIF89a");
	assert.equal(bytes.readUInt16LE(6), 52);
	assert.equal(bytes.readUInt16LE(8), 16);
	assert.equal(bytes.includes("NETSCAPE"), false);
	assert.equal(bytes.at(-1), 59);
});
it("checks identity before posting native GIFs and rejects firmware errors", async () => {
	const calls: string[] = [];
	const request: typeof fetch = async (url, init) => {
		calls.push(String(url));
		if (!init?.body) return Response.json({ mac: "00:11:22:33:AA:BB" });
		assert.equal(init.method, "POST");
		const [image] = JSON.parse(String(init.body)).image;
		assert.match(image.data, /^data:image\/gif;base64,R0lG/);
		assert.deepEqual(image.position, [0, 0]);
		return Response.json({ code: 400 });
	};
	await assert.rejects(publish("clock", "123456abcdef", compress([BLANK]), undefined, request), /identity/);
	assert.equal(calls.length, 1);
	await assert.rejects(publish("clock", "00112233aabb", compress([BLANK]), undefined, request), /rejected/);
	assert.equal(calls.at(-1), "http://clock/api/custom?name=DotJam");
});
it("captures changes in flight, sends the final still once and sleeps when idle", async () => {
	const sent: Frame[][] = [];
	let pixels = BLANK;
	const mirror = new Mirror(async (frames) => {
		sent.push(frames);
		if (sent.length === 1) pixels = FIRST_LIGHT;
	});
	const follow = () =>
		mirror.follow(
			() => pixels,
			() => {},
		);
	await follow();
	await follow();
	assert.equal(sent.length, 2);
	assert.equal(sent[1]?.length, 1);
	assert.equal(sent[1]?.[0]?.pixels, FIRST_LIGHT);
});
it("recovers from an outage with the newest board instead of replaying old strokes", async () => {
	const sent: Frame[][] = [];
	let pixels = BLANK;
	const mirror = new Mirror(async (frames) => {
		sent.push(frames);
		if (sent.length === 1) throw Error("offline");
	});
	await mirror.follow(
		() => pixels,
		(status) => {
			if (status.startsWith("Offline")) pixels = FIRST_LIGHT;
		},
	);
	assert.equal(sent.length, 2);
	assert.equal(sent[1]?.[0]?.pixels, FIRST_LIGHT);
});

it("batches a stroke as an animation, then pins the last drawing without a loop", async () => {
	const sent: Frame[][] = [];
	let pixels = BLANK;
	const mirror = new Mirror(async (frames) => {
		sent.push(frames);
	});
	const burst = mirror.follow(
		() => pixels,
		() => {},
	);
	pixels = FIRST_LIGHT;
	await burst;
	assert.deepEqual(
		sent.map((batch) => batch.map((frame) => frame.pixels)),
		[[BLANK, FIRST_LIGHT], [FIRST_LIGHT]],
	);
});
