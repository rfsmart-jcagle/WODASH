"""Tests for DetailCache mtime/fingerprint invalidation and async background warming."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any

from backend.detail_cache import (
    TTL_NO_MTIME_SECONDS,
    TTL_PR_PENDING_CI_SECONDS,
    TTL_SETTLED_SECONDS,
    DetailCache,
)
from backend.models import Lane, Source, WorkItem

T0 = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
T1 = T0 + timedelta(minutes=5)


def _jira_item(
    key: str = "ADR-100",
    *,
    lane: Lane = Lane.IN_PROGRESS,
    updated_at: datetime | None = T0,
    title: str = "Build cache",
) -> WorkItem:
    return WorkItem(
        id=f"jira:{key}",
        source=Source.JIRA,
        lane=lane,
        title=title,
        native_status="In Progress" if lane == Lane.IN_PROGRESS else "Backlog",
        key=key,
        jira_key=key,
        updated_at=updated_at,
        metadata={"issue_type": "Task", "story_points": 3, "in_active_sprint": True},
    )


def _pr_item(
    number: int = 42,
    *,
    lane: Lane = Lane.IN_PROGRESS,
    updated_at: datetime | None = T0,
    checks_state: str = "SUCCESS",
    mergeable: str = "MERGEABLE",
    unresolved_human_threads: int = 1,
) -> WorkItem:
    return WorkItem(
        id=f"my_pr:RF-SMART-ADRIA/ADRIA-App#{number}",
        source=Source.MY_PRS,
        lane=lane,
        title=f"PR #{number}",
        native_status="1 Open Comment",
        key=f"ADRIA-App#{number}",
        updated_at=updated_at,
        metadata={
            "repo": "RF-SMART-ADRIA/ADRIA-App",
            "number": number,
            "is_draft": False,
            "checks_state": checks_state,
            "mergeable": mergeable,
            "unresolved_human_threads": unresolved_human_threads,
            "unresolved_copilot_threads": 0,
        },
    )


def test_warm_only_fetches_in_progress_external_items_and_skips_unchanged() -> None:
    async def _run() -> None:
        now = 1000.0
        cache = DetailCache(clock=lambda: now)
        fetched: list[str] = []

        async def fetcher(item: WorkItem) -> dict[str, Any]:
            fetched.append(item.id)
            return {"id": item.id, "body": f"body for {item.id}"}

        items = [
            _jira_item("ADR-1", lane=Lane.IN_PROGRESS),
            _jira_item("ADR-2", lane=Lane.NOT_STARTED),
            _pr_item(10, lane=Lane.IN_PROGRESS),
            _pr_item(11, lane=Lane.WAITING),
            WorkItem(
                id="todo:1",
                source=Source.MANUAL_TODOS,
                lane=Lane.IN_PROGRESS,
                title="Local todo",
                native_status="In Progress",
            ),
        ]

        cache.schedule_warm(items, fetcher)
        await cache.wait_for_warm()
        assert sorted(fetched) == ["jira:ADR-1", "my_pr:RF-SMART-ADRIA/ADRIA-App#10"]

        # Second global sync 3 minutes later with identical mtimes/fingerprints -> 0 new polls
        now += 180.0
        fetched.clear()
        cache.schedule_warm(items, fetcher)
        await cache.wait_for_warm()
        assert fetched == []

        # Cached entries are returned directly
        assert cache.get(items[0]) == {"id": "jira:ADR-1", "body": "body for jira:ADR-1"}

    asyncio.run(_run())


def test_invalidates_immediately_on_mtime_or_pr_state_change() -> None:
    now = 1000.0
    cache = DetailCache(clock=lambda: now)

    jira_v1 = _jira_item("ADR-1", updated_at=T0)
    pr_v1 = _pr_item(10, updated_at=T0, checks_state="SUCCESS", mergeable="MERGEABLE")
    cache.set(jira_v1, {"body": "v1"})
    cache.set(pr_v1, {"body": "pr-v1"})

    # Jira updated_at advances -> cache miss
    jira_v2 = _jira_item("ADR-1", updated_at=T1)
    assert cache.get(jira_v2) is None

    # PR checks_state changes even if updated_at did NOT change -> cache miss
    pr_ci_changed = _pr_item(10, updated_at=T0, checks_state="FAILURE", mergeable="MERGEABLE")
    assert cache.get(pr_ci_changed) is None

    # Re-populate and test mergeable conflict changing without updated_at bumping
    cache.set(pr_v1, {"body": "pr-v1"})
    pr_conflict = _pr_item(10, updated_at=T0, checks_state="SUCCESS", mergeable="CONFLICTING")
    assert cache.get(pr_conflict) is None

    # Diff line count changes invalidate cache even without updated_at changing
    pr_diff_v1 = pr_v1.model_copy(
        update={
            "metadata": {
                **pr_v1.metadata,
                "additions": 100,
                "deletions": 5,
                "sized_additions": 60,
                "sized_deletions": 5,
            }
        }
    )
    cache.set(pr_diff_v1, {"body": "diff-v1"})
    pr_diff_v2 = pr_diff_v1.model_copy(
        update={"metadata": {**pr_diff_v1.metadata, "sized_additions": 80}}
    )
    assert cache.get(pr_diff_v2) is None


def test_ttl_is_short_for_pending_ci_and_missing_mtime_and_longer_when_settled() -> None:
    now = 1000.0
    cache = DetailCache(clock=lambda: now)

    settled_jira = _jira_item("ADR-1", updated_at=T0)
    no_mtime_jira = _jira_item("ADR-2", updated_at=None)
    pending_pr = _pr_item(10, updated_at=T0, checks_state="PENDING")

    cache.set(settled_jira, {"body": "settled"})
    cache.set(no_mtime_jira, {"body": "no-mtime"})
    cache.set(pending_pr, {"body": "pending"})

    # After 65s, pending CI and missing-mtime items expire, while settled Jira remains valid
    now += max(TTL_PR_PENDING_CI_SECONDS, TTL_NO_MTIME_SECONDS) + 5.0
    assert cache.get(pending_pr) is None
    assert cache.get(no_mtime_jira) is None
    assert cache.get(settled_jira) == {"body": "settled"}

    # After settled TTL, settled Jira expires too
    now += TTL_SETTLED_SECONDS
    assert cache.get(settled_jira) is None


def test_get_or_fetch_deduplicates_concurrent_requests_and_supports_fresh() -> None:
    async def _run() -> None:
        cache = DetailCache()
        calls = 0
        gate = asyncio.Event()

        async def fetcher(item: WorkItem) -> dict[str, Any]:
            nonlocal calls
            calls += 1
            await gate.wait()
            return {"version": calls}

        item = _jira_item("ADR-50")
        t1 = asyncio.create_task(cache.get_or_fetch(item, fetcher))
        t2 = asyncio.create_task(cache.get_or_fetch(item, fetcher))
        await asyncio.sleep(0)
        gate.set()
        r1, r2 = await asyncio.gather(t1, t2)
        assert r1 == {"version": 1}
        assert r2 == {"version": 1}
        assert calls == 1

        # fresh=True bypasses cache and updates it
        r3 = await cache.get_or_fetch(item, fetcher, fresh=True)
        assert r3 == {"version": 2}
        assert calls == 2
        assert cache.get(item) == {"version": 2}

    asyncio.run(_run())


def test_jira_cache_entry_without_sub_items_or_blocking_links_is_treated_as_miss() -> None:
    now = 1000.0
    cache = DetailCache(clock=lambda: now)
    item = _jira_item("ADR-200", updated_at=T0)

    # Legacy Jira detail payload missing "sub_items" should be evicted on get()
    cache.set(item, {"kind": "jira", "key": "ADR-200", "summary": "Old schema"})
    assert cache.get(item) is None

    # Payload missing "blocked_by" or "blocks" should also be treated as a cache miss
    cache.set(item, {"kind": "jira", "key": "ADR-200", "summary": "No links", "sub_items": []})
    assert cache.get(item) is None

    cache.set(
        item,
        {"kind": "jira", "key": "ADR-200", "summary": "Missing blocks", "sub_items": [], "blocked_by": []},
    )
    assert cache.get(item) is None

    cache.set(
        item,
        {"kind": "jira", "key": "ADR-200", "summary": "Missing blocked_by", "sub_items": [], "blocks": []},
    )
    assert cache.get(item) is None

    # Payload missing "parent" should also be treated as a cache miss
    cache.set(
        item,
        {
            "kind": "jira",
            "key": "ADR-200",
            "summary": "Missing parent",
            "sub_items": [],
            "blocked_by": [],
            "blocks": [],
        },
    )
    assert cache.get(item) is None

    # Legacy "parent" dict missing "issue_type" should also be treated as a cache miss
    cache.set(
        item,
        {
            "kind": "jira",
            "key": "ADR-200",
            "summary": "Legacy parent",
            "parent": {"key": "ADR-100", "summary": "Old parent", "url": "https://example.com/browse/ADR-100"},
            "sub_items": [],
            "blocked_by": [],
            "blocks": [],
        },
    )
    assert cache.get(item) is None

    # Updated Jira detail payload with "parent": None is served from cache
    new_detail = {
        "kind": "jira",
        "key": "ADR-200",
        "summary": "New schema",
        "parent": None,
        "sub_items": [],
        "blocked_by": [],
        "blocks": [],
    }
    cache.set(item, new_detail)
    assert cache.get(item) == new_detail

    # Updated Jira detail payload with full parent dict is served from cache
    detail_with_parent = {
        **new_detail,
        "parent": {
            "key": "ADR-100",
            "summary": "Parent Epic",
            "status": "In Progress",
            "status_category": "indeterminate",
            "issue_type": "Epic",
            "url": "https://example.com/browse/ADR-100",
        },
    }
    cache.set(item, detail_with_parent)
    assert cache.get(item) == detail_with_parent
