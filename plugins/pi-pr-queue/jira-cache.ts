import {
	arr,
	type FacetHost,
	int,
	lt,
	method,
	nullable,
	obj,
	opt,
	type PiRoamPrincipal,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import type { Queue } from "./contract.ts";
import { prQueue } from "./plugin.ts";

const DAY = 24 * 60 * 60 * 1000;
export const JIRA_RETENTION = 30 * DAY;
export const JIRA_FRESH = 5 * 60 * 1000;
const Key = str();
const At = int({ min: 0 });

/** A null status is a confirmed omission in a complete Jira response. No row means we don't know. */
const Result = obj({ key: Key, status: nullable(str()) });
export type JiraResult = Static<typeof Result>;
const Entry = obj({ key: Key, status: nullable(str()), checkedAt: At });
export type JiraEntry = Static<typeof Entry>;

const Rows = prQueue.table("jira-status-cache", {
	version: 1,
	columns: { key: Key, status: opt(str()), checkedAt: int(), usedAt: int() },
	key: ["key"],
	indexes: { by_used: ["usedAt", "key"] },
});

export const JiraCache = prQueue.local("jira-cache", {
	version: 1,
	params: {},
	members: {
		use: method(obj({ keys: arr(Key) }), arr(Entry)),
		put: method(obj({ results: arr(Result), checkedAt: At }), arr(Entry)),
		purge: method(obj({})),
	},
});

/** Durable local cache for the one configured Jira site; never exposed as a browser object. */
export function serveJiraCache(host: FacetHost<PiRoamPrincipal>, now = Date.now): void {
	host.serve(JiraCache, (_params, self) => {
		const table = self.table(Rows);
		return {
			use: ({ keys }, ctx) => {
				const at = now();
				return self.tx(async (tx) => {
					const hits: JiraEntry[] = [];
					for (const key of new Set(keys)) {
						const row = await tx.get(table, { key });
						if (!row) continue;
						if (row.usedAt <= at - JIRA_RETENTION) {
							tx.delete(table, { key });
							continue;
						}
						hits.push({ key, status: row.status ?? null, checkedAt: row.checkedAt });
						if (row.usedAt < at) tx.update(table, { key }, { usedAt: at });
					}
					return hits;
				}, ctx);
			},
			put: ({ results, checkedAt }, ctx) => {
				const at = now();
				return self.tx(async (tx) => {
					const saved: JiraEntry[] = [];
					for (const { key, status } of results) {
						const original = await tx.get(table, { key });
						if (original && original.checkedAt > checkedAt) {
							// A slow old request must not overwrite a newer answer for a ticket shared across tabs.
							saved.push({ key, status: original.status ?? null, checkedAt: original.checkedAt });
							continue;
						}
						tx.put(table, {
							key,
							status: status ?? undefined,
							checkedAt,
							usedAt: Math.max(original?.usedAt ?? 0, at),
						});
						saved.push({ key, status, checkedAt });
					}
					return saved;
				}, ctx);
			},
			purge: (_args, ctx) => {
				const cutoff = now() - JIRA_RETENTION;
				return self.tx((tx) => {
					tx.deleteWhere(table, (row) => lt(row.usedAt, cutoff + 1));
					return null;
				}, ctx);
			},
		};
	});
}

export function jiraKeys({ pulls }: Queue): string[] {
	return [...new Set(pulls.flatMap(({ jira }) => (jira ? [jira.key] : [])))];
}

export function applyJira(queue: Queue, results: ReadonlyMap<string, JiraResult>): Queue {
	return {
		...queue,
		pulls: queue.pulls.map((pr) => {
			const jira = pr.jira;
			if (!jira) return pr;
			const result = results.get(jira.key);
			return result
				? { ...pr, jira: { key: jira.key, status: result.status, missing: result.status === null } }
				: pr;
		}),
	};
}
