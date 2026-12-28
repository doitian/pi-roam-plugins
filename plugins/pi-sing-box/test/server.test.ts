import assert from "node:assert/strict";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, defineFacet, PluginError, until } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { kindServer, owner, person, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { Panel } from "../contract.ts";
import { singBox } from "../plugin.ts";
import { serve } from "../server.ts";

/** The test host starts with a kind; the plugin has none. */
const Probe = singBox.thing("probe", { version: 1, state: {}, methods: {}, ticks: {} });

it("lets the Pi's owner alone manage the proxy, which runs on through a reload of the plugin", async () => {
	const folder = await mkdtemp(join(tmpdir(), "sing-box-"));
	const k = await kindServer(
		{
			name: singBox.name,
			root: fileURLToPath(new URL("../", import.meta.url)),
			server: defineFacet((host) => {
				thingServer(host, Probe, { implement: () => ({}) });
				serve(host, {
					folder: () => folder,
					download: (program) => copyFile(fileURLToPath(new URL("fake-sing-box.mjs", import.meta.url)), program),
				});
			}),
		},
		Probe,
		context,
	);
	try {
		const guest = await person(k, { name: "Guest" }, context);
		await k.host.root((ctx) => refused(ctx.get(Panel, {}), "forbidden"), context, { principal: guest });

		const principal = await owner(k, context);
		const asOwner = (use: Parameters<typeof k.host.root>[0]) => k.host.root(use, context, { principal });
		await asOwner(async (ctx) => {
			const panel = await ctx.get(Panel, {});
			await until(panel.view, (view) => view !== null, within("the files read", ctx));
			await assert.rejects(
				async () => panel.importConfig({ name: "a.toml", toml: "a = 1" }, ctx),
				(error) => error instanceof PluginError && /no \[\[outbounds\]\]/.test(error.message),
			);
			await panel.install(ctx);
			await panel.importConfig({ name: "a.toml", toml: '[[outbounds]]\ntype = "trojan"\ntag = "Tokyo"' }, ctx);
			await panel.start(ctx);
			await until(panel.view, (view) => view?.run === "running", within("the proxy", ctx));
		});
		await k.reload();
		await asOwner(async (ctx) => {
			const panel = await ctx.get(Panel, {});
			const view = await until(panel.view, (now) => now?.run === "running", within("the proxy again", ctx));
			assert.equal(view?.config?.name, "a.toml");
			await panel.stop(ctx);
		});
	} finally {
		await k.close();
		await rm(folder, { recursive: true, force: true });
	}
});
