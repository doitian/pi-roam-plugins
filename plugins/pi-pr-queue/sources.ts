import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { type Bucket, type Opinion, type Pull, type Queue, RISK_REVIEWERS } from "./contract.ts";
import type { JiraResult } from "./jira-cache.ts";

const GRADUAL_ORG = "Gradual-Inc";
const GRADUAL = "gradual-inc/";
const repoPattern = /^[a-z\d-]+\/[a-z\d._-]+$/i;
const loginPattern = /^[a-z\d-]+$/i;
const jiraKey = /(?<![a-z\d])([a-z][a-z\d]{1,9}-[1-9]\d*)(?![a-z\d])/i;
const jiraLinks = /https:\/\/gradual-inc\.atlassian\.net\/browse\/([a-z][a-z\d]{1,9}-[1-9]\d*)(?![a-z\d])/gi;

/** Source errors safe to send to the UI. No provider output or secret values. */
export class SourceError extends Error {}

/** The commands run server-side, with no shell and nothing from the browser in their arguments. */
export type Command = <T>(name: "gh" | "composio" | "hc" | "herdr-app", args: string[]) => Promise<T>;
export const run: Command = (name, args) => {
	const home = homedir();
	const env = {
		...process.env,
		PATH: [process.env.PATH, join(home, ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
			.filter(Boolean)
			.join(delimiter),
		GH_PROMPT_DISABLED: "1",
		GH_NO_UPDATE_NOTIFIER: "1",
		NO_COLOR: "1",
	};
	return new Promise((resolve, reject) => {
		const child = execFile(
			name,
			args,
			{
				cwd: home,
				env,
				encoding: "utf8",
				timeout: name === "hc" || name === "herdr-app" ? 5_000 : 32_000,
				maxBuffer: 12 * 1024 * 1024,
			},
			(error, stdout) => {
				if (error) {
					const warning =
						name === "gh"
							? "GitHub refresh failed. Check gh auth status on the Pi host and try again."
							: name === "composio"
								? "Could not reach Jira through Composio."
								: "Could not reach Herdr on the Pi host.";
					reject(new SourceError(error.code === "ENOENT" ? `${name} was not found on the Pi host.` : warning));
					return;
				}
				try {
					resolve(JSON.parse(name === "herdr-app" && !stdout.trim() ? "null" : stdout));
				} catch {
					reject(new SourceError(`${name} returned an unreadable response.`));
				}
			},
		);
		child.stdin?.end();
	});
};

type Ref = { repo: string; number: number; id: string };
function ref(repo: string, number: number): Ref {
	if (!repoPattern.test(repo) || !Number.isSafeInteger(number) || number < 1)
		throw new SourceError("GitHub returned an invalid PR reference.");
	return { repo, number, id: `${repo.toLowerCase()}#${number}` };
}

interface SearchPage {
	total_count: number;
	incomplete_results: boolean;
	items: { number: number; repository_url: string; title: string; draft?: boolean; updated_at: string }[];
}
interface SearchHit extends Ref {
	title: string;
	draft: boolean;
	updatedAt: string;
}
interface Review {
	state: string;
	submittedAt: string | null;
}
interface Reviewer {
	login?: string;
	slug?: string;
	organization?: { login: string };
}
export interface Details {
	number: number;
	title: string;
	state: string;
	isDraft: boolean;
	updatedAt: string;
	headRefName: string;
	body: string;
	author: { login: string } | null;
	reviewDecision: string | null;
	reviewRequests: { nodes: { requestedReviewer: Reviewer | null }[] };
	latestOpinionatedReviews: { nodes: { state: string }[] };
	hao?: { nodes: { state: string }[] } | null;
	allen?: { nodes: { state: string }[] } | null;
	reviews: { nodes: Review[] };
	commits: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] };
}
interface Candidate extends Ref {
	mine: boolean;
	requested: boolean;
}

export function ticketKey(details: Pick<Details, "title" | "headRefName" | "body">): string | null {
	for (const from of [details.title, details.headRefName]) {
		const match = jiraKey.exec(from);
		if (match?.[1]) return match[1].toUpperCase();
	}
	const linked = new Set(Array.from(details.body.matchAll(jiraLinks), (match) => match[1]?.toUpperCase()));
	return linked.size === 1 ? ([...linked][0] ?? null) : null;
}

function opinion(reviews: Details["hao"]): Opinion {
	if (!reviews) return "unknown";
	const state = reviews.nodes.at(-1)?.state;
	if (state === "APPROVED") return "approved";
	if (state === "CHANGES_REQUESTED") return "changes";
	if (state === "DISMISSED") return "dismissed";
	return "not-approved";
}

