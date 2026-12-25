// The inbox on the page: the kind's title and icon, its one view (the live HC Inbox UI), its texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { InboxIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { InboxKind, InboxView } from "./contract.ts";
import { InboxScreen } from "./inbox-view.tsx";
import { messages } from "./messages.ts";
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
	self.contribute(Translations, messages.translations);
});
