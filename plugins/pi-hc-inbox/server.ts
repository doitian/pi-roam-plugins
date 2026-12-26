// The inbox kind on the server: the live lists come from the one follower of the hc-inbox server (feed.ts), and every
// method forwards to that server over its Unix socket (hc.ts).
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { InboxKind } from "./contract.ts";
import { InboxFeed, serveFeed } from "./feed.ts";
import {
	answerMessage,
	dismissMessage,
	finishMessage,
	forwardMessage,
	getMessage,
	readPath,
	replyMessage,
	reviewMessage,
	trackLinear,
	unlinkLinear,
} from "./hc.ts";

export default defineFacet((host) => {
	serveFeed(host);
	thingServer(host, InboxKind, {
		// Version 2 only added members; version 3 sends `inbox` on demand, which older holders get as before.
		accepts: { 1: {}, 2: { state: { inbox: (current) => current } } },
		implement: ({ self }) => {
			const feed = self.get(InboxFeed, {});
			return {
				inbox: () => feed.inbox,
				waiting: () => feed.waiting,
				changed: () => feed.changed,
				snapshot: (_args, ctx) => feed.refresh({}, ctx),
				message: ({ id }) => getMessage(id),
				answer: (args) => answerMessage(args),
				reply: (args) => replyMessage(args),
				done: ({ id, if_version }) => finishMessage(id, if_version),
				dismiss: ({ id, if_version }) => dismissMessage(id, if_version),
				forward: (args) => forwardMessage(args),
				trackLinear: (args) => trackLinear(args),
				unlinkLinear: (args) => unlinkLinear(args),
				review: ({ id }) => reviewMessage(id),
				readPath: ({ id, path }) => readPath(id, path),
			};
		},
	});
});
