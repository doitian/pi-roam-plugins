# Pi Roam plugins

Source of truth for Pi Roam plugins. Each folder under `plugins/` is a Pi Roam plugin source.

## Plugins

- `plugins/pi-ai-usage` — AI usage (`ian.ai-usage`)
- `plugins/pi-dotjam` — shared pixel board for a Ulanzi TC002 (`ian.dotjam`); [device setup](plugins/pi-dotjam/README.md)
- `plugins/pi-hc-inbox` — HC Inbox (`ian.hc-inbox`)
- `plugins/pi-pr-queue` — PR Queue (`ian.prqueue`), with GitHub, Jira, and Herdr agents; [setup](plugins/pi-pr-queue/README.md)
- `plugins/pi-roam-ui-tweaks` — Pi Roam UI tweaks (`pi-roam-ui-tweaks`)

## Install into Pi

Install each plugin folder as a Pi plugin source, using its absolute path:

```ts
await tools.pi__control__plugins__install({ source: "/absolute/path/to/pi-roam-plugins/plugins/pi-ai-usage" });
await tools.pi__control__plugins__install({ source: "/absolute/path/to/pi-roam-plugins/plugins/pi-dotjam" });
await tools.pi__control__plugins__install({ source: "/absolute/path/to/pi-roam-plugins/plugins/pi-hc-inbox" });
await tools.pi__control__plugins__install({ source: "/absolute/path/to/pi-roam-plugins/plugins/pi-pr-queue" });
await tools.pi__control__plugins__install({ source: "/absolute/path/to/pi-roam-plugins/plugins/pi-roam-ui-tweaks" });
```

Edits in `plugins/` are the source of truth; apply them with `pi__control__plugins__apply({})`.
