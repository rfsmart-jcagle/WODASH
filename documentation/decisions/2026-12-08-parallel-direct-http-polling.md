# Parallel direct HTTP polling with batched GitHub GraphQL

The server polls Jira and GitHub concurrently over async HTTP, using a single batched GitHub GraphQL query (authenticated via the `gh auth token` token) and the direct Atlassian REST gateway (`api.atlassian.com/ex/jira/...`) instead of shelling out to `gh` or `jira_cli.py` per repo.

## Considered Options

- **Shell out to `gh` and `jira_cli.py`**: Reuses existing CLI wrappers, but spawns multiple subprocesses and sequential REST calls per repository, making refreshes slow.
- **Parallel async HTTP + single batched GraphQL query (chosen)**: Fetches all open PRs across all watched repositories (including assignees, reviews, review requests, and unresolved review threads) in one GitHub round trip alongside the Jira search, keeping full refreshes fast (sub-second).
