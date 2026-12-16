"""Tests for Jira client detail fetching, subtasks, and Epic child issues."""

from __future__ import annotations

import asyncio
from typing import Any
from unittest.mock import patch

import httpx

from backend.config import JiraConfig
from backend.jira_client import fetch_jira_detail, fetch_jira_issues


def _cfg() -> JiraConfig:
    return JiraConfig(
        site="https://rfsmart-products.atlassian.net",
        cloud_id="cloud-123",
        project="ADR",
    )


def _mock_client(routes: list[tuple[str, dict[str, Any]]]) -> tuple[httpx.AsyncClient, list[httpx.Request]]:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        path = request.url.path
        for suffix, payload in routes:
            if path.endswith(suffix):
                return httpx.Response(200, json=payload)
        return httpx.Response(404, json={"error": f"unmatched {path}"})

    transport = httpx.MockTransport(handler)
    return httpx.AsyncClient(transport=transport), requests


def test_fetch_jira_detail_parses_subtasks_without_epic_search() -> None:
    issue_payload = {
        "key": "ADR-960",
        "fields": {
            "summary": "Add SCP support cases",
            "status": {"name": "In Progress"},
            "issuetype": {"name": "Task"},
            "description": "Main task",
            "labels": [],
            "comment": {"comments": []},
            "subtasks": [
                {
                    "key": "ADR-1088",
                    "fields": {
                        "summary": "Deploy SCP change to ADRIA-Data",
                        "status": {
                            "name": "Backlog",
                            "statusCategory": {"key": "new", "name": "To Do"},
                        },
                        "issuetype": {"name": "Sub-task"},
                    },
                },
                {
                    "key": "ADR-1089",
                    "fields": {
                        "summary": "Add SCP to SS 10371",
                        "status": {
                            "name": "Closed",
                            "statusCategory": {"key": "done", "name": "Done"},
                        },
                        "issuetype": {"name": "Sub-task"},
                    },
                },
            ],
        },
    }

    async def _run() -> None:
        client, requests = _mock_client([("/issue/ADR-960", issue_payload)])
        async with client:
            with patch("backend.jira_client.get_jira_credentials", return_value=("u@example.com", "tok")):
                detail = await fetch_jira_detail("ADR-960", _cfg(), client)

        assert len(requests) == 1
        assert "subtasks" in str(requests[0].url)
        assert detail["sub_items"] == [
            {
                "key": "ADR-1088",
                "summary": "Deploy SCP change to ADRIA-Data",
                "status": "Backlog",
                "status_category": "new",
                "issue_type": "Sub-task",
                "url": "https://rfsmart-products.atlassian.net/browse/ADR-1088",
            },
            {
                "key": "ADR-1089",
                "summary": "Add SCP to SS 10371",
                "status": "Closed",
                "status_category": "done",
                "issue_type": "Sub-task",
                "url": "https://rfsmart-products.atlassian.net/browse/ADR-1089",
            },
        ]

    asyncio.run(_run())


