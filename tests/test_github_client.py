"""Tests for GitHub GraphQL PR parsing and diff line count calculations."""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

import httpx

from backend.github_client import (
    _compute_sized_diff,
    _derive_checks_state,
    build_batched_pr_query,
    fetch_pr_detail,
    parse_github_graphql_response,
)


def test_parse_github_graphql_response_tracks_total_and_sized_diff_separately() -> None:
    """Reproduces ADRIA-App #1379: total diff is +196/-5 while non-test diff is +63/-5."""
    payload = {
        "data": {
            "r0": {
                "nameWithOwner": "RF-SMART-ADRIA/ADRIA-App",
                "pullRequests": {
                    "nodes": [
                        {
                            "number": 1379,
                            "title": "Refuse Zoom file IDs the user could not have listed",
                            "url": "https://github.com/RF-SMART-ADRIA/ADRIA-App/pull/1379",
                            "isDraft": False,
                            "headRefName": "fix/zoom-file-id-access",
                            "updatedAt": "2026-12-08T23:16:15Z",
                            "mergeable": "MERGEABLE",
                            "additions": 196,
                            "deletions": 5,
                            "changedFiles": 4,
                            "author": {"login": "rfsmart-nlahaise"},
                            "assignees": {"nodes": [{"login": "rfsmart-jcagle"}]},
                            "files": {
                                "nodes": [
                                    {
                                        "path": "LLM/tools/ZoomTranscriptTool.py",
                                        "additions": 25,
                                        "deletions": 5,
                                    },
                                    {
                                        "path": "Transcripts/DatabaseTables/TranscriptsDB.py",
                                        "additions": 38,
                                        "deletions": 0,
                                    },
                                    {
                                        "path": "tests/test_transcript_file_access_postgres.py",
                                        "additions": 96,
                                        "deletions": 0,
                                    },
                                    {
                                        "path": "tests/test_zoom_transcript_tool.py",
                                        "additions": 37,
                                        "deletions": 0,
                                    },
                                ]
                            },
                            "reviewRequests": {"nodes": []},
                            "reviews": {"nodes": []},
                            "reviewThreads": {"nodes": []},
                            "commits": {"nodes": []},
                        }
                    ]
                },
            }
        }
    }

    prs = parse_github_graphql_response(payload)
    assert len(prs) == 1
    pr = prs[0]
    assert pr.additions == 196
    assert pr.deletions == 5
    assert pr.changed_files == 4
    assert pr.sized_additions == 63
    assert pr.sized_deletions == 5
    assert pr.body == ""


def test_batched_pr_query_requests_body_and_parser_extracts_it() -> None:
    query = build_batched_pr_query(["RF-SMART-ADRIA/ADRIA-App"])
    assert "\n        body\n" in query

    payload = {
        "data": {
            "r0": {
                "nameWithOwner": "RF-SMART-ADRIA/ADRIA-App",
                "pullRequests": {
                    "nodes": [
                        {
                            "number": 1400,
                            "title": "Add fuzzy search",
                            "body": "Implements Cmd+K command palette across PRs and tickets.",
                            "url": "https://github.com/RF-SMART-ADRIA/ADRIA-App/pull/1400",
                            "isDraft": False,
                            "headRefName": "feat/fuzzy-search",
                            "updatedAt": "2026-12-09T10:00:00Z",
                            "author": {"login": "rfsmart-jcagle"},
                        }
                    ]
                },
            }
        }
    }
    prs = parse_github_graphql_response(payload)
    assert len(prs) == 1
    assert prs[0].body == "Implements Cmd+K command palette across PRs and tickets."


def test_compute_sized_diff_does_not_drop_files_past_graphql_100_file_limit() -> None:
    """When files(first: 100) is truncated, subtracting excluded files preserves remaining lines."""
    # Total PR has +500/-100 across >100 files; first 100 files only contain +120/-20 of prod
    # code and +80/-10 of tests. Subtracting excluded files keeps the remaining +300/-70.
    file_nodes = [
        {"path": "src/app.py", "additions": 120, "deletions": 20},
        {"path": "tests/test_app.py", "additions": 80, "deletions": 10},
    ]
    sized_add, sized_del = _compute_sized_diff(500, 100, file_nodes)
    assert sized_add == 420
    assert sized_del == 90


