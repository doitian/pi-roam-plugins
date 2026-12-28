# Pi Roam plugins

Source of truth for Pi Roam plugins. Each folder under `plugins/` is a Pi Roam plugin source.

## Plugins

- `plugins/pi-ai-usage` — AI usage (`ian.ai-usage`)
- `plugins/pi-dotjam` — shared pixel board for a Ulanzi TC002 (`ian.dotjam`); [device setup](plugins/pi-dotjam/README.md)
- `plugins/pi-hc-inbox` — HC Inbox (`ian.hc-inbox`)
- `plugins/pi-pr-queue` — PR Queue (`ian.prqueue`), with GitHub, Jira, and Herdr agents; [setup](plugins/pi-pr-queue/README.md)
- `plugins/pi-sing-box` — sing-box (`ian.singbox`), an app that runs a sing-box proxy; [setup](plugins/pi-sing-box/README.md)
- `plugins/pi-roam-ui-tweaks` — Pi Roam UI tweaks (`pi-roam-ui-tweaks`)

## Install into Pi

Install each plugin folder as a Pi plugin source, using its absolute path:

```ts
await tools.pi__control__plugins__install({ source: "/absolute/path/to/pi-roam-plugins/plugins/pi-ai-usage" });
await tools.pi__control__plugins__install({ source: "/absolute/path/to/pi-roam-plugins/plugins/pi-dotjam" });
await tools.pi__control__plugins__install({ source: "/absolute/path/to/pi-roam-plugins/plugins/pi-hc-inbox" });
await tools.pi__control__plugins__install({ source: "/absolute/path/to/pi-roam-plugins/plugins/pi-pr-queue" });
await tools.pi__control__plugins__install({ source: "/absolute/path/to/pi-roam-plugins/plugins/pi-sing-box" });
await tools.pi__control__plugins__install({ source: "/absolute/path/to/pi-roam-plugins/plugins/pi-roam-ui-tweaks" });
```

Edits in `plugins/` are the source of truth; apply them with `pi__control__plugins__apply({})`.

## Keyboard shortcuts

`keybindings.json` holds Ian's custom shortcuts. Link it into a Pi server's config folder with:

```sh
scripts/apply-keybindings.sh [server-name]
```

The server name defaults to `$PI_SERVER_NAME`, then `default`, and the file lands at
`~/.config/pi/server/<server-name>/keybindings.json` (override the root with `$PI_CONFIG_ROOT`). An existing
`keybindings.json` is backed up first. Pi reads the file live, so later edits to the repo's `keybindings.json` apply
without rerunning the script.

## License

[Mozilla Public License 2.0](LICENSE)
