// The inbox kind on the server: every method forwards to the local hc-inbox server over its Unix socket (hc.ts).
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { InboxKind } from "./contract.ts";
import {
	answerMessage,
	dismissMessage,
	finishMessage,
	forwardMessage,
	getMessage,
	readPath,
	replyMessage,
	reviewMessage,
	snapshot,
	trackLinear,
	unlinkLinear,
} from "./hc.ts";

export default defineFacet((host) => {
	thingServer(host, InboxKind, {
		implement: () => ({
			snapshot: () => snapshot(),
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
		}),
	});
});
