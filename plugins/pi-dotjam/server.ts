import { contribute, defineFacet, obj, str } from "@earendil-works/pi-roam/v1";
import { OneThing, thingServer } from "@earendil-works/pi-roam/v1/server";
import { BLANK, FIRST_LIGHT, paint } from "./board.ts";
import { Board, type BoardId, methods, state, TheBoard } from "./contract.ts";
import { dotjam } from "./plugin.ts";
import { Mirror } from "./sync.ts";

const drawing = dotjam.document("drawing", {
	version: 1,
	persist: true,
	schema: obj({ pixels: str() }),
	initial: () => ({ pixels: FIRST_LIGHT }),
	checkpointWhen: () => true,
});
const Studio = dotjam.local("studio", { version: 1, params: {}, members: { ...state, ...methods } });

export function server(makeMirror = () => new Mirror()) {
	return defineFacet((host) => {
		host.serve(Studio, (_params, self) => {
			const stored = self.document(drawing);
			const pixels = self.derive([stored], ([board]) => board.pixels);
			const status = self.writable("Connecting");
			const mirror = makeMirror();
			// One non-overlapping Chord routine per Pi, not one per connected painter.
			self.on(pixels, (_call, ctx) =>
				mirror.follow(
					() => stored.value.pixels,
					(s) => status.set(s),
					ctx.abortSignal,
				),
			);
			return {
				pixels,
				status: self.derive([status], ([s]) => s),
				paint: async (patch, ctx) => {
					await stored.change((draft) => {
						draft.pixels = paint(draft.pixels, patch);
					}, ctx);
					return null;
				},
				clear: async (ctx) => {
					await stored.change((draft) => {
						draft.pixels = BLANK;
					}, ctx);
					return null;
				},
			};
		});
		contribute(host, dotjam.id("clock"), (self) => void self.get(Studio, {}));
		thingServer(host, Board, {
			implement: ({ self }) => {
				const studio = self.get(Studio, {});
				return {
					pixels: () => studio.pixels,
					status: () => studio.status,
					paint: (args, ctx) => studio.paint(args, ctx),
					clear: (ctx) => studio.clear(ctx),
				};
			},
		});
		host.serve(TheBoard, (_params, _principal, self) => {
			const { thing } = self.get(OneThing, { kind: Board.name });
			return { board: self.derive([thing], ([id]) => id as string as BoardId) };
		});
	});
}

export default server();
