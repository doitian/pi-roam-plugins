// The Pi's one follower of the hc-inbox server, running as long as this plugin's server code does, whether or not
// anyone has the inbox open: what every holder of the inbox reads and hears, and what its row in the rail shows.

import {
	type EpochMs,
	event,
	type FacetHost,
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
import { type Lists, messagesIn, waitingIn } from "./tabs.ts";
import type { InboxDelta, Snapshot } from "./types.ts";

export const InboxFeed = hcInboxPlugin.local("feed", {
	version: 1,
	params: {},
	members: {
		inbox: unknown(),
		changed: event(InboxChange),
		/** Reads the lists again and answers them. */
		refresh: method(obj({}), unknown()),
	},
});

/** What the inbox's row asks of the person, and when the newest message waiting for them last changed (0: none). */
export function railOf(lists: Lists) {
	const changed = messagesIn("pending", lists).map((message) => Date.parse(message.updated) || 0);
	return {
		attention: waitingIn(lists) > 0 ? ("needs-you" as const) : ("none" as const),
		changedAt: changed.reduce((latest, at) => Math.max(latest, at), 0),
	};
}

export function serveFeed(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(InboxFeed, (_params, self) => {
		const inbox = self.writable<Snapshot | null>(null);
		const changed = self.events<InboxDelta>();
		let report = (_what: string, _error: unknown) => {};
		const follower = new InboxFollower({
			publish: (now) => inbox.set(now),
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

		const things = self.get(Things, {});
		const seeded = self.get(OneThing, { kind: InboxKind.name });
		// While the server can't be reached the row stays as it was: what waited for the person still does.
		const rail = self.derive([inbox, seeded.thing], ([now, thing]) =>
			now?.ok && thing !== "" ? { thing, ...railOf(now) } : null,
		);
		self.on(rail, async ({ value }, ctx) => {
			if (value === null) return;
			const [shown] = await things.factsOf({ rows: [value.thing] }, ctx);
			if (shown === undefined) return;
			const touchedAt = Math.max(shown.touchedAt, value.changedAt) as EpochMs;
			if (shown.attention === value.attention && shown.touchedAt === touchedAt) return;
			await setRowFacts(things, InboxKind, { row: value.thing, attention: value.attention, touchedAt }, ctx);
		});

		return {
			// Parsed from the server's JSON, whose unknown parts the types leave open.
			inbox: self.derive([inbox], ([now]) => now as JsonValue),
			changed,
			refresh: () => follower.refresh(),
		};
	});
}
