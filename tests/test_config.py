"""Tests for user-specific config loading and validation."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.config import AppConfig, GitHubConfig, load_config


def test_load_config_reads_github_user_from_env_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env_file = tmp_path / ".env"
    env_file.write_text("GITHUB_USER=rfsmart-teammate\n", encoding="utf-8")
    config_file = tmp_path / "config.json"
    config_file.write_text('{"port": 8420}\n', encoding="utf-8")

    monkeypatch.delenv("GITHUB_USER", raising=False)
    monkeypatch.setenv("WODASH_ENV_FILE", str(env_file))

    cfg = load_config(config_file)
    assert cfg.github.user == "rfsmart-teammate"


def test_load_config_reads_paths_from_env(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    config_file = tmp_path / "config.json"
    config_file.write_text('{"port": 8420}\n', encoding="utf-8")
    monkeypatch.setenv("WODASH_CACHE_DB_PATH", "/tmp/custom-cache.db")
    monkeypatch.setenv("WODASH_STATE_PATH", "/data/custom-state.yaml")

    cfg = load_config(config_file)
    assert cfg.db_path == "/tmp/custom-cache.db"
    assert cfg.state_path == "/data/custom-state.yaml"


def test_github_sync_reports_clear_error_when_github_user_missing(tmp_path: Path) -> None:
    cfg = AppConfig(
        db_path=str(tmp_path / "missing_user.db"),
        github=GitHubConfig(user=""),
    )
    app = create_app(cfg, enable_polling=False)

    with (
        patch("backend.sync.fetch_jira_issues", new=AsyncMock(return_value=[])),
        TestClient(app) as client,
    ):
        resp = client.post("/api/refresh")
        assert resp.status_code == 200
        gh_status = resp.json()["sync_status"]["github"]
        assert gh_status["ok"] is False
        assert "GITHUB_USER" in gh_status["error"]


def test_default_and_repo_config_include_ai_help_docs_sync() -> None:
    assert "rfs-internal/ai-help-docs-sync" in GitHubConfig().repos
    cfg = load_config()
    assert "rfs-internal/ai-help-docs-sync" in cfg.github.repos

