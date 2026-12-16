"""Pure domain rules for classifying Jira issues, GitHub PRs, cross-linking, and focus view."""

from __future__ import annotations

import fnmatch
import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime

from backend.models import Lane, Source, WorkItem

ADR_KEY_RE = re.compile(r"\b(ADR-\d+)\b", re.IGNORECASE)

SIZE_EXCLUDE_TESTS = ("tests/", "test/", "test_*.py", "*_test.py", "conftest.py")
SIZE_EXCLUDE_LOCKS = ("*.lock", "package-lock.json", "yarn.lock", "pnpm-lock.yaml")


def extract_jira_key(*texts: str | None) -> str | None:
    """Extract the first ADR-### key from branch name, title, etc."""
    for text in texts:
        if not text:
            continue
        match = ADR_KEY_RE.search(text)
        if match:
            return match.group(1).upper()
    return None


def is_copilot_login(login: str | None) -> bool:
    if not login:
        return False
    return "copilot" in login.lower()


def is_excluded_bot(login: str | None, exclude_logins: Iterable[str]) -> bool:
    """Return True for bots we ignore (like github-actions/cursor), never for Copilot."""
    if not login:
        return True
    low = login.lower()
    if is_copilot_login(low):
        return False
    normalized = {name.lower() for name in exclude_logins}
    if low in normalized or low.removesuffix("[bot]") in normalized:
        return True
    return low.endswith("[bot]")


IGNORED_REVIEW_REQUEST_TEAMS = frozenset({"infrastructure"})


def is_ignored_review_request(
    reviewer: str | None,
    exclude_logins: Iterable[str] = (),
) -> bool:
    """Return True for bots, Copilot, or auto-assigned teams (e.g. Infrastructure)."""
    if not reviewer:
        return True
    if reviewer.strip().lower() in IGNORED_REVIEW_REQUEST_TEAMS:
        return True
    return is_excluded_bot(reviewer, exclude_logins) or is_copilot_login(reviewer)


def is_size_excluded_file(path: str) -> bool:
    low = path.lower()
    basename = low.rsplit("/", 1)[-1]
    for pat in (*SIZE_EXCLUDE_TESTS, *SIZE_EXCLUDE_LOCKS):
        if pat.endswith("/"):
            if low.startswith(pat) or f"/{pat}" in low:
                return True
        elif fnmatch.fnmatch(basename, pat) or fnmatch.fnmatch(low, pat):
            return True
    return False


def compute_pr_size_badge(additions: int, deletions: int) -> str:
    """S/M/L/XL badge based on max(additions, deletions), matching pr-review-dashboard."""
    magnitude = max(additions, deletions)
    if magnitude <= 50:
        return "S"
    if magnitude <= 250:
        return "M"
    if magnitude <= 1000:
        return "L"
    return "XL"


# --- Jira classification -----------------------------------------------------


JIRA_STATUS_TO_LANE: dict[str, Lane] = {
    "backlog": Lane.NOT_STARTED,
    "selected for development": Lane.NOT_STARTED,
    "in progress": Lane.IN_PROGRESS,
    "on hold": Lane.WAITING,
    "qa in progress": Lane.WAITING,
    "qa complete": Lane.DONE,
}

JIRA_STATUS_TO_NEXT_ACTION: dict[str, str] = {
    "backlog": "Start work",
    "selected for development": "Start work",
    "in progress": "Keep working",
    "on hold": "Wait for SME / blocker",
    "qa in progress": "Wait for PR review",
    "qa complete": "Wait for prod release",
}


MAX_DESCRIPTION_LENGTH = 4000


def normalize_description(text: str | None, max_len: int = MAX_DESCRIPTION_LENGTH) -> str | None:
    """Return a clean, bounded description string for dashboard search, or None if empty."""
    if not text or not isinstance(text, str):
        return None
    cleaned = text.replace("\r\n", "\n").strip()
    if not cleaned:
        return None
    if len(cleaned) > max_len:
        return cleaned[:max_len].rstrip()
    return cleaned


@dataclass(frozen=True)
class RawJiraIssue:
    key: str
    summary: str
    status: str
    url: str
    description: str = ""
    issue_type: str = "Task"
    story_points: float | None = None
    in_active_sprint: bool = False
    sub_item_count: int = 0
    updated_at: datetime | None = None


