// The part of sing-box's Clash API that switches servers while it runs.

import type { Controller } from "./config.ts";

const TIMEOUT_MS = 5_000;

function call({ url, secret }: Controller, path: string, init?: RequestInit): Promise<Response> {
	return fetch(url + path, {
		...init,
		headers: { "content-type": "application/json", ...(secret !== "" && { authorization: `Bearer ${secret}` }) },
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
}

/** The server each group uses now, by the group's tag; `undefined` while sing-box doesn't answer. */
export async function readSelected(controller: Controller): Promise<Map<string, string> | undefined> {
	try {
		const response = await call(controller, "/proxies");
		if (!response.ok) return undefined;
		const { proxies } = (await response.json()) as { proxies: Record<string, { type: string; now?: string }> };
		return new Map(
			Object.entries(proxies).flatMap(([tag, { type, now }]) =>
				type === "Selector" && now !== undefined ? [[tag, now] as const] : [],
			),
		);
	} catch {
		return undefined;
	}
}

export async function select(controller: Controller, group: string, server: string): Promise<void> {
	const response = await call(controller, `/proxies/${encodeURIComponent(group)}`, {
		method: "PUT",
		body: JSON.stringify({ name: server }),
	});
	if (!response.ok) throw new Error(`sing-box answered ${response.status}`);
}
