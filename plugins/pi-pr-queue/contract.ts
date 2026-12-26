import {
	arr,
	bool,
	EpochMs,
	int,
	method,
	nullable,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages, prQueue } from "./plugin.ts";

export const QueueView = prQueue.view("panel");

/** A Global content entry for Coding's sidebar. Account data is served separately, only to the owner. */
const QueueToolV1 = prQueue.thing("tool", {
	version: 1,
	state: {},
	methods: {},
	ticks: {},
	seed: { name: "PR Queue", input: {} },
});

export const QueueTool = QueueToolV1.evolve((e) => e.addTick("read", { label: messages.message("open") }), {
	for: { read: "people" },
	atLeast: { read: viewer },
});

export const Bucket = oneOf("mine", "review");
export type Bucket = Static<typeof Bucket>;

export const RiskLevel = oneOf("L1", "L2", "L3", "L4", "L5");
export type RiskLevel = Static<typeof RiskLevel>;
export const RiskAssessment = obj({ level: RiskLevel, commentId: opt(str()) });
export type RiskAssessment = Static<typeof RiskAssessment>;
const Opinion = oneOf("approved", "changes", "dismissed", "not-approved", "unknown");
export type Opinion = Static<typeof Opinion>;
export const RISK_REVIEWERS = {
	hao: { name: "Hao", login: "hao-gradual" },
	allen: { name: "Allen", login: "allenwei" },
} as const;

const pullFields = {
	id: str(),
	repo: str(),
	number: int({ min: 1 }),
	title: str(),
	draft: bool(),
	bucket: Bucket,
	author: opt(str()),
	detailsPending: opt(bool()),
	ci: oneOf("pass", "fail", "pending", "none"),
	review: oneOf("approved", "changes", "required", "dismissed", "commented", "none"),
	approvals: int({ min: 0 }),
	request: nullable(str()),
	copilot: bool(),
	ticket: nullable(str()),
	jira: nullable(obj({ key: str(), status: nullable(str()), missing: opt(bool()) })),
};
const Pull = obj({ ...pullFields, risk: opt(RiskAssessment), gateReviews: opt(obj({ hao: Opinion, allen: Opinion })) });
export type Pull = Static<typeof Pull>;

// The original persisted card schema: enrichment has a separate cache and isn't part of this payload.
export const CardSnapshot = obj({
	login: str(),
	updated: EpochMs,
	pulls: arr(obj(pullFields)),
	jiraUnavailable: bool(),
});

export const Queue = obj({
	login: str(),
	updated: EpochMs,
	pulls: arr(Pull),
	jiraUnavailable: bool(),
});
export type Queue = Static<typeof Queue>;

/** Owner-only: reads use the Pi host user's connected accounts. */
const Agent = obj({
	terminal: str(),
	program: str(),
	name: nullable(str()),
	status: nullable(oneOf("working", "idle", "done", "blocked", "error")),
});
export type Agent = Static<typeof Agent>;

const Herdr = obj({ available: bool(), rows: arr(obj({ id: str(), agents: arr(Agent) })) });
export type Herdr = Static<typeof Herdr>;

const TabFeed = obj({
	queue: nullable(Queue),
	cached: bool(),
	githubLoading: bool(),
	githubError: nullable(str()),
	jiraLoading: bool(),
	riskLoading: bool(),
	riskUnavailable: bool(),
	herdrLoading: bool(),
	herdr: nullable(Herdr),
});
export type TabFeed = Static<typeof TabFeed>;
export const EMPTY_TAB: TabFeed = {
	queue: null,
	cached: false,
	githubLoading: false,
	githubError: null,
	jiraLoading: false,
	riskLoading: false,
	riskUnavailable: false,
	herdrLoading: false,
	herdr: null,
};

export const IgnoreList = obj({ login: str(), ids: arr(str()) });

export const ReviewQueue = prQueue.remote("feed", {
	version: 4,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { mine: TabFeed, review: TabFeed, ignored: arr(IgnoreList) },
	methods: {
		load: method(obj({ bucket: Bucket, force: bool() })),
		setIgnored: method(obj({ login: str(), id: str(), ignored: bool() })),
		focusAgent: method(obj({ login: str(), id: str(), terminal: str() }), nullable(str())),
	},
});
