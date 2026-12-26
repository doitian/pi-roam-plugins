// What the person wrote in a message and hasn't sent: a key that leaves or finishes the message asks first.

import { useEffect } from "react";

/** The open message's parts with something unsent, by name. */
export type Unsent = Set<string>;

export function useUnsent(unsent: Unsent, part: string, has: boolean): void {
	useEffect(() => {
		if (!has) return;
		unsent.add(part);
		return () => void unsent.delete(part);
	}, [unsent, part, has]);
}