def classify_jira_issue(issue: RawJiraIssue) -> WorkItem | None:
    """Map an ADR Jira issue into a WorkItem, returning None for Released/Closed."""
    status_low = issue.status.strip().lower()
    if status_low in {"released", "closed"}:
        return None

    lane = JIRA_STATUS_TO_LANE.get(status_low, Lane.NOT_STARTED)
    next_action = JIRA_STATUS_TO_NEXT_ACTION.get(status_low, "Review ticket status")
    return WorkItem(
        id=f"jira:{issue.key}",
        source=Source.JIRA,
        lane=lane,
        title=issue.summary,
        url=issue.url,
        native_status=issue.status,
        next_action=next_action,
        subtitle=issue.key,
        description=normalize_description(issue.description),
        key=issue.key,
        jira_key=issue.key.upper(),
        updated_at=issue.updated_at,
        metadata={
            "issue_type": issue.issue_type,
            "story_points": issue.story_points,
            "in_active_sprint": issue.in_active_sprint,
            "sub_item_count": issue.sub_item_count,
        },
    )


# --- GitHub PR classification ------------------------------------------------


@dataclass(frozen=True)
class RawReview:
    author: str
    state: str  # APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED, PENDING
    submitted_at: datetime


@dataclass(frozen=True)
class RawReviewThread:
    is_resolved: bool
    is_outdated: bool
    author: str | None


@dataclass(frozen=True)
class RawPullRequest:
    repo: str  # e.g. RF-SMART-ADRIA/ADRIA-App
    number: int
    title: str
    url: str
    author: str
    head_ref_name: str
    is_draft: bool
    updated_at: datetime
    body: str = ""
    last_commit_at: datetime | None = None
    mergeable: str | None = None  # MERGEABLE, CONFLICTING, UNKNOWN
    checks_state: str | None = None  # SUCCESS, FAILURE, ERROR, PENDING, EXPECTED
    additions: int = 0
    deletions: int = 0
    changed_files: int = 0
    sized_additions: int | None = None
    sized_deletions: int | None = None
    assignees: list[str] = field(default_factory=list)
    review_requests: list[str] = field(default_factory=list)
    reviews: list[RawReview] = field(default_factory=list)
    review_threads: list[RawReviewThread] = field(default_factory=list)


def _short_repo(repo: str) -> str:
    return repo.split("/")[-1]


def _latest_human_decisive_reviews(
    reviews: list[RawReview],
    pr_author: str,
    exclude_logins: Iterable[str],
) -> dict[str, RawReview]:
    """Latest APPROVED or CHANGES_REQUESTED review per human reviewer."""
    author_low = pr_author.lower()
    decisive: dict[str, RawReview] = {}
    for review in sorted(reviews, key=lambda r: r.submitted_at):
        login_low = review.author.lower()
        if login_low == author_low:
            continue
        if is_copilot_login(login_low) or is_excluded_bot(login_low, exclude_logins):
            continue
        if review.state in {"APPROVED", "CHANGES_REQUESTED"}:
            decisive[login_low] = review
        elif review.state == "DISMISSED":
            decisive.pop(login_low, None)
    return decisive


def _count_unresolved_threads_split(
    threads: list[RawReviewThread],
    exclude_logins: Iterable[str],
) -> tuple[int, int]:
    """Return (human_count, copilot_count) of unresolved review threads."""
    human = 0
    copilot = 0
    for thread in threads:
        if thread.is_resolved:
            continue
        if is_copilot_login(thread.author):
            copilot += 1
        elif thread.author and is_excluded_bot(thread.author, exclude_logins):
            continue
        else:
            human += 1
    return human, copilot


def _common_pr_metadata(
    pr: RawPullRequest,
    decisive: dict[str, RawReview],
    human_threads: int,
    copilot_threads: int,
) -> dict[str, object]:
    sized_add = pr.sized_additions if pr.sized_additions is not None else pr.additions
    sized_del = pr.sized_deletions if pr.sized_deletions is not None else pr.deletions
    return {
        "repo": pr.repo,
        "repo_short": _short_repo(pr.repo),
        "number": pr.number,
        "author": pr.author,
        "branch": pr.head_ref_name,
        "is_draft": pr.is_draft,
        "last_commit_at": pr.last_commit_at.isoformat() if pr.last_commit_at else None,
        "mergeable": pr.mergeable,
        "checks_state": pr.checks_state,
        "additions": pr.additions,
        "deletions": pr.deletions,
        "changed_files": pr.changed_files,
        "sized_additions": sized_add,
        "sized_deletions": sized_del,
        "size_badge": compute_pr_size_badge(sized_add, sized_del),
        "unresolved_threads": human_threads + copilot_threads,
        "unresolved_human_threads": human_threads,
        "unresolved_copilot_threads": copilot_threads,
        "reviewers": {login: rev.state for login, rev in decisive.items()},
        "approved_by": [login for login, rev in decisive.items() if rev.state == "APPROVED"],
    }