def test_fetch_jira_detail_epic_fetches_parent_children_and_deduplicates() -> None:
    epic_payload = {
        "key": "ADR-856",
        "fields": {
            "summary": "Retire Customer Intel",
            "status": {"name": "In Progress"},
            "issuetype": {"name": "Epic"},
            "description": "Epic description",
            "labels": [],
            "comment": {"comments": []},
            "subtasks": [
                {
                    "key": "ADR-845",
                    "fields": {
                        "summary": "Duplicate child already in subtasks",
                        "status": {
                            "name": "Closed",
                            "statusCategory": {"key": "done", "name": "Done"},
                        },
                        "issuetype": {"name": "Story"},
                    },
                },
            ],
        },
    }
    search_payload = {
        "issues": [
            {
                "key": "ADR-845",
                "fields": {
                    "summary": "Duplicate child from JQL",
                    "status": {
                        "name": "Closed",
                        "statusCategory": {"key": "done", "name": "Done"},
                    },
                    "issuetype": {"name": "Story"},
                },
            },
            {
                "key": "ADR-846",
                "fields": {
                    "summary": "Add private prompts",
                    "status": {
                        "name": "In Progress",
                        "statusCategory": {"key": "indeterminate", "name": "In Progress"},
                    },
                    "issuetype": {"name": "Story"},
                },
            },
        ]
    }

    async def _run() -> None:
        client, requests = _mock_client(
            [
                ("/issue/ADR-856", epic_payload),
                ("/search/jql", search_payload),
            ]
        )
        async with client:
            with patch("backend.jira_client.get_jira_credentials", return_value=("u@example.com", "tok")):
                detail = await fetch_jira_detail("ADR-856", _cfg(), client)

        assert len(requests) == 2
        assert requests[1].url.path.endswith("/search/jql")
        assert requests[1].url.params["jql"] == 'parent = "ADR-856" ORDER BY created ASC'
        assert [s["key"] for s in detail["sub_items"]] == ["ADR-845", "ADR-846"]
        assert detail["sub_items"][1] == {
            "key": "ADR-846",
            "summary": "Add private prompts",
            "status": "In Progress",
            "status_category": "indeterminate",
            "issue_type": "Story",
            "url": "https://rfsmart-products.atlassian.net/browse/ADR-846",
        }

    asyncio.run(_run())


def test_fetch_jira_issues_counts_subtasks_without_epic_batch_when_no_epics() -> None:
    search_payload = {
        "issues": [
            {
                "key": "ADR-960",
                "fields": {
                    "summary": "Task with subtasks",
                    "status": {"name": "In Progress"},
                    "issuetype": {"name": "Task"},
                    "subtasks": [{"key": "ADR-1088"}, {"key": "ADR-1089"}],
                },
            },
            {
                "key": "ADR-961",
                "fields": {
                    "summary": "Task without subtasks",
                    "status": {"name": "Backlog"},
                    "issuetype": {"name": "Story"},
                },
            },
        ]
    }

    async def _run() -> None:
        client, requests = _mock_client([("/search/jql", search_payload)])
        async with client:
            with patch("backend.jira_client.get_jira_credentials", return_value=("u@example.com", "tok")):
                issues = await fetch_jira_issues(_cfg(), client)

        assert len(requests) == 1
        assert "subtasks" in requests[0].url.params["fields"]
        by_key = {issue.key: issue for issue in issues}
        assert by_key["ADR-960"].sub_item_count == 2
        assert by_key["ADR-961"].sub_item_count == 0

    asyncio.run(_run())


def test_fetch_jira_issues_batches_epic_children_with_pagination_and_dedup() -> None:
    requests: list[httpx.Request] = []
    call_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        requests.append(request)
        call_count += 1
        if call_count == 1:
            return httpx.Response(
                200,
                json={
                    "issues": [
                        {
                            "key": "ADR-960",
                            "fields": {
                                "summary": "Regular task",
                                "status": {"name": "In Progress"},
                                "issuetype": {"name": "Task"},
                                "subtasks": [{"key": "ADR-1088"}],
                            },
                        },
                        {
                            "key": "ADR-856",
                            "fields": {
                                "summary": "Epic One",
                                "status": {"name": "In Progress"},
                                "issuetype": {"name": "Epic"},
                                "subtasks": [{"key": "ADR-845"}],
                            },
                        },
                        {
                            "key": "ADR-857",
                            "fields": {
                                "summary": "Epic Two",
                                "status": {"name": "Selected for Development"},
                                "issuetype": {"name": "Epic"},
                                "subtasks": [],
                            },
                        },
                    ]
                },
            )
        if call_count == 2:
            return httpx.Response(
                200,
                json={
                    "issues": [
                        {"key": "ADR-845", "fields": {"parent": {"key": "ADR-856"}}},
                        {"key": "ADR-846", "fields": {"parent": {"key": "ADR-856"}}},
                    ],
                    "nextPageToken": "page-2-token",
                    "isLast": False,
                },
            )
        return httpx.Response(
            200,
            json={
                "issues": [
                    {"key": "ADR-847", "fields": {"parent": {"key": "ADR-856"}}},
                    {"key": "ADR-860", "fields": {"parent": {"key": "ADR-857"}}},
                ],
                "isLast": True,
            },
        )

    async def _run() -> None:
        transport = httpx.MockTransport(handler)
        async with httpx.AsyncClient(transport=transport) as client:
            with patch("backend.jira_client.get_jira_credentials", return_value=("u@example.com", "tok")):
                issues = await fetch_jira_issues(_cfg(), client)

        assert len(requests) == 3
        assert requests[1].url.params["jql"] == 'parent in ("ADR-856", "ADR-857")'
        assert requests[1].url.params["fields"] == "parent"
        assert requests[2].url.params["nextPageToken"] == "page-2-token"

        by_key = {issue.key: issue for issue in issues}
        assert by_key["ADR-960"].sub_item_count == 1
        # ADR-845 overlapped with subtasks and must not be double-counted
        assert by_key["ADR-856"].sub_item_count == 3
        assert by_key["ADR-857"].sub_item_count == 1

    asyncio.run(_run())


