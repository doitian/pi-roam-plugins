import { Tabs } from "@earendil-works/elanor-react";
import {
	CodeIcon,
	type Hold,
	InboxIcon,
	SearchIcon,
	useAction,
	useHeld,
	useMe,
	VisibilityOffIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Agent, type Bucket, type Herdr, type Opinion, type Pull, ReviewQueue } from "./contract.ts";
import styles from "./queue.module.css";
import type { Settings } from "./settings.ts";
import { jiraLanes } from "./workflow.ts";

const FEED_READ = ["mine", "review", "ignored", "settings"] as const;
const ciText = { pass: "Passed", fail: "Failed", pending: "Pending", none: "No checks reported" };
const reviewText = {
	approved: "Approved",
	changes: "Changes requested",
	required: "Review required",
	dismissed: "Prior review dismissed",
	commented: "Commented · not approved",
	none: "Not reviewed",
};
const tone = { pass: "good", fail: "bad", pending: "warn", none: "neutral" };
const gateText: Record<Opinion, string> = {
	approved: "Approved",
	changes: "Changes requested",
	dismissed: "Review dismissed",
	"not-approved": "Not approved",
	unknown: "Approval unavailable",
};
type Ready = Extract<Hold<typeof ReviewQueue, typeof FEED_READ>, { kind: "ready" }>;
const QUEUE_TABS = [
	{ value: "mine", label: "My PRs", Icon: CodeIcon },
	{ value: "review", label: "Pending reviews", Icon: InboxIcon },
] as const;

export function QueueSidebarScreen() {
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const hold = useHeld(ReviewQueue, owner ? {} : undefined, FEED_READ);
	return (
		<section className={styles.page} aria-label="PR Queue" data-pr-queue="sidebar">
			<div className={styles.inner}>
				{me === undefined ? (
					<output>Opening PR Queue…</output>
				) : !owner ? (
					<>
						<h1>PR Queue</h1>
						<p>Only the Pi owner can use the connected GitHub and Jira accounts.</p>
					</>
				) : hold.kind === "ready" ? (
					<QueueContent held={hold.held} />
				) : hold.kind === "loading" ? (
					<output>Opening PR Queue…</output>
				) : (
					<p role="alert">{hold.kind === "failed" ? hold.error : (hold.why ?? "PR Queue is not available.")}</p>
				)}
			</div>
		</section>
	);
}

