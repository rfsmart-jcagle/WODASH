"""YAML persistence for user state (todos & item flags) and SQLite cache for external items."""

from __future__ import annotations

import json
import os
import sqlite3
import tempfile
import uuid
from datetime import UTC, datetime
from pathlib import Path

import yaml

from backend.models import (
    Lane,
    ManualTodo,
    ManualTodoCreate,
    ManualTodoUpdate,
    Source,
    WorkItem,
)

MANUAL_TODO_LANE_LABELS: dict[Lane, str] = {
    Lane.NOT_STARTED: "Not Started",
    Lane.IN_PROGRESS: "In Progress",
    Lane.WAITING: "Waiting / Blocked",
    Lane.DONE: "Done",
}


def _now_utc() -> datetime:
    return datetime.now(UTC)


class Store:
    def __init__(
        self,
        db_path: str | Path,
        state_path: str | Path | None = None,
    ) -> None:
        self.db_path = str(db_path)
        self.state_path = (
            Path(state_path)
            if state_path is not None
            else Path(self.db_path).with_name("state.yaml")
        )
        Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS cached_items (
                    source TEXT PRIMARY KEY,
                    payload_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )

    # --- Persistent User State (YAML) ----------------------------------------

    def _read_state(self) -> tuple[list[ManualTodo], list[str], list[str]]:
        if not self.state_path.is_file():
            return [], [], []
        raw = yaml.safe_load(self.state_path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return [], [], []
        raw_todos = raw.get("todos") or []
        raw_urgent = raw.get("urgent") or []
        raw_icebox = raw.get("icebox") or []
        todos = [ManualTodo.model_validate(entry) for entry in raw_todos]
        urgent = [str(item_id) for item_id in raw_urgent]
        icebox = [str(item_id) for item_id in raw_icebox]
        return todos, urgent, icebox

    def _write_state(
        self,
        todos: list[ManualTodo],
        urgent: list[str],
        icebox: list[str],
    ) -> None:
        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "urgent": sorted(set(urgent)),
            "icebox": sorted(set(icebox)),
            "todos": [todo.model_dump(mode="json") for todo in todos],
        }
        content = yaml.safe_dump(payload, sort_keys=False, allow_unicode=True)
        fd, tmp_name = tempfile.mkstemp(
            dir=str(self.state_path.parent),
            prefix=".state.",
            suffix=".tmp",
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(content)
            os.replace(tmp_name, self.state_path)
        except Exception:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
            raise

    # --- Manual Todos --------------------------------------------------------

    def list_todos(self, *, archived: bool = False) -> list[ManualTodo]:
        todos, _, _ = self._read_state()
        filtered = [t for t in todos if t.archived is archived]
        if archived:
            filtered.sort(
                key=lambda t: (t.archived_at or datetime.min.replace(tzinfo=UTC), t.updated_at),
                reverse=True,
            )
        else:
            filtered.sort(key=lambda t: t.updated_at, reverse=True)
        return filtered

    def get_todo(self, todo_id: str) -> ManualTodo | None:
        todos, _, _ = self._read_state()
        return next((t for t in todos if t.id == todo_id), None)

    def create_todo(self, payload: ManualTodoCreate) -> ManualTodo:
        now = _now_utc()
        todo = ManualTodo(
            id=f"todo:{uuid.uuid4().hex[:10]}",
            title=payload.title.strip(),
            notes=payload.notes.strip(),
            url=payload.url.strip() if payload.url and payload.url.strip() else None,
            lane=payload.lane,
            archived=False,
            created_at=now,
            updated_at=now,
            archived_at=None,
        )
        todos, urgent, icebox = self._read_state()
        todos.append(todo)
        self._write_state(todos, urgent, icebox)
        return todo

    def update_todo(self, todo_id: str, patch: ManualTodoUpdate) -> ManualTodo | None:
        todos, urgent, icebox = self._read_state()
        idx = next((i for i, t in enumerate(todos) if t.id == todo_id), None)
        if idx is None:
            return None

        existing = todos[idx]
        now = _now_utc()
        fields_set = patch.model_fields_set

        title = (
            patch.title.strip()
            if "title" in fields_set and patch.title is not None
            else existing.title
        )
        notes = (
            patch.notes.strip()
            if "notes" in fields_set and patch.notes is not None
            else existing.notes
        )
        if "url" in fields_set:
            url = patch.url.strip() if patch.url and patch.url.strip() else None
        else:
            url = existing.url
        lane = patch.lane if "lane" in fields_set and patch.lane is not None else existing.lane

        if "archived" in fields_set and patch.archived is not None:
            archived = patch.archived
            archived_at = now if archived else None
        else:
            archived = existing.archived
            archived_at = existing.archived_at

        updated = ManualTodo(
            id=existing.id,
            title=title,
            notes=notes,
            url=url,
            lane=lane,
            archived=archived,
            created_at=existing.created_at,
            updated_at=now,
            archived_at=archived_at,
        )
        todos[idx] = updated
        self._write_state(todos, urgent, icebox)
        return updated

    def delete_todo(self, todo_id: str) -> bool:
        todos, urgent, icebox = self._read_state()
        remaining = [t for t in todos if t.id != todo_id]
        if len(remaining) == len(todos):
            return False
        urgent = [u for u in urgent if u != todo_id]
        icebox = [i for i in icebox if i != todo_id]
        self._write_state(remaining, urgent, icebox)
        return True

    def todo_to_work_item(self, todo: ManualTodo) -> WorkItem:
        next_actions = {
            Lane.NOT_STARTED: "Start work",
            Lane.IN_PROGRESS: "Continue & finish",
            Lane.WAITING: "Follow up / unblock",
            Lane.DONE: "Done",
        }
        return WorkItem(
            id=todo.id,
            source=Source.MANUAL_TODOS,
            lane=todo.lane,
            title=todo.title,
            url=todo.url,
            native_status=MANUAL_TODO_LANE_LABELS.get(todo.lane, todo.lane.value),
            next_action=next_actions.get(todo.lane),
            subtitle=todo.notes[:90] + ("…" if len(todo.notes) > 90 else "")
            if todo.notes
            else None,
            description=todo.notes.strip() or None,
            updated_at=todo.updated_at,
            metadata={
                "notes": todo.notes,
                "created_at": todo.created_at.isoformat(),
            },
        )

    # --- Urgent & Icebox flags (YAML) ----------------------------------------

    def list_urgent_ids(self) -> set[str]:
        _, urgent, _ = self._read_state()
        return set(urgent)

    def set_urgent(self, item_id: str, urgent: bool) -> bool:
        todos, urgent_list, icebox_list = self._read_state()
        urgent_set = set(urgent_list)
        icebox_set = set(icebox_list)
        if urgent:
            urgent_set.add(item_id)
            icebox_set.discard(item_id)
        else:
            urgent_set.discard(item_id)
        self._write_state(todos, sorted(urgent_set), sorted(icebox_set))
        return urgent

    def list_icebox_ids(self) -> set[str]:
        _, _, icebox = self._read_state()
        return set(icebox)

    def set_icebox(self, item_id: str, icebox: bool) -> bool:
        todos, urgent_list, icebox_list = self._read_state()
        urgent_set = set(urgent_list)
        icebox_set = set(icebox_list)
        if icebox:
            icebox_set.add(item_id)
            urgent_set.discard(item_id)
        else:
            icebox_set.discard(item_id)
        self._write_state(todos, sorted(urgent_set), sorted(icebox_set))
        return icebox

    # --- Cached external source snapshots (SQLite) ---------------------------

    def save_cached_items(self, source_key: str, items: list[WorkItem]) -> None:
        payload = json.dumps([item.model_dump(mode="json") for item in items])
        now = _now_utc().isoformat()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO cached_items (source, payload_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(source) DO UPDATE SET
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at
                """,
                (source_key, payload, now),
            )

    def load_cached_items(self, source_key: str) -> list[WorkItem]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT payload_json FROM cached_items WHERE source = ?",
                (source_key,),
            ).fetchone()
        if not row:
            return []
        raw_list = json.loads(row["payload_json"])
        return [WorkItem.model_validate(item) for item in raw_list]
