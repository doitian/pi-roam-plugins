import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { InboxIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { QueueTool, QueueView } from "./contract.ts";
import { messages } from "./plugin.ts";
import { QueueSidebarScreen } from "./screen.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, QueueTool, {
		title: messages.message("title"),
		icon: InboxIcon,
		views: [
			{
				id: QueueView,
				title: messages.message("title"),
				area: "main",
				component: QueueSidebarScreen,
				keepMounted: true,
			},
		],
	});
});
