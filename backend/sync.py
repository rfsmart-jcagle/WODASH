"""Parallel sync engine, background poller, and SSE broadcaster."""

from __future__ import annotations

import asyncio
import time
from collections.abc import AsyncIterator, Callable
from datetime import UTC, datetime

import httpx

from backend.config import AppConfig
from backend.github_client import fetch_open_pull_requests
from backend.jira_client import fetch_jira_issues
from backend.models import DashboardSnapshot, SourceSyncState, SyncStatus, WorkItem
from backend.rules import (
    classify_jira_issue,
    classify_my_pr,
    classify_pr_to_review,
    link_work_items,
)
from backend.store import Store


def _now_utc() -> datetime:
    return datetime.now(UTC)


class SyncEngine:
    def __init__(
        self,
        config: AppConfig,
        store: Store,
        *,
        on_sync_complete: Callable[[DashboardSnapshot], None] | None = None,
    ) -> None:
        self.config = config
        self.store = store
        self._on_sync_complete = on_sync_complete
        self._jira_items: list[WorkItem] = store.load_cached_items("jira")
        self._github_items: list[WorkItem] = store.load_cached_items("github")
        self._status = SyncStatus()
        self._sync_lock = asyncio.Lock()
        self._subscribers: set[asyncio.Queue[str]] = set()
        self._poll_task: asyncio.Task[None] | None = None

    @property
    def status(self) -> SyncStatus:
        return self._status

    def get_snapshot(self) -> DashboardSnapshot:
        active_todos = [
            self.store.todo_to_work_item(todo)
            for todo in self.store.list_todos(archived=False)
        ]
        archived_todos = self.store.list_todos(archived=True)
        urgent_ids = self.store.list_urgent_ids()
        icebox_ids = self.store.list_icebox_ids()
        combined = [
            item.model_copy(
                update={
                    "urgent": item.id in urgent_ids,
                    "icebox": item.id in icebox_ids,
                }
            )
            for item in link_work_items([*self._jira_items, *self._github_items, *active_todos])
        ]
        return DashboardSnapshot(
            items=combined,
            archived_todos=archived_todos,
            sync_status=self._status,
        )

    def notify_subscribers(self) -> None:
        payload = self.get_snapshot().model_dump_json()
        for queue in list(self._subscribers):
            if queue.full():
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                queue.put_nowait(payload)
            except asyncio.QueueFull:
                pass

    async def subscribe(self) -> AsyncIterator[str]:
        queue: asyncio.Queue[str] = asyncio.Queue(maxsize=4)
        self._subscribers.add(queue)
        try:
            # Push current snapshot immediately on connect
            yield self.get_snapshot().model_dump_json()
            while True:
                try:
                    data = await asyncio.wait_for(queue.get(), timeout=25.0)
                    yield data
                except TimeoutError:
                    yield ""  # heartbeat signal for SSE
        finally:
            self._subscribers.discard(queue)

    async def _sync_jira(self, client: httpx.AsyncClient) -> SourceSyncState:
        started = time.perf_counter()
        try:
            raw_issues = await fetch_jira_issues(self.config.jira, client)
            items = [
                item
                for issue in raw_issues
                if (item := classify_jira_issue(issue)) is not None
            ]
            self._jira_items = items
            self.store.save_cached_items("jira", items)
            return SourceSyncState(
                ok=True,
                last_synced_at=_now_utc(),
                duration_ms=int((time.perf_counter() - started) * 1000),
                error=None,
                item_count=len(items),
            )
        except Exception as exc:  # noqa: BLE001 - isolate Jira failure from GitHub sync
            return SourceSyncState(
                ok=False,
                last_synced_at=self._status.jira.last_synced_at,
                duration_ms=int((time.perf_counter() - started) * 1000),
                error=str(exc),
                item_count=len(self._jira_items),
            )

    async def _sync_github(self, client: httpx.AsyncClient) -> SourceSyncState:
        started = time.perf_counter()
        try:
            if not self.config.github.user:
                raise RuntimeError(
                    "Missing GITHUB_USER. Copy .env.example to .env and set GITHUB_USER."
                )
            raw_prs = await fetch_open_pull_requests(self.config.github, client)
            items: list[WorkItem] = []
            for pr in raw_prs:
                my_item = classify_my_pr(
                    pr,
                    github_user=self.config.github.user,
                    exclude_logins=self.config.github.exclude_logins,
                )
                if my_item is not None:
                    items.append(my_item)
                    continue
                review_item = classify_pr_to_review(
                    pr,
                    github_user=self.config.github.user,
                    exclude_logins=self.config.github.exclude_logins,
                )
                if review_item is not None:
                    items.append(review_item)

            self._github_items = items
            self.store.save_cached_items("github", items)
            return SourceSyncState(
                ok=True,
                last_synced_at=_now_utc(),
                duration_ms=int((time.perf_counter() - started) * 1000),
                error=None,
                item_count=len(items),
            )
        except Exception as exc:  # noqa: BLE001 - isolate GitHub failure from Jira sync
            return SourceSyncState(
                ok=False,
                last_synced_at=self._status.github.last_synced_at,
                duration_ms=int((time.perf_counter() - started) * 1000),
                error=str(exc),
                item_count=len(self._github_items),
            )

    async def sync_now(self) -> DashboardSnapshot:
        async with self._sync_lock:
            self._status = self._status.model_copy(update={"syncing": True})
            self.notify_subscribers()

            started = time.perf_counter()
            async with httpx.AsyncClient() as client:
                jira_state, github_state = await asyncio.gather(
                    self._sync_jira(client),
                    self._sync_github(client),
                )

            total_ms = int((time.perf_counter() - started) * 1000)
            self._status = SyncStatus(
                syncing=False,
                last_synced_at=_now_utc(),
                total_duration_ms=total_ms,
                jira=jira_state,
                github=github_state,
            )
            self.notify_subscribers()
            snapshot = self.get_snapshot()
            if self._on_sync_complete is not None:
                self._on_sync_complete(snapshot)
            return snapshot

    async def _poll_loop(self) -> None:
        while True:
            await self.sync_now()
            await asyncio.sleep(self.config.poll_interval_seconds)

    def start_background_polling(self) -> None:
        if self._poll_task is None or self._poll_task.done():
            self._poll_task = asyncio.create_task(self._poll_loop())

    async def stop_background_polling(self) -> None:
        if self._poll_task is not None and not self._poll_task.done():
            self._poll_task.cancel()
            try:
                await self._poll_task
            except asyncio.CancelledError:
                pass
