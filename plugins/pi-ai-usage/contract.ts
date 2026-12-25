// The usage of every AI provider (`ian.ai-usage.usage`), held by the Pi's owners only: the readings name the owner's
// accounts. Data only: every facet imports it.

import {
	arr,
	EpochMs,
	int,
	method,
	nul,
	num,
	obj,
	oneOf,
	Server,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { aiUsagePlugin } from "./plugin.ts";

/** Every provider read, in the order they show. */
export const PROVIDERS = ["claude", "codex", "gemini", "radius", "xai"] as const;

/** A provider's name here. */
export type ProviderName = (typeof PROVIDERS)[number];

/**
 * Why a provider could not be read. `auth_missing`: nobody is signed in to it, in Pi or on this machine;
 * `custom_config`: its Pi model provider has a configuration of its own, whose key may be meant for another address.
 */
export const USAGE_ERRORS = [
	"auth_missing",
	"auth_denied",
	"rate_limited",
	"timeout",
	"invalid_response",
	"credentials_changed",
	"credential_write_failed",
	"custom_config",
	"request_failed",
] as const;

/** One limit or credit: the percentage left, or the amount left in `currency`, or both. */
export const Limit = obj({
	/** `five_hour`, `seven_day`, `seven_day_<model>`, `monthly`, `balance`, … */
	key: str(),
	percent: union([nul(), num()]),
	amount: union([nul(), num()]),
	/** `USD`, `CNY`, `CREDITS`, or empty when the provider names none. */
	currency: str(),
	/** The span the limit is for: it began at `startsAt` and starts anew at `resetsAt`; `null` where not known. */
	startsAt: union([nul(), EpochMs]),
	resetsAt: union([nul(), EpochMs]),
});
export type Limit = Static<typeof Limit>;

/** One login of a provider as last read. With `error` set, `limits` are those of the last reading that worked, if any. */
export const ProviderUsage = obj({
	/** Pi's model provider (its thing's id), or the provider's own name for the login of a command line tool. */
	id: str(),
	provider: oneOf(...PROVIDERS),
	/** Whose login it is read with: a model provider's of Pi, or a command line tool's on the server's machine. */
	source: oneOf("pi", "local"),
	/** The name people gave Pi's model provider, where it is another than the provider's; else empty. */
	name: str(),
	email: str(),
	/** The provider's own usage page. */
	url: str(),
	limits: arr(Limit),
	/** Limit resets the account has saved up, and when the first of them expires. */
	savedResets: int({ min: 0 }),
	savedResetExpiresAt: union([nul(), EpochMs]),
	error: union([nul(), oneOf(...USAGE_ERRORS)]),
});
export type ProviderUsage = Static<typeof ProviderUsage>;

/** Every provider, read at `at`. */
export const Usage = obj({ at: EpochMs, providers: arr(ProviderUsage) });
export type Usage = Static<typeof Usage>;

export const AiUsage = aiUsagePlugin.remote("usage", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	/** The last reading; `null` until the first one is in. */
	state: { usage: union([nul(), Usage]) },
	methods: {
		/** Reads every provider again if the last reading is older than `olderThan` milliseconds (0: whatever its age). */
		refresh: method(obj({ olderThan: int({ min: 0 }) })),
	},
});
