// A model provider kind of the tests' own: a login of the provider type its input names, giving a token or a refusal.

import type { FacetHost, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { constant, invalid, obj, oneOf, PluginError, str, type ThingId, viewer } from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelId,
	ModelProvider,
	type ModelsRefreshedAt,
	type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ModelRows, modelRows } from "@earendil-works/pi-roam/v1/server/providers";
import { aiUsagePlugin } from "../plugin.ts";

const Input = obj({ type: str(), method: oneOf("oauth", "api_key"), refusal: str() });

export const FakeLogin = aiUsagePlugin.thing("fake-login", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: viewer },
	state: {},
	methods: {},
	ticks: {},
	input: Input,
});

const MODEL = {
	model: "m" as ModelId,
	name: "M",
	reasoning: false,
	contextWindow: 1,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const Rows = aiUsagePlugin.local("fake-rows", { version: 1, params: {}, members: { rows: ModelRows } });

/** Serves the kind on `host`; its token is `token of <type>`. */
export function serveFakeLogin(host: FacetHost<PiRoamPrincipal>): void {
	const inputs = new Map<ThingId, { type: string; method: "oauth" | "api_key"; refusal: string }>();
	host.serve(Rows, (_params, self) => ({ rows: modelRows(self, constant([MODEL])) }));
	thingServer(host, FakeLogin, {
		implement: ({ thing, self }) => {
			const { type, method, refusal } = inputs.get(thing)!;
			return {
				info: constant({
					providerType: type as ProviderTypeId,
					providerName: type,
					method,
					status: "signedIn" as const,
					catalog: { kind: "listed" as const },
				}),
				models: self.list("models", self.get(Rows, {}).rows).value,
				authorize: async () => {
					if (refusal !== "") throw new PluginError(refusal, "refused");
					return { auth: { apiKey: `token of ${type}` } };
				},
				signInAgain: async () => {
					throw invalid("args", "fake");
				},
				modelsRefreshedAt: constant<ModelsRefreshedAt>({ kind: "none" }),
				refreshModels: async () => {
					throw invalid("args", "fake");
				},
				promptCache: constant(DEFAULT_PROMPT_CACHE),
				setPromptCache: async () => DEFAULT_PROMPT_CACHE,
			};
		},
		making: async ({ thing, input }) => void inputs.set(thing, input),
	});
}
