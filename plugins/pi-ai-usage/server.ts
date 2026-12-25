// The usage on the server: one reader for the Pi, and the owners' object over it, which keeps the
// reading fresh while a page holds it.

import {
	BACKGROUND_CONTEXT,
	defineFacet,
	type FacetHost,
	int,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	reportError,
	union,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { admitOwner, ServerRuntime, thingAs } from "@earendil-works/pi-roam/v1/server";
import { AiUsage, Usage } from "./contract.ts";
import { readLogins } from "./logins.ts";
import { aiUsagePlugin } from "./plugin.ts";
import { FRESH_MS, UsageReader } from "./reading.ts";
import { createUsageClient, type UsageClient } from "./usage-client.js";

/** How often a held usage looks whether the reading is too old: often enough to catch up soon after the Mac slept. */
const LOOK_MS = 60_000;

/** The Pi's one reader and its last reading. It lives as long as the server, so it never reads on its own. */
const Reader = aiUsagePlugin.local("reader", {
	version: 1,
	params: {},
	members: { usage: union([nul(), Usage]), refresh: method(obj({ olderThan: int() })) },
});

export default defineFacet((host) => serveUsage(host, createUsageClient()));

/** Serves the owners' usage on `host`, read through `client`. */
export function serveUsage(host: FacetHost<PiRoamPrincipal>, client: UsageClient): void {
	host.serve(Reader, (_params, self) => {
		const usage = self.writable<Usage | null>(null);
		const runtime = self.registry(ServerRuntime);
		const asProvider = thingAs(self, ModelProvider);
		// As the server, in a root of its own: what it holds of Pi's model providers goes once the reading is done.
		const read = () => runtime.value.host.root((ctx) => readLogins(client, asProvider, ctx), BACKGROUND_CONTEXT);
		const reader = new UsageReader(read, (now) => usage.set(now));
		return {
			usage: self.derive([usage], ([now]) => now),
			refresh: async ({ olderThan }) => {
				await reader.refresh(olderThan);
				return null;
			},
		};
	});
	host.serve(
		AiUsage,
		(_params, _principal, _admitted, self) => {
			const reader = self.get(Reader, {});
			// While an owner's page holds this object, and no longer.
			self.onLive(async (ctx) => {
				const look = () =>
					void reader.refresh({ olderThan: FRESH_MS }, ctx).catch((error: unknown) => {
						// The last page closed while a reading was under way: the reader finishes it for the next one.
						if (ctx.abortSignal?.aborted !== true) reportError("ai-usage: reading the usage", error, ctx);
					});
				look();
				const timer = setInterval(look, LOOK_MS);
				await untilAborted(ctx).finally(() => clearInterval(timer));
			});
			return { usage: reader.usage, refresh: (args, ctx) => reader.refresh(args, ctx) };
		},
		{ admit: admitOwner },
	);
}
