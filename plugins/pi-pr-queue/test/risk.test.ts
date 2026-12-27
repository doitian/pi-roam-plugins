import assert from "node:assert/strict";
import { it } from "node:test";
import { hasAssessmentHeading, parseRiskLabel, readRisks } from "../risk.ts";
import type { Command } from "../sources.ts";
import { other, pr, settings } from "./fixture.ts";

it("parses risk levels from level: labels and detects assessment headings outside fences and quotes", () => {
	assert.equal(parseRiskLabel(["bug", "level:L4"]), "L4");
	assert.equal(parseRiskLabel(["level:l2", "level:L5"]), "L5");
	assert.equal(parseRiskLabel(["level: 3"]), "L3");
	assert.equal(parseRiskLabel(["mylevel:L4", "level:unknown", "enhancement"]), undefined);
	assert.equal(hasAssessmentHeading("## 🛡️ PR Risk Assessment Update\n\nDetails"), true);
	assert.equal(hasAssessmentHeading("Old L5 example:\n```markdown\n## PR Risk Assessment — L5\n```"), false);
	assert.equal(hasAssessmentHeading("> ## PR Risk Assessment — L5\n\n## Unrelated review"), false);
});

it("walks comments backwards for the latest assessment link, keeps the label level, and skips unlabeled or other PRs", async () => {
	const target = { ...pr, number: 101, risk: { level: "L4" as const } };
	const second = { ...other, number: 202, risk: { level: "L5" as const } };
	const unlabeled = { ...pr, id: "acme-co/web-app#303", number: 303 };
	const elsewhere = { ...pr, repo: "Someone/Else", id: "someone/else#12", number: 12, risk: { level: "L3" as const } };
	const calls: string[][] = [];
	const url = (id: number) => `https://github.com/Acme-Co/web-app/pull/101#issuecomment-${id}`;
	const page = (nodes: { body: string; url: string }[], startCursor: string | null = null) => ({
		pullRequest: { comments: { nodes, pageInfo: { hasPreviousPage: !!startCursor, startCursor } } },
	});
	const command: Command = async <T>(_name: Parameters<Command>[0], args: string[]) => {
		calls.push(args);
		const viewer = { login: "ian" };
		return (
			args.at(-1)?.includes('before:"older"')
				? { data: { viewer, p0: page([{ body: "## PR Risk Assessment\nLevel: L2", url: url(345) }]) } }
				: {
						data: {
							viewer,
							p0: page([
								{ body: "## PR Risk Assessment — L1", url: url(123) },
								{ body: "## PR Risk Assessment Update\nLevel not declared", url: url(234) },
							]),
							p1: page([{ body: "This is not an assessment", url: url(456) }], "older"),
						},
					}
		) as T;
	};
	const result = await readRisks([target, second, unlabeled, elsewhere], "ian", command, settings);
	assert.deepEqual(result, {
		unavailable: false,
		results: [
			{ id: target.id, assessment: { level: "L4", commentId: "234" } },
			{ id: second.id, assessment: { level: "L5", commentId: "345" } },
		],
	});
	assert.equal(calls.length, 2);
	assert.ok(calls.every((args) => !args.at(-1)?.includes('owner:"Someone"')));
	assert.ok(calls.every((args) => !args.at(-1)?.includes("number:303")));
	assert.ok(!calls[1]?.at(-1)?.includes("number:101"));
});

it("returns the label level without a comment link when no assessment comment exists", async () => {
	const command: Command = async <T>() =>
		({
			data: {
				viewer: { login: "ian" },
				p0: {
					pullRequest: {
						comments: {
							nodes: [{ body: "Looks good!", url: "" }],
							pageInfo: { hasPreviousPage: false, startCursor: null },
						},
					},
				},
			},
		}) as T;
	assert.deepEqual(await readRisks([{ ...pr, risk: { level: "L3" } }], "ian", command, settings), {
		results: [{ id: pr.id, assessment: { level: "L3" } }],
		unavailable: false,
	});
});
