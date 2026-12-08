"""FastAPI application for WODASH."""

from __future__ import annotations

import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from backend.config import ROOT_DIR, AppConfig, load_config
from backend.github_client import fetch_pr_detail
from backend.jira_client import fetch_jira_detail
from backend.models import (
    DashboardSnapshot,
    ManualTodo,
    ManualTodoCreate,
    ManualTodoUpdate,
    Source,
    WorkItem,
)
from backend.rules import is_focus_item
from backend.store import Store
from backend.sync import SyncEngine

FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"
DETAIL_CACHE_TTL_SECONDS = 60.0


def create_app(
    config: AppConfig | None = None,
    *,
    enable_polling: bool = True,
) -> FastAPI:
    cfg = config or load_config()
    store = Store(cfg.db_path)
    engine = SyncEngine(cfg, store)
    detail_cache: dict[str, tuple[float, dict[str, Any]]] = {}

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        if enable_polling:
            engine.start_background_polling()
        try:
            yield
        finally:
            await engine.stop_background_polling()

    app = FastAPI(title="WODASH", version="0.1.0", lifespan=lifespan)
    app.state.config = cfg
    app.state.store = store
    app.state.engine = engine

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
            raise HTTPException(status_code=404, detail="Work item not found")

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

        now = time.monotonic()
        if not fresh and item_id in detail_cache:
            cached_at, cached_detail = detail_cache[item_id]
            if now - cached_at < DETAIL_CACHE_TTL_SECONDS:
                return {
                    "item": item.model_dump(mode="json"),
                    "linked_items": linked_items,
                    "detail": cached_detail,
                }

        try:
            async with httpx.AsyncClient() as client:
                if item.source == Source.JIRA and item.key:
                    detail = await fetch_jira_detail(item.key, cfg.jira, client)
                elif item.source in {Source.MY_PRS, Source.PRS_TO_REVIEW}:
                    repo = str(item.metadata.get("repo") or "")
                    number = int(item.metadata.get("number") or 0)
                    detail = await fetch_pr_detail(
                        repo,
                        number,
                        client,
                        github_user=cfg.github.user,
                        jira_site=cfg.jira.site,
                    )
                else:
                    raise HTTPException(status_code=400, detail="Unsupported item source")
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

        detail_cache[item_id] = (now, detail)
        return {
            "item": item.model_dump(mode="json"),
            "linked_items": linked_items,
            "detail": detail,
        }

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
        assets_dir = FRONTEND_DIST / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}")
        async def serve_spa(full_path: str) -> FileResponse:
            candidate = FRONTEND_DIST / full_path
            if full_path and candidate.is_file():
                return FileResponse(str(candidate))
            return FileResponse(str(FRONTEND_DIST / "index.html"))

    return app


app = create_app()
