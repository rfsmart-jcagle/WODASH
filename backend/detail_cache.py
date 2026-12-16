"""Fingerprint-validated detail cache with async background warming for in-progress items."""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from backend.models import Lane, Source, WorkItem

logger = logging.getLogger(__name__)

# Conservative safety TTLs (seconds). Fingerprints invalidate immediately on any
# observed change during global refresh; these TTLs bound how long we trust an
# unchanged fingerprint if an indirect field changes without bumping updated_at.
TTL_NO_MTIME_SECONDS = 60.0
TTL_PR_PENDING_CI_SECONDS = 60.0
TTL_PR_FAILING_CI_SECONDS = 180.0
TTL_SETTLED_SECONDS = 900.0

DEFAULT_MAX_CONCURRENCY = 4

DetailFetcher = Callable[[WorkItem], Awaitable[dict[str, Any]]]


def compute_item_fingerprint(item: WorkItem) -> str:
    """Build a deterministic freshness fingerprint from global-refresh fields."""
    updated_iso = item.updated_at.isoformat() if item.updated_at is not None else None
    meta = item.metadata

    if item.source == Source.JIRA:
        payload: dict[str, Any] = {
            "updated_at": updated_iso,
            "status": item.native_status,
            "title": item.title,
            "story_points": meta.get("story_points"),
            "issue_type": meta.get("issue_type"),
            "in_active_sprint": meta.get("in_active_sprint"),
            "sub_item_count": meta.get("sub_item_count"),
        }
    elif item.source in {Source.MY_PRS, Source.PRS_TO_REVIEW}:
        payload = {
            "updated_at": updated_iso,
            "last_commit_at": meta.get("last_commit_at"),
            "status": item.native_status,
            "title": item.title,
            "is_draft": meta.get("is_draft"),
            "mergeable": meta.get("mergeable"),
            "checks_state": meta.get("checks_state"),
            "additions": meta.get("additions"),
            "deletions": meta.get("deletions"),
            "sized_additions": meta.get("sized_additions"),
            "sized_deletions": meta.get("sized_deletions"),
            "changed_files": meta.get("changed_files"),
            "unresolved_human_threads": meta.get("unresolved_human_threads"),
            "unresolved_copilot_threads": meta.get("unresolved_copilot_threads"),
            "reviewers": meta.get("reviewers"),
            "pending_reviewers": meta.get("pending_reviewers"),
            "requested_me": meta.get("requested_me"),
            "assignees": meta.get("assignees"),
        }
    else:
        payload = {
            "updated_at": updated_iso,
            "status": item.native_status,
            "title": item.title,
        }

    return json.dumps(payload, sort_keys=True, default=str)


def max_age_for_item(item: WorkItem) -> float:
    """Return the maximum cache age in seconds for an item with matching fingerprint."""
    if item.updated_at is None:
        return TTL_NO_MTIME_SECONDS

    if item.source in {Source.MY_PRS, Source.PRS_TO_REVIEW}:
        checks_state = str(item.metadata.get("checks_state") or "").upper()
        if checks_state in {"PENDING", "EXPECTED"}:
            return TTL_PR_PENDING_CI_SECONDS
        if checks_state in {"FAILURE", "ERROR"}:
            return TTL_PR_FAILING_CI_SECONDS

    return TTL_SETTLED_SECONDS


@dataclass(frozen=True)
class CachedDetail:
    fingerprint: str
    fetched_at: float
    detail: dict[str, Any]


