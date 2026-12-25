// From the raw answers to what the page shows (`usageOf`), and when to ask again (`UsageReader`). Only the fields of
// `ProviderUsage` pass: never a credential or an upstream error's text.

import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { type Limit, PROVIDERS, type ProviderUsage, USAGE_ERRORS, type Usage } from "./contract.ts";
import type { RawLimit, RawProvider } from "./usage-client.d.ts";

/** Which login was read, and what it answered. */
export type Reading = Pick<ProviderUsage, "id" | "provider" | "source" | "name"> & { readonly raw: RawProvider };

/** Each provider's own usage page, unless its answer names a closer one. */
const PAGES: Readonly<Record<ProviderUsage["provider"], string>> = {
	claude: "https://claude.ai/new#settings/usage",
	codex: "https://chatgpt.com/#settings/Usage",
	gemini: "https://one.google.com/ai/activity",
	radius: "https://radius.earendil.com/",
	xai: "https://grok.com/?_s=usage",
};

/** The order of the known limits: shortest window first, credit last; a model's own window after the general one. */
const ORDER = ["five_hour", "seven_day", "weekly", "thirty_day", "monthly", "balance"];

/** `readings` as the page shows them; a login that failed keeps its limits of `before`, but for one signed out. */
export function usageOf(readings: readonly Reading[], before: Usage | null, at: number): Usage {
	return {
		at: at as EpochMs,
		providers: [...readings]
			.sort((a, b) => PROVIDERS.indexOf(a.provider) - PROVIDERS.indexOf(b.provider))
			.map((reading) =>
				providerOf(
					reading,
					before?.providers.find((row) => row.id === reading.id),
				),
			),
	};
}

function providerOf({ raw, ...login }: Reading, before: ProviderUsage | undefined): ProviderUsage {
	const { provider } = login;
	const account = raw.accounts?.[0];
	if (account === undefined || raw.error !== undefined) {
		const error = USAGE_ERRORS.find((code) => code === raw.error) ?? "request_failed";
		if (before !== undefined && error !== "auth_missing") return { ...before, ...login, error };
		return {
			...login,
			email: "",
			url: PAGES[provider],
			limits: [],
			savedResets: 0,
			savedResetExpiresAt: null,
			error,
		};
	}
	return {
		...login,
		email: account.email ?? "",
		url: raw.url?.startsWith("https://") ? raw.url : PAGES[provider],
		limits: Object.entries(account.limits ?? {})
			.map(([key, limit]) => limitOf(key, limit))
			.sort((a, b) => rank(a.key) - rank(b.key)),
		savedResets: account.reset_credits ?? 0,
		savedResetExpiresAt: timeOf(account.reset_expiries?.[0]),
		error: null,
	};
}

function limitOf(key: string, raw: RawLimit): Limit {
	const percent = raw.remaining_percent ?? (raw.used_percent == null ? null : 100 - raw.used_percent);
	const resetsAt = timeOf(raw.resets_at);
	return {
		key,
		percent: percent === null ? null : Math.max(0, Math.min(100, percent)),
		amount: raw.remaining_amount ?? null,
		currency: raw.currency ?? "",
		startsAt: timeOf(raw.window_starts_at) ?? startOf(key, resetsAt),
		resetsAt,
	};
}

function timeOf(text: string | null | undefined): EpochMs | null {
	const time = Date.parse(text ?? "");
	return Number.isFinite(time) ? (time as EpochMs) : null;
}

const HOUR = 3_600_000;

/** When the span ending at `resetsAt` began, by the limit's key; `null` for one of no known length. */
function startOf(key: string, resetsAt: EpochMs | null): EpochMs | null {
	if (resetsAt === null) return null;
	if (key === "monthly") {
		// The same day a month before, or that month's last day.
		const start = new Date(resetsAt);
		const day = start.getUTCDate();
		start.setUTCMonth(start.getUTCMonth() - 1);
		if (start.getUTCDate() !== day) start.setUTCDate(0);
		return start.getTime() as EpochMs;
	}
	const length = lengthOf(key);
	return length === null ? null : ((resetsAt - length) as EpochMs);
}

function lengthOf(key: string): number | null {
	if (key === "five_hour") return 5 * HOUR;
	if (key === "weekly" || key.startsWith("seven_day")) return 7 * 24 * HOUR;
	if (key === "thirty_day") return 30 * 24 * HOUR;
	// A window of another length is named by it (`usage-client.js`).
	const seconds = /^window_(\d+)s$/.exec(key)?.[1];
	return seconds === undefined ? null : Number(seconds) * 1000;
}

function rank(key: string): number {
	const at = ORDER.indexOf(key);
	if (at !== -1) return at;
	return key.startsWith("seven_day_") ? ORDER.indexOf("seven_day") + 0.5 : ORDER.indexOf("balance") - 0.5;
}

/** A reading is used this long before it is read again on its own. */
export const FRESH_MS = 30 * 60_000;

/** The least time between two readings, however often one is asked for: the providers limit how often they answer. */
export const THROTTLE_MS = 90_000;

/** Reads the providers, one reading at a time, never two within `THROTTLE_MS`. */
export class UsageReader {
	readonly #read: () => Promise<readonly Reading[]>;
	readonly #show: (usage: Usage) => void;
	readonly #now: () => number;
	#last: Usage | null = null;
	#lastAt = Number.NEGATIVE_INFINITY;
	#triedAt = Number.NEGATIVE_INFINITY;
	#running: Promise<void> | undefined;

	/** Reads the logins through `read` and hands each usage to `show`. */
	constructor(read: () => Promise<readonly Reading[]>, show: (usage: Usage) => void, now: () => number = Date.now) {
		this.#read = read;
		this.#show = show;
		this.#now = now;
	}

	/** Reads again if the last reading is older than `olderThan`; a reading under way is waited for instead. */
	refresh(olderThan: number): Promise<void> {
		if (this.#running !== undefined) return this.#running;
		const now = this.#now();
		if (now - this.#lastAt < olderThan || now - this.#triedAt < THROTTLE_MS) return Promise.resolve();
		this.#triedAt = now;
		this.#running = this.#refreshed().finally(() => {
			this.#running = undefined;
		});
		return this.#running;
	}

	/** A reading that fails whole is tried again after the throttle. */
	async #refreshed(): Promise<void> {
		const readings = await this.#read();
		this.#lastAt = this.#now();
		this.#last = usageOf(readings, this.#last, this.#lastAt);
		this.#show(this.#last);
	}
}
