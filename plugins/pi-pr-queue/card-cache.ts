import {
	and,
	eq,
	type FacetHost,
	int,
	json,
	lte,
	method,
	ne,
	nullable,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	str,
} from "@earendil-works/pi-roam/v1";
import { Bucket, CardSnapshot } from "./contract.ts";
import { prQueue } from "./plugin.ts";

export const CARD_RETENTION = 30 * 24 * 60 * 60 * 1000;
const Key = { person: PersonId, bucket: Bucket };
const Snapshots = prQueue.table("card-snapshots", {
	version: 1,
	columns: {
		person: PersonId,
		bucket: str<Bucket>(),
		login: str(),
		updatedAt: int(),
		usedAt: int(),
		snapshot: json(CardSnapshot, { version: 1 }),
	},
	key: ["person", "bucket"],
	indexes: { by_used: ["usedAt", "person", "bucket"] },
});

/** Last complete GitHub result per owner and tab. Jira and live terminal data have independent lifecycles. */
export const CardCache = prQueue.local("card-cache", {
	version: 1,
	params: {},
	members: {
		use: method(obj({ ...Key, login: opt(str()) }), nullable(CardSnapshot)),
		put: method(obj({ ...Key, queue: CardSnapshot })),
		discardOtherAccounts: method(obj({ person: PersonId, login: str(), observedAt: int() })),
		purge: method(obj({})),
	},
});

export function serveCardCache(host: FacetHost<PiRoamPrincipal>, now = Date.now): void {
	host.serve(CardCache, (_params, self) => {
		const rows = self.table(Snapshots);
		return {
			use: ({ login, ...key }, ctx) => {
				const at = now();
				return self.tx(async (tx) => {
					const row = await tx.get(rows, key);
					if (!row) return null;
					if (row.usedAt <= at - CARD_RETENTION) {
						tx.delete(rows, key);
						return null;
					}
					if (login && row.login !== login.toLowerCase()) return null;
					if (row.usedAt < at) tx.update(rows, key, { usedAt: at });
					return row.snapshot;
				}, ctx);
			},
			put: ({ queue, ...key }, ctx) => {
				if (queue.pulls.some((pr) => pr.detailsPending || pr.bucket !== key.bucket)) return Promise.resolve(null);
				const at = now();
				return self.tx(async (tx) => {
					const row = await tx.get(rows, key);
					if (row && row.updatedAt > queue.updated) return null;
					const snapshot = {
						...queue,
						jiraUnavailable: false,
						pulls: queue.pulls.map((pr) => (pr.jira ? { ...pr, jira: { key: pr.jira.key, status: null } } : pr)),
					};
					tx.put(rows, {
						...key,
						login: queue.login.toLowerCase(),
						updatedAt: queue.updated,
						usedAt: at,
						snapshot,
					});
					return null;
				}, ctx);
			},
			discardOtherAccounts: ({ person, login, observedAt }, ctx) =>
				self.tx((tx) => {
					tx.deleteWhere(rows, (row) =>
						and(eq(row.person, person), ne(row.login, login.toLowerCase()), lte(row.updatedAt, observedAt)),
					);
					return null;
				}, ctx),
			purge: (_args, ctx) => {
				const cutoff = now() - CARD_RETENTION;
				return self.tx((tx) => {
					tx.deleteWhere(rows, (row) => lte(row.usedAt, cutoff));
					return null;
				}, ctx);
			},
		};
	});
}