def classify_my_pr(
    pr: RawPullRequest,
    github_user: str,
    exclude_logins: Iterable[str] = (),
) -> WorkItem | None:
    """Classify an open PR authored by the user."""
    if pr.author.lower() != github_user.lower():
        return None

    jira_key = extract_jira_key(pr.head_ref_name, pr.title)
    human_threads, copilot_threads = _count_unresolved_threads_split(
        pr.review_threads, exclude_logins
    )
    unresolved = human_threads + copilot_threads
    decisive = _latest_human_decisive_reviews(pr.reviews, pr.author, exclude_logins)
    has_changes_requested = any(r.state == "CHANGES_REQUESTED" for r in decisive.values())
    has_human_approval = (
        any(r.state == "APPROVED" for r in decisive.values()) and not has_changes_requested
    )
    pending_reviewers = [
        r
        for r in pr.review_requests
        if not is_ignored_review_request(r, exclude_logins)
    ]
    has_pending_review_request = len(pending_reviewers) > 0
    has_conflict = (pr.mergeable or "").upper() == "CONFLICTING"
    ci_failing = (pr.checks_state or "").upper() in {"FAILURE", "ERROR"}

    if pr.is_draft:
        lane = Lane.IN_PROGRESS
        native_status = "Draft"
        next_action = "Keep working on this PR"
    elif has_conflict:
        lane = Lane.IN_PROGRESS
        native_status = "Merge Conflict"
        next_action = "Resolve merge conflicts"
    elif ci_failing:
        lane = Lane.IN_PROGRESS
        native_status = "CI Failing"
        next_action = "Fix CI issues"
    elif unresolved > 0 or has_changes_requested:
        if has_pending_review_request:
            lane = Lane.WAITING
            native_status = "Awaiting Re-review"
            next_action = "Wait for re-review"
        else:
            lane = Lane.IN_PROGRESS
            if has_changes_requested:
                native_status = "Changes Requested"
                next_action = "Respond to requested changes"
            else:
                noun = "Open Comment" if unresolved == 1 else "Open Comments"
                native_status = f"{unresolved} {noun}"
                next_action = "Respond to open comments"
    elif has_human_approval:
        lane = Lane.IN_PROGRESS
        native_status = "Approved"
        next_action = "Merge PR"
    else:
        lane = Lane.WAITING
        native_status = "Awaiting Review"
        next_action = "Wait for review"

    repo_short = _short_repo(pr.repo)
    meta = _common_pr_metadata(pr, decisive, human_threads, copilot_threads)
    meta["pending_reviewers"] = pending_reviewers

    return WorkItem(
        id=f"my_pr:{pr.repo}#{pr.number}",
        source=Source.MY_PRS,
        lane=lane,
        title=pr.title,
        url=pr.url,
        native_status=native_status,
        next_action=next_action,
        subtitle=f"{repo_short}#{pr.number}",
        description=normalize_description(pr.body),
        key=f"{repo_short}#{pr.number}",
        jira_key=jira_key,
        updated_at=pr.updated_at,
        metadata=meta,
    )


