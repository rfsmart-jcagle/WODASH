"""API integration tests for WODASH FastAPI app."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.config import AppConfig, GitHubConfig
from backend.rules import RawJiraIssue, RawPullRequest, RawReview


def _make_client(tmp_path: Path) -> TestClient:
    cfg = AppConfig(
        db_path=str(tmp_path / "cache.db"),
        state_path=str(tmp_path / "state.yaml"),
        github=GitHubConfig(user="rfsmart-jcagle"),
    )
    app = create_app(cfg, enable_polling=False)
    return TestClient(app)


def test_todos_lifecycle_and_snapshot(tmp_path: Path) -> None:
    with _make_client(tmp_path) as client:
        resp = client.post(
            "/api/todos",
            json={"title": "Explore eval harness", "notes": "Try on 50 queries", "lane": "in_progress"},
        )
        assert resp.status_code == 201
        todo = resp.json()

        snap = client.get("/api/snapshot").json()
        assert len(snap["items"]) == 1
        assert snap["items"][0]["id"] == todo["id"]
        assert snap["items"][0]["source"] == "manual_todos"
        assert snap["items"][0]["lane"] == "in_progress"
        assert snap["items"][0]["description"] == "Try on 50 queries"

        # Appears in focus view
        focus = client.get("/api/focus").json()
        assert len(focus) == 1

        # Moving lanes updates lane and native_status in snapshot
        move_resp = client.patch(f"/api/todos/{todo['id']}", json={"lane": "waiting"})
        assert move_resp.status_code == 200
        assert move_resp.json()["lane"] == "waiting"
        snap_moved = client.get("/api/snapshot").json()
        assert snap_moved["items"][0]["lane"] == "waiting"
        assert snap_moved["items"][0]["native_status"] == "Waiting / Blocked"

        # Archive moves it off active items and into archived_todos
        patch_resp = client.patch(f"/api/todos/{todo['id']}", json={"archived": True})
        assert patch_resp.status_code == 200
        snap2 = client.get("/api/snapshot").json()
        assert snap2["items"] == []
        assert len(snap2["archived_todos"]) == 1


def test_parallel_refresh_combines_and_links_jira_and_github(tmp_path: Path) -> None:
    now = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
    fake_jira = [
        RawJiraIssue(
            key="ADR-900",
            summary="Ship WODASH",
            description="End-to-end dashboard for Jira and GitHub.",
            status="QA In Progress",
            url="https://rfsmart-products.atlassian.net/browse/ADR-900",
            updated_at=now,
        )
    ]
    fake_prs = [
        RawPullRequest(
            repo="RF-SMART-ADRIA/ADRIA-App",
            number=101,
            title="ADR-900: Ship WODASH",
            body="Adds parallel sync and fast detail cache.",
            url="https://github.com/RF-SMART-ADRIA/ADRIA-App/pull/101",
            author="rfsmart-jcagle",
            head_ref_name="ADR-900/ship-wodash",
            is_draft=False,
            updated_at=now,
            reviews=[RawReview(author="rfsmart-jswingle", state="APPROVED", submitted_at=now)],
        )
    ]

    with (
        patch("backend.sync.fetch_jira_issues", new=AsyncMock(return_value=fake_jira)),
        patch("backend.sync.fetch_open_pull_requests", new=AsyncMock(return_value=fake_prs)),
        _make_client(tmp_path) as client,
    ):
        resp = client.post("/api/refresh")
        assert resp.status_code == 200
        snap = resp.json()
        assert snap["sync_status"]["jira"]["ok"] is True
        assert snap["sync_status"]["github"]["ok"] is True

        by_id = {item["id"]: item for item in snap["items"]}
        assert "jira:ADR-900" in by_id
        assert "my_pr:RF-SMART-ADRIA/ADRIA-App#101" in by_id
        assert by_id["jira:ADR-900"]["linked_ids"] == ["my_pr:RF-SMART-ADRIA/ADRIA-App#101"]
        assert by_id["jira:ADR-900"]["description"] == "End-to-end dashboard for Jira and GitHub."
        assert by_id["my_pr:RF-SMART-ADRIA/ADRIA-App#101"]["lane"] == "in_progress"
        assert by_id["my_pr:RF-SMART-ADRIA/ADRIA-App#101"]["native_status"] == "Approved"
        assert by_id["my_pr:RF-SMART-ADRIA/ADRIA-App#101"]["next_action"] == "Merge PR"
        assert (
            by_id["my_pr:RF-SMART-ADRIA/ADRIA-App#101"]["description"]
            == "Adds parallel sync and fast detail cache."
        )

        # Focus view should include the approved PR, not the waiting Jira ticket
        focus = client.get("/api/focus").json()
        assert [item["id"] for item in focus] == ["my_pr:RF-SMART-ADRIA/ADRIA-App#101"]

        # Item detail endpoint returns linked_items and source detail
        fake_pr_detail = {
            "kind": "pr",
            "repo": "RF-SMART-ADRIA/ADRIA-App",
            "number": 101,
            "title": "ADR-900: Ship WODASH",
            "body": "PR description",
            "checks": [],
            "unresolved_threads": [],
            "reviews": [],
            "comments": [],
        }
        with patch("backend.app.fetch_pr_detail", new=AsyncMock(return_value=fake_pr_detail)):
            detail_resp = client.get("/api/items/my_pr:RF-SMART-ADRIA/ADRIA-App%23101/detail")
            assert detail_resp.status_code == 200
            payload = detail_resp.json()
            assert payload["detail"]["body"] == "PR description"
            assert [li["id"] for li in payload["linked_items"]] == ["jira:ADR-900"]


def test_background_prefetch_caches_in_progress_detail(tmp_path: Path) -> None:
    now = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
    fake_jira = [
        RawJiraIssue(
            key="ADR-901",
            summary="Active task",
            status="In Progress",
            url="https://rfsmart-products.atlassian.net/browse/ADR-901",
            updated_at=now,
        )
    ]
    fake_jira_detail = {
        "kind": "jira",
        "key": "ADR-901",
        "summary": "Active task",
        "status": "In Progress",
        "issue_type": "Task",
        "description": "Prefetched body",
        "parent": None,
        "sub_items": [],
        "blocked_by": [],
        "blocks": [],
        "comments": [],
        "labels": [],
        "url": "https://rfsmart-products.atlassian.net/browse/ADR-901",
    }

    mock_fetch_jira_detail = AsyncMock(return_value=fake_jira_detail)
    cfg = AppConfig(
        db_path=str(tmp_path / "prefetch.db"),
        state_path=str(tmp_path / "state.yaml"),
    )
    app = create_app(cfg, enable_polling=False, enable_detail_prefetch=True)

    with (
        patch("backend.sync.fetch_jira_issues", new=AsyncMock(return_value=fake_jira)),
        patch("backend.sync.fetch_open_pull_requests", new=AsyncMock(return_value=[])),
        patch("backend.app.fetch_jira_detail", new=mock_fetch_jira_detail),
        TestClient(app) as client,
    ):
        resp = client.post("/api/refresh")
        assert resp.status_code == 200

        # Detail endpoint should serve the prefetched body without a second fetch
        detail_resp = client.get("/api/items/jira:ADR-901/detail")
        assert detail_resp.status_code == 200
        assert detail_resp.json()["detail"]["description"] == "Prefetched body"
        assert mock_fetch_jira_detail.await_count == 1


def test_urgent_flag_persists_across_snapshot_and_detail(tmp_path: Path) -> None:
    with _make_client(tmp_path) as client:
        todo = client.post(
            "/api/todos",
            json={"title": "Hotfix production issue", "lane": "in_progress"},
        ).json()
        item_id = todo["id"]

        snap_before = client.get("/api/snapshot").json()
        assert snap_before["items"][0]["urgent"] is False

        resp = client.patch(f"/api/items/{item_id}/urgent", json={"urgent": True})
        assert resp.status_code == 200
        assert resp.json() == {"id": item_id, "urgent": True, "icebox": False}

        snap_after = client.get("/api/snapshot").json()
        assert snap_after["items"][0]["urgent"] is True

        detail = client.get(f"/api/items/{item_id}/detail").json()
        assert detail["item"]["urgent"] is True

        resp_off = client.patch(f"/api/items/{item_id}/urgent", json={"urgent": False})
        assert resp_off.status_code == 200
        assert client.get("/api/snapshot").json()["items"][0]["urgent"] is False


def test_icebox_flag_persists_across_snapshot_and_detail(tmp_path: Path) -> None:
    with _make_client(tmp_path) as client:
        todo = client.post(
            "/api/todos",
            json={"title": "Someday refactor", "lane": "not_started"},
        ).json()
        item_id = todo["id"]

        snap_before = client.get("/api/snapshot").json()
        assert snap_before["items"][0]["icebox"] is False

        resp = client.patch(f"/api/items/{item_id}/icebox", json={"icebox": True})
        assert resp.status_code == 200
        assert resp.json() == {"id": item_id, "urgent": False, "icebox": True}

        snap_after = client.get("/api/snapshot").json()
        assert snap_after["items"][0]["icebox"] is True
        assert snap_after["items"][0]["urgent"] is False

        detail = client.get(f"/api/items/{item_id}/detail").json()
        assert detail["item"]["icebox"] is True

        resp_off = client.patch(f"/api/items/{item_id}/icebox", json={"icebox": False})
        assert resp_off.status_code == 200
        assert client.get("/api/snapshot").json()["items"][0]["icebox"] is False


def test_urgent_and_icebox_mutually_exclusive_and_focus_filters(tmp_path: Path) -> None:
    now = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
    fake_jira = [
        RawJiraIssue(
            key="ADR-950",
            summary="Big Epic",
            status="In Progress",
            issue_type="Epic",
            url="https://rfsmart-products.atlassian.net/browse/ADR-950",
            updated_at=now,
        ),
        RawJiraIssue(
            key="ADR-951",
            summary="Normal Task",
            status="In Progress",
            issue_type="Task",
            url="https://rfsmart-products.atlassian.net/browse/ADR-951",
            updated_at=now,
        ),
    ]

    with (
        patch("backend.sync.fetch_jira_issues", new=AsyncMock(return_value=fake_jira)),
        patch("backend.sync.fetch_open_pull_requests", new=AsyncMock(return_value=[])),
        _make_client(tmp_path) as client,
    ):
        assert client.post("/api/refresh").status_code == 200

        # Focus view excludes the Epic, includes the Task
        focus_ids = [item["id"] for item in client.get("/api/focus").json()]
        assert focus_ids == ["jira:ADR-951"]

        item_id = "jira:ADR-951"

        # Mark urgent -> urgent=True, icebox=False
        r1 = client.patch(f"/api/items/{item_id}/urgent", json={"urgent": True})
        assert r1.status_code == 200
        assert r1.json() == {"id": item_id, "urgent": True, "icebox": False}

        # Mark icebox -> clears urgent, excludes from focus view
        r2 = client.patch(f"/api/items/{item_id}/icebox", json={"icebox": True})
        assert r2.status_code == 200
        assert r2.json() == {"id": item_id, "urgent": False, "icebox": True}
        snap = {item["id"]: item for item in client.get("/api/snapshot").json()["items"]}
        assert snap[item_id]["urgent"] is False
        assert snap[item_id]["icebox"] is True
        assert client.get("/api/focus").json() == []

        # Unchecking urgent does not affect icebox
        r3 = client.patch(f"/api/items/{item_id}/urgent", json={"urgent": False})
        assert r3.status_code == 200
        assert r3.json() == {"id": item_id, "urgent": False, "icebox": True}

        # Marking urgent clears icebox and restores item to focus view
        r4 = client.patch(f"/api/items/{item_id}/urgent", json={"urgent": True})
        assert r4.status_code == 200
        assert r4.json() == {"id": item_id, "urgent": True, "icebox": False}
        assert [item["id"] for item in client.get("/api/focus").json()] == [item_id]

        # Unchecking icebox does not affect urgent
        r5 = client.patch(f"/api/items/{item_id}/icebox", json={"icebox": False})
        assert r5.status_code == 200
        assert r5.json() == {"id": item_id, "urgent": True, "icebox": False}


def test_pwa_static_assets_served_with_correct_media_types(tmp_path: Path) -> None:
    dist_dir = tmp_path / "dist"
    dist_dir.mkdir()
    (dist_dir / "index.html").write_text("<html><body>WODASH</body></html>", encoding="utf-8")
    (dist_dir / "manifest.webmanifest").write_text('{"name":"WODASH"}', encoding="utf-8")
    (dist_dir / "sw.js").write_text("self.addEventListener('install', () => {});", encoding="utf-8")
    (dist_dir / "icon-192.png").write_bytes(b"\x89PNG\r\n\x1a\n")

    cfg = AppConfig(
        db_path=str(tmp_path / "pwa.db"),
        state_path=str(tmp_path / "state.yaml"),
    )
    with patch("backend.app.FRONTEND_DIST", dist_dir):
        app = create_app(cfg, enable_polling=False)
        with TestClient(app) as client:
            manifest = client.get("/manifest.webmanifest")
            assert manifest.status_code == 200
            assert manifest.headers["content-type"].startswith("application/manifest+json")
            assert manifest.json() == {"name": "WODASH"}

            sw = client.get("/sw.js")
            assert sw.status_code == 200
            assert sw.headers["content-type"].startswith("application/javascript")
            assert sw.headers.get("cache-control") == "no-cache"

            icon = client.get("/icon-192.png")
            assert icon.status_code == 200
            assert icon.headers["content-type"].startswith("image/png")

            # Unknown paths still fall back to index.html for SPA routing
            spa = client.get("/some/client/route")
            assert spa.status_code == 200
            assert "WODASH" in spa.text


def test_jira_detail_fallback_for_sub_item_not_in_snapshot(tmp_path: Path) -> None:
    fake_sub_detail = {
        "kind": "jira",
        "key": "ADR-1088",
        "summary": "Deploy SCP change to ADRIA-Data",
        "status": "Closed",
        "issue_type": "Sub-task",
        "priority": "Medium",
        "story_points": None,
        "assignee": "Teammate",
        "reporter": "JC",
        "labels": [],
        "sprint": None,
        "parent": {
            "key": "ADR-960",
            "summary": "Add SCP support cases",
            "url": "https://rfsmart-products.atlassian.net/browse/ADR-960",
        },
        "sub_items": [],
        "description": "Subtask description",
        "comments": [],
        "created_at": "2026-12-01T10:00:00+0000",
        "updated_at": "2026-12-08T12:00:00+0000",
        "url": "https://rfsmart-products.atlassian.net/browse/ADR-1088",
    }

    mock_fetch = AsyncMock(return_value=fake_sub_detail)
    with (
        patch("backend.app.fetch_jira_detail", new=mock_fetch),
        _make_client(tmp_path) as client,
    ):
        resp = client.get("/api/items/jira:ADR-1088/detail")
        assert resp.status_code == 200
        payload = resp.json()
        assert payload["item"]["id"] == "jira:ADR-1088"
        assert payload["item"]["key"] == "ADR-1088"
        assert payload["item"]["title"] == "Deploy SCP change to ADRIA-Data"
        assert payload["item"]["native_status"] == "Closed"
        assert payload["item"]["lane"] == "done"
        assert payload["item"]["metadata"]["issue_type"] == "Sub-task"
        assert payload["item"]["metadata"]["sub_item_count"] == 0
        assert payload["detail"]["description"] == "Subtask description"
        assert mock_fetch.await_count == 1

        # Non-Jira unknown items and invalid Jira keys still 404
        assert client.get("/api/items/my_pr:unknown/detail").status_code == 404
        assert client.get("/api/items/jira:not-a-key/detail").status_code == 404
