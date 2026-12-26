import type { Pull, RiskAssessment, RiskLevel } from "./contract.ts";
import { DEFAULT_SETTINGS, inOrg, type Settings } from "./settings.ts";
import { type Command, run } from "./sources.ts";

const pageSize = 25;
const maxPages = 40;
const heading = /^ {0,3}#{1,6}\s+[^\p{L}\p{N}]*PR\s+Risk\s+Assessment\b(.*)$/iu;
const headingLevel = /^(?:\s|[*_`]|[—–:-])*(?:(?:update|risk|level)\b(?:\s|[*_`]|[—–:-])*)*L([1-5])\b/iu;
const levelLine = /^[\s#|>*_`+\p{S}-]*(?:risk\s+)?level[\s:|*_`—–-]*L([1-5])\b/iu;

type Parsed = { level?: RiskLevel };

/** The heading identifies the comment; examples and old levels mentioned in prose are not the current level. */
export function parseAssessment(body: string): Parsed | null {
	const lines = body.split(/\r?\n/);
	let fence: string | undefined;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
		if (marker?.[1]) {
			if (!fence) fence = marker[1];
			else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2]?.trim())
				fence = undefined;
			continue;
		}
		if (fence) continue;
		const match = heading.exec(line);
		if (!match) continue;
		const inHeading = headingLevel.exec(match[1] ?? "")?.[1];
		if (inHeading) return { level: `L${inHeading}` as RiskLevel };
		for (const detail of lines.slice(i + 1, i + 31)) {
			if (/^\s*(?:`{3,}|~{3,})/.test(detail) || heading.test(detail)) break;
			const found = levelLine.exec(detail)?.[1];
			if (found) return { level: `L${found}` as RiskLevel };
		}
		return {};
	}
	return null;
}

export function hasRisk(pr: Pick<Pull, "repo">, settings: Settings): boolean {
	return inOrg(pr.repo, settings);
}

interface CommentPage {
	pageInfo: { hasPreviousPage: boolean; startCursor: string | null };
	nodes: ({ body: string; url: string } | null)[];
}
type Target = Pick<Pull, "id" | "repo" | "number">;
export type RiskFinding = { id: string; assessment: RiskAssessment };
export interface RiskLookup {
	results: RiskFinding[];
	unavailable: boolean;
}

/** Batched newest-first conversation comments, walking backwards only for PRs without a definitive result yet. */
export async function readRisks(
	pulls: readonly Target[],
	login: string,
	command: Command = run,
	settings: Settings = DEFAULT_SETTINGS,
): Promise<RiskLookup> {
	const results: RiskFinding[] = [];
	let unavailable = false;
	let next = pulls.filter((pr) => hasRisk(pr, settings)).map((pr) => ({ pr, cursor: null as string | null }));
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
						const assessment = parseAssessment(comment.body);
						if (!assessment) continue;
						if (assessment.level) {
							const commentId = /#issuecomment-(\d+)$/.exec(comment.url)?.[1];
							results.push({
								id: pr.id,
								assessment: { level: assessment.level, ...(commentId ? { commentId } : {}) },
							});
						} else unavailable = true;
						return;
					}
					if (comments.pageInfo.hasPreviousPage) {
						const previous = comments.pageInfo.startCursor;
						if (!previous || previous === cursor) unavailable = true;
						else next.push({ pr, cursor: previous });
					}
				});
			} catch {
				unavailable = true;
			}
		}
	}
	return { results, unavailable: unavailable || next.length > 0 };
}