def classify_pr_to_review(
    pr: RawPullRequest,
    github_user: str,
    exclude_logins: Iterable[str] = (),
) -> WorkItem | None:
    """Classify an open teammate PR for review, returning None when it should be hidden."""
    me = github_user.lower()
    if pr.author.lower() == me:
        return None
    if pr.is_draft:
        return None

    assignees_low = [a.lower() for a in pr.assignees]
    assigned_to_me = me in assignees_low
    assigned_to_other = any(a != me for a in assignees_low)
    requested_me = any(r.lower() == me for r in pr.review_requests)

    my_reviews = sorted(
        [
            r
            for r in pr.reviews
            if r.author.lower() == me and r.state in {"APPROVED", "CHANGES_REQUESTED", "COMMENTED"}
        ],
        key=lambda r: r.submitted_at,
    )
    my_latest_review = my_reviews[-1] if my_reviews else None

    decisive = _latest_human_decisive_reviews(pr.reviews, pr.author, exclude_logins)
    my_decisive = decisive.get(me)

    # Rule 0: Already approved by me -> hide unless author explicitly re-requested my review.
    if my_decisive and my_decisive.state == "APPROVED" and not requested_me:
        return None

    # Rule 1: Uninvolved in a PR claimed or already approved by another human -> hide.
    other_human_approved = any(
        reviewer != me and review.state == "APPROVED" for reviewer, review in decisive.items()
    ) and not any(review.state == "CHANGES_REQUESTED" for review in decisive.values())

    if (
        not assigned_to_me
        and not requested_me
        and my_latest_review is None
        and (assigned_to_other or other_human_approved)
    ):
        return None

    # Rule 2: I already submitted a review (or approved & was re-requested)
    if my_latest_review is not None:
        author_pushed_since_review = (
            pr.last_commit_at is not None and pr.last_commit_at > my_latest_review.submitted_at
        )
        if requested_me or author_pushed_since_review:
            lane = Lane.IN_PROGRESS
            native_status = "Changes Made"
            next_action = "Re-review new changes"
        else:
            lane = Lane.WAITING
            native_status = "Awaiting Changes"
            next_action = "Wait for author response"
    # Rule 3: Self-assigned -> actively reviewing
    elif assigned_to_me:
        lane = Lane.IN_PROGRESS
        native_status = "Currently Reviewing"
        next_action = "Finish review & submit feedback"
    # Rule 4: Open & unclaimed
    else:
        lane = Lane.NOT_STARTED
        native_status = "Review Requested" if requested_me else "Open for Review"
        next_action = "Assign yourself & start review"

    repo_short = _short_repo(pr.repo)
    jira_key = extract_jira_key(pr.head_ref_name, pr.title)
    human_threads, copilot_threads = _count_unresolved_threads_split(
        pr.review_threads, exclude_logins
    )
    meta = _common_pr_metadata(pr, decisive, human_threads, copilot_threads)
    meta["assigned_to_me"] = assigned_to_me
    meta["requested_me"] = requested_me
    meta["assignees"] = pr.assignees

    return WorkItem(
        id=f"review_pr:{pr.repo}#{pr.number}",
        source=Source.PRS_TO_REVIEW,
        lane=lane,
        title=pr.title,
        url=pr.url,
        native_status=native_status,
        next_action=next_action,
        subtitle=f"{repo_short}#{pr.number} · {pr.author}",
        description=normalize_description(pr.body),
        key=f"{repo_short}#{pr.number}",
        jira_key=jira_key,
        updated_at=pr.updated_at,
        metadata=meta,
    )


# --- Cross-linking & Focus View ----------------------------------------------


def link_work_items(items: list[WorkItem]) -> list[WorkItem]:
    """Populate `linked_ids` between WorkItems that share the same ADR-### jira_key."""
    by_jira_key: dict[str, list[WorkItem]] = {}
    for item in items:
        if item.jira_key:
            by_jira_key.setdefault(item.jira_key, []).append(item)

    result: list[WorkItem] = []
    for item in items:
        if item.jira_key and len(by_jira_key.get(item.jira_key, [])) > 1:
            peers = [other.id for other in by_jira_key[item.jira_key] if other.id != item.id]
            result.append(item.model_copy(update={"linked_ids": peers}))
        else:
            result.append(item.model_copy(update={"linked_ids": []}))
    return result


def is_epic(item: WorkItem) -> bool:
    """Return True if the item is a Jira Epic."""
    return (
        item.source == Source.JIRA
        and str(item.metadata.get("issue_type") or "").strip().lower() == "epic"
    )


def is_in_current_sprint(item: WorkItem) -> bool:
    """Return True if the item is a Jira ticket in an active sprint."""
    return item.source == Source.JIRA and bool(item.metadata.get("in_active_sprint"))


def is_focus_item(item: WorkItem) -> bool:
    """Focus View shows non-icebox, non-epic In Progress items, current-sprint Not Started items, and approved unmerged My PRs."""
    if item.icebox or is_epic(item):
        return False
    if item.lane == Lane.IN_PROGRESS:
        return True
    if item.lane == Lane.NOT_STARTED and is_in_current_sprint(item):
        return True
    return bool(item.source == Source.MY_PRS and item.lane == Lane.DONE)
