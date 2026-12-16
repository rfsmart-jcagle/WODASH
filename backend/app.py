"""FastAPI application for WODASH."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import re
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from backend.config import ROOT_DIR, AppConfig, load_config
from backend.detail_cache import DetailCache
from backend.github_client import fetch_pr_detail
from backend.jira_client import _parse_jira_dt, fetch_jira_detail
from backend.models import (
    DashboardSnapshot,
    IceboxUpdate,
    Lane,
    ManualTodo,
    ManualTodoCreate,
    ManualTodoUpdate,
    Source,
    UrgentUpdate,
    WorkItem,
)
from backend.rules import (
    JIRA_STATUS_TO_LANE,
    JIRA_STATUS_TO_NEXT_ACTION,
    is_focus_item,
    normalize_description,
)
from backend.store import Store
from backend.sync import SyncEngine

FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"
JIRA_KEY_RE = re.compile(r"^[A-Z][A-Z0-9_]+-\d+$")


def create_app(
    config: AppConfig | None = None,
    *,
    enable_polling: bool = True,
    enable_detail_prefetch: bool | None = None,
) -> FastAPI:
    cfg = config or load_config()
    store = Store(cfg.db_path, state_path=cfg.state_path)
    detail_cache = DetailCache()
    prefetch_enabled = enable_polling if enable_detail_prefetch is None else enable_detail_prefetch

    async def _fetch_live_detail(item: WorkItem) -> dict[str, Any]:
        async with httpx.AsyncClient() as client:
            if item.source == Source.JIRA and item.key:
                return await fetch_jira_detail(item.key, cfg.jira, client)
            if item.source in {Source.MY_PRS, Source.PRS_TO_REVIEW}:
                repo = str(item.metadata.get("repo") or "")
                number = int(item.metadata.get("number") or 0)
                return await fetch_pr_detail(
                    repo,
                    number,
                    client,
                    github_user=cfg.github.user,
                    jira_site=cfg.jira.site,
                )
            raise HTTPException(status_code=400, detail="Unsupported item source")

    def _on_sync_complete(snapshot: DashboardSnapshot) -> None:
        if prefetch_enabled:
            detail_cache.schedule_warm(snapshot.items, _fetch_live_detail)
        else:
            detail_cache.invalidate_stale(snapshot.items)

    engine = SyncEngine(cfg, store, on_sync_complete=_on_sync_complete)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        if enable_polling:
            engine.start_background_polling()
        try:
            yield
        finally:
            await engine.stop_background_polling()
            await detail_cache.stop()

    app = FastAPI(title="WODASH", version="0.1.0", lifespan=lifespan)
    app.state.config = cfg
    app.state.store = store
    app.state.engine = engine
    app.state.detail_cache = detail_cache

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            f"http://localhost:{cfg.port}",
            f"http://127.0.0.1:{cfg.port}",
        ],
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/api/health")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/snapshot", response_model=DashboardSnapshot)
    async def get_snapshot() -> DashboardSnapshot:
        return engine.get_snapshot()

    @app.get("/api/focus", response_model=list[WorkItem])
    async def get_focus_items() -> list[WorkItem]:
        snapshot = engine.get_snapshot()
        return [item for item in snapshot.items if is_focus_item(item)]

    @app.post("/api/refresh", response_model=DashboardSnapshot)
    async def refresh_now() -> DashboardSnapshot:
        detail_cache.clear()
        return await engine.sync_now()

    @app.get("/api/items/{item_id:path}/detail")
    async def get_item_detail(item_id: str, fresh: bool = False) -> dict[str, Any]:
        snapshot = engine.get_snapshot()
        by_id = {item.id: item for item in snapshot.items}
        item = by_id.get(item_id)

        if item is None:
            if not item_id.startswith("jira:"):
                raise HTTPException(status_code=404, detail="Work item not found")
            jira_key = item_id.removeprefix("jira:").strip().upper()
            if not JIRA_KEY_RE.fullmatch(jira_key):
                raise HTTPException(status_code=404, detail="Work item not found")

            placeholder = WorkItem(
                id=f"jira:{jira_key}",
                source=Source.JIRA,
                lane=Lane.NOT_STARTED,
                title=jira_key,
                url=f"{cfg.jira.site}/browse/{jira_key}",
                native_status="Unknown",
                key=jira_key,
                jira_key=jira_key,
            )
            try:
                detail = await detail_cache.get_or_fetch(
                    placeholder, _fetch_live_detail, fresh=fresh
                )
            except HTTPException:
                raise
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code == 404:
                    raise HTTPException(status_code=404, detail="Work item not found") from exc
                raise HTTPException(status_code=502, detail=str(exc)) from exc
            except Exception as exc:
                raise HTTPException(status_code=502, detail=str(exc)) from exc

            resolved_key = str(detail.get("key") or jira_key).upper()
            resolved_id = f"jira:{resolved_key}"
            status = str(detail.get("status") or "Unknown")
            status_low = status.strip().lower()
            lane = JIRA_STATUS_TO_LANE.get(
                status_low,
                Lane.DONE
                if status_low in {"released", "closed", "done", "resolved"}
                else Lane.NOT_STARTED,
            )
            sub_items = detail.get("sub_items") or []
            linked_items = [
                other.model_dump(mode="json")
                for other in snapshot.items
                if other.jira_key == resolved_key and other.id != resolved_id
            ]
            synthesized = WorkItem(
                id=resolved_id,
                source=Source.JIRA,
                lane=lane,
                title=str(detail.get("summary") or resolved_key),
                url=str(detail.get("url") or f"{cfg.jira.site}/browse/{resolved_key}"),
                native_status=status,
                next_action=JIRA_STATUS_TO_NEXT_ACTION.get(status_low),
                subtitle=resolved_key,
                description=normalize_description(detail.get("description")),
                key=resolved_key,
                jira_key=resolved_key,
                linked_ids=[li["id"] for li in linked_items],
                urgent=resolved_id in store.list_urgent_ids(),
                icebox=resolved_id in store.list_icebox_ids(),
                updated_at=_parse_jira_dt(detail.get("updated_at")),
                metadata={
                    "issue_type": detail.get("issue_type") or "Task",
                    "story_points": detail.get("story_points"),
                    "in_active_sprint": False,
                    "sub_item_count": len(sub_items),
                },
            )
            return {
                "item": synthesized.model_dump(mode="json"),
                "linked_items": linked_items,
                "detail": detail,
            }

        linked_items = [
            by_id[lid].model_dump(mode="json") for lid in item.linked_ids if lid in by_id
        ]

        if item.source == Source.MANUAL_TODOS:
            todo = store.get_todo(item.id)
            return {
                "item": item.model_dump(mode="json"),
                "linked_items": linked_items,
                "detail": {
                    "kind": "todo",
                    "id": item.id,
                    "title": item.title,
                    "notes": todo.notes if todo else "",
                    "url": item.url,
                    "lane": item.lane.value,
                    "created_at": todo.created_at.isoformat() if todo else None,
                    "updated_at": todo.updated_at.isoformat() if todo else None,
                },
            }

        try:
            detail = await detail_cache.get_or_fetch(item, _fetch_live_detail, fresh=fresh)
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

        return {
            "item": item.model_dump(mode="json"),
            "linked_items": linked_items,
            "detail": detail,
        }

    @app.patch("/api/items/{item_id:path}/urgent")
    async def set_item_urgent(item_id: str, payload: UrgentUpdate) -> dict[str, Any]:
        urgent = store.set_urgent(item_id, payload.urgent)
        icebox = item_id in store.list_icebox_ids()
        engine.notify_subscribers()
        return {"id": item_id, "urgent": urgent, "icebox": icebox}

    @app.patch("/api/items/{item_id:path}/icebox")
    async def set_item_icebox(item_id: str, payload: IceboxUpdate) -> dict[str, Any]:
        icebox = store.set_icebox(item_id, payload.icebox)
        urgent = item_id in store.list_urgent_ids()
        engine.notify_subscribers()
        return {"id": item_id, "urgent": urgent, "icebox": icebox}

    @app.get("/api/events")
    async def sse_events() -> StreamingResponse:
        async def event_stream() -> AsyncIterator[str]:
            async for payload in engine.subscribe():
                if payload:
                    yield f"event: snapshot\ndata: {payload}\n\n"
                else:
                    yield ": keepalive\n\n"

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    @app.get("/api/todos", response_model=list[ManualTodo])
    async def list_todos(archived: bool = False) -> list[ManualTodo]:
        return store.list_todos(archived=archived)

    @app.post("/api/todos", response_model=ManualTodo, status_code=201)
    async def create_todo(payload: ManualTodoCreate) -> ManualTodo:
        todo = store.create_todo(payload)
        engine.notify_subscribers()
        return todo

    @app.patch("/api/todos/{todo_id}", response_model=ManualTodo)
    async def update_todo(todo_id: str, patch: ManualTodoUpdate) -> ManualTodo:
        updated = store.update_todo(todo_id, patch)
        if updated is None:
            raise HTTPException(status_code=404, detail="Todo not found")
        engine.notify_subscribers()
        return updated

    @app.delete("/api/todos/{todo_id}", status_code=204)
    async def delete_todo(todo_id: str) -> None:
        deleted = store.delete_todo(todo_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="Todo not found")
        engine.notify_subscribers()

    # Serve built React frontend if present
    if FRONTEND_DIST.is_dir():
        dist_root = FRONTEND_DIST.resolve()
        assets_dir = FRONTEND_DIST / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}")
        async def serve_spa(full_path: str) -> FileResponse:
            candidate = (FRONTEND_DIST / full_path).resolve()
            if full_path and candidate.is_relative_to(dist_root) and candidate.is_file():
                if candidate.suffix == ".webmanifest":
                    return FileResponse(str(candidate), media_type="application/manifest+json")
                if candidate.name == "sw.js":
                    return FileResponse(
                        str(candidate),
                        media_type="application/javascript",
                        headers={"Cache-Control": "no-cache"},
                    )
                return FileResponse(str(candidate))
            return FileResponse(str(FRONTEND_DIST / "index.html"))

    return app


app = create_app()
