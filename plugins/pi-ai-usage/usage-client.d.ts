// What `usage-client.js` answers, as far as this plugin reads it.

export type RawLimit = {
	readonly remaining_percent?: number | null;
	readonly used_percent?: number | null;
	readonly remaining_amount?: number | null;
	readonly currency?: string;
	readonly resets_at?: string | null;
	readonly window_starts_at?: string;
};

export type RawAccount = {
	readonly email?: string;
	readonly limits?: Readonly<Record<string, RawLimit>>;
	readonly reset_credits?: number;
	readonly reset_expiries?: readonly string[];
};

export type RawProvider = {
	readonly accounts?: readonly RawAccount[];
	readonly error?: string;
	readonly url?: string;
};

export type RawUsage = { readonly providers: Readonly<Record<string, RawProvider>> };

export type UsageClient = {
	/** Reads the providers in `names` (all by default) with the logins of this machine's command line tools. */
	(names?: readonly string[]): Promise<RawUsage>;
	/** Reads provider `name` with `token`, which is neither renewed nor stored; `gateway`: Radius's, for Radius. */
	withToken(name: string, token: string, options?: { readonly gateway?: string }): Promise<RawProvider>;
};

export function createUsageClient(options?: {
	readonly env?: Readonly<Record<string, string | undefined>>;
	readonly home?: string;
	readonly fetchImpl?: typeof fetch;
	readonly now?: () => number;
}): UsageClient;
