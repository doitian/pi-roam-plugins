# HC Inbox

A live web view of hc-inbox inside Pi Roam, replacing `hc-inbox-tui` with a richer UI.

## What it adds

- **HC Inbox** (`ian.hc-inbox.inbox`): one seeded thing in Pi whose view is the inbox:
  - Pending, Tracking (open messages followed in Linear) and All lists with counts and search, live from the local hc-inbox
    server's event stream, and the number of waiting messages on its row in the coding app's rail.
  - Message detail with Markdown body, payload, labels, links, Linear state, and history.
  - Questions with choices (single or multi), Recommended badge, "Other" free text, per-question notes, Save answers and
    Send answers & finish; Dismiss tells whoever is waiting.
  - Replies to the thread, forwarding to an agent or bot (with suggestions from `hc-inbox`'s bots and config), and
    Linear tracking/unlinking.
  - Reviews:
    - **Markdown** (file, folder or message body): rendered by Elanor Markdown, including **Mermaid diagrams** (drawn by
      Pi's built-in Pele engine). Select text to Approve, Comment on, Reject or copy it in a popup at the mouse (on a touch screen, at its foot), add general notes,
      and send the annotations to the sender as `# Annotations on …` Markdown. Approve (bare or with notes) marks the
      message done with Plannotator's `# Approved with Notes` text; Send annotations / Request changes leaves it
      pending.
    - **Folders**: browse the folder tree and open Markdown files to annotate.
    - **Diffs**: colored git diff for `base`, `commit`, `pr`, `staged`, `unstaged` and `uncommitted` scopes, with review
      feedback, Request changes, and Approve / Approve with notes.

The server facet speaks hc-inbox's HTTP API over its Unix socket (or `HC_INBOX_URL`/`HC_INBOX_TOKEN`); the page talks
only to the plugin's own members, never directly to the socket.

One follower (`follower.ts`, served by `feed.ts`) runs as long as the plugin does, whether or not the inbox is open. It
reads the lists, then takes in every event of `/v1/events` after them, and connects again (after 0.5 s, up to 30 s) when
the server goes away. An inbox in view gets the lists as the kind's state `inbox` and each change as its event `changed`;
one in a pane behind another gets neither until it shows again. The badge of the inbox's row in the coding app's rail
(`rail-badge.tsx`) reads `waiting` alone, the number of pending messages that aren't tracked in Linear, so a page without
an open inbox is sent that number and no lists. The follower also notices changes to `~/.config/hc-inbox/server.toml` and
the bots. It works with hc-inbox-server 0.8 and 0.7 (0.7 can't leave payloads out of what it sends, and doesn't tell of
messages deleted for good, so there the lists are read again every 60 seconds).

## Keys

hc-inbox-tui's keys, for what the page has too; `?` lists them, Cmd+K finds them, and the person's or the Pi's
`keybindings.json` changes them (`ian.hc-inbox.<command>`, `commands.ts`). They work with the inbox in focus, and a letter
typed in a field stays the field's; Escape leaves the field.

`a`/`A` next and previous tab, `j`/`k` next and previous message, `g`/`G` first and last, `Space`/`b` (or `PageDown`/`PageUp`) scroll, `Enter` next open
question, `1`–`9` pick a choice, `o` Other, `r` review, `f` forward, `l` Linear, `p` payload, `d` done, `x` dismiss.

Not taken over: `Tab` moves the focus in a page, so `a` switches tabs instead; Ctrl with `F`, `B`, `J`, `K` and `Y`
edits text on a Mac; `c` (chat), `v` (batch selection), `Ctrl+Y` (copy a prompt) and `q` have nothing here to act on.

## Develop

```sh
npm run check
npm test
npm run test:page
```

Apply edits to the running Pi with `pi-roam apply` (or the Plugins page).
