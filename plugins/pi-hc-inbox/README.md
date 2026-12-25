# HC Inbox

A live web view of hc-inbox inside Pi Roam, replacing `hc-inbox-tui` with a richer UI.

## What it adds

- **HC Inbox** (`ian.hc-inbox.inbox`): one seeded thing in Pi whose view is the inbox:
  - Pending, Tracking (open messages followed in Linear) and All lists with counts, search, and live polling of the local hc-inbox server.
  - Message detail with Markdown body, payload, labels, links, Linear state, and history.
  - Questions with choices (single or multi), Recommended badge, "Other" free text, per-question notes, Save answers and
    Send answers & finish; Dismiss tells whoever is waiting.
  - Replies to the thread, forwarding to an agent or bot (with suggestions from `hc-inbox`'s bots and config), and
    Linear tracking/unlinking.
  - Reviews:
    - **Markdown** (file, folder or message body): rendered by Elanor Markdown, including **Mermaid diagrams** (drawn by
      Pi's built-in Pele engine). Select text to Approve, Comment on or Reject it in a popup at the mouse, add general notes,
      and send the annotations to the sender as `# Annotations on …` Markdown. Approve (bare or with notes) marks the
      message done with Plannotator's `# Approved with Notes` text; Send annotations / Request changes leaves it
      pending.
    - **Folders**: browse the folder tree and open Markdown files to annotate.
    - **Diffs**: colored git diff for `base`, `commit`, `pr`, `staged`, `unstaged` and `uncommitted` scopes, with review
      feedback, Request changes, and Approve / Approve with notes.

The server facet speaks hc-inbox's HTTP API over its Unix socket (or `HC_INBOX_URL`/`HC_INBOX_TOKEN`); the page talks
only to the plugin's own methods, never directly to the socket.

## Develop

```sh
node --test "test/*.test.ts"
pi-roam plugin check .
```

Apply edits to the running Pi with `pi-roam apply` (or the Plugins page).
