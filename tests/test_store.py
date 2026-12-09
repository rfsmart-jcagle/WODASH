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
        description="Searchable cached description",
        native_status="In Progress",
        jira_key="ADR-100",
    )
    store.save_cached_items("jira", [item])
    loaded = store.load_cached_items("jira")
    assert len(loaded) == 1
    assert loaded[0].id == "jira:ADR-100"
    assert loaded[0].lane == Lane.IN_PROGRESS
    assert loaded[0].description == "Searchable cached description"


def test_cached_items_legacy_payload_without_description_loads_gracefully(tmp_path: Path) -> None:
    import json

    store = Store(tmp_path / "legacy.db")
    legacy_payload = json.dumps(
        [
            {
                "id": "jira:ADR-99",
                "source": "jira",
                "lane": "not_started",
                "title": "Legacy cached item",
                "native_status": "Backlog",
            }
        ]
    )
    with store._connect() as conn:
        conn.execute(
            "INSERT INTO cached_items (source, payload_json, updated_at) VALUES (?, ?, ?)",
            ("jira", legacy_payload, "2026-12-08T00:00:00+00:00"),
        )

    loaded = store.load_cached_items("jira")
    assert len(loaded) == 1
    assert loaded[0].id == "jira:ADR-99"
    assert loaded[0].description is None
    assert loaded[0].urgent is False
    assert loaded[0].icebox is False


def test_todos_and_urgent_persist_in_yaml_only(tmp_path: Path) -> None:
    db_path = tmp_path / "cache.db"
    state_path = tmp_path / "state.yaml"

    store = Store(db_path, state_path=state_path)
    urgent_todo = store.create_todo(ManualTodoCreate(title="Check metrics", lane=Lane.IN_PROGRESS))
    icebox_todo = store.create_todo(ManualTodoCreate(title="Backlog idea", lane=Lane.NOT_STARTED))
    store.set_urgent("jira:ADR-900", True)
    store.set_urgent(urgent_todo.id, True)
    store.set_icebox("jira:ADR-901", True)
    store.set_icebox(icebox_todo.id, True)

    assert state_path.is_file()
    raw_yaml = state_path.read_text(encoding="utf-8")
    assert "Check metrics" in raw_yaml
    assert "jira:ADR-900" in raw_yaml
    assert "jira:ADR-901" in raw_yaml

    # Reload from a fresh SQLite cache DB -> persistent state is still intact in YAML
    fresh_store = Store(tmp_path / "fresh-cache.db", state_path=state_path)
    assert {t.title for t in fresh_store.list_todos(archived=False)} == {
        "Check metrics",
        "Backlog idea",
    }
    assert fresh_store.list_urgent_ids() == {"jira:ADR-900", urgent_todo.id}
    assert fresh_store.list_icebox_ids() == {"jira:ADR-901", icebox_todo.id}

    # Deleting a todo also clears its urgent and icebox flags
    assert fresh_store.delete_todo(urgent_todo.id) is True
    assert fresh_store.delete_todo(icebox_todo.id) is True
    assert fresh_store.list_urgent_ids() == {"jira:ADR-900"}
    assert fresh_store.list_icebox_ids() == {"jira:ADR-901"}


def test_urgent_and_icebox_are_mutually_exclusive(tmp_path: Path) -> None:
    state_path = tmp_path / "state.yaml"
    store = Store(tmp_path / "cache.db", state_path=state_path)
    item_id = "jira:ADR-777"

    # Setting urgent clears icebox
    store.set_icebox(item_id, True)
    assert store.list_icebox_ids() == {item_id}
    assert store.list_urgent_ids() == set()

    store.set_urgent(item_id, True)
    assert store.list_urgent_ids() == {item_id}
    assert store.list_icebox_ids() == set()

    # Unchecking icebox does not affect urgent
    store.set_icebox(item_id, False)
    assert store.list_urgent_ids() == {item_id}
    assert store.list_icebox_ids() == set()

    # Setting icebox clears urgent
    store.set_icebox(item_id, True)
    assert store.list_icebox_ids() == {item_id}
    assert store.list_urgent_ids() == set()

    # Unchecking urgent does not affect icebox
    store.set_urgent(item_id, False)
    assert store.list_icebox_ids() == {item_id}
    assert store.list_urgent_ids() == set()

    # Persisted cleanly in YAML
    reloaded = Store(tmp_path / "cache2.db", state_path=state_path)
    assert reloaded.list_icebox_ids() == {item_id}
    assert reloaded.list_urgent_ids() == set()


def test_legacy_state_yaml_without_icebox_loads_gracefully(tmp_path: Path) -> None:
    state_path = tmp_path / "state.yaml"
    state_path.write_text("urgent:\n- jira:ADR-500\ntodos: []\n", encoding="utf-8")

    store = Store(tmp_path / "cache.db", state_path=state_path)
    assert store.list_urgent_ids() == {"jira:ADR-500"}
    assert store.list_icebox_ids() == set()

    store.set_icebox("jira:ADR-501", True)
    assert store.list_urgent_ids() == {"jira:ADR-500"}
    assert store.list_icebox_ids() == {"jira:ADR-501"}
