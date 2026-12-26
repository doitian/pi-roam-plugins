// The plugin's texts people read: its ticks' labels, its kind's and view's titles and its badge's.

import { hcInboxPlugin } from "./plugin.ts";

export const messages = hcInboxPlugin.messages({
	en: {
		kindTitle: "HC Inbox",
		view: "Inbox",
		tickRead: "Read",
		tickWrite: "Use the inbox",
		waiting: (count: number) => (count === 1 ? "1 message waits for you" : `${count} messages wait for you`),
	},
	de: {
		kindTitle: "HC Inbox",
		view: "Inbox",
		tickRead: "Lesen",
		tickWrite: "Inbox benutzen",
		waiting: (count: number) =>
			count === 1 ? "1 Nachricht wartet auf dich" : `${count} Nachrichten warten auf dich`,
	},
});
