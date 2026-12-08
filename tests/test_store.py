"""Tests for SQLite persistence in Store."""

from __future__ import annotations

from pathlib import Path

from backend.models import Lane, ManualTodoCreate, ManualTodoUpdate, Source, WorkItem
from backend.store import Store


def test_manual_todo_crud_and_archive(tmp_path: Path) -> None:
    store = Store(tmp_path / "test.db")

    created = store.create_todo(
        ManualTodoCreate(
            title="Prototype prompt caching",
            notes="Check latency drop",
            url="https://example.com/spec",
            lane=Lane.NOT_STARTED,
        )
    )
    assert created.id.startswith("todo:")
    assert created.archived is False

    active = store.list_todos(archived=False)
    assert len(active) == 1
    assert active[0].title == "Prototype prompt caching"

    # Move lane
    moved = store.update_todo(created.id, ManualTodoUpdate(lane=Lane.IN_PROGRESS))
    assert moved is not None
    assert moved.lane == Lane.IN_PROGRESS

    # Archive
    archived = store.update_todo(created.id, ManualTodoUpdate(archived=True))
    assert archived is not None
    assert archived.archived is True
    assert archived.archived_at is not None
    assert store.list_todos(archived=False) == []
    assert len(store.list_todos(archived=True)) == 1

    # Restore
    restored = store.update_todo(created.id, ManualTodoUpdate(archived=False))
    assert restored is not None
    assert restored.archived is False
    assert restored.archived_at is None
    assert len(store.list_todos(archived=False)) == 1

    # Delete
    assert store.delete_todo(created.id) is True
    assert store.delete_todo(created.id) is False


def test_cached_items_round_trip(tmp_path: Path) -> None:
    store = Store(tmp_path / "test.db")
    item = WorkItem(
        id="jira:ADR-100",
        source=Source.JIRA,
        lane=Lane.IN_PROGRESS,
        title="Cache test",
        native_status="In Progress",
        jira_key="ADR-100",
    )
    store.save_cached_items("jira", [item])
    loaded = store.load_cached_items("jira")
    assert len(loaded) == 1
    assert loaded[0].id == "jira:ADR-100"
    assert loaded[0].lane == Lane.IN_PROGRESS
