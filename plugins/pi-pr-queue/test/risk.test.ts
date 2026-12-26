import assert from "node:assert/strict";
import { it } from "node:test";
import { parseAssessment, readRisks } from "../risk.ts";
import type { Command } from "../sources.ts";
import { other, pr, settings } from "./fixture.ts";

it("reads explicit risk levels from current assessment headings and fields, not quoted examples", () => {
	assert.deepEqual(parseAssessment("## 🛡️ PR Risk Assessment Update\n\n### 🔴 **LEVEL L4 ⬇️ (WAS L5)**"), {
		level: "L4",
	});
	assert.deepEqual(parseAssessment("## PR Risk Assessment — L2 (1 peer)\nDetails: L5 is different"), { level: "L2" });
	assert.deepEqual(parseAssessment("## PR Risk Assessment\n\n| **Level** | `L5` |"), { level: "L5" });
	assert.deepEqual(parseAssessment("## PR Risk Assessment\n\n**Level:** `L3`"), { level: "L3" });
	assert.deepEqual(parseAssessment("## PR Risk Assessment\nNo level declared, don't infer L4"), {});
	assert.equal(parseAssessment("Old L5 example:\n```markdown\n## PR Risk Assessment — L5\n```"), null);
	assert.equal(parseAssessment("> ## PR Risk Assessment — L5\n\n## Unrelated review"), null);
});

it("walks comments backwards if necessary, uses only the latest assessment, and skips other repos", async () => {
	const target = { ...pr, number: 101 };
	const second = { ...other, number: 202 };
	const elsewhere = { ...pr, repo: "Someone/Else", id: "someone/else#12", number: 12 };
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
				? { data: { viewer, p0: page([{ body: "## PR Risk Assessment\nLevel: L5", url: url(345) }]) } }
				: {
						data: {
							viewer,
							p0: page([
								{ body: "## PR Risk Assessment — L1", url: url(123) },
								{ body: "## PR Risk Assessment Update\n### LEVEL L4 (was L1)", url: url(234) },
							]),
							p1: page([{ body: "This is not an assessment", url: url(456) }], "older"),
						},
					}
		) as T;
	};
	const result = await readRisks([target, second, elsewhere], "ian", command, settings);
	assert.deepEqual(result, {
		unavailable: false,
		results: [
			{ id: target.id, assessment: { level: "L4", commentId: "234" } },
			{ id: second.id, assessment: { level: "L5", commentId: "345" } },
		],
	});
	assert.equal(calls.length, 2);
	assert.ok(calls.every((args) => !args.at(-1)?.includes('owner:"Someone"')));
	assert.ok(!calls[1]?.at(-1)?.includes("number:101"));
});

it("does not carry forward an older assessment when the latest assessment has no parseable level", async () => {
	const command: Command = async <T>() =>
		({
			data: {
				viewer: { login: "ian" },
				p0: {
					pullRequest: {
						comments: {
							nodes: [
								{ body: "## PR Risk Assessment — L4", url: "" },
								{ body: "## PR Risk Assessment Update\nLevel not declared", url: "" },
							],
							pageInfo: { hasPreviousPage: false, startCursor: null },
						},
					},
				},
			},
		}) as T;
	assert.deepEqual(await readRisks([pr], "ian", command, settings), { results: [], unavailable: true });
});
