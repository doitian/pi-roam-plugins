// The inbox on the page: the kind's title and icon, its one view (the live HC Inbox UI), its row's badge, its
// commands and its texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command, InboxIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { CodingRailRows } from "@earendil-works/pi-roam/v1/web/coding";
import { LISTED } from "./commands.ts";
import { InboxKind, InboxView } from "./contract.ts";
import { InboxScreen } from "./inbox-view.tsx";
import { messages } from "./messages.ts";
import { INBOX_ROW } from "./rail-badge.tsx";
import { INBOX_READ } from "./web-shared.ts";

export default defineFacet((_host, self) => {
	thingPage(self, InboxKind, {
		title: messages.message("kindTitle"),
		icon: InboxIcon,
		views: [
			{
				id: InboxView,
				title: messages.message("view"),
				area: "main",
				component: InboxScreen,
				read: INBOX_READ,
				keepMounted: true,
			},
		],
	});
	for (const each of LISTED) command(self, each);
	self.contribute(CodingRailRows, [INBOX_ROW]);
	self.contribute(Translations, messages.translations);
});
