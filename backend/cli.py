"""CLI entry point for running WODASH with `uv run wodash`."""

from __future__ import annotations

import argparse

import uvicorn

from backend.config import ROOT_DIR, load_config


def main() -> None:
    cfg = load_config()
    parser = argparse.ArgumentParser(description="Run the WODASH local dashboard server.")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=cfg.port, help=f"Port (default: {cfg.port})")
    parser.add_argument("--reload", action="store_true", help="Enable auto-reload for backend dev")
    args = parser.parse_args()

    if not (ROOT_DIR / "frontend" / "dist").is_dir():
        print(
            "Warning: frontend/dist not found. "
            "Run `cd frontend && npm install && npm run build` to build the UI."
        )

    uvicorn.run(
        "backend.app:app",
        host=args.host,
        port=args.port,
        reload=args.reload,
        timeout_graceful_shutdown=0,
    )


if __name__ == "__main__":
    main()
