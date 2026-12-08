"""SQLite persistence for Manual Todos and cached external work items."""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import UTC, datetime
from pathlib import Path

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


def _to_iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt is not None else None


def _from_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    return datetime.fromisoformat(value)


class Store:
    def __init__(self, db_path: str | Path) -> None:
        self.db_path = str(db_path)
        Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS manual_todos (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    notes TEXT NOT NULL DEFAULT '',
                    url TEXT,
                    lane TEXT NOT NULL,
                    archived INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    archived_at TEXT
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS cached_items (
                    source TEXT PRIMARY KEY,
                    payload_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS urgent_items (
                    item_id TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL
                )
                """
            )

    # --- Manual Todos --------------------------------------------------------

    def _row_to_todo(self, row: sqlite3.Row) -> ManualTodo:
        return ManualTodo(
            id=row["id"],
            title=row["title"],
            notes=row["notes"],
            url=row["url"],
            lane=Lane(row["lane"]),
            archived=bool(row["archived"]),
            created_at=datetime.fromisoformat(row["created_at"]),
            updated_at=datetime.fromisoformat(row["updated_at"]),
            archived_at=_from_iso(row["archived_at"]),
        )

    def list_todos(self, *, archived: bool = False) -> list[ManualTodo]:
        order_col = "archived_at DESC, updated_at DESC" if archived else "updated_at DESC"
        with self._connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM manual_todos WHERE archived = ? ORDER BY {order_col}",
                (1 if archived else 0,),
            ).fetchall()
        return [self._row_to_todo(r) for r in rows]

    def get_todo(self, todo_id: str) -> ManualTodo | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM manual_todos WHERE id = ?",
                (todo_id,),
            ).fetchone()
        return self._row_to_todo(row) if row else None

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
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO manual_todos (
                    id, title, notes, url, lane, archived, created_at, updated_at, archived_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    todo.id,
                    todo.title,
                    todo.notes,
                    todo.url,
                    todo.lane.value,
                    0,
                    todo.created_at.isoformat(),
                    todo.updated_at.isoformat(),
                    None,
                ),
            )
        return todo

    def update_todo(self, todo_id: str, patch: ManualTodoUpdate) -> ManualTodo | None:
        existing = self.get_todo(todo_id)
        if existing is None:
            return None

        now = _now_utc()
        fields_set = patch.model_fields_set

        title = patch.title.strip() if "title" in fields_set and patch.title is not None else existing.title
        notes = patch.notes.strip() if "notes" in fields_set and patch.notes is not None else existing.notes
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
        with self._connect() as conn:
            conn.execute(
                """
                UPDATE manual_todos
                SET title = ?, notes = ?, url = ?, lane = ?, archived = ?, updated_at = ?, archived_at = ?
                WHERE id = ?
                """,
                (
                    updated.title,
                    updated.notes,
                    updated.url,
                    updated.lane.value,
                    1 if updated.archived else 0,
                    updated.updated_at.isoformat(),
                    _to_iso(updated.archived_at),
                    updated.id,
                ),
            )
        return updated

    def delete_todo(self, todo_id: str) -> bool:
        with self._connect() as conn:
            cursor = conn.execute("DELETE FROM manual_todos WHERE id = ?", (todo_id,))
        return cursor.rowcount > 0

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
            subtitle=todo.notes[:90] + ("…" if len(todo.notes) > 90 else "") if todo.notes else None,
            updated_at=todo.updated_at,
            metadata={
                "notes": todo.notes,
                "created_at": todo.created_at.isoformat(),
            },
        )

    # --- Cached external source snapshots ------------------------------------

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

    # --- Urgent flags --------------------------------------------------------

    def list_urgent_ids(self) -> set[str]:
        with self._connect() as conn:
            rows = conn.execute("SELECT item_id FROM urgent_items").fetchall()
        return {row["item_id"] for row in rows}

    def set_urgent(self, item_id: str, urgent: bool) -> bool:
        with self._connect() as conn:
            if urgent:
                conn.execute(
                    """
                    INSERT INTO urgent_items (item_id, created_at)
                    VALUES (?, ?)
                    ON CONFLICT(item_id) DO NOTHING
                    """,
                    (item_id, _now_utc().isoformat()),
                )
            else:
                conn.execute("DELETE FROM urgent_items WHERE item_id = ?", (item_id,))
        return urgent