def test_fetch_pr_detail_returns_both_total_and_sized_diff_counts() -> None:
    async def _run() -> None:
        graphql_response = {
            "data": {
                "repository": {
                    "pullRequest": {
                        "number": 1379,
                        "title": "Refuse Zoom file IDs the user could not have listed",
                        "body": "Body",
                        "url": "https://github.com/RF-SMART-ADRIA/ADRIA-App/pull/1379",
                        "isDraft": False,
                        "mergeable": "MERGEABLE",
                        "baseRefName": "main",
                        "headRefName": "fix/zoom-file-id-access",
                        "createdAt": "2026-12-08T19:41:11Z",
                        "updatedAt": "2026-12-08T23:16:15Z",
                        "additions": 196,
                        "deletions": 5,
                        "changedFiles": 4,
                        "files": {
                            "nodes": [
                                {
                                    "path": "LLM/tools/ZoomTranscriptTool.py",
                                    "additions": 25,
                                    "deletions": 5,
                                },
                                {
                                    "path": "Transcripts/DatabaseTables/TranscriptsDB.py",
                                    "additions": 38,
                                    "deletions": 0,
                                },
                                {
                                    "path": "tests/test_transcript_file_access_postgres.py",
                                    "additions": 96,
                                    "deletions": 0,
                                },
                                {
                                    "path": "tests/test_zoom_transcript_tool.py",
                                    "additions": 37,
                                    "deletions": 0,
                                },
                            ]
                        },
                        "author": {"login": "rfsmart-nlahaise"},
                        "assignees": {"nodes": []},
                        "reviewRequests": {"nodes": []},
                        "reviews": {"nodes": []},
                        "reviewThreads": {"nodes": []},
                        "comments": {"nodes": []},
                        "commits": {"nodes": []},
                    }
                }
            }
        }

        mock_resp = MagicMock()
        mock_resp.raise_for_status.return_value = None
        mock_resp.json.return_value = graphql_response

        mock_client = AsyncMock(spec=httpx.AsyncClient)
        mock_client.post.return_value = mock_resp

        with patch("backend.github_client.get_github_token", return_value="fake-token"):
            detail = await fetch_pr_detail(
                "RF-SMART-ADRIA/ADRIA-App",
                1379,
                mock_client,
                github_user="rfsmart-jcagle",
            )

        assert detail["additions"] == 196
        assert detail["deletions"] == 5
        assert detail["changed_files"] == 4
        assert detail["sized_additions"] == 63
        assert detail["sized_deletions"] == 5
        assert detail["size_badge"] == "M"

    asyncio.run(_run())


def test_batched_pr_query_and_parser_handle_cross_org_repos() -> None:
    query = build_batched_pr_query([
        "RF-SMART-ADRIA/ADRIA-App",
        "rfs-internal/ai-help-docs-sync",
    ])
    assert 'r0: repository(owner: "RF-SMART-ADRIA", name: "ADRIA-App")' in query
    assert 'r1: repository(owner: "rfs-internal", name: "ai-help-docs-sync")' in query

    payload = {
        "data": {
            "r0": {
                "nameWithOwner": "RF-SMART-ADRIA/ADRIA-App",
                "pullRequests": {"nodes": []},
            },
            "r1": {
                "nameWithOwner": "rfs-internal/ai-help-docs-sync",
                "pullRequests": {
                    "nodes": [
                        {
                            "number": 7,
                            "title": "Sync help docs",
                            "body": "",
                            "url": "https://github.com/rfs-internal/ai-help-docs-sync/pull/7",
                            "isDraft": False,
                            "headRefName": "feat/sync-help-docs",
                            "updatedAt": "2026-12-09T12:00:00Z",
                            "author": {"login": "rfsmart-jcagle"},
                        }
                    ]
                },
            },
        }
    }
    prs = parse_github_graphql_response(payload)
    assert len(prs) == 1
    assert prs[0].repo == "rfs-internal/ai-help-docs-sync"
    assert prs[0].number == 7


