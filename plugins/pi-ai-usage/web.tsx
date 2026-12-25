// The page's part: the usage button in the title bar of every page, for an owner, and the command that opens it.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command, pageHold } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { ShowUsage, UsageHold } from "./usage-button.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	command(self, ShowUsage);
	pageHold(self, UsageHold);
});
