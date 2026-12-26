// The plugin's server facet: its preference declaration, stored and served by the preferences plugin.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { CloseOnSuccess } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(Preferences, [CloseOnSuccess]);
});
