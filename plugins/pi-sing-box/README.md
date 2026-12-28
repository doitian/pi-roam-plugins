# sing-box

A Pi Roam app that runs one [sing-box](https://sing-box.sagernet.org) proxy on the machine Pi runs on. Open it from its tile on **Home**, or with ⌘K → **Switch app**. Only the Pi's owner sees it and may use it.

## Use

1. **Install** downloads the latest stable release for this machine (macOS or Linux, arm64 or x64) from [GitHub](https://github.com/SagerNet/sing-box/releases) and checks it against GitHub's SHA-256 digest. It doesn't touch a sing-box installed another way. To update, uninstall and install again; the config stays.
2. **Import TOML…** takes a config file. Once sing-box is installed it checks the config first, and a refused one leaves the config before in use. **Replace…** on a running proxy restarts it.
3. **Start** and **Stop**. A proxy left running starts again with Pi. It ends when Pi does, and restarts when the plugin is applied.
4. Pick a server under **Servers**. A running proxy switches at once, without a restart, and the pick is kept.

The app doesn't change the system's proxy settings: point programs at the address it shows, or set `set_system_proxy = true` on a `mixed` or `http` inbound. A `tun` inbound needs rights an ordinary user hasn't, so sing-box ends with "operation not permitted" or "permission denied": use a `mixed`, `http` or `socks` inbound.

The proxy listens on the machine Pi runs on. With Pi on a server, `127.0.0.1` is that server: its programs and agents reach the proxy (`HTTPS_PROXY=http://127.0.0.1:2080 curl …`), your own computer doesn't.

## The config

sing-box reads JSON only. The TOML has the same keys as [sing-box's JSON](https://sing-box.sagernet.org/configuration/), one to one:

```toml
[[inbounds]]
type = "mixed"
listen = "127.0.0.1"
listen_port = 2080

[[outbounds]]
type = "trojan"
tag = "Tokyo"
server = "tokyo.example"
server_port = 443
password = "…"
tls = { enabled = true }

[[outbounds]]
type = "vless"
tag = "Oslo"
server = "oslo.example"
server_port = 443
uuid = "…"

[[outbounds]]
type = "direct"
tag = "direct"

[route]
final = "Tokyo"
```

- **With `selector` outbounds**, each is a group to pick from.
- **Without one**, and with a server as the default (`route.final`, else the first outbound), the app adds a selector of all servers in its place. Route rules, rule sets and DNS servers that name the default server follow the switch; those naming another server stay.
- **Where traffic goes direct by default** and only rules use a server, there is nothing to switch: add a `selector` and name it in the rules.

Servers are switched through sing-box's Clash API: the config's own `experimental.clash_api` if it has an `external_controller`, else one on a free port of `127.0.0.1` with a random secret.

Everything is in `ian.singbox/` in the Pi's data folder (`~/Library/Application Support/Pi/pis/default/` on macOS, `~/.local/share/pi/pis/default/` on Linux; `pi-roam paths` says where). The config holds passwords: its files are readable by the Pi's user only, and pages get the servers' names, types and addresses alone.

## Develop

`npm ci --ignore-scripts`, then `npm run check`, `npm test` and `npm run test:page`. The tests run a stand-in program and download nothing. The plugin runs on Pi Roam 1.10 and later; `test:page` needs 1.12.
