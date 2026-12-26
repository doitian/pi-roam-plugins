import { plugin } from "@earendil-works/pi-roam/v1";

export const prQueue = plugin("ian.prqueue");
export const messages = prQueue.messages({ en: { title: "PR Queue", open: "Open PR Queue" } });
