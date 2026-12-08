# Track My PRs separately from Jira Tickets

We model **My PRs** and **Jira Tickets** as separate Work Items in their own rows on the grid, cross-linked by `ADR-###` key when the PR branch or title matches a ticket, rather than folding PRs into Jira ticket cards.

## Considered Options

- **Fold PRs into Jira Ticket cards**: Fewer rows on the grid, but mixes Jira workflow state (`QA In Progress`) with fine-grained GitHub review state (unresolved Copilot threads, re-review requests, approval) and still requires a fallback for PRs without a Jira ticket.
- **Separate rows with `ADR-###` cross-linking (chosen)**: Keeps each source's state machine clean and makes review feedback on your own PRs immediately visible on its own row, while still showing the connection to the underlying ticket.
