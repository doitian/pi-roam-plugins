import type { Pull, RiskAssessment, RiskLevel } from "./contract.ts";
import { DEFAULT_SETTINGS, inOrg, type Settings } from "./settings.ts";
import { type Command, run } from "./sources.ts";

const pageSize = 25;
const maxPages = 40;
const heading = /^ {0,3}#{1,6}\s+[^\p{L}\p{N}]*PR\s+Risk\s+Assessment\b/iu;
const levelLabel = /^level:\s*L?([1-5])\b/i;

/** Parse the risk level from PR labels starting with `level:` (highest level wins if multiple exist). */
export function parseRiskLabel(labels: readonly string[]): RiskLevel | undefined {
	let best = 0;
	for (const name of labels) {
		const match = levelLabel.exec(name.trim());
		if (!match?.[1]) continue;
		const level = Number(match[1]);
		if (level > best) best = level;
	}
	return best ? (`L${best}` as RiskLevel) : undefined;
}

/** Identify a PR Risk Assessment comment heading outside fenced code blocks and blockquotes. */
export function hasAssessmentHeading(body: string): boolean {
	const lines = body.split(/\r?\n/);
	let fence: string | undefined;
	for (const line of lines) {
		const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
		if (marker?.[1]) {
			if (!fence) fence = marker[1];
			else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2]?.trim())
				fence = undefined;
			continue;
		}
		if (fence) continue;
		if (heading.test(line)) return true;
	}
	return false;
}

export function hasRisk(pr: Pick<Pull, "repo">, settings: Settings): boolean {
	return inOrg(pr.repo, settings);
}

interface CommentPage {
	pageInfo: { hasPreviousPage: boolean; startCursor: string | null };
	nodes: ({ body: string; url: string } | null)[];
}
type Target = Pick<Pull, "id" | "repo" | "number" | "risk">;
export type RiskFinding = { id: string; assessment: RiskAssessment };
export interface RiskLookup {
	results: RiskFinding[];
	unavailable: boolean;
}

/** Batched newest-first conversation comments to locate the latest PR Risk Assessment comment link. */
export async function readRisks(
	pulls: readonly Target[],
	login: string,
	command: Command = run,
	settings: Settings = DEFAULT_SETTINGS,
): Promise<RiskLookup> {
	const results: RiskFinding[] = [];
	let unavailable = false;
	let next = pulls
		.filter((pr): pr is Target & { risk: RiskAssessment } => hasRisk(pr, settings) && Boolean(pr.risk))
		.map((pr) => ({ pr, cursor: null as string | null }));
	for (let page = 0; next.length && page < maxPages; page++) {
		const round = next;
		next = [];
		for (let i = 0; i < round.length; i += 12) {
			const batch = round.slice(i, i + 12);
			const query = batch
				.map(({ pr, cursor }, index) => {
					const [owner, name] = pr.repo.split("/");
					return `p${index}:repository(owner:${JSON.stringify(owner)},name:${JSON.stringify(name)}){pullRequest(number:${pr.number}){comments(last:${pageSize}${cursor ? `,before:${JSON.stringify(cursor)}` : ""}){pageInfo{hasPreviousPage startCursor} nodes{body url}}}}`;
				})
				.join("\n");
			try {
				const { data, errors } = await command<{
					data?: { viewer: { login: string } } & Record<
						`p${number}`,
						{ pullRequest: { comments: CommentPage } | null } | null
					>;
					errors?: unknown[];
				}>("gh", ["api", "--hostname", "github.com", "graphql", "-f", `query=query { viewer{login} ${query} }`]);
				if (!data || errors?.length || data.viewer.login.toLowerCase() !== login.toLowerCase()) {
					unavailable = true;
					continue;
				}
				batch.forEach(({ pr, cursor }, index) => {
					const comments = data[`p${index}`]?.pullRequest?.comments;
					if (!comments) {
						unavailable = true;
						return;
					}
					for (const comment of [...comments.nodes].reverse()) {
						if (!comment) continue;
						if (!hasAssessmentHeading(comment.body)) continue;
						const commentId = /#issuecomment-(\d+)$/.exec(comment.url)?.[1];
						results.push({
							id: pr.id,
							assessment: { level: pr.risk.level, ...(commentId ? { commentId } : {}) },
						});
						return;
					}
					if (comments.pageInfo.hasPreviousPage) {
						const previous = comments.pageInfo.startCursor;
						if (!previous || previous === cursor) unavailable = true;
						else next.push({ pr, cursor: previous });
					} else {
						results.push({ id: pr.id, assessment: { level: pr.risk.level } });
					}
				});
			} catch {
				unavailable = true;
			}
		}
	}
	return { results, unavailable: unavailable || next.length > 0 };
}
