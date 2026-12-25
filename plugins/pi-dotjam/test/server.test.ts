import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { FIRST_LIGHT } from "../board.ts";
import { Board } from "../contract.ts";
import { dotjam } from "../plugin.ts";
import { server } from "../server.ts";
import { Mirror } from "../sync.ts";

it("merges two painters, mirrors their work, and denies writes to spectators", async () => {
	const sent: string[] = [];
	const k = await kindServer(
		{
			name: dotjam.name,
			root: fileURLToPath(new URL("../", import.meta.url)),
			server: server(
				() =>
					new Mirror(async (frames) => {
						sent.push(frames.at(-1)!.pixels);
					}),
			),
		},
		Board,
		context,
	);
	try {
		const board = await k.thingIn(k.pi);
		const a = await k.person("A"),
			b = await k.person("B"),
			v = await k.person("V");
		for (const who of [a, b, v])
			await k.role(k.pi, board, { kind: "person", person: who.person }, who === v ? "viewer" : "participant");
		await k.holding(v, k.pi, board, async (view, ctx) => {
			assert.equal(view.paint, undefined);
			await until(view.pixels!, (s) => s === FIRST_LIGHT, within("ready", ctx));
			await Promise.all(
				[a, b].map((who, i) =>
					k.holding(who, k.pi, board, async (ref, call) => {
						assert.equal(ref.clear, undefined);
						await ref.paint!({ cells: [i], color: 7 + i }, call);
					}),
				),
			);
			await until(view.pixels!, (s) => s.startsWith("78"), within("merged", ctx));
			await until(
				view.status!,
				(s) => s === "Synced" && sent.at(-1)?.startsWith("78") === true,
				within("sent", ctx),
			);
		});
	} finally {
		await k.close();
	}
});
