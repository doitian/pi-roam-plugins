import {
	arr,
	bool,
	type Context,
	constant,
	contribute,
	defineFacet,
	eq,
	type FacetHost,
	invalid,
	json,
	method,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	reportError,
	type Self,
	sleep,
	str,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, ConfigFiles, thingServer } from "@earendil-works/pi-roam/v1/server";
import { CardCache, serveCardCache } from "./card-cache.ts";
import {
	type Bucket,
	EMPTY_TAB,
	IgnoreList,
	type Pull,
	type Queue,
	QueueTool,
	ReviewQueue,
	type RiskAssessment,
	type TabFeed,
} from "./contract.ts";
import { focusHerdr, hasHerdrTarget, readHerdr } from "./herdr.ts";
import { applyJira, JIRA_FRESH, JiraCache, type JiraEntry, jiraKeys, serveJiraCache } from "./jira-cache.ts";
import { prQueue } from "./plugin.ts";
import { hasRisk, readRisks } from "./risk.ts";
import { applyRisk, RiskCache, serveRiskCache } from "./risk-cache.ts";
import { DEFAULT_SETTINGS, type Settings, usesJira } from "./settings.ts";
import { followSettings, reportSettings, SettingsFile } from "./settings-file.ts";
import { readGitHub, readJira, SourceError } from "./sources.ts";

const Key = { person: PersonId, login: str() };
const Rows = prQueue.table("ignored", {
	version: 1,
	columns: { ...Key, ids: json(arr(str()), { version: 1 }) },
	key: ["person", "login"],
});
const Store = prQueue.local("ignored-store", {
	version: 1,
	params: {},
	members: {
		ignored: queries(IgnoreList, { forPerson: obj({ person: PersonId }) }),
		set: method(obj({ ...Key, id: str(), ignored: bool() })),
	},
});

const CACHE_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

function sweepCaches(host: FacetHost<PiRoamPrincipal>) {
	contribute(host, prQueue.id("cache-cleanup"), (self) => {
		const jira = self.get(JiraCache, {});
		const cards = self.get(CardCache, {});
		const risk = self.get(RiskCache, {});
		self.onLive(async (ctx) => {
			while (!ctx.abortSignal?.aborted) {
				for (const result of await Promise.allSettled([
					jira.purge({}, ctx),
					cards.purge({}, ctx),
					risk.purge({}, ctx),
				])) {
					if (result.status === "rejected" && !ctx.abortSignal?.aborted)
						reportError("PR Queue: purging inactive cache entries", result.reason, ctx);
				}
				try {
					await sleep(DAY_MS, ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted) return;
					throw error;
				}
			}
		});
	});
}

