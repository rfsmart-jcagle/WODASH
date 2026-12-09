# WODASH

Personal work organization dashboard that unifies active work across Jira, GitHub, and manual todos into a single view of everything started and not yet finished.

## Language

### Core Concepts

**Work Item**:
A single trackable unit of work surfaced on the dashboard from one of the four sources.
_Avoid_: Card, task, entry, ticket (when referring generically across sources)

**Source**:
The origin system or workflow category that owns a work item, represented as a horizontal row in the grid view: **Jira Tickets**, **My PRs**, **PRs to Review**, or **Manual Todos**.
_Avoid_: Category, stream, feed

**Lane**:
One of the four unified horizontal status columns in the grid view (**Not Started**, **In Progress**, **Waiting / Blocked**, **Done**) that normalizes native statuses across all sources.
_Avoid_: Stage, phase, bucket, Ready to Finish

**Watched Repository**:
A GitHub repository configured for WODASH to poll for open pull requests, defaulting to the configured `RF-SMART-ADRIA` and `rfs-internal` repositories.
_Avoid_: Tracked repo, monitored repo

### Sources

**Jira Ticket**:
An `ADR` board issue assigned to the user that is active (in the current sprint or in an active pre-release status), excluding `Released` and `Closed` issues.
_Avoid_: Issue, story

**My PR**:
An open GitHub pull request authored by the user in a watched repository, tracked separately from its linked Jira ticket and cross-linked by `ADR-###` key when present.
_Avoid_: Outgoing PR, authored PR

**PR to Review**:
An open, non-draft GitHub pull request authored by someone else in a watched repository that is unclaimed or involves the user. Self-assignment on GitHub is the signal that the user has started reviewing it; approving removes it from the active dashboard.
_Avoid_: Incoming PR, teammate PR

**Manual Todo**:
A user-entered idea, experiment, or project tracked directly in WODASH rather than synced from an external system. Finished todos move to an archive rather than remaining on the active grid.
_Avoid_: Note, reminder, scratch item

### Views

**Column View**:
The default 4-column board showing all Sources together across the four Lanes (**Not Started**, **In Progress**, **Waiting / Blocked**, **Done**), with a toggle to hide **Not Started** items.
_Avoid_: Combined view, kanban

**Grid View**:
A 4×4 matrix showing Sources as rows and Lanes as columns, with a toggle to hide **Not Started** items.
_Avoid_: Board, kanban

**Focus View**:
A flat prioritized list of immediately actionable work: all **In Progress** items plus approved, unmerged **My PRs** (excluding `QA Complete` Jira tickets).
_Avoid_: Action list, priority view

**Item Detail Dialog**:
An in-app modal opened by clicking any Work Item that displays its full context, live review/CI/comment details, and clickable cross-reference links to related Work Items without needing to open external browser tabs.
_Avoid_: Preview popup, inspector
