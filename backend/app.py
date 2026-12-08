"""FastAPI application for WODASH."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from backend.config import ROOT_DIR, AppConfig, load_config
from backend.models import (
    DashboardSnapshot,
    ManualTodo,
    ManualTodoCreate,
    ManualTodoUpdate,
    WorkItem,
)
from backend.rules import is_focus_item
from backend.store import Store
from backend.sync import SyncEngine

FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"


def create_app(
    config: AppConfig | None = None,
    *,
    enable_polling: bool = True,
) -> FastAPI:
    cfg = config or load_config()
    store = Store(cfg.db_path)
    engine = SyncEngine(cfg, store)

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
        return await engine.sync_now()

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