export function serve(
	host: FacetHost<PiRoamPrincipal>,
	{
		github = readGitHub,
		jira = readJira,
		herdr = readHerdr,
		focus = focusHerdr,
		risks = readRisks,
		now = Date.now,
		follow = (_self: Self<PiRoamPrincipal>): Watchable<Settings> => constant(DEFAULT_SETTINGS),
	} = {},
): void {
	thingServer(host, QueueTool, { accepts: { 1: {} }, implement: () => ({}) });
	serveJiraCache(host, now);
	serveCardCache(host, now);
	serveRiskCache(host, now);
	sweepCaches(host);
	host.serve(Store, (_params, self) => {
		const rows = self.table(Rows);
		return {
			ignored: self.queries(
				rows,
				{
					reads: ["login", "ids"],
					map: ({ login, ids }) => ({ login, ids }),
				},
				{
					forPerson: ({ person }: { person: PersonId }) => query(Rows).where((row) => eq(row.person, person)),
				},
			),
			set: ({ id, ignored, ...key }, ctx) =>
				self.tx(async (tx) => {
					const current = (await tx.get(rows, key))?.ids ?? [];
					if (current.includes(id) === ignored) return null;
					if (ignored && current.length >= 10_000) throw invalid("args", "PR Queue: ignore list is full");
					tx.put(rows, { ...key, ids: ignored ? [...current, id] : current.filter((item) => item !== id) });
					return null;
				}, ctx),
		};
	});

	host.serve(
		ReviewQueue,
		(_params, principal, _admitted, self) => {
			const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
			const store = self.get(Store, {});
			const cache = self.get(JiraCache, {});
			const cards = self.get(CardCache, {});
			const riskCache = self.get(RiskCache, {});
			const ignoreLists = self.liveQuery(store.ignored.forPerson, { person }, { first: 1000 });
			const tabs = { mine: self.writable<TabFeed>(EMPTY_TAB), review: self.writable<TabFeed>(EMPTY_TAB) };
			const current: Record<Bucket, TabFeed> = { mine: EMPTY_TAB, review: EMPTY_TAB };
			const inFlight: Partial<Record<Bucket, Promise<void>>> = {};
			const complete: Record<Bucket, number> = { mine: 0, review: 0 };
			let account: string | undefined;
			const followed = follow(self);
			function patch(bucket: Bucket, changes: Partial<TabFeed>) {
				current[bucket] = { ...current[bucket], ...changes };
				tabs[bucket].set(current[bucket]);
			}

			async function fill(bucket: Bucket, force: boolean, context: Context): Promise<void> {
				const cacheReads = new Map<string, Promise<JiraEntry | undefined>>();
				const known = new Map<string, JiraEntry>();
				const loadedRisks = new Map<string, Promise<RiskAssessment | undefined>>();
				const settings = followed.value;
				let revision = 0;
				async function assessed(
					queue: Queue,
					live: boolean,
				): Promise<{ queue: Queue; stale: Pull[]; removed: string[] }> {
					const login = queue.login.toLowerCase();
					const ids = queue.pulls.filter((pr) => hasRisk(pr, settings)).map((pr) => pr.id);
					const unread = ids.filter((id) => !loadedRisks.has(`${login}:${id}`));
					if (unread.length) {
						const rows = riskCache
							.use({ person, login, ids: unread }, context)
							.then((hits) => new Map(hits.map((row) => [row.id, row.assessment])))
							.catch(() => new Map<string, RiskAssessment>());
						for (const id of unread)
							loadedRisks.set(
								`${login}:${id}`,
								rows.then((hits) => hits.get(id)),
							);
					}
					const cached = new Map<string, RiskAssessment>();
					await Promise.all(
						ids.map(async (id) => {
							const assessment = await loadedRisks.get(`${login}:${id}`);
							if (assessment) cached.set(id, assessment);
						}),
					);
					if (!live) return { queue: applyRisk(queue, cached), stale: [], removed: [] };
					const matched = new Map<string, RiskAssessment>();
					const stale: Pull[] = [];
					const removed: string[] = [];
					for (const pr of queue.pulls) {
						if (!hasRisk(pr, settings)) continue;
						const hit = cached.get(pr.id);
						if (!pr.risk) {
							if (hit) removed.push(pr.id);
							continue;
						}
						if (hit && hit.level === pr.risk.level) matched.set(pr.id, hit);
						else stale.push(pr);
					}
					return { queue: applyRisk(queue, matched), stale, removed };
				}
				async function withCache(
					queue: Queue,
					live: boolean,
				): Promise<{ queue: Queue; stale: Pull[]; removed: string[] }> {
					const keys = jiraKeys(queue);
					const unread = keys.filter((key) => !cacheReads.has(key));
					if (unread.length) {
						const rows = cache
							.use({ keys: unread }, context)
							.then((hits) => new Map(hits.map((entry) => [entry.key, entry])))
							.catch(() => new Map<string, JiraEntry>());
						for (const key of unread)
							cacheReads.set(
								key,
								rows.then((hits) => {
									const hit = hits.get(key);
									if (hit) known.set(key, hit);
									return hit;
								}),
							);
					}
					const [riskState] = await Promise.all([
						assessed(queue, live),
						Promise.all(keys.map((key) => cacheReads.get(key))),
					]);
					return { ...riskState, queue: applyJira(riskState.queue, known) };
				}
				complete[bucket] = 0;
				patch(bucket, { githubLoading: true, githubError: null, riskUnavailable: false });
				if (!current[bucket].queue) {
					const restored = await cards.use({ person, bucket, login: account }, context).catch(() => null);
					if (restored) {
						const { queue: cached } = await withCache(restored, false);
						// If another tab verified a different account during the disk read, don't paint the old board.
						if (!account || account === cached.login.toLowerCase()) {
							patch(bucket, { queue: cached, cached: true, herdrLoading: cached.pulls.some(hasHerdrTarget) });
						}
					}
				}
				const before = current[bucket].queue;
				const warm = before !== null && !before.pulls.some((pr) => pr.detailsPending);
				let verified: string | undefined;
				async function identify(login: string) {
					const normalized = login.toLowerCase();
					if (verified === normalized) return;
					verified = normalized;
					if (account === normalized) return;
					account = normalized;
					for (const name of ["mine", "review"] as const) {
						const old = current[name].queue;
						if (old && old.login.toLowerCase() !== account) {
							complete[name] = 0;
							patch(name, { ...EMPTY_TAB, githubLoading: name === bucket || !!inFlight[name] });
						}
					}
					await cards.discardOtherAccounts({ person, login, observedAt: now() }, context).catch(() => null);
				}
				let base: Queue;
				try {
					base = await github(
						bucket,
						async (queue) => {
							if (!verified) await identify(queue.login);
							// While refreshing a loaded board, keep it stable until the new GitHub results are ready.
							if (verified !== account || (warm && before?.login === queue.login)) return;
							const step = ++revision;
							const { queue: cached, stale } = await withCache(queue, true);
							if (step !== revision || verified !== account) return;
							patch(bucket, {
								queue: cached,
								cached: false,
								jiraLoading: cached.pulls.some(
									(pr) =>
										(pr.jira && !pr.jira.status && !pr.jira.missing) ||
										(pr.detailsPending && usesJira(pr.repo, settings)),
								),
								riskLoading: stale.length > 0,
								herdr: null,
								herdrLoading: cached.pulls.some(hasHerdrTarget),
							});
						},
						undefined,
						identify,
						settings,
					);
					if (!verified) await identify(base.login);
					if (base.login.toLowerCase() !== account)
						throw new SourceError("The GitHub account changed during refresh. Refresh again.");
				} catch (error) {
					patch(bucket, {
						githubLoading: false,
						jiraLoading: false,
						riskLoading: false,
						herdrLoading: false,
						githubError: error instanceof SourceError ? error.message : "Could not refresh GitHub. Try again.",
					});
					return;
				}

				++revision;
				const { queue, stale: riskTargets, removed } = await withCache(base, true);
				if (queue.login.toLowerCase() !== account) {
					patch(bucket, { githubLoading: false });
					return;
				}
				const checkedAt = now();
				const keys = jiraKeys(queue).filter(
					(key) => force || checkedAt - (known.get(key)?.checkedAt ?? -Infinity) >= JIRA_FRESH,
				);
				const jiraLoading = keys.length > 0;
				const riskLoading = riskTargets.length > 0;
				const herdrLoading = queue.pulls.some(hasHerdrTarget);
				patch(bucket, {
					queue,
					cached: false,
					githubLoading: false,
					jiraLoading,
					riskLoading,
					herdrLoading,
					herdr: herdrLoading
						? before?.login === queue.login
							? current[bucket].herdr
							: null
						: { available: true, rows: [] },
				});
				function enrich(changes: Partial<TabFeed>) {
					if (account === queue.login.toLowerCase()) patch(bucket, changes);
				}
				function enrichQueue(update: (current: Queue) => Queue, changes: Partial<TabFeed>) {
					const shown = current[bucket].queue;
					if (shown?.login === queue.login) enrich({ ...changes, queue: update(shown) });
				}
				const snapshot = { ...base, pulls: base.pulls.map(({ risk: _risk, gateReviews: _reviews, ...pr }) => pr) };
				await Promise.all([
					cards.put({ person, bucket, queue: snapshot }, context).catch(() => null),
					removed.length > 0 &&
						riskCache
							.invalidate({ person, login: queue.login.toLowerCase(), ids: removed }, context)
							.catch(() => null),
					riskLoading &&
						(async () => {
							try {
								const { results, unavailable } = await risks(riskTargets, queue.login, undefined, settings);
								if (results.length)
									await riskCache
										.put({ person, login: queue.login.toLowerCase(), findings: results }, context)
										.catch(() => null);
								const found = new Map(results.map(({ id, assessment }) => [id, assessment]));
								enrichQueue((shown) => applyRisk(shown, found), {
									riskLoading: false,
									riskUnavailable: unavailable,
								});
							} catch {
								enrich({ riskLoading: false, riskUnavailable: true });
							}
						})(),
					jiraLoading &&
						jira(keys).then(
							async ({ results, unavailable }) => {
								const saved = results.length
									? await cache.put({ results, checkedAt }, context).catch(() => results)
									: results;
								const statuses = new Map(saved.map((row) => [row.key, row]));
								enrichQueue((shown) => ({ ...applyJira(shown, statuses), jiraUnavailable: unavailable }), {
									jiraLoading: false,
								});
							},
							() => enrichQueue((shown) => ({ ...shown, jiraUnavailable: true }), { jiraLoading: false }),
						),
					herdrLoading &&
						herdr(queue.pulls).then(
							(agents) => enrich({ herdr: agents, herdrLoading: false }),
							() => enrich({ herdr: { available: false, rows: [] }, herdrLoading: false }),
						),
				]);
				if (account === queue.login.toLowerCase()) complete[bucket] = Date.now();
				else patch(bucket, { githubLoading: false, jiraLoading: false, riskLoading: false, herdrLoading: false });
			}

			function find(login: string, id: string) {
				for (const { queue } of Object.values(current)) {
					if (queue?.login !== login) continue;
					const pull = queue.pulls.find((pr) => pr.id === id);
					if (pull) return pull;
				}
			}

			return {
				mine: self.derive([tabs.mine], ([tab]) => tab),
				review: self.derive([tabs.review], ([tab]) => tab),
				ignored: self.derive([ignoreLists], ([{ rows }]) => rows),
				settings: self.derive([followed], ([value]) => value),
				load: async ({ bucket, force }, context) => {
					if (inFlight[bucket]) await inFlight[bucket];
					else if (force || Date.now() - complete[bucket] >= CACHE_MS) {
						inFlight[bucket] = fill(bucket, force, context).finally(() => {
							delete inFlight[bucket];
						});
						await inFlight[bucket];
					}
					return null;
				},
				setIgnored: ({ id, login, ignored }, ctx) => {
					if (!find(login, id))
						throw invalid("args", "PR Queue: the pull request is no longer in this account’s queue");
					return store.set({ person, login: login.toLowerCase(), id, ignored }, ctx);
				},
				focusAgent: async ({ id, login, terminal }) => {
					const pr = find(login, id);
					return pr && hasHerdrTarget(pr) && !pr.detailsPending
						? focus(pr, terminal)
						: "Refresh the queue before focusing an agent for this PR.";
				},
			};
		},
		{ admit: admitOwner, untraced: true },
	);
}

export default defineFacet((host, self) => {
	self.contribute(ConfigFiles, [SettingsFile]);
	reportSettings(host);
	serve(host, { follow: followSettings });
});
