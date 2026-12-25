# AI usage

What is left of every AI provider's limits and credit, one press away in the title bar. The button (also **Show AI
usage** in ⌘K) opens a panel with each provider's limits, when they reset, and when they were read. Only an owner of the
Pi sees it.

## Where the numbers come from

**Pi's own model providers come first.** For each provider signed in to at Pi's Global level, the Pi's server asks for
the usage with that login; two logins of one provider each show. Only for a provider Pi has none of does it take the login
a command line tool keeps on this device, as the AI Usage key of
[ulanzi-plugins](https://github.com/doitian/ulanzi-plugins) does; the panel marks those "local login".

- A Pi login that fails says so. It is never replaced by a local login, which may be another account's.
- Claude, Codex and xAI show a subscription's limits. Pi with an API key alone for one counts as having none: a key has no
  plan, so a local login is used.
- Gemini is always local: Pi signs in to Google with API keys only.
- A model provider with a configuration of its own (another address, headers) can't be read: its key may be for a proxy.
- A model provider in a project or another place below Global is left out: it may be another person's.

The local logins:

| Provider | Login | Shows |
| --- | --- | --- |
| Claude | Claude Code (macOS keychain or `~/.claude/.credentials.json`) | 5 hours, 7 days, a model's own 7 days, saved limit resets |
| Codex | `codex login` (`~/.codex/auth.json`) | its windows, saved limit resets |
| Gemini | `agy` (Antigravity CLI) | 5 hours, 7 days, Google One AI credits |
| Radius | `/login radius` in pi (`~/.pi/agent/auth.json`) or `RADIUS_API_KEY` | month, credit |
| xAI | `grok login` (`~/.grok/auth.json`) | week |

Pi renews its own logins. A local login about to expire is renewed and written back where its tool keeps it, unless the
tool changed it meanwhile.
Credentials and providers' error texts never leave the server.

## When it reads

Every 30 minutes while a page of an owner is open, when the panel opens on a reading older than 5 minutes, and on
**Refresh**; never twice within 90 seconds. A provider that fails keeps its last reading, dimmed, under the reason.

## Reading a bar

Hovering the time it was updated (a tap on a phone) shows this in short.

One bar a limit: the fill is the usage left, the mark across it the time left of the limit's span. Half the usage left is
plenty on the last of 7 days and too little on the first.

- **The fill reaches past the mark:** the usage lasts at the pace so far.
- **The fill falls short of the mark:** the shaded part between is what is missing, and a line says when the usage is gone
  at this pace and how long before the reset. Amber, or red when it lasts less than half of the time left.

Beside it stands the **pace**, as `aiusage` tells it: the share of the usage left over the share of the time left.

- **Below 1×, ↓ in red:** slow down, it runs out early.
- **1.5× or more, ↑ in blue,** on limits of a day or longer: usage that would go to waste.
- **Between:** on pace. It is rounded to one decimal first, so 0.95 is 1.0×.

A saved limit reset is amber when it expires within 7 days, red within 3.

When it runs out is told from the average since the span began. A span's start comes from the provider, or from the limit's length (5
hours, 7 days, a calendar month). Credit has no span: it is red below $6, ¥36 or 50 credits.

## Keeping it in step

`usage-client.js` is a port of `bridge/usage-providers.cjs` in ulanzi-plugins, in that file's formatting so the two diff
cleanly. Left out: the HTTP proxy option, and OpenCode Go, Kimi Code, Moonshot and the Aliyun savings plan.
