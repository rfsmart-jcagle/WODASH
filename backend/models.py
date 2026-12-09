"""Core domain models for WODASH."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, Field


class Source(StrEnum):
    JIRA = "jira"
    MY_PRS = "my_prs"
    PRS_TO_REVIEW = "prs_to_review"
    MANUAL_TODOS = "manual_todos"


class Lane(StrEnum):
    NOT_STARTED = "not_started"
    IN_PROGRESS = "in_progress"
    WAITING = "waiting"
    DONE = "done"


class WorkItem(BaseModel):
    id: str
    source: Source
    lane: Lane
    title: str
    url: str | None = None
    native_status: str
    next_action: str | None = None
    subtitle: str | None = None
    description: str | None = None
    key: str | None = None  # e.g. ADR-123 or repo#45
    jira_key: str | None = None  # extracted ADR-### for cross-linking
    linked_ids: list[str] = Field(default_factory=list)
    urgent: bool = False
    icebox: bool = False
    updated_at: datetime | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class UrgentUpdate(BaseModel):
    urgent: bool


class IceboxUpdate(BaseModel):
    icebox: bool


class ManualTodoCreate(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    notes: str = ""
    url: str | None = None
    lane: Lane = Lane.NOT_STARTED


class ManualTodoUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    notes: str | None = None
    url: str | None = None
    lane: Lane | None = None
    archived: bool | None = None


class ManualTodo(BaseModel):
    id: str
    title: str
    notes: str = ""
    url: str | None = None
    lane: Lane = Lane.NOT_STARTED
    archived: bool = False
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None = None


class SourceSyncState(BaseModel):
    ok: bool = True
    last_synced_at: datetime | None = None
    duration_ms: int | None = None
    error: str | None = None
    item_count: int = 0


class SyncStatus(BaseModel):
    syncing: bool = False
    last_synced_at: datetime | None = None
    total_duration_ms: int | None = None
    jira: SourceSyncState = Field(default_factory=SourceSyncState)
    github: SourceSyncState = Field(default_factory=SourceSyncState)


class DashboardSnapshot(BaseModel):
    items: list[WorkItem]
    archived_todos: list[ManualTodo]
    sync_status: SyncStatus
