// The panel: every provider signed in with what is left of each of its limits, and when it was read.

import { IconButton, Link, Meter, Text } from "@earendil-works/elanor-react";
import { builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import { ErrorLine, Popover, RefreshIcon, useComponent, useMessages } from "@earendil-works/pi-roam/v1/web";
import { ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useState } from "react";
import type { Limit, ProviderUsage, Usage } from "./contract.ts";
import { expiryLevelOf, type Level, leftOf, levelOf, type Pace, paceOf, paceText, untilOf } from "./format.ts";
import { messages } from "./messages.ts";
import styles from "./usage-panel.module.css";

/** Each provider's name, and Pi's model provider of the same maker, whose logo it takes. */
const PROVIDERS: Readonly<Record<ProviderUsage["provider"], { readonly name: string; readonly logo: string }>> = {
	claude: { name: "Claude", logo: "anthropic" },
	codex: { name: "Codex", logo: "openai-codex" },
	gemini: { name: "Gemini", logo: "google" },
	radius: { name: "Radius", logo: "radius" },
	xai: { name: "xAI", logo: "xai" },
};

export type UsagePanelProps = {
	readonly usage: Usage | null;
	/** Whether a reading asked for here is under way. */
	readonly pending: boolean;
	readonly error: string | undefined;
	readonly onRefresh: () => void;
};

export function UsagePanel({ usage, pending, error, onRefresh }: UsagePanelProps) {
	const { t } = useMessages(messages);
	const now = useNow();
	const signedIn = usage?.providers.filter((row) => row.error !== "auth_missing") ?? [];
	return (
		<div className={styles.panel} data-ai-usage="">
			{signedIn.map((row) => (
				<ProviderSection key={row.id} now={now} row={row} />
			))}
			{usage !== null && signedIn.length === 0 ? <Text className={styles.quiet}>{t("nobody")}</Text> : null}
			<ErrorLine text={error} />
			<div className={styles.foot}>
				{usage === null ? <Text className={styles.quiet}>{t("loading")}</Text> : <Updated at={usage.at} />}
				<IconButton
					aria-label={t("refresh")}
					className={pending ? styles.reading : undefined}
					disabled={pending}
					hierarchy="tertiary"
					onClick={onRefresh}
				>
					<RefreshIcon />
				</IconButton>
			</div>
		</div>
	);
}

/** When the usage was read; hovering, or a press where there is no hover, tells how to read the bars. */
function Updated({ at }: { readonly at: number }) {
	const { t, locale } = useMessages(messages);
	const time = new Date(at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
	return (
		<Popover.Root>
			<Popover.Trigger className={styles.updated} delay={200} openOnHover>
				{t("updated", time)}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" side="top" sideOffset={4}>
					<Popover.Popup aria-label={t("legendTitle")} className={styles.tip} initialFocus={false}>
						<div className={styles.legend} data-ai-usage-legend="">
							<span className={styles.sampleBar} />
							<span>{t("legendBar")}</span>
							<span className={styles.sample} />
							<span>{t("legendLine")}</span>
							<span className={styles.pace} data-ai-usage-pace="slow">
								0.6× ↓
							</span>
							<span>{t("legendSlow")}</span>
							<span className={styles.pace}>1.0×</span>
							<span>{t("legendEven")}</span>
							<span className={styles.pace} data-ai-usage-pace="use">
								2.0× ↑
							</span>
							<span>{t("legendUse")}</span>
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function ProviderSection({ row, now }: { readonly row: ProviderUsage; readonly now: number }) {
	const { t } = useMessages(messages);
	const Mark = useComponent(ProviderMark);
	const { name, logo } = PROVIDERS[row.provider];
	const kind = builtInKindOf(logo)?.name;
	const account = [row.name, row.email, row.source === "local" ? t("local") : ""]
		.filter((part) => part !== "")
		.join(" · ");
	return (
		<section
			aria-label={name}
			className={styles.provider}
			data-ai-usage-provider={row.provider}
			data-ai-usage-source={row.source}
		>
			<div className={styles.head}>
				{Mark !== undefined && kind !== undefined ? <Mark kind={kind} name={name} size="1rem" /> : null}
				<Link
					aria-label={t("openUsage", name)}
					className={styles.name}
					href={row.url}
					rel="noopener noreferrer"
					target="_blank"
					variant="inherit"
				>
					{name}
				</Link>
				<span className={styles.account}>{account}</span>
			</div>
			{row.error !== null && row.error !== "auth_missing" ? (
				<Text className={styles.problem}>
					{row.error === "auth_denied" && row.source === "pi" ? t("piSignInAgain") : t(`error_${row.error}`)}
					{row.limits.length > 0 ? ` ${t("stale")}:` : null}
				</Text>
			) : null}
			{row.limits.map((limit) => (
				<LimitRow key={limit.key} limit={limit} now={now} stale={row.error !== null} />
			))}
			{row.savedResets > 0 ? <SavedResets now={now} row={row} /> : null}
		</section>
	);
}

/** What the page calls each limit; a model's own window by the model, any other by its key. */
const LIMITS = {
	five_hour: "limit_five_hour",
	seven_day: "limit_seven_day",
	thirty_day: "limit_thirty_day",
	weekly: "limit_weekly",
	monthly: "limit_monthly",
	balance: "limit_balance",
} as const;

const SEMANTIC = { fine: "neutral", low: "warning", out: "negative" } as const;

function LimitRow({ limit, now, stale }: { readonly limit: Limit; readonly now: number; readonly stale: boolean }) {
	const { t, locale } = useMessages(messages);
	const known = Object.hasOwn(LIMITS, limit.key) ? LIMITS[limit.key as keyof typeof LIMITS] : undefined;
	const model = limit.key.startsWith("seven_day_") ? limit.key.slice("seven_day_".length) : undefined;
	const label =
		known !== undefined
			? t(known)
			: model !== undefined
				? t("limitModel", model.charAt(0).toUpperCase() + model.slice(1).replaceAll("_", " "))
				: limit.key.replaceAll("_", " ");
	const left = t("left", leftOf(limit, locale));
	const until = limit.resetsAt === null ? undefined : untilOf(limit.resetsAt, now);
	const pace = paceOf(limit, now);
	const level = levelOf(limit, pace, now);
	// A reading that failed since says nothing sure of the pace now.
	const gone = stale || pace === null || pace.runsOutAt === null ? null : pace.runsOutAt;
	return (
		<div className={styles.limit} data-ai-usage-level={level} data-stale={stale ? "" : undefined}>
			<div className={styles.line}>
				<span>{label}</span>
				<span
					className={styles.reset}
					title={until === undefined ? undefined : until === null ? t("resetsNow") : t("resets", until)}
				>
					{until === null ? t("now") : until}
				</span>
				<span className={styles.left}>{left}</span>
				<PaceCell pace={stale ? null : pace} />
			</div>
			{limit.percent === null ? null : (
				<UsageBar label={label} left={left} level={level} percent={limit.percent} timeLeft={pace?.timeLeft} />
			)}
			{gone === null || limit.resetsAt === null ? null : (
				<span className={styles.warning}>
					{t("runsOut", untilOf(gone, now) ?? "<1m", untilOf(limit.resetsAt, gone) ?? "<1m")}
				</span>
			)}
		</div>
	);
}

/** The pace, coloured only where it asks for something; empty for a limit without one. */
function PaceCell({ pace }: { readonly pace: Pace | null }) {
	const { t, locale } = useMessages(messages);
	if (pace === null) return null;
	const [text, arrow] = paceText(pace, locale);
	const said = t(pace.advice === "slow" ? "paceSlow" : pace.advice === "use" ? "paceUse" : "pace", text);
	return (
		<span
			aria-label={said}
			className={styles.pace}
			data-ai-usage-pace={pace.advice ?? "even"}
			role="img"
			title={said}
		>
			{text}
			<span className={styles.arrow}>{arrow}</span>
		</span>
	);
}

/** The usage left as a bar, the time left as a mark on it, and what the usage is short of the time shaded between. */
function UsageBar({
	label,
	left,
	level,
	percent,
	timeLeft,
}: {
	readonly label: string;
	readonly left: string;
	readonly level: Level;
	readonly percent: number;
	readonly timeLeft: number | undefined;
}) {
	const { t } = useMessages(messages);
	const text = timeLeft === undefined ? left : t("barText", left, `${Math.round(timeLeft)}%`);
	return (
		<Meter.Root
			aria-label={label}
			className={styles.bar}
			getAriaValueText={() => text}
			semantic={SEMANTIC[level]}
			value={percent}
		>
			<Meter.Track>
				<Meter.Indicator />
			</Meter.Track>
			{timeLeft === undefined ? null : (
				<>
					{level !== "fine" && timeLeft > percent ? (
						<span
							className={styles.short}
							style={{ insetInlineStart: `${percent}%`, inlineSize: `${timeLeft - percent}%` }}
						/>
					) : null}
					<span
						className={styles.mark}
						data-ai-usage-time={Math.round(timeLeft)}
						style={{ insetInlineStart: `${timeLeft}%` }}
					/>
				</>
			)}
		</Meter.Root>
	);
}

function SavedResets({ row, now }: { readonly row: ProviderUsage; readonly now: number }) {
	const { t } = useMessages(messages);
	const saved = t("banked", row.savedResets);
	const until = row.savedResetExpiresAt === null ? null : untilOf(row.savedResetExpiresAt, now);
	const level = row.savedResetExpiresAt === null ? "fine" : expiryLevelOf(row.savedResetExpiresAt, now);
	return (
		<Text className={styles.saved} data-ai-usage-level={level}>
			{until === null ? saved : t("bankedUntil", saved, until)}
		</Text>
	);
}

/** The time now, read again twice a minute while the panel shows. */
function useNow(): number {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, []);
	return now;
}
