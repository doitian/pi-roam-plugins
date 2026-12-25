// Which login each provider is read with: Pi's own model providers first, and a command line tool's on this machine only
// for a provider Pi has none of. A Pi login that fails is told as such, never passed over for a local one: that may be
// another account's.
//
// Pi's are the model providers a new session at Global may use. One in a place below may be another person's own, which the
// server could read but the owner's panel must not show. A login's request auth comes from the provider's `authorize`,
// which renews it; it is used for one reading's requests to that provider's own address and kept nowhere.

import { type Ctx, type PiRoamPrincipal, PluginError, until, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { type ModelProvider, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { type InterfaceHolder, radiusGateway, Things } from "@earendil-works/pi-roam/v1/server";
import { PROVIDERS, type ProviderName } from "./contract.ts";
import type { Reading } from "./reading.ts";
import type { RawProvider, UsageClient } from "./usage-client.d.ts";

/**
 * The provider whose limits a login of pi-ai's provider has. `oauth`: only a subscription's sign-in has them, an API key is
 * billed by use, so a provider with a key alone counts as not set up here.
 */
const FROM_PI: Readonly<Record<string, { readonly provider: ProviderName; readonly oauth?: true }>> = {
	anthropic: { provider: "claude", oauth: true },
	"openai-codex": { provider: "codex", oauth: true },
	xai: { provider: "xai", oauth: true },
	radius: { provider: "radius" },
};

/** How long Pi's model providers may take to list, and each to give its auth. */
const WAIT_MS = 20_000;

type Holder = InterfaceHolder<typeof ModelProvider>;

/** Reads every provider through `client`: with Pi's logins (held through `asProvider`), then with the local ones. */
export async function readLogins(
	client: UsageClient,
	asProvider: Holder,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<readonly Reading[]> {
	const pi = await piLogins(asProvider, ctx);
	const configured = new Set(pi.map(({ provider }) => provider));
	const missing = PROVIDERS.filter((provider) => !configured.has(provider));
	const [fromPi, local] = await Promise.all([
		Promise.all(pi.map(async ({ read, ...login }) => ({ ...login, raw: await read(client) }))),
		client(missing),
	]);
	return [
		...fromPi,
		...missing.map((provider): Reading => {
			const raw = local.providers[provider] ?? { error: "request_failed" };
			return { id: provider, provider, source: "local", name: "", raw };
		}),
	];
}

/** One of Pi's logins, and how to read its usage. */
type PiLogin = Omit<Reading, "raw"> & { readonly read: (client: UsageClient) => Promise<RawProvider> };

async function piLogins(asProvider: Holder, context: Ctx<PiRoamPrincipal>): Promise<readonly PiLogin[]> {
	const ctx = withAbortSignal(AbortSignal.timeout(WAIT_MS), context);
	const workspace = await (await context.get(Things, {})).pi({}, ctx);
	const models = await context.get(SessionModels, { workspace, agents: "new" });
	await until(models.complete, (complete) => complete, ctx);
	const logins = await Promise.all(
		models.providers.value.map(async (thing): Promise<PiLogin | undefined> => {
			const held = await asProvider({ workspace, thing }, context);
			const { providerType, providerName, method } = held.info.value;
			const from = Object.hasOwn(FROM_PI, providerType) ? FROM_PI[providerType] : undefined;
			if (from === undefined || (from.oauth === true && method !== "oauth")) return undefined;
			const { provider } = from;
			const name = held.name.value === providerName ? "" : held.name.value;
			return { id: thing, provider, source: "pi", name, read: (client) => read(client, provider, held, context) };
		}),
	);
	return logins.filter((login) => login !== undefined);
}

type HeldProvider = Awaited<ReturnType<Holder>>;

async function read(
	client: UsageClient,
	provider: ProviderName,
	held: HeldProvider,
	context: Ctx<PiRoamPrincipal>,
): Promise<RawProvider> {
	let token: string | undefined;
	try {
		// Naming no model, it is refused for a provider with a configuration of its own: its key may be for a proxy.
		const { auth } = await held.authorize!({}, withAbortSignal(AbortSignal.timeout(WAIT_MS), context));
		token = auth.apiKey;
	} catch (error) {
		const code = error instanceof PluginError ? error.code : undefined;
		return { error: (code !== undefined && REFUSALS[code]) || "request_failed" };
	}
	if (token === undefined) return { error: "request_failed" };
	return client.withToken(provider, token, provider === "radius" ? { gateway: radiusGateway() } : {});
}

/** What a provider's refusals to give its auth are told as; any other is `request_failed`. */
const REFUSALS: Readonly<Record<string, string>> = {
	"pi.providers.sign-in-again": "auth_denied",
	"pi.providers.needs-model": "custom_config",
};