class DetailCache:
    """In-memory detail cache with mtime/fingerprint invalidation and background warming."""

    def __init__(
        self,
        *,
        max_concurrency: int = DEFAULT_MAX_CONCURRENCY,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._entries: dict[str, CachedDetail] = {}
        self._inflight: dict[str, asyncio.Task[dict[str, Any]]] = {}
        self._warm_task: asyncio.Task[None] | None = None
        self._semaphore = asyncio.Semaphore(max_concurrency)
        self._clock = clock

    def get(self, item: WorkItem) -> dict[str, Any] | None:
        """Return cached detail iff fingerprint matches and entry is within TTL."""
        entry = self._entries.get(item.id)
        if entry is None:
            return None

        parent_val = entry.detail.get("parent")
        if entry.detail.get("kind") == "jira" and (
            "sub_items" not in entry.detail
            or "blocked_by" not in entry.detail
            or "blocks" not in entry.detail
            or "parent" not in entry.detail
            or (isinstance(parent_val, dict) and "issue_type" not in parent_val)
        ):
            self._entries.pop(item.id, None)
            return None

        fingerprint = compute_item_fingerprint(item)
        if entry.fingerprint != fingerprint:
            self._entries.pop(item.id, None)
            return None

        if (self._clock() - entry.fetched_at) >= max_age_for_item(item):
            self._entries.pop(item.id, None)
            return None

        return entry.detail

    def set(self, item: WorkItem, detail: dict[str, Any]) -> None:
        self._entries[item.id] = CachedDetail(
            fingerprint=compute_item_fingerprint(item),
            fetched_at=self._clock(),
            detail=detail,
        )

    def invalidate_stale(self, items: list[WorkItem]) -> None:
        """Evict any cached item that disappeared or whose fingerprint changed."""
        by_id = {item.id: item for item in items}
        for item_id in list(self._entries.keys()):
            item = by_id.get(item_id)
            if item is None:
                self._entries.pop(item_id, None)
                continue
            entry = self._entries[item_id]
            if entry.fingerprint != compute_item_fingerprint(item):
                self._entries.pop(item_id, None)

    def clear(self) -> None:
        """Drop all cached details and cancel any in-progress background warm."""
        self._entries.clear()
        if self._warm_task is not None and not self._warm_task.done():
            self._warm_task.cancel()

    async def get_or_fetch(
        self,
        item: WorkItem,
        fetcher: DetailFetcher,
        *,
        fresh: bool = False,
    ) -> dict[str, Any]:
        """Return a valid cached detail or fetch it (deduplicating concurrent fetches)."""
        if not fresh:
            cached = self.get(item)
            if cached is not None:
                return cached

            existing_task = self._inflight.get(item.id)
            if existing_task is not None and not existing_task.done():
                return await asyncio.shield(existing_task)

        async def _run() -> dict[str, Any]:
            async with self._semaphore:
                detail = await fetcher(item)
            self.set(item, detail)
            return detail

        task = asyncio.create_task(_run())
        self._inflight[item.id] = task
        try:
            return await asyncio.shield(task)
        finally:
            if self._inflight.get(item.id) is task:
                self._inflight.pop(item.id, None)

    def schedule_warm(self, items: list[WorkItem], fetcher: DetailFetcher) -> None:
        """Invalidate stale entries and warm uncached in-progress external items."""
        self.invalidate_stale(items)

        targets = [
            item
            for item in items
            if item.lane == Lane.IN_PROGRESS
            and item.source in {Source.JIRA, Source.MY_PRS, Source.PRS_TO_REVIEW}
            and self.get(item) is None
        ]
        if not targets:
            return

        if self._warm_task is not None and not self._warm_task.done():
            self._warm_task.cancel()

        async def _warm_all() -> None:
            async def _warm_one(target: WorkItem) -> None:
                try:
                    await self.get_or_fetch(target, fetcher, fresh=False)
                except asyncio.CancelledError:
                    raise
                except Exception:
                    logger.debug("Background detail prefetch failed for %s", target.id, exc_info=True)

            await asyncio.gather(*(_warm_one(target) for target in targets))

        self._warm_task = asyncio.create_task(_warm_all())

    async def wait_for_warm(self) -> None:
        """Await the current warm task if one is active (useful for tests)."""
        if self._warm_task is not None:
            try:
                await self._warm_task
            except asyncio.CancelledError:
                pass

    async def stop(self) -> None:
        """Cancel background warming and any in-flight tasks on shutdown."""
        if self._warm_task is not None and not self._warm_task.done():
            self._warm_task.cancel()
            try:
                await self._warm_task
            except asyncio.CancelledError:
                pass
        for task in list(self._inflight.values()):
            if not task.done():
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass
        self._inflight.clear()
