// The usage on a real server host beside Pi's own model providers plugin, the providers' answers played by the test:
// only an owner holds it, nothing is read while no page holds it, and which login each provider is read with.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	defineFacet,
	isChordError,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	ids,
	type KindServer,
	kindServer,
	owner,
	person,
	pluginFacet,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { AiUsage, PROVIDERS, type Usage } from "../contract.ts";
import { aiUsagePlugin } from "../plugin.ts";
import { serveUsage } from "../server.ts";
import type { RawProvider } from "../usage-client.d.ts";
import { FakeLogin, serveFakeLogin } from "./fake-login.ts";

/** The names read with local logins, each reading's; and the tokens read with. */
let local: (readonly string[])[] = [];
let tokens: string[] = [];
const LEFT = (percent: number): RawProvider => ({
	accounts: [{ limits: { five_hour: { remaining_percent: percent } } }],
});
const client = Object.assign(
	async (names: readonly string[] = PROVIDERS) => {
		local.push(names);
		return { providers: Object.fromEntries(names.map((name) => [name, LEFT(10)])) };
	},
	{
		withToken: async (name: string, token: string) => {
			tokens.push(`${name}: ${token}`);
			return LEFT(90);
		},
	},
);
const server = defineFacet((host) => {
	serveFakeLogin(host);
	serveUsage(host, client);
});

let k: KindServer<typeof FakeLogin>;
beforeEach(async () => {
	local = [];
	tokens = [];
	const root = fileURLToPath(new URL("../", import.meta.url));
	const beside = await Promise.all(
		["secrets", "auth", "providers"].map((name) => pluginFacet(builtInPlugin(name), "server", context)),
	);
	k = await kindServer({ name: aiUsagePlugin.name, root, server }, FakeLogin, context, beside);
});
afterEach(() => k.close());

/** A login of provider type `type` in `workspace`, Pi's Global by default. */
async function login(
	type: string,
	{ method = "oauth" as "oauth" | "api_key", refusal = "", name = type, workspace = k.pi as WorkspaceId } = {},
) {
	const { person: by } = await owner(k, context);
	await k.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const input = { type, method, refusal };
		await makeThing(things, FakeLogin, { workspace, name, input, by: { kind: "person", person: by } }, ctx);
	}, context);
}

/** The first reading an owner's page gets: each row as `provider source percent error`. */
async function reading(): Promise<{ readonly rows: readonly string[]; readonly usage: Usage }> {
	const principal = await owner(k, context);
	const usage = await k.host.root(
		async (ctx) => {
			const held = await ctx.get(AiUsage, {});
			return until(held.usage, (now) => now !== null, within("a reading", ctx));
		},
		context,
		{ principal },
	);
	const rows = usage!.providers.map(
		(row) => `${row.provider} ${row.source} ${row.limits[0]?.percent ?? "-"} ${row.error ?? "ok"}`,
	);
	return { rows, usage: usage! };
}

it("reads nothing until an owner holds it, then every provider with a local login while Pi has none", async () => {
	assert.deepEqual(local, []);
	const { rows } = await reading();
	assert.deepEqual(
		rows,
		PROVIDERS.map((name) => `${name} local 10 ok`),
	);
	assert.deepEqual(local, [PROVIDERS]);
	assert.deepEqual(tokens, []);
});

it("reads with Pi's login first, and never with the local one of a provider Pi has", async () => {
	await login("anthropic", { name: "Work Claude" });
	await login("radius");
	const { rows, usage } = await reading();
	assert.equal(rows[0], "claude pi 90 ok");
	assert.equal(usage.providers[0]!.name, "Work Claude");
	assert.equal(
		rows.find((row) => row.startsWith("radius")),
		"radius pi 90 ok",
	);
	assert.deepEqual([...tokens].sort(), ["claude: token of anthropic", "radius: token of radius"]);
	assert.deepEqual(local, [PROVIDERS.filter((name) => name !== "claude" && name !== "radius")]);
});

it("tells a Pi login's failure rather than read another account's local login", async () => {
	await login("anthropic", { refusal: "pi.providers.sign-in-again" });
	await login("openai-codex", { refusal: "pi.providers.needs-model" });
	const { rows } = await reading();
	assert.deepEqual(rows.slice(0, 2), ["claude pi - auth_denied", "codex pi - custom_config"]);
	assert.ok(!local[0]!.includes("claude") && !local[0]!.includes("codex"));
});

it("shows each of two Pi logins of one provider", async () => {
	await login("openai-codex", { name: "Home" });
	await login("openai-codex", { name: "Work" });
	const { usage } = await reading();
	const codex = usage.providers.filter((row) => row.provider === "codex");
	assert.deepEqual(codex.map((row) => row.name).sort(), ["Home", "Work"]);
});

it("takes a plan's local login where Pi has only an API key, which has no plan", async () => {
	await login("anthropic", { method: "api_key" });
	assert.equal((await reading()).rows[0], "claude local 10 ok");
});

it("leaves out a login that lives in a place below Global", async () => {
	await login("anthropic", { workspace: await k.workspace(ids.session("below")) });
	assert.equal((await reading()).rows[0], "claude local 10 ok");
	assert.deepEqual(tokens, []);
});

it("refuses a person who isn't an owner", async () => {
	const principal = await person(k, { name: "Leo" }, context);
	await k.host.root(
		(ctx) => assert.rejects(ctx.get(AiUsage, {}), (error) => isChordError(error) && error.code === "forbidden"),
		context,
		{ principal },
	);
	assert.deepEqual(local, []);
});