function QueueContent({ held }: { held: Ready["held"] }) {
	const { error, pending, run } = useAction(held);
	const { error: loadError, overlap: load } = useAction(held);
	const [focusError, setFocusError] = useState<string>();
	const [notice, setNotice] = useState("");
	const [bucket, setBucket] = useState<Bucket>("mine");
	const [showIgnored, setShowIgnored] = useState(false);
	const [query, setQuery] = useState("");
	const filter = useRef<HTMLInputElement>(null);
	const started = useRef(new Set<Bucket>());
	const seenCards = useRef(new Set<Bucket>());
	const tab = held.data[bucket];
	const queue = tab.queue;
	const { ignored: lists, settings } = held.data;
	const ignoredFor = (login?: string) => new Set(lists.find((list) => list.login === login?.toLowerCase())?.ids ?? []);
	const ignored = ignoredFor(queue?.login);
	const loading = tab.githubLoading || tab.jiraLoading || tab.riskLoading || tab.herdrLoading;

	const refresh = useCallback(
		async (which: Bucket, force: boolean) => {
			setFocusError(undefined);
			setNotice("");
			await load((ctx) => held.plain.load({ bucket: which, force }, ctx));
		},
		[held, load],
	);
	useEffect(() => {
		if (tab.queue) seenCards.current.add(bucket);
		const cleared = !tab.queue && !tab.githubLoading && !tab.githubError && seenCards.current.has(bucket);
		if (started.current.has(bucket) && !cleared) return;
		started.current.add(bucket);
		if (cleared) seenCards.current.delete(bucket);
		void refresh(bucket, false);
	}, [bucket, refresh, tab.queue, tab.githubLoading, tab.githubError]);

	async function toggle(pr: Pull) {
		if (!queue) return;
		const hide = !ignored.has(pr.id);
		setNotice("");
		const result = await run((ctx) => held.plain.setIgnored({ login: queue.login, id: pr.id, ignored: hide }, ctx));
		if (result.kind !== "done") return;
		setNotice(`PR #${pr.number} ${hide ? "moved to Ignored" : "restored"}.`);
		filter.current?.focus();
	}

	async function focus(pr: Pull, agent: Agent) {
		if (!queue) return;
		setFocusError(undefined);
		setNotice("");
		const result = await run((ctx) =>
			held.plain.focusAgent({ login: queue.login, id: pr.id, terminal: agent.terminal }, ctx),
		);
		if (result.kind !== "done") return;
		if (result.value) setFocusError(result.value);
		else setNotice(`Focused Herdr agent ${agent.terminal} on the Pi host.`);
	}

	const pulls = queue?.pulls ?? [];
	const count = (which: Bucket) => {
		const next = held.data[which].queue;
		if (!next) return null;
		const hidden = ignoredFor(next.login);
		return next.pulls.filter((pr) => !hidden.has(pr.id)).length;
	};
	const ignoredHere = pulls.filter((pr) => pr.bucket === bucket && ignored.has(pr.id)).length;
	const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	const shown = pulls.filter((pr) => {
		if (pr.bucket !== bucket || ignored.has(pr.id) !== showIgnored) return false;
		const text = [
			pr.repo,
			`#${pr.number}`,
			pr.title,
			pr.author && `@${pr.author}`,
			pr.jira?.key,
			pr.jira?.status,
			pr.risk?.level,
		]
			.filter(Boolean)
			.join(" ")
			.toLowerCase();
		return terms.every((term) => text.includes(term));
	});
	const empty = terms.length
		? "No PRs match this filter."
		: showIgnored
			? "No open PRs are ignored in this tab."
			: bucket === "mine"
				? "You have no open PRs in the queue."
				: "You’re all caught up on reviews.";

	return (
		<>
			<header className={styles.header}>
				<div>
					<div className={styles.kicker}>
						GitHub <span aria-hidden="true">/</span> Jira
					</div>
					<h1>PR Queue</h1>
					<p className={styles.sub}>
						{queue ? (
							<>
								@{queue.login} <span aria-hidden="true">·</span> {tab.cached ? "Cached" : "Updated"}{" "}
								{new Date(queue.updated).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
							</>
						) : (
							"Your pull requests and reviews in one place."
						)}
					</p>
				</div>
				<button
					className={styles.refresh}
					type="button"
					disabled={loading}
					onClick={() => void refresh(bucket, true)}
				>
					{loading ? "Refreshing…" : "Refresh"}
				</button>
			</header>
			{(tab.githubError || loadError || error) && (
				<p role="alert" className={styles.alert}>
					{tab.githubError || loadError || error}
					{tab.githubError && queue ? (tab.cached ? " Showing cached PRs." : " Showing available PRs.") : ""}
				</p>
			)}
			{queue?.jiraUnavailable && !tab.jiraLoading && (
				<output className={styles.alert}>Some Jira statuses could not be loaded.</output>
			)}
			{tab.riskUnavailable && !tab.riskLoading && (
				<output className={styles.alert}>Some PR risk assessments could not be read.</output>
			)}
			{focusError && (
				<p role="alert" className={styles.alert}>
					{focusError}
				</p>
			)}
			<Tabs.Root
				value={bucket}
				onValueChange={(value) => {
					if (value === "mine" || value === "review") setBucket(value);
				}}
			>
				<div className={styles.toolbar} data-pr-queue-toolbar="">
					<Tabs.List className={styles.tabs} aria-label="PR queues">
						{QUEUE_TABS.map(({ value, label, Icon }) => {
							const total = count(value);
							return (
								<Tabs.Tab key={value} value={value} className={styles.tab}>
									<Icon aria-hidden="true" className={styles.toolbarIcon} />
									<span>{label}</span>
									{total !== null && (
										<span aria-hidden="true" className={styles.tabCount}>
											{total}
										</span>
									)}
								</Tabs.Tab>
							);
						})}
						<Tabs.Indicator className={styles.tabIndicator} aria-hidden="true" />
					</Tabs.List>
					<div className={styles.filters}>
						<div className={styles.searchBox}>
							<SearchIcon aria-hidden="true" className={styles.toolbarIcon} />
							<input
								ref={filter}
								className={styles.search}
								type="search"
								aria-label="Filter pull requests"
								placeholder="Filter PRs…"
								value={query}
								onChange={(event) => setQuery(event.currentTarget.value)}
							/>
						</div>
						<button
							type="button"
							className={styles.ignored}
							aria-pressed={showIgnored}
							disabled={!queue}
							onClick={() => setShowIgnored(!showIgnored)}
						>
							<VisibilityOffIcon aria-hidden="true" className={styles.toolbarIcon} />
							<span>Ignored</span> <span className={styles.ignoredCount}>{ignoredHere}</span>
						</button>
					</div>
				</div>
				{QUEUE_TABS.map(({ value }) => (
					<Tabs.Panel key={value} value={value}>
						{value === bucket &&
							(shown.length > 0 ? (
								<Kanban
									pulls={shown}
									settings={settings}
									ignored={showIgnored}
									pending={pending}
									onToggle={toggle}
									herdr={tab.herdr ?? undefined}
									onFocus={focus}
									githubLoading={tab.githubLoading}
									jiraLoading={tab.jiraLoading}
									riskLoading={tab.riskLoading}
									herdrLoading={tab.herdrLoading}
								/>
							) : tab.githubLoading || (!queue && !tab.githubError && !loadError) ? (
								<output className={styles.empty}>
									Loading {bucket === "mine" ? "your PRs" : "pending reviews"} from GitHub…
								</output>
							) : queue ? (
								<p className={styles.empty}>{empty}</p>
							) : null)}
					</Tabs.Panel>
				))}
			</Tabs.Root>
			<output className={styles.sr}>{notice}</output>
			<footer className={styles.footer}>
				{settings.org && (
					<>
						For <strong>{settings.org}</strong>, the review tab shows PRs that request you directly or that you’ve
						already reviewed. A team request alone doesn’t count.{" "}
					</>
				)}
				Ignoring a PR only hides it here.
			</footer>
		</>
	);
}

type RowActions = {
	settings: Settings;
	ignored: boolean;
	pending: boolean;
	onToggle: (pr: Pull) => Promise<void>;
	onFocus?: (pr: Pull, agent: Agent) => Promise<void>;
};

function Kanban({
	pulls,
	herdr,
	githubLoading,
	jiraLoading,
	riskLoading,
	herdrLoading,
	...actions
}: RowActions & {
	pulls: Pull[];
	herdr?: Herdr;
	githubLoading: boolean;
	jiraLoading: boolean;
	riskLoading: boolean;
	herdrLoading: boolean;
}) {
	const lanes = jiraLanes(pulls, actions.settings, jiraLoading);
	const viewport = useRef<HTMLDivElement>(null);
	const [before, setBefore] = useState(false);
	const [after, setAfter] = useState(false);
	const measure = useCallback(() => {
		const el = viewport.current;
		if (!el) return;
		setBefore(el.scrollLeft > 1);
		setAfter(el.scrollLeft + el.clientWidth + 1 < el.scrollWidth);
	}, []);
	useEffect(() => {
		measure();
		const el = viewport.current;
		if (!el || lanes.length < 2 || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, [measure, lanes.length]);
	function scroll(direction: number) {
		const el = viewport.current;
		if (el) el.scrollBy({ left: direction * Math.max(220, el.clientWidth - 100) });
	}
	const agents = herdr?.available ? new Map(herdr.rows.map((row) => [row.id, row.agents])) : undefined;
	return (
		<section className={styles.kanban} aria-label="Jira workflow board" aria-busy={actions.pending}>
			<div className={styles.boardHeader}>
				<p>
					{actions.ignored ? "Showing ignored PRs · " : ""}Jira workflow order
					{githubLoading
						? " · Loading GitHub details…"
						: jiraLoading
							? " · Loading Jira statuses…"
							: riskLoading
								? " · Checking PR risk…"
								: herdrLoading
									? " · Finding Herdr agents…"
									: ""}
				</p>
				{(before || after) && (
					<div className={styles.boardNavigation}>
						<button aria-label="Earlier Jira stages" type="button" disabled={!before} onClick={() => scroll(-1)}>
							←
						</button>
						<button aria-label="Later Jira stages" type="button" disabled={!after} onClick={() => scroll(1)}>
							→
						</button>
					</div>
				)}
			</div>
			<div className={styles.board} onScroll={measure} ref={viewport}>
				{lanes.map((lane) => (
					<section key={lane.id} className={styles.lane} aria-label={lane.title} data-phase={lane.phase}>
						<h2 className={styles.laneHeading}>
							<span>{lane.title}</span>
							<span className={styles.laneCount} aria-hidden="true">
								{lane.pulls.length}
							</span>
						</h2>
						<ul className={styles.cards}>
							{lane.pulls.map((pr) => (
								<PullCard
									key={pr.id}
									pr={pr}
									agents={agents ? (agents.get(pr.id) ?? []) : undefined}
									githubLoading={githubLoading}
									herdrLoading={herdrLoading}
									{...actions}
								/>
							))}
						</ul>
					</section>
				))}
			</div>
		</section>
	);
}

function RiskBadge({
	pr,
	url,
	settings,
	githubLoading,
}: {
	pr: Pull;
	url: string;
	settings: Settings;
	githubLoading: boolean;
}) {
	const risk = pr.risk;
	if (!risk) return null;
	const reviewer = settings.riskReviewers[risk.level];
	const approval = reviewer && pr.gateReviews?.[risk.level];
	const color = approval === "approved" ? "good" : approval === "changes" ? "bad" : "neutral";
	const label = `Risk ${risk.level}`;
	const comment = risk.commentId && /^\d+$/.test(risk.commentId) ? `${url}#issuecomment-${risk.commentId}` : undefined;
	return (
		<div className={styles.riskBar} data-risk-level={risk.level}>
			{comment ? (
				<a
					className={styles.riskLevel}
					href={comment}
					target="_blank"
					rel="noreferrer"
					title="Open PR Risk Assessment"
				>
					{label}
				</a>
			) : (
				<span className={styles.riskLevel}>{label}</span>
			)}
			{reviewer && (
				<span className={`${styles.gate} ${styles[color]}`}>
					{reviewer.name}:{" "}
					{approval ? gateText[approval] : githubLoading ? "Checking approval…" : "Approval unavailable"}
				</span>
			)}
		</div>
	);
}

function PullCard({
	pr,
	settings,
	ignored,
	pending,
	onToggle,
	agents,
	githubLoading,
	herdrLoading,
	onFocus,
}: RowActions & { pr: Pull; agents: Agent[] | undefined; githubLoading: boolean; herdrLoading: boolean }) {
	const mine = pr.bucket === "mine";
	const url = `https://github.com/${pr.repo}/pull/${pr.number}`;
	const waiting = pr.detailsPending ? (githubLoading ? "Loading…" : "Unavailable") : undefined;
	const review =
		mine && pr.review === "approved" && pr.approvals > 0
			? `${pr.approvals} approval${pr.approvals === 1 ? "" : "s"}`
			: mine && pr.review === "none"
				? "No approvals"
				: reviewText[pr.review];
	const reviewTone =
		pr.review === "approved"
			? "good"
			: pr.review === "changes"
				? "bad"
				: pr.review === "required" || pr.review === "dismissed"
					? "warn"
					: "neutral";
	return (
		<li className={styles.card}>
			<div className={styles.identity}>
				<div className={styles.repo}>
					{pr.repo} #{pr.number} {pr.draft && <span className={styles.draft}>Draft</span>}
				</div>
				<a className={styles.title} href={url} target="_blank" rel="noreferrer">
					{pr.title}
				</a>
				{!mine && (
					<div className={styles.byline}>
						<span className={styles.author}>{pr.author ? `@${pr.author}` : "Unknown author"}</span>
						{pr.request && (
							<span className={styles.request}>
								{pr.request.includes("/") ? `Team · ${pr.request}` : pr.request}
							</span>
						)}
					</div>
				)}
				{pr.copilot && <div className={styles.detail}>Opened by Copilot on your behalf</div>}
			</div>
			<dl className={styles.statuses}>
				<div>
					<dt>CI</dt>
					<dd>
						<span className={`${styles.badge} ${styles[tone[pr.ci]]}`}>{waiting ?? ciText[pr.ci]}</span>
					</dd>
				</div>
				<div>
					<dt>{mine ? "Approval" : "Your review"}</dt>
					<dd>
						<span className={`${styles.badge} ${styles[reviewTone]}`}>{waiting ?? review}</span>
					</dd>
				</div>
				{pr.jira && settings.jiraUrl && (
					<div>
						<dt>Jira</dt>
						<dd>
							<a href={`${settings.jiraUrl}/browse/${pr.jira.key}`} target="_blank" rel="noreferrer">
								{pr.jira.key}
							</a>
						</dd>
					</div>
				)}
			</dl>
			{pr.risk && <RiskBadge pr={pr} url={url} settings={settings} githubLoading={githubLoading} />}
			<button
				className={styles.toggle}
				type="button"
				disabled={pending}
				aria-label={`${ignored ? "Restore" : "Ignore"} ${pr.repo} #${pr.number}`}
				onClick={() => void onToggle(pr)}
			>
				{ignored ? "Restore" : "Ignore"}
			</button>
			{onFocus && (mine ? pr.ticket : agents?.length) ? (
				<div className={styles.agents}>
					<span className={styles.agentHeading}>Herdr</span>
					{agents?.length ? (
						<ul aria-label={`Herdr agents on ${mine ? pr.ticket : `PR #${pr.number}`}`}>
							{agents.map((agent) => (
								<li key={agent.terminal}>
									<button
										type="button"
										className={styles.agent}
										disabled={pending}
										title={`Focus ${agent.terminal} in Herdr on the Pi host`}
										onClick={() => void onFocus(pr, agent)}
									>
										<span className={styles.agentDot} data-state={agent.status} aria-hidden="true" />
										<strong>{agent.name || agent.program}</strong>
										<span>
											{agent.name ? `${agent.program} · ` : ""}
											{agent.terminal}
											{agent.status ? ` · ${agent.status}` : ""}
										</span>
									</button>
								</li>
							))}
						</ul>
					) : (
						<span className={styles.detail}>
							{herdrLoading
								? "Finding Herdr agents…"
								: agents
									? "No live agents on this ticket"
									: "Could not read Herdr on the Pi host"}
						</span>
					)}
				</div>
			) : null}
		</li>
	);
}
