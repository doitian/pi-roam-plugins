// How a limit reads: its amount, the time to a reset, and whether it lasts until then.

import type { Limit } from "./contract.ts";

/** How a limit stands, by colour: `fine`, `low` (it may not last) or `out` (gone, or gone soon). */
export type Level = "fine" | "low" | "out";

/**
 * A limit's pace, as `aiusage` (Ian's dotfiles) tells it: the share of the usage left over the share of the time left, to one
 * decimal. `slow`: below 1, the usage is gone before the reset (`runsOutAt`, `null` when it is gone already). `use`: 1.5 or
 * more of a limit of days, usage that goes to waste. A limit of hours fills again too soon to say so.
 */
export type Pace = {
	readonly timeLeft: number;
	readonly pace: number;
	readonly advice: "slow" | "use" | null;
	readonly runsOutAt: number | null;
};

/** The shortest span whose spare usage is worth telling. */
const LONG_MS = 24 * 3_600_000;

/** The pace of `limit` at `now`; `null` without a percentage or a span under way. */
export function paceOf({ percent, startsAt, resetsAt }: Limit, now: number): Pace | null {
	if (percent === null || startsAt === null || resetsAt === null || now >= resetsAt || startsAt >= resetsAt)
		return null;
	const span = resetsAt - startsAt;
	const timeLeft = Math.min(100, ((resetsAt - now) / span) * 100);
	const pace = Math.round((percent / timeLeft) * 10) / 10;
	const slow = pace < 1;
	return {
		timeLeft,
		pace,
		advice: slow ? "slow" : pace >= 1.5 && span >= LONG_MS ? "use" : null,
		// At the span's average so far: what was used, over the time it took.
		runsOutAt: slow && percent > 0 ? now + (Math.max(0, now - startsAt) * percent) / (100 - percent) : null,
	};
}

/** A pace as `aiusage` writes it: "0.6×" and "↓", "2.6×" and "↑", "1.1×" and nothing. */
export function paceText({ pace, advice }: Pace, locale: string | undefined): readonly [string, string] {
	const number = pace >= 10 ? ">9" : pace.toLocaleString(locale, { minimumFractionDigits: 1 });
	return [`${number}×`, advice === null ? "" : advice === "slow" ? "↓" : "↑"];
}

/** How near a saved reset's end is: `out` within 3 days, `low` within 7. */
export function expiryLevelOf(at: number, now: number): Level {
	const days = (at - now) / 86_400_000;
	return days <= 3 ? "out" : days <= 7 ? "low" : "fine";
}

/** Without a pace, the least left that is still `fine`, and the least that is only `low`: percent, else by currency. */
const PERCENT = [60, 30] as const;
const AMOUNTS: Readonly<Record<string, readonly [number, number]>> = { CNY: [70, 36], CREDITS: [200, 50] };
const AMOUNT = [12, 6] as const;

/** The level of `limit` at `now`: by its pace; `out` when it lasts less than half of the time left. */
export function levelOf(limit: Limit, pace: Pace | null, now: number): Level {
	const { percent, amount, currency, resetsAt } = limit;
	if (percent === 0) return "out";
	if (pace !== null && resetsAt !== null) {
		if (pace.runsOutAt === null) return "fine";
		return pace.runsOutAt - now < (resetsAt - now) / 2 ? "out" : "low";
	}
	const value = percent ?? amount ?? 0;
	const [fine, low] = percent !== null ? PERCENT : (AMOUNTS[currency] ?? AMOUNT);
	return value >= fine ? "fine" : value >= low ? "low" : "out";
}

/** What is left: "84%", "$18.70", "950 credits", or both where the provider gives both. */
export function leftOf({ percent, amount, currency }: Limit, locale: string | undefined): string {
	const parts: string[] = [];
	if (amount !== null) parts.push(amountOf(amount, currency, locale));
	// Never "0%" while something is left, nor "100%" once something is used.
	if (percent !== null) parts.push(`${percent > 0 && percent < 1 ? "<1" : Math.floor(percent)}%`);
	return parts.join(" · ");
}

function amountOf(amount: number, currency: string, locale: string | undefined): string {
	if (currency === "USD" || currency === "CNY")
		return new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(
			amount,
		);
	const number = new Intl.NumberFormat(locale, { maximumFractionDigits: currency === "CREDITS" ? 0 : 2 });
	return currency === "CREDITS" ? `${number.format(amount)} credits` : number.format(amount);
}

/** The time from `now` to `at` in its two largest units ("6d 4h", "1h 20m", "12m"), or `null` once it has passed. */
export function untilOf(at: number, now: number): string | null {
	const minutes = Math.floor((at - now) / 60_000);
	if (at <= now) return null;
	if (minutes < 1) return "<1m";
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ${minutes % 60}m`;
	return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}
