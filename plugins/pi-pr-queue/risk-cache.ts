import {
	arr,
	type FacetHost,
	int,
	lte,
	method,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	str,
} from "@earendil-works/pi-roam/v1";
import { type Queue, RiskAssessment, type RiskLevel } from "./contract.ts";
import { prQueue } from "./plugin.ts";
import type { RiskFinding } from "./risk.ts";

const RETENTION = 30 * 24 * 60 * 60 * 1000;
const Owner = { person: PersonId, login: str() };
const ForIds = obj({ ...Owner, ids: arr(str()) });
const Finding = obj({ id: str(), assessment: RiskAssessment });
const Rows = prQueue.table("risk-assessments", {
	version: 1,
	columns: { ...Owner, id: str(), level: str<RiskLevel>(), commentId: opt(str()), usedAt: int() },
	key: ["person", "login", "id"],
	indexes: { by_used: ["usedAt", "person", "login", "id"] },
});

export const RiskCache = prQueue.local("risk-cache", {
	version: 1,
	params: {},
	members: {
		use: method(ForIds, arr(Finding)),
		put: method(obj({ ...Owner, findings: arr(Finding) })),
		invalidate: method(ForIds),
		purge: method(obj({})),
	},
});

/** Cache only resolved assessments. Approvals remain live GitHub facts, not assessment data. */
export function serveRiskCache(host: FacetHost<PiRoamPrincipal>, now = Date.now): void {
	host.serve(RiskCache, (_params, self) => {
		const rows = self.table(Rows);
		return {
			use: ({ ids, ...scope }, ctx) => {
				const at = now();
				return self.tx(async (tx) => {
					const hits: RiskFinding[] = [];
					for (const id of new Set(ids)) {
						const key = { ...scope, id };
						const row = await tx.get(rows, key);
						if (!row) continue;
						if (row.usedAt <= at - RETENTION) {
							tx.delete(rows, key);
							continue;
						}
						hits.push({
							id,
							assessment: { level: row.level, ...(row.commentId ? { commentId: row.commentId } : {}) },
						});
						if (row.usedAt < at) tx.update(rows, key, { usedAt: at });
					}
					return hits;
				}, ctx);
			},
			put: ({ findings, ...scope }, ctx) => {
				const usedAt = now();
				return self.tx((tx) => {
					for (const { id, assessment } of findings) tx.put(rows, { ...scope, id, ...assessment, usedAt });
					return null;
				}, ctx);
			},
			invalidate: ({ ids, ...scope }, ctx) =>
				self.tx((tx) => {
					for (const id of new Set(ids)) tx.delete(rows, { ...scope, id });
					return null;
				}, ctx),
			purge: (_args, ctx) => {
				const cutoff = now() - RETENTION;
				return self.tx((tx) => {
					tx.deleteWhere(rows, (row) => lte(row.usedAt, cutoff));
					return null;
				}, ctx);
			},
		};
	});
}

export function applyRisk(queue: Queue, results: ReadonlyMap<string, RiskAssessment>): Queue {
	return {
		...queue,
		pulls: queue.pulls.map((pr) => {
			const risk = results.get(pr.id);
			return risk ? { ...pr, risk } : pr;
		}),
	};
}

export function clearRisk(queue: Queue): Queue {
	return { ...queue, pulls: queue.pulls.map(({ risk: _old, ...pr }) => pr) };
}
