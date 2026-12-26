import {
	type Admission,
	type Admit,
	allow,
	arr,
	constant,
	contribute,
	defineFacet,
	deny,
	event,
	type FacetHost,
	method,
	obj,
	type PersonId,
	type PiRoamPrincipal,
	type Presence,
	str,
} from "@earendil-works/pi-roam/v1";
import { callerKey, Gives, OneThing, thingServer } from "@earendil-works/pi-roam/v1/server";
import { BLANK, FIRST_LIGHT, paint } from "./board.ts";
import { Board, BoardId, BoardPresence, Cursor, methods, PresentPerson, state, TheBoard } from "./contract.ts";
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
		servePresence(host);
	});
}

/** Allows a board's readers to be here. */
const OPEN: Admission<Record<string, never>> = allow({});
/** Denies everyone else, so a board's readers are not named to them either. */
const NO_READ: Admission<never> = deny("dotjam: no access to this board");

/**
 * Whoever may read board `board` where they see it (live: a thing of the `Board` kind with its `read` tick, an answer's
 * ticks holding their ticks) holds `BoardPresence`; nobody else.
 */
const reader: Admit<typeof BoardPresence, PiRoamPrincipal> = ({ workspace, board }, principal, self) => {
	if (principal.kind === "server") return constant(NO_READ);
	const { answers } = self.get(Gives, { workspace, callerKey: callerKey(principal) });
	return self.derive([answers], ([given]) => {
		// Own keys only: a board id is no key of the object's prototype.
		const answer = Object.hasOwn(given, board) ? given[board] : undefined;
		return answer?.kind === Board.name && answer.ticks.includes("read") ? OPEN : NO_READ;
	});
};

/** How many pointer moves one person sends a second at most on one board (the page sends at most 20). */
export const POINT_PER_SECOND = 40;

/** Whether `person`'s pointer move may go now: `POINT_PER_SECOND` a second, the rest dropped, so one caller can't flood the others. */
function pointBudget(): (person: PersonId) => boolean {
	const spent = new Map<PersonId, { second: number; sent: number }>();
	return (person) => {
		const now = Math.floor(Date.now() / 1000);
		// Last second's counts are of no use: dropped as the next comes, so the map holds the callers moving now.
		for (const [key, one] of spent) if (one.second !== now) spent.delete(key);
		const one = spent.get(person) ?? { second: now, sent: 0 };
		one.sent++;
		spent.set(person, one);
		return one.sent <= POINT_PER_SECOND;
	};
}

/**
 * One board's live part, shared by every principal's `BoardPresence` view: who has the board open (`here`, from the
 * holds on `BoardPresence`), and the one event source of its pointers (`cursor`) that `send` emits on. A remote object
 * is per principal, so the source every view hands out must come from a `local`.
 */
const BoardLive = dotjam.local("live", {
	version: 1,
	params: { board: BoardId },
	members: {
		here: arr(PresentPerson),
		cursor: event(Cursor),
		send: method(Cursor),
	},
});

/** Serves `BoardLive` and `BoardPresence`: each board's people here, and their pointers, for everyone who may read it. */
function servePresence(host: FacetHost<PiRoamPrincipal>): void {
	const references = host.references(BoardPresence);
	host.serve(BoardLive, ({ board }, self) => {
		let last: PresentPerson[] = [];
		const cursor = self.events<Cursor>();
		const budget = pointBudget();
		return {
			here: self.derive([references], ([held]) => {
				const next = hereOf(held, board);
				// Unchanged people keep the same array, so a change on another board tells this board's holders nothing.
				if (samePeople(last, next)) return last;
				last = next;
				return next;
			}),
			cursor,
			send: async (value) => {
				if (budget(value.who)) cursor.emit(value);
				return null;
			},
		};
	});
	host.serve(
		BoardPresence,
		({ board }, _principal, _admitted, self) => {
			const live = self.get(BoardLive, { board });
			return {
				here: live.here,
				cursor: live.cursor,
				point: async ({ cell }, ctx) => {
					// Who points is the caller, never what the call says.
					const who = ctx.principal;
					if (who?.kind === "person") await live.send({ who: who.person, name: who.name, cell }, ctx);
					return null;
				},
			};
		},
		{ admit: reader },
	);
}

/** The people holding board `board`'s presence (`held`), each once however many tabs, by name then id. */
export function hereOf(
	held: readonly Presence<typeof BoardPresence, PiRoamPrincipal>[],
	board: BoardId,
): PresentPerson[] {
	const people = new Map<PersonId, PresentPerson>();
	for (const { params, principal } of held) {
		if (params.board !== board || principal?.kind !== "person" || people.has(principal.person)) continue;
		people.set(principal.person, { person: principal.person, name: principal.name });
	}
	return [...people.values()].sort(byName);
}

function byName(a: PresentPerson, b: PresentPerson): number {
	if (a.name !== b.name) return a.name < b.name ? -1 : 1;
	return a.person < b.person ? -1 : a.person > b.person ? 1 : 0;
}

function samePeople(a: readonly PresentPerson[], b: readonly PresentPerson[]): boolean {
	return a.length === b.length && a.every((row, i) => row.person === b[i]!.person && row.name === b[i]!.name);
}

export default server();