def test_fetch_jira_detail_parses_blocking_issuelinks_and_ignores_unrelated() -> None:
    issue_payload = {
        "key": "ADR-500",
        "fields": {
            "summary": "Main feature ticket",
            "status": {"name": "In Progress"},
            "issuetype": {"name": "Story"},
            "description": "Feature details",
            "labels": [],
            "comment": {"comments": []},
            "subtasks": [],
            "issuelinks": [
                {
                    "type": {
                        "name": "Blocks",
                        "inward": "is blocked by",
                        "outward": "blocks",
                    },
                    "inwardIssue": {
                        "key": "ADR-401",
                        "fields": {
                            "summary": "Upstream schema migration",
                            "status": {
                                "name": "In Progress",
                                "statusCategory": {"key": "indeterminate"},
                            },
                            "issuetype": {"name": "Task"},
                        },
                    },
                },
                # Duplicate blocked_by key should be deduplicated preserving order
                {
                    "type": {
                        "name": "Blocks",
                        "inward": "is blocked by",
                        "outward": "blocks",
                    },
                    "inwardIssue": {
                        "key": "ADR-401",
                        "fields": {
                            "summary": "Duplicate upstream schema migration",
                            "status": {"name": "In Progress"},
                            "issuetype": {"name": "Task"},
                        },
                    },
                },
                {
                    "type": {
                        "name": "Blocker",
                        "inward": "blocked by",
                        "outward": "blocks",
                    },
                    "inwardIssue": {
                        "key": "ADR-402",
                        "fields": {
                            "summary": "Auth token fix",
                            "status": {
                                "name": "Closed",
                                "statusCategory": {"key": "done"},
                            },
                            "issuetype": {"name": "Bug"},
                        },
                    },
                },
                {
                    "type": {
                        "name": "Blocks",
                        "inward": "is blocked by",
                        "outward": "blocks",
                    },
                    "outwardIssue": {
                        "key": "ADR-601",
                        "fields": {
                            "summary": "Downstream UI rollout",
                            "status": {
                                "name": "Backlog",
                                "statusCategory": {"key": "new"},
                            },
                            "issuetype": {"name": "Story"},
                        },
                    },
                },
                # Duplicate blocks key should be deduplicated
                {
                    "type": {
                        "name": "Blocks",
                        "inward": "is blocked by",
                        "outward": "blocks",
                    },
                    "outwardIssue": {
                        "key": "ADR-601",
                        "fields": {
                            "summary": "Duplicate downstream rollout",
                            "status": {"name": "Backlog"},
                            "issuetype": {"name": "Story"},
                        },
                    },
                },
                # Unrelated link types must be ignored
                {
                    "type": {
                        "name": "Relates",
                        "inward": "relates to",
                        "outward": "relates to",
                    },
                    "inwardIssue": {
                        "key": "ADR-701",
                        "fields": {"summary": "Related ticket", "status": {"name": "Open"}},
                    },
                },
                {
                    "type": {
                        "name": "Cloners",
                        "inward": "is cloned by",
                        "outward": "clones",
                    },
                    "outwardIssue": {
                        "key": "ADR-702",
                        "fields": {"summary": "Cloned ticket", "status": {"name": "Open"}},
                    },
                },
                {
                    "type": {
                        "name": "Duplicate",
                        "inward": "is duplicated by",
                        "outward": "duplicates",
                    },
                    "outwardIssue": {
                        "key": "ADR-703",
                        "fields": {"summary": "Duplicate ticket", "status": {"name": "Closed"}},
                    },
                },
            ],
        },
    }

    async def _run() -> None:
        client, requests = _mock_client([("/issue/ADR-500", issue_payload)])
        async with client:
            with patch("backend.jira_client.get_jira_credentials", return_value=("u@example.com", "tok")):
                detail = await fetch_jira_detail("ADR-500", _cfg(), client)

        assert len(requests) == 1
        assert "issuelinks" in requests[0].url.params["fields"]
        assert detail["blocked_by"] == [
            {
                "key": "ADR-401",
                "summary": "Upstream schema migration",
                "status": "In Progress",
                "status_category": "indeterminate",
                "issue_type": "Task",
                "url": "https://rfsmart-products.atlassian.net/browse/ADR-401",
            },
            {
                "key": "ADR-402",
                "summary": "Auth token fix",
                "status": "Closed",
                "status_category": "done",
                "issue_type": "Bug",
                "url": "https://rfsmart-products.atlassian.net/browse/ADR-402",
            },
        ]
        assert detail["blocks"] == [
            {
                "key": "ADR-601",
                "summary": "Downstream UI rollout",
                "status": "Backlog",
                "status_category": "new",
                "issue_type": "Story",
                "url": "https://rfsmart-products.atlassian.net/browse/ADR-601",
            },
        ]

    asyncio.run(_run())


