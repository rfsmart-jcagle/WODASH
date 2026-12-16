"""Unit tests for WODASH domain rules (lane classification, cross-linking, focus view)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from backend.models import Lane, Source
from backend.rules import (
    RawJiraIssue,
    RawPullRequest,
    RawReview,
    RawReviewThread,
    classify_jira_issue,
    classify_my_pr,
    classify_pr_to_review,
    extract_jira_key,
    is_focus_item,
    is_in_current_sprint,
    link_work_items,
)

T0 = datetime(2026, 12, 8, 10, 0, tzinfo=UTC)
T1 = T0 + timedelta(hours=1)
T2 = T0 + timedelta(hours=2)

ME = "rfsmart-jcagle"
EXCLUDE = ["github-actions", "cursor"]


# --- Jira key extraction & Jira ticket mapping -------------------------------


@pytest.mark.parametrize(
    ("texts", "expected"),
    [
        (("ADR-421/fix-vector-search", "Fix search"), "ADR-421"),
        (("feat/something", "adr-99: tidy up"), "ADR-99"),
        (("main", "No ticket here"), None),
    ],
)
def test_extract_jira_key(texts: tuple[str, ...], expected: str | None) -> None:
    assert extract_jira_key(*texts) == expected


@pytest.mark.parametrize(
    ("status", "expected_lane"),
    [
        ("backlog", Lane.NOT_STARTED),
        ("Selected for Development", Lane.NOT_STARTED),
        ("In Progress", Lane.IN_PROGRESS),
        ("On Hold", Lane.WAITING),
        ("QA In Progress", Lane.WAITING),
        ("QA Complete", Lane.DONE),
    ],
)
def test_classify_jira_issue_lanes(status: str, expected_lane: Lane) -> None:
    issue = RawJiraIssue(
        key="ADR-801",
        summary="Build dashboard",
        status=status,
        url="https://rfsmart-products.atlassian.net/browse/ADR-801",
        story_points=4.0,
        in_active_sprint=True,
        updated_at=T0,
    )
    item = classify_jira_issue(issue)
    assert item is not None
    assert item.source == Source.JIRA
    assert item.lane == expected_lane
    assert item.native_status == status
    assert item.jira_key == "ADR-801"
    assert item.metadata["sub_item_count"] == 0


def test_classify_jira_issue_preserves_sub_item_count() -> None:
    issue = RawJiraIssue(
        key="ADR-856",
        summary="Epic with children",
        status="In Progress",
        issue_type="Epic",
        sub_item_count=5,
        url="https://rfsmart-products.atlassian.net/browse/ADR-856",
    )
    item = classify_jira_issue(issue)
    assert item is not None
    assert item.metadata["sub_item_count"] == 5


@pytest.mark.parametrize("status", ["Released", "Closed", "released", "CLOSED"])
def test_classify_jira_excludes_released_and_closed(status: str) -> None:
    issue = RawJiraIssue(
        key="ADR-802",
        summary="Already shipped",
        status=status,
        url="https://rfsmart-products.atlassian.net/browse/ADR-802",
    )
    assert classify_jira_issue(issue) is None


# --- My PRs classification ---------------------------------------------------


def _make_pr(**overrides) -> RawPullRequest:
    defaults = {
        "repo": "RF-SMART-ADRIA/ADRIA-App",
        "number": 42,
        "title": "ADR-801: Add search filter",
        "url": "https://github.com/RF-SMART-ADRIA/ADRIA-App/pull/42",
        "author": ME,
        "head_ref_name": "ADR-801/search-filter",
        "is_draft": False,
        "updated_at": T1,
        "last_commit_at": T0,
        "assignees": [],
        "review_requests": [],
        "reviews": [],
        "review_threads": [],
    }
    defaults.update(overrides)
    return RawPullRequest(**defaults)


def test_my_pr_draft_is_in_progress() -> None:
    pr = _make_pr(is_draft=True)
    item = classify_my_pr(pr, ME, EXCLUDE)
    assert item is not None
    assert item.lane == Lane.IN_PROGRESS
    assert item.native_status == "Draft"
    assert item.jira_key == "ADR-801"


def test_my_pr_awaiting_initial_review_is_waiting() -> None:
    pr = _make_pr(review_requests=["rfsmart-jswingle"])
    item = classify_my_pr(pr, ME, EXCLUDE)
    assert item is not None
    assert item.lane == Lane.WAITING
    assert item.native_status == "Awaiting Review"


def test_my_pr_unresolved_copilot_thread_pulls_to_in_progress() -> None:
    pr = _make_pr(
        review_threads=[
            RawReviewThread(is_resolved=False, is_outdated=False, author="copilot-pull-request-reviewer")
        ]
    )
    item = classify_my_pr(pr, ME, EXCLUDE)
    assert item is not None
    assert item.lane == Lane.IN_PROGRESS
    assert item.native_status == "1 Open Comment"


def test_my_pr_ignored_bot_thread_does_not_pull_to_in_progress() -> None:
    pr = _make_pr(
        review_threads=[
            RawReviewThread(is_resolved=False, is_outdated=False, author="github-actions[bot]")
        ]
    )
    item = classify_my_pr(pr, ME, EXCLUDE)
    assert item is not None
    assert item.lane == Lane.WAITING


def test_my_pr_unresolved_threads_stay_in_progress_until_rerequest() -> None:
    # Unresolved thread + NO pending review request -> In Progress
    pr_before = _make_pr(
        review_threads=[RawReviewThread(is_resolved=False, is_outdated=False, author="rfsmart-jswingle")],
        review_requests=[],
    )
    item_before = classify_my_pr(pr_before, ME, EXCLUDE)
    assert item_before is not None
    assert item_before.lane == Lane.IN_PROGRESS

    # Unresolved thread + pending review request (re-requested) -> Waiting
    pr_after = _make_pr(
        review_threads=[RawReviewThread(is_resolved=False, is_outdated=False, author="rfsmart-jswingle")],
        review_requests=["rfsmart-jswingle"],
    )
    item_after = classify_my_pr(pr_after, ME, EXCLUDE)
    assert item_after is not None
    assert item_after.lane == Lane.WAITING
    assert item_after.native_status == "Awaiting Re-review"


def test_my_pr_changes_requested_moves_to_waiting_once_rerequested() -> None:
    pr = _make_pr(
        reviews=[RawReview(author="rfsmart-nlahaise", state="CHANGES_REQUESTED", submitted_at=T0)],
        review_requests=[],
    )
    assert classify_my_pr(pr, ME, EXCLUDE).lane == Lane.IN_PROGRESS

    pr_rerequested = _make_pr(
        reviews=[RawReview(author="rfsmart-nlahaise", state="CHANGES_REQUESTED", submitted_at=T0)],
        review_requests=["rfsmart-nlahaise"],
    )
    assert classify_my_pr(pr_rerequested, ME, EXCLUDE).lane == Lane.WAITING


@pytest.mark.parametrize("team_name", ["Infrastructure", "infrastructure"])
def test_my_pr_infrastructure_review_request_does_not_count_for_state(team_name: str) -> None:
    # Auto-assigned Infrastructure team should not move a PR with open comments or
    # requested changes into Waiting / Re-review Requested.
    pr_open_comment = _make_pr(
        review_threads=[
            RawReviewThread(is_resolved=False, is_outdated=False, author="rfsmart-jswingle")
        ],
        review_requests=[team_name],
    )
    item = classify_my_pr(pr_open_comment, ME, EXCLUDE)
    assert item is not None
    assert item.lane == Lane.IN_PROGRESS
    assert item.native_status == "1 Open Comment"
    assert item.metadata["pending_reviewers"] == []

    pr_changes_requested = _make_pr(
        reviews=[RawReview(author="rfsmart-nlahaise", state="CHANGES_REQUESTED", submitted_at=T0)],
        review_requests=[team_name],
    )
    item2 = classify_my_pr(pr_changes_requested, ME, EXCLUDE)
    assert item2 is not None
    assert item2.lane == Lane.IN_PROGRESS
    assert item2.native_status == "Changes Requested"
    assert item2.metadata["pending_reviewers"] == []

    # When a real reviewer is also requested alongside Infrastructure, it does count.
    pr_with_human = _make_pr(
        reviews=[RawReview(author="rfsmart-nlahaise", state="CHANGES_REQUESTED", submitted_at=T0)],
        review_requests=[team_name, "rfsmart-nlahaise"],
    )
    item3 = classify_my_pr(pr_with_human, ME, EXCLUDE)
    assert item3 is not None
    assert item3.lane == Lane.WAITING
    assert item3.native_status == "Awaiting Re-review"
    assert item3.metadata["pending_reviewers"] == ["rfsmart-nlahaise"]


def test_my_pr_approved_with_no_unresolved_threads_is_in_progress() -> None:
    pr = _make_pr(
        reviews=[RawReview(author="rfsmart-jswingle", state="APPROVED", submitted_at=T1)],
        review_threads=[RawReviewThread(is_resolved=True, is_outdated=False, author="rfsmart-jswingle")],
    )
    item = classify_my_pr(pr, ME, EXCLUDE)
    assert item is not None
    assert item.lane == Lane.IN_PROGRESS
    assert item.native_status == "Approved"
    assert item.next_action == "Merge PR"


def test_my_pr_approved_but_unresolved_thread_stays_in_progress() -> None:
    pr = _make_pr(
        reviews=[RawReview(author="rfsmart-jswingle", state="APPROVED", submitted_at=T1)],
        review_threads=[RawReviewThread(is_resolved=False, is_outdated=False, author="rfsmart-jswingle")],
    )
    item = classify_my_pr(pr, ME, EXCLUDE)
    assert item is not None
    assert item.lane == Lane.IN_PROGRESS


# --- PRs to Review classification --------------------------------------------


def test_pr_to_review_hides_drafts_and_own_prs() -> None:
    assert classify_pr_to_review(_make_pr(author=ME), ME, EXCLUDE) is None
    assert classify_pr_to_review(_make_pr(author="rfsmart-nlahaise", is_draft=True), ME, EXCLUDE) is None


def test_pr_to_review_unclaimed_is_not_started() -> None:
    pr = _make_pr(author="rfsmart-nlahaise")
    item = classify_pr_to_review(pr, ME, EXCLUDE)
    assert item is not None
    assert item.lane == Lane.NOT_STARTED
    assert item.native_status == "Open for Review"


def test_pr_to_review_hides_when_assigned_to_someone_else() -> None:
    pr = _make_pr(author="rfsmart-nlahaise", assignees=["rfsmart-jswingle"])
    assert classify_pr_to_review(pr, ME, EXCLUDE) is None


def test_pr_to_review_hides_when_already_approved_by_someone_else() -> None:
    pr = _make_pr(
        author="rfsmart-nlahaise",
        reviews=[RawReview(author="rfsmart-jswingle", state="APPROVED", submitted_at=T0)],
    )
    assert classify_pr_to_review(pr, ME, EXCLUDE) is None


def test_pr_to_review_shows_if_explicitly_requested_even_if_other_assigned() -> None:
    pr = _make_pr(
        author="rfsmart-nlahaise",
        assignees=["rfsmart-jswingle"],
        review_requests=[ME],
    )
    item = classify_pr_to_review(pr, ME, EXCLUDE)
    assert item is not None
    assert item.lane == Lane.NOT_STARTED
    assert item.native_status == "Review Requested"


def test_pr_to_review_self_assigned_is_in_progress() -> None:
    pr = _make_pr(author="rfsmart-nlahaise", assignees=[ME])
    item = classify_pr_to_review(pr, ME, EXCLUDE)
    assert item is not None
    assert item.lane == Lane.IN_PROGRESS
    assert item.native_status == "Currently Reviewing"


def test_pr_to_review_waiting_after_my_review_then_in_progress_on_new_commit() -> None:
    pr_waiting = _make_pr(
        author="rfsmart-nlahaise",
        assignees=[ME],
        last_commit_at=T0,
        reviews=[RawReview(author=ME, state="CHANGES_REQUESTED", submitted_at=T1)],
    )
    item_waiting = classify_pr_to_review(pr_waiting, ME, EXCLUDE)
    assert item_waiting is not None
    assert item_waiting.lane == Lane.WAITING
    assert item_waiting.native_status == "Awaiting Changes"

    pr_updated = _make_pr(
        author="rfsmart-nlahaise",
        assignees=[ME],
        last_commit_at=T2,
        reviews=[RawReview(author=ME, state="CHANGES_REQUESTED", submitted_at=T1)],
    )
    item_rereview = classify_pr_to_review(pr_updated, ME, EXCLUDE)
    assert item_rereview is not None
    assert item_rereview.lane == Lane.IN_PROGRESS
    assert item_rereview.native_status == "Changes Made"


def test_pr_to_review_disappears_once_i_approve_unless_rerequested() -> None:
    pr_approved = _make_pr(
        author="rfsmart-nlahaise",
        assignees=[ME],
        reviews=[RawReview(author=ME, state="APPROVED", submitted_at=T1)],
    )
    assert classify_pr_to_review(pr_approved, ME, EXCLUDE) is None

    pr_rerequested = _make_pr(
        author="rfsmart-nlahaise",
        assignees=[ME],
        review_requests=[ME],
        reviews=[RawReview(author=ME, state="APPROVED", submitted_at=T1)],
    )
    item = classify_pr_to_review(pr_rerequested, ME, EXCLUDE)
    assert item is not None
    assert item.lane == Lane.IN_PROGRESS


# --- Cross-linking & Focus View ----------------------------------------------


def test_cross_linking_connects_jira_and_pr() -> None:
    jira = classify_jira_issue(
        RawJiraIssue(key="ADR-801", summary="Test", status="QA In Progress", url="https://jira/ADR-801")
    )
    my_pr = classify_my_pr(_make_pr(head_ref_name="ADR-801/foo"), ME, EXCLUDE)
    assert jira is not None and my_pr is not None

    linked = link_work_items([jira, my_pr])
    by_id = {item.id: item for item in linked}
    assert by_id[jira.id].linked_ids == [my_pr.id]
    assert by_id[my_pr.id].linked_ids == [jira.id]


def test_focus_view_includes_in_progress_and_approved_my_prs_only() -> None:
    jira_in_progress = classify_jira_issue(
        RawJiraIssue(key="ADR-1", summary="Coding", status="In Progress", url="https://j/1")
    )
    jira_qa_complete = classify_jira_issue(
        RawJiraIssue(key="ADR-2", summary="Merged", status="QA Complete", url="https://j/2")
    )
    my_pr_approved = classify_my_pr(
        _make_pr(reviews=[RawReview(author="rfsmart-jswingle", state="APPROVED", submitted_at=T1)]),
        ME,
        EXCLUDE,
    )
    my_pr_waiting = classify_my_pr(_make_pr(), ME, EXCLUDE)

    assert jira_in_progress and jira_qa_complete and my_pr_approved and my_pr_waiting
    assert is_focus_item(jira_in_progress) is True
    assert is_focus_item(jira_qa_complete) is False
    assert is_focus_item(my_pr_approved) is True
    assert is_focus_item(my_pr_waiting) is False


def test_focus_view_excludes_icebox_and_epics() -> None:
    jira_epic = classify_jira_issue(
        RawJiraIssue(
            key="ADR-10",
            summary="Platform Epic",
            status="In Progress",
            issue_type="Epic",
            url="https://j/10",
        )
    )
    jira_icebox = classify_jira_issue(
        RawJiraIssue(
            key="ADR-11",
            summary="Parked task",
            status="In Progress",
            issue_type="Task",
            url="https://j/11",
        )
    )
    my_pr_icebox = classify_my_pr(
        _make_pr(reviews=[RawReview(author="rfsmart-jswingle", state="APPROVED", submitted_at=T1)]),
        ME,
        EXCLUDE,
    )

    assert jira_epic and jira_icebox and my_pr_icebox
    assert is_focus_item(jira_epic) is False
    assert is_focus_item(jira_icebox.model_copy(update={"icebox": True})) is False
    assert is_focus_item(my_pr_icebox.model_copy(update={"icebox": True})) is False


def test_focus_view_includes_not_started_in_current_sprint_only() -> None:
    jira_sprint = classify_jira_issue(
        RawJiraIssue(
            key="ADR-20",
            summary="Sprint task",
            status="Selected for Development",
            in_active_sprint=True,
            url="https://j/20",
        )
    )
    jira_backlog = classify_jira_issue(
        RawJiraIssue(
            key="ADR-21",
            summary="Backlog task",
            status="Backlog",
            in_active_sprint=False,
            url="https://j/21",
        )
    )
    jira_sprint_epic = classify_jira_issue(
        RawJiraIssue(
            key="ADR-22",
            summary="Sprint epic",
            status="Selected for Development",
            issue_type="Epic",
            in_active_sprint=True,
            url="https://j/22",
        )
    )
    review_pr_not_started = classify_pr_to_review(
        _make_pr(author="rfsmart-nlahaise"),
        ME,
        EXCLUDE,
    )

    assert jira_sprint and jira_backlog and jira_sprint_epic and review_pr_not_started
    assert is_in_current_sprint(jira_sprint) is True
    assert is_in_current_sprint(jira_backlog) is False
    assert is_in_current_sprint(review_pr_not_started) is False

    assert is_focus_item(jira_sprint) is True
    assert is_focus_item(jira_backlog) is False
    assert is_focus_item(jira_sprint.model_copy(update={"icebox": True})) is False
    assert is_focus_item(jira_sprint_epic) is False
    assert is_focus_item(review_pr_not_started) is False


def test_parse_jira_response_detects_active_sprint() -> None:
    from backend.config import JiraConfig
    from backend.jira_client import parse_jira_response

    cfg = JiraConfig()
    data = {
        "issues": [
            {
                "key": "ADR-600",
                "fields": {
                    "summary": "Active sprint issue",
                    "status": {"name": "Selected for Development"},
                    "issuetype": {"name": "Story"},
                    cfg.sprint_field: [
                        {"id": 1, "name": "Sprint 1", "state": "closed"},
                        {"id": 2, "name": "Sprint 2", "state": "active"},
                    ],
                },
            },
            {
                "key": "ADR-601",
                "fields": {
                    "summary": "Future sprint issue",
                    "status": {"name": "Backlog"},
                    "issuetype": {"name": "Task"},
                    cfg.sprint_field: [
                        {"id": 3, "name": "Sprint 3", "state": "future"},
                    ],
                },
            },
            {
                "key": "ADR-602",
                "fields": {
                    "summary": "No sprint issue",
                    "status": {"name": "Backlog"},
                    "issuetype": {"name": "Task"},
                    cfg.sprint_field: None,
                },
            },
        ]
    }
    issues = parse_jira_response(data, cfg)
    assert [i.in_active_sprint for i in issues] == [True, False, False]
    items = [classify_jira_issue(i) for i in issues]
    assert items[0] is not None and is_in_current_sprint(items[0]) is True
    assert items[1] is not None and is_in_current_sprint(items[1]) is False
    assert items[2] is not None and is_in_current_sprint(items[2]) is False


def test_my_pr_ci_failing_and_merge_conflict_pull_to_in_progress() -> None:
    pr_conflict = _make_pr(
        mergeable="CONFLICTING",
        reviews=[RawReview(author="rfsmart-jswingle", state="APPROVED", submitted_at=T1)],
    )
    item_conflict = classify_my_pr(pr_conflict, ME, EXCLUDE)
    assert item_conflict is not None
    assert item_conflict.lane == Lane.IN_PROGRESS
    assert item_conflict.native_status == "Merge Conflict"

    pr_ci = _make_pr(
        checks_state="FAILURE",
        reviews=[RawReview(author="rfsmart-jswingle", state="APPROVED", submitted_at=T1)],
    )
    item_ci = classify_my_pr(pr_ci, ME, EXCLUDE)
    assert item_ci is not None
    assert item_ci.lane == Lane.IN_PROGRESS
    assert item_ci.native_status == "CI Failing"


def test_pr_metadata_splits_human_vs_copilot_threads_and_computes_size() -> None:
    pr = _make_pr(
        sized_additions=120,
        sized_deletions=30,
        review_threads=[
            RawReviewThread(is_resolved=False, is_outdated=False, author="rfsmart-jswingle"),
            RawReviewThread(
                is_resolved=False, is_outdated=False, author="copilot-pull-request-reviewer"
            ),
            RawReviewThread(is_resolved=True, is_outdated=False, author="rfsmart-nlahaise"),
        ],
    )
    item = classify_my_pr(pr, ME, EXCLUDE)
    assert item is not None
    assert item.metadata["size_badge"] == "M"
    assert item.metadata["unresolved_human_threads"] == 1
    assert item.metadata["unresolved_copilot_threads"] == 1
    assert item.metadata["unresolved_threads"] == 2


def test_parse_jira_response_extracts_description_and_handles_null() -> None:
    from backend.config import JiraConfig
    from backend.jira_client import parse_jira_response

    cfg = JiraConfig()
    data = {
        "issues": [
            {
                "key": "ADR-500",
                "fields": {
                    "summary": "With description",
                    "description": "  Investigate slow query in Postgres.  ",
                    "status": {"name": "In Progress"},
                    "issuetype": {"name": "Task"},
                },
            },
            {
                "key": "ADR-501",
                "fields": {
                    "summary": "No description",
                    "description": None,
                    "status": {"name": "Backlog"},
                    "issuetype": {"name": "Task"},
                },
            },
        ]
    }
    issues = parse_jira_response(data, cfg)
    assert len(issues) == 2
    item0 = classify_jira_issue(issues[0])
    item1 = classify_jira_issue(issues[1])
    assert item0 is not None and item0.description == "Investigate slow query in Postgres."
    assert item1 is not None and item1.description is None
