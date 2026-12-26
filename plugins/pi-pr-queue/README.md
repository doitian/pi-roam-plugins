# PR Queue

A personal GitHub review dashboard in Pi Roam. In Coding, open **Global → PR Queue** in the sidebar. If content tools are hidden, change the sidebar’s **Things** setting to **Content** or **All**. PR and Jira data are only available to the Pi owner.

- **My PRs** shows the CI rollup and overall approval. PRs GitHub attributes to you that Copilot opened on your behalf are labeled.
- **Pending reviews** shows the GitHub author and your review decision. In your organization’s repos (`org` in [Settings](#settings)), other people’s open PRs appear if you’re directly requested or have submitted a review before. A team request alone doesn’t count. Elsewhere, both direct and outstanding team requests can appear. You can filter by author handle.
- Each tab is a read-only Kanban grouped by Jira status in workflow order, with unlinked and unavailable statuses at the end. When you open a tab, the last complete GitHub snapshot for the Pi owner appears from disk, labeled **Cached** with its account and timestamp. GitHub revalidates it in the background; a failed refresh leaves the cached cards visible. The Pi purges snapshots after 30 days without use. **Refresh** reloads the selected tab without clearing its visible cards.
- With `org` and `jiraUrl` set, the app checks the PR title, branch, then Jira links in the description for a ticket key. It displays the locally cached Jira status or miss first. A loaded tab refreshes entries older than five minutes and looks up uncached keys in the background; manual **Refresh** forces a recheck. Only complete Jira responses can produce a cached miss. The Pi purges entries after 30 days without use. Ticket and PR links open in separate tabs.
- **Herdr** matches ticket keys in terminal launch folders on **My PRs**. On **Pending reviews**, it checks agents named `guided-review-pr-<number>` and only shows them if their current directory is in a linked worktree whose GitHub origin matches the PR repository. Agents are not cached. Click an agent to recheck the match, focus its terminal, and bring Herdr to the foreground on macOS.
- **Ignore** hides a PR in this app for your Pi and GitHub account. Use **Ignored → Restore** to show it again. Neither action edits the PR or removes a review request.

## Host setup

Pi Roam runs the following already-configured CLIs, without a shell, on the Pi host:

- `gh` signed in to `github.com` with visibility into your PRs. Check `gh auth status`.
- `composio` signed in with a Jira connection, if you use Jira. The app only runs a Jira issue-status search.
- `hc` for Herdr terminal discovery and `herdr-app` for focus. The desktop window must be open on the Pi host for focus.

Commands are looked up in the Pi process's PATH and common user install directories, including `~/.local/bin` and `/opt/homebrew/bin`. Tokens stay on the Pi host. The ignore list is kept in Pi Roam, not the browser.

## Settings

All optional. Without them, PR Queue is a plain GitHub queue with no Jira statuses or risk levels. Put them in
`ian.prqueue.json` in the Pi's config folder (`~/.config/pi/server/default/` for the default Pi), never in this repo:

```jsonc
{
	"org": "acme-co",
	"jiraUrl": "https://acme-co.atlassian.net",
	// Jira statuses in board order. Phases: queue, work, qa, release, done, other.
	"workflow": [
		{ "status": "To Do", "phase": "queue" },
		{ "status": "In Progress", "phase": "work" },
		{ "status": "Done", "phase": "done" }
	],
	// Whose approval to show on a PR of that risk level, L1 to L5.
	"riskReviewers": { "L4": { "name": "Alex", "login": "alex-example" } }
}
```

Check the file with `pi-roam config check`, then press **Refresh** in PR Queue.

## Development

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run test:page
```
