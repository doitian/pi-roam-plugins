import { join } from "node:path";
import {
	type Context,
	contribute,
	defineFacet,
	type FacetHost,
	type PiRoamPrincipal,
	PluginError,
	reportError,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { members, methods, Panel, type ProxyView } from "./contract.ts";
import { singBox } from "./plugin.ts";
import { ProxySupervisor, Refused } from "./proxy.ts";
import type { downloadLatest } from "./release.ts";

/** The Pi's one proxy, held by the plugin itself: it runs with no page open. */
const Engine = singBox.local("engine", { version: 1, params: {}, members: { ...members, ...methods } });

/** A call that answers nothing, its refusals in words for the person. */
async function told(change: Promise<void>): Promise<null> {
	try {
		await change;
		return null;
	} catch (error) {
		if (error instanceof Refused) throw new PluginError(singBox.id("refused"), error.message);
		throw error;
	}
}

/** The plugin's own folder in the Pi's data folder, which only the Pi's user may read. */
const inDataFolder = (runtime: { readonly value: ServerRuntime }) => () => join(runtime.value.dataDir, singBox.name);

export function serve(
	host: FacetHost<PiRoamPrincipal>,
	options: { readonly folder?: () => string; readonly download?: typeof downloadLatest } = {},
): void {
	host.serve(Engine, (_params, self) => {
		const folder = options.folder ?? inDataFolder(self.registry(ServerRuntime));
		const view = self.writable<ProxyView | null>(null);
		const proxy = new ProxySupervisor(folder, (next) => view.set(next), options.download);
		self.onLive(async (ctx: Context) => {
			try {
				await proxy.open().catch((error) => reportError("singbox: opening the proxy", error, ctx));
				await untilAborted(ctx);
			} finally {
				await proxy.close();
			}
		});
		return {
			view: self.derive([view], ([now]) => now),
			install: () => told(proxy.install()),
			uninstall: () => told(proxy.uninstall()),
			start: () => told(proxy.start()),
			stop: () => told(proxy.stop()),
			importConfig: ({ name, toml }) => told(proxy.importConfig(name, toml)),
			select: ({ group, server }) => told(proxy.select(group, server)),
		};
	});
	contribute(host, singBox.id("keep"), (self) => void self.get(Engine, {}));
	host.serve(
		Panel,
		(_params, _principal, _admitted, self) => {
			const engine = self.get(Engine, {});
			return {
				view: engine.view,
				install: (ctx) => engine.install(ctx),
				uninstall: (ctx) => engine.uninstall(ctx),
				start: (ctx) => engine.start(ctx),
				stop: (ctx) => engine.stop(ctx),
				importConfig: (args, ctx) => engine.importConfig(args, ctx),
				select: (args, ctx) => engine.select(args, ctx),
			};
		},
		// Untraced: a config's passwords would be in the trace of its import.
		{ admit: admitOwner, untraced: true },
	);
}

export default defineFacet((host) => serve(host));