export function toPull(pr: Details, candidate: Candidate, login: string): Pull | null {
	if (pr.state !== "OPEN") return null;
	const mine = candidate.mine || pr.author?.login.toLowerCase() === login.toLowerCase();
	const requests = pr.reviewRequests.nodes.flatMap(({ requestedReviewer }) =>
		requestedReviewer ? [requestedReviewer] : [],
	);
	const direct = requests.some((reviewer) => reviewer.login?.toLowerCase() === login.toLowerCase());
	const teams = requests.flatMap(({ slug, organization }) =>
		slug && organization ? [`${organization.login}/${slug}`] : [],
	);
	const submitted = pr.reviews.nodes.filter((review) => review.state !== "PENDING" && review.submittedAt);
	const formal = submitted.findLast((review) => ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state));
	const gradual = candidate.repo.toLowerCase().startsWith(GRADUAL);
	if (!mine && !direct) {
		if (
			gradual ? submitted.length === 0 : !candidate.requested || teams.length === 0 || formal?.state === "APPROVED"
		) {
			return null;
		}
	}
	const opinions = pr.latestOpinionatedReviews.nodes;
	const approvals = mine ? opinions.filter(({ state }) => state === "APPROVED").length : 0;
	const review: Pull["review"] = mine
		? pr.reviewDecision === "REVIEW_REQUIRED"
			? "required"
			: pr.reviewDecision === "CHANGES_REQUESTED" ||
					(pr.reviewDecision === null && opinions.some(({ state }) => state === "CHANGES_REQUESTED"))
				? "changes"
				: pr.reviewDecision === "APPROVED" || approvals > 0
					? "approved"
					: "none"
		: formal?.state === "APPROVED"
			? "approved"
			: formal?.state === "CHANGES_REQUESTED"
				? "changes"
				: formal?.state === "DISMISSED"
					? "dismissed"
					: submitted.length > 0
						? "commented"
						: "none";
	const rollup = pr.commits.nodes[0]?.commit.statusCheckRollup?.state;
	const ci: Pull["ci"] =
		rollup === "SUCCESS" ? "pass" : rollup === "FAILURE" || rollup === "ERROR" ? "fail" : rollup ? "pending" : "none";
	const ticket = ticketKey(pr);
	const key = gradual ? ticket : null;
	return {
		id: candidate.id,
		repo: candidate.repo,
		number: candidate.number,
		title: pr.title,
		draft: pr.isDraft,
		ci,
		bucket: mine ? "mine" : "review",
		...(!mine && pr.author?.login ? { author: pr.author.login } : {}),
		...(gradual
			? {
					gateReviews: {
						hao: opinion(pr.hao),
						allen: opinion(pr.allen),
					},
				}
			: {}),
		review,
		approvals,
		request: mine
			? null
			: direct
				? submitted.length > 0
					? "Re-requested directly"
					: "Direct request"
				: gradual
					? "Previously reviewed"
					: teams.join(", "),
		copilot: mine && pr.author?.login === "copilot-swe-agent",
		ticket,
		jira: key ? { key, status: null } : null,
	};
}

const pullFields = `number title state isDraft updatedAt headRefName body author{login} reviewDecision
  reviewRequests(first:100){nodes{requestedReviewer{... on User{login} ... on Team{slug organization{login}}}}}
  latestOpinionatedReviews(first:100,writersOnly:true){nodes{state}}
  reviews(last:50,author:$login){nodes{state submittedAt}}
  commits(last:1){nodes{commit{statusCheckRollup{state}}}}`;
const gateFields = Object.entries(RISK_REVIEWERS)
	.map(
		([alias, { login }]) =>
			`${alias}:reviews(last:1,author:${JSON.stringify(login)},states:[APPROVED,CHANGES_REQUESTED,DISMISSED]){nodes{state}}`,
	)
	.join(" ");

type Graph<T> = { data?: T; errors?: unknown[] };
type Viewer = { viewer: { login: string } };

function batches<T>(items: readonly T[], size: number): T[][] {
	const groups: T[][] = [];
	for (let i = 0; i < items.length; i += size) groups.push(items.slice(i, i + size));
	return groups;
}

