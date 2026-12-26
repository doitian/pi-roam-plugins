// Shared page-side types and the view's read set: nothing, as it follows the live lists only while it shows; everything
// comes through its ticks.

import type { ThingViewProps } from "@earendil-works/pi-roam/v1/web";
import type { InboxKind } from "./contract.ts";
import styles from "./inbox.module.css";

export const INBOX_READ = [] as const;

export type InboxHeld = ThingViewProps<typeof InboxKind, typeof INBOX_READ>["held"];
export type InboxRead = NonNullable<InboxHeld["can"]["read"]>;
export type InboxWrite = NonNullable<InboxHeld["can"]["write"]>;

/** Maps the view's class names through the CSS module, dropping false/empty entries. */
export function c(...names: Array<string | false | null | undefined>): string {
	const out: string[] = [];
	for (const name of names) {
		if (typeof name !== "string") continue;
		for (const part of name.split(/\s+/)) {
			if (part === "") continue;
			out.push(styles[part] ?? part);
		}
	}
	return out.join(" ");
}
