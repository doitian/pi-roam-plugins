# Changelog

## [0.1.0]

- Open PR Queue from the Coding sidebar under Global. My PRs and Pending reviews are separate Kanban tabs grouped by Jira workflow status.
- Load each tab on demand and show GitHub cards while Jira and Herdr load independently. Cache Jira statuses and misses locally, refreshing stale entries in the background and purging unused entries after 30 days.
- Redesign the Kanban tab bar and show GitHub authors on review cards.
- Read your organization, Jira address, workflow and risk reviewers from `ian.prqueue.json`.
- For every repo of your organization, show direct review requests and previously reviewed open PRs, not team-only requests.
- Keep the last complete card snapshot for each tab locally and revalidate it in the background. Remove unused snapshots after 30 days.
- Focus Herdr agents on your tickets and verified `guided-review-pr-<number>` agents on matching review worktrees. Ignore or restore PRs without changing GitHub.
