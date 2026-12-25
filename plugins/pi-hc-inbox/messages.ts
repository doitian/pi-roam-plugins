// The plugin's texts people read: its ticks' labels and its kind's and view's titles.

import { hcInboxPlugin } from "./plugin.ts";

export const messages = hcInboxPlugin.messages({
	en: {
		kindTitle: "HC Inbox",
		view: "Inbox",
		tickRead: "Read",
		tickWrite: "Use the inbox",
	},
	de: {
		kindTitle: "HC Inbox",
		view: "Inbox",
		tickRead: "Lesen",
		tickWrite: "Inbox benutzen",
	},
});