/** Fetch only the requested tab. Authored PRs can render from search; reviews stream only after eligibility is checked. */
export async function readGitHub(
	bucket: Bucket,
	publish: (queue: Queue) => void | Promise<void> = () => {},
	command: Command = run,
	identify: (login: string) => void | Promise<void> = () => {},
): Promise<Queue> {
	const gh = <T>(...args: string[]) => command<T>("gh", ["api", "--hostname", "github.com", ...args]);
	const graphql = async <T>(query: string, login?: string): Promise<T> => {
		const answer = await gh<Graph<T>>("graphql", "-f", `query=${query}`, ...(login ? ["-f", `login=${login}`] : []));
		if (!answer.data || answer.errors?.length)
			throw new SourceError("GitHub could not load PR details. Try refreshing again.");
		return answer.data;
	};
	const { viewer } = await graphql<Viewer>("query { viewer { login } }");
	const login = viewer?.login;
	if (!login || !loginPattern.test(login))
		throw new SourceError("GitHub did not return your account. Check gh auth status on the Pi host.");
	await identify(login);
	async function search(query: string): Promise<SearchHit[]> {
		const pages = await gh<SearchPage[]>(
			"--method",
			"GET",
			"search/issues",
			"-f",
			`q=is:pr is:open ${query}`,
			"-F",
			"per_page=100",
			"--paginate",
			"--slurp",
		);
		if (
			!Array.isArray(pages) ||
			pages.length === 0 ||
			pages.some((page) => page.incomplete_results || page.total_count > 1000)
		)
			throw new SourceError("GitHub returned an incomplete PR search. Try refreshing again.");
		return pages.flatMap((page) =>
			page.items.map((item) => ({
				...ref(item.repository_url.replace(/^https:\/\/api\.github\.com\/repos\//, ""), item.number),
				title: item.title,
				draft: item.draft === true,
				updatedAt: item.updated_at,
			})),
		);
	}

	const candidates = new Map<string, Candidate>();
	const shown = new Map<string, { pull: Pull; updatedAt: string }>();
	const snapshot = (): Queue => ({
		login,
		updated: Date.now() as Queue["updated"],
		jiraUnavailable: false,
		pulls: [...shown.values()]
			.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.pull.id.localeCompare(b.pull.id))
			.map(({ pull }) => pull),
	});
	if (bucket === "mine") {
		for (const hit of await search(`author:${login}`)) {
			const { repo, id, number, title, draft, updatedAt } = hit;
			candidates.set(id, { repo, id, number, mine: true, requested: false });
			const ticket = ticketKey({ title, headRefName: "", body: "" });
			shown.set(id, {
				updatedAt,
				pull: {
					id,
					repo,
					number,
					title,
					draft,
					bucket,
					detailsPending: true,
					ci: "none",
					review: "none",
					approvals: 0,
					request: null,
					copilot: false,
					ticket,
					jira: repo.toLowerCase().startsWith(GRADUAL) && ticket ? { key: ticket, status: null } : null,
				},
			});
		}
		await publish(snapshot());
	} else {
		const others = `-author:${login}`;
		const [direct, reviewed, outside] = await Promise.all([
			search(`org:${GRADUAL_ORG} user-review-requested:${login} ${others}`),
			search(`org:${GRADUAL_ORG} reviewed-by:${login} ${others}`),
			search(`-org:${GRADUAL_ORG} review-requested:${login} ${others}`),
		]);
		for (const hit of reviewed) candidates.set(hit.id, { ...hit, mine: false, requested: false });
		for (const hit of [...direct, ...outside]) candidates.set(hit.id, { ...hit, mine: false, requested: true });
	}

	async function details(batch: Candidate[]): Promise<void> {
		const rows = batch.map(({ repo, number }, index) => {
			const [owner, name] = repo.split("/");
			const gates = repo.toLowerCase().startsWith(GRADUAL) ? gateFields : "";
			return `r${index}:repository(owner:${JSON.stringify(owner)},name:${JSON.stringify(name)}){pullRequest(number:${number}){${pullFields} ${gates}}}`;
		});
		const result = await graphql<Viewer & Record<`r${number}`, { pullRequest: Details | null } | null>>(
			`query($login:String!){viewer{login} ${rows.join("\n")}}`,
			login,
		);
		if (result.viewer.login.toLowerCase() !== login.toLowerCase())
			throw new SourceError("The GitHub account changed during refresh. Refresh again.");
		batch.forEach((item, index) => {
			const pr = result[`r${index}`]?.pullRequest;
			const pull = pr && toPull(pr, item, login);
			if (pr && pull?.bucket === bucket) shown.set(item.id, { pull, updatedAt: pr.updatedAt });
			else shown.delete(item.id);
		});
		await publish(snapshot());
	}
	// Two GraphQL batches at a time. Publish each as it finishes, even if its neighbour is slow.
	for (const pair of batches(batches([...candidates.values()], 15), 2)) {
		const results = await Promise.allSettled(pair.map(details));
		const failed = results.find((result) => result.status === "rejected");
		if (failed?.status === "rejected") throw failed.reason;
	}
	return snapshot();
}

export interface JiraLookup {
	results: JiraResult[];
	unavailable: boolean;
}

export async function readJira(keys: readonly string[], command: Command = run): Promise<JiraLookup> {
	const results: JiraResult[] = [];
	let unavailable = false;
	async function lookup(chunk: string[]): Promise<void> {
		try {
			const answer = await command<{
				successful: boolean;
				data?: { isLast: boolean; issues: { key: string; status?: { name?: string } }[] };
			}>("composio", [
				"execute",
				"JIRA_SEARCH_FOR_ISSUES_USING_JQL_GET",
				"-d",
				JSON.stringify({ jql: `key in (${chunk.join(",")})`, fields: ["status"], max_results: 50 }),
			]);
			if (!answer.successful || !Array.isArray(answer.data?.issues)) {
				unavailable = true;
				return;
			}
			const complete = answer.data.isLast === true;
			if (!complete) unavailable = true;
			const found = new Map(answer.data.issues.map((item) => [item.key, item]));
			for (const key of chunk) {
				const item = found.get(key);
				const status = typeof item?.status?.name === "string" ? item.status.name.trim() : "";
				if (status) results.push({ key, status });
				else if (!item && complete) results.push({ key, status: null });
				else unavailable = true;
			}
		} catch {
			unavailable = true;
		}
	}
	for (const pair of batches(batches([...new Set(keys)], 50), 2)) await Promise.all(pair.map(lookup));
	return { results, unavailable };
}
