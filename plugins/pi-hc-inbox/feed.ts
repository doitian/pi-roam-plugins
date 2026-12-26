// The Pi's one follower of the hc-inbox server, running as long as this plugin's server code does, whether or not
// anyone has the inbox open: what every holder of the inbox reads and hears.

import {
	event,
	type FacetHost,
	int,
	type JsonValue,
	method,
	obj,
	type PiRoamPrincipal,
	reportError,
	unknown,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { OneThing, setRowFacts, Things } from "@earendil-works/pi-roam/v1/server";
import { InboxChange, InboxKind } from "./contract.ts";
import { InboxFollower } from "./follower.ts";
import { hcInboxPlugin } from "./plugin.ts";
import { waitingIn } from "./tabs.ts";
import type { InboxDelta, Snapshot } from "./types.ts";

export const InboxFeed = hcInboxPlugin.local("feed", {
	version: 1,
	params: {},
	members: {
		inbox: unknown(),
		/** How many messages wait for the person, as last known. */
		waiting: int(),
		changed: event(InboxChange),
		/** Reads the lists again and answers them. */
		refresh: method(obj({}), unknown()),
	},
});

export function serveFeed(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(InboxFeed, (_params, self) => {
		const inbox = self.writable<Snapshot | null>(null);
		const waiting = self.writable<number>(0);
		const changed = self.events<InboxDelta>();
		let report = (_what: string, _error: unknown) => {};
		const follower = new InboxFollower({
			publish: (now) => {
				inbox.set(now);
				// While the server can't be reached the number stays: what waited for the person still does.
				if (now.ok) waiting.set(waitingIn(now));
			},
			emit: (delta) => changed.emit(delta),
			report: (what, error) => report(what, error),
		});
		self.onLive(async (ctx) => {
			report = (what, error) => reportError(`hc-inbox: ${what}`, error, ctx);
			const stop = new AbortController();
			const running = follower.run(stop.signal);
			try {
				await Promise.race([running, untilAborted(ctx)]);
			} finally {
				stop.abort();
				await running;
			}
		});

		// Its row was once marked as needing the person, which no rail shows: a mark left from then goes.
		const things = self.get(Things, {});
		self.on(self.get(OneThing, { kind: InboxKind.name }).thing, async ({ value: thing }, ctx) => {
			if (thing === "") return;
			const [shown] = await things.factsOf({ rows: [thing] }, ctx);
			if (shown === undefined || shown.attention === "none") return;
			await setRowFacts(things, InboxKind, { row: thing, attention: "none" }, ctx);
		});

		return {
			// Parsed from the server's JSON, whose unknown parts the types leave open.
			inbox: self.derive([inbox], ([now]) => now as JsonValue),
			waiting: self.derive([waiting], ([now]) => now),
			changed,
			refresh: () => follower.refresh(),
		};
	});
}