def test_fetch_jira_detail_parses_parent_when_present_and_none_when_absent() -> None:
    subtask_payload = {
        "key": "ADR-1088",
        "fields": {
            "summary": "Deploy SCP change to ADRIA-Data",
            "status": {"name": "Backlog"},
            "issuetype": {"name": "Sub-task"},
            "description": "",
            "labels": [],
            "comment": {"comments": []},
            "parent": {
                "key": "ADR-960",
                "fields": {
                    "summary": "Add SCP support cases",
                    "status": {
                        "name": "In Progress",
                        "statusCategory": {"key": "indeterminate", "name": "In Progress"},
                    },
                    "issuetype": {"name": "Task"},
                },
            },
            "subtasks": [],
        },
    }
    standalone_payload = {
        "key": "ADR-960",
        "fields": {
            "summary": "Add SCP support cases",
            "status": {"name": "In Progress"},
            "issuetype": {"name": "Task"},
            "description": "",
            "labels": [],
            "comment": {"comments": []},
            "subtasks": [],
        },
    }

    async def _run() -> None:
        client, requests = _mock_client(
            [
                ("/issue/ADR-1088", subtask_payload),
                ("/issue/ADR-960", standalone_payload),
            ]
        )
        async with client:
            with patch("backend.jira_client.get_jira_credentials", return_value=("u@example.com", "tok")):
                subtask_detail = await fetch_jira_detail("ADR-1088", _cfg(), client)
                standalone_detail = await fetch_jira_detail("ADR-960", _cfg(), client)

        assert "parent" in requests[0].url.params["fields"]
        assert subtask_detail["parent"] == {
            "key": "ADR-960",
            "summary": "Add SCP support cases",
            "status": "In Progress",
            "status_category": "indeterminate",
            "issue_type": "Task",
            "url": "https://rfsmart-products.atlassian.net/browse/ADR-960",
        }
        assert standalone_detail["parent"] is None

    asyncio.run(_run())