def test_fetch_pr_detail_ignores_cancelled_check_run_rollup_failure() -> None:
    """Reproduces ADRIA-App #1423: GitHub GraphQL returns rollup state FAILURE for CANCELLED check."""

    async def _run() -> None:
        graphql_response = {
            "data": {
                "repository": {
                    "pullRequest": {
                        "number": 1423,
                        "title": "Fix rules workflow",
                        "body": "",
                        "url": "https://github.com/RF-SMART-ADRIA/ADRIA-App/pull/1423",
                        "isDraft": False,
                        "mergeable": "MERGEABLE",
                        "baseRefName": "main",
                        "headRefName": "fix/rules",
                        "createdAt": "2026-12-22T20:00:00Z",
                        "updatedAt": "2026-12-22T22:38:30Z",
                        "additions": 10,
                        "deletions": 2,
                        "changedFiles": 1,
                        "files": {"nodes": []},
                        "author": {"login": "rfsmart-jcagle"},
                        "assignees": {"nodes": []},
                        "reviewRequests": {"nodes": []},
                        "reviews": {"nodes": []},
                        "reviewThreads": {"nodes": []},
                        "comments": {"nodes": []},
                        "commits": {
                            "nodes": [
                                {
                                    "commit": {
                                        "oid": "18e4c18000000000000000000000000000000000",
                                        "abbreviatedOid": "18e4c18",
                                        "messageHeadline": "Latest commit",
                                        "committedDate": "2026-12-22T22:35:27Z",
                                        "pushedDate": "2026-12-22T22:35:27Z",
                                        "commitUrl": "https://github.com/RF-SMART-ADRIA/ADRIA-App/commit/18e4c18",
                                        "author": {"name": "Jon", "user": {"login": "rfsmart-jcagle"}},
                                        "statusCheckRollup": {
                                            "state": "FAILURE",
                                            "contexts": {
                                                "pageInfo": {"hasNextPage": False},
                                                "nodes": [
                                                    {
                                                        "__typename": "CheckRun",
                                                        "name": "rules",
                                                        "status": "COMPLETED",
                                                        "conclusion": "CANCELLED",
                                                        "detailsUrl": "https://example.com/1",
                                                    },
                                                    {
                                                        "__typename": "CheckRun",
                                                        "name": "rules",
                                                        "status": "COMPLETED",
                                                        "conclusion": "SKIPPED",
                                                        "detailsUrl": "https://example.com/2",
                                                    },
                                                    {
                                                        "__typename": "CheckRun",
                                                        "name": "pytest",
                                                        "status": "COMPLETED",
                                                        "conclusion": "SUCCESS",
                                                        "detailsUrl": "https://example.com/3",
                                                    },
                                                ],
                                            },
                                        },
                                    }
                                }
                            ]
                        },
                    }
                }
            }
        }

        mock_resp = MagicMock()
        mock_resp.raise_for_status.return_value = None
        mock_resp.json.return_value = graphql_response

        mock_client = AsyncMock(spec=httpx.AsyncClient)
        mock_client.post.return_value = mock_resp

        with patch("backend.github_client.get_github_token", return_value="fake-token"):
            detail = await fetch_pr_detail(
                "RF-SMART-ADRIA/ADRIA-App",
                1423,
                mock_client,
                github_user="rfsmart-jcagle",
            )

        assert detail["checks_state"] == "SUCCESS"
        assert len(detail["checks"]) == 3

    asyncio.run(_run())


def test_derive_checks_state_handles_failure_pending_truncation_and_empty() -> None:
    # Genuine failing conclusions always produce FAILURE
    for conclusion in ("FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"):
        assert (
            _derive_checks_state(
                [
                    {"name": "ok", "status": "COMPLETED", "conclusion": "SUCCESS"},
                    {"name": "bad", "status": "COMPLETED", "conclusion": conclusion},
                ],
                "FAILURE",
            )
            == "FAILURE"
        )

    # Pending check with no failures produces PENDING even if a cancelled run flipped rollup state
    assert (
        _derive_checks_state(
            [
                {"name": "rules", "status": "COMPLETED", "conclusion": "CANCELLED"},
                {"name": "pytest", "status": "IN_PROGRESS", "conclusion": None},
            ],
            "FAILURE",
        )
        == "PENDING"
    )

    # Failing + pending produces FAILURE
    assert (
        _derive_checks_state(
            [
                {"name": "lint", "status": "COMPLETED", "conclusion": "FAILURE"},
                {"name": "pytest", "status": "IN_PROGRESS", "conclusion": None},
            ],
            "FAILURE",
        )
        == "FAILURE"
    )

    # Truncated contexts fall back to rollup_state when no failure was seen in the first page
    assert (
        _derive_checks_state(
            [{"name": "pytest", "status": "COMPLETED", "conclusion": "SUCCESS"}],
            "FAILURE",
            has_next_page=True,
        )
        == "FAILURE"
    )

    # Empty checks fall back to rollup_state
    assert _derive_checks_state([], "FAILURE") == "FAILURE"
    assert _derive_checks_state([], None) is None


