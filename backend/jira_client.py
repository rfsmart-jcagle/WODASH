"""Async Jira REST API client for WODASH."""

from __future__ import annotations

import base64
from datetime import datetime
from typing import Any

import httpx

from backend.config import JiraConfig, get_jira_credentials
from backend.rules import RawJiraIssue


def _parse_jira_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    normalized = value.replace("Z", "+00:00")
    if len(normalized) >= 5 and normalized[-5] in {"+", "-"} and normalized[-3] != ":":
        normalized = normalized[:-2] + ":" + normalized[-2:]
    try:
        return datetime.fromisoformat(normalized)
    except ValueError:
        return None


def _auth_headers() -> dict[str, str]:
    email, token = get_jira_credentials()
    encoded = base64.b64encode(f"{email}:{token}".encode()).decode()
    return {
        "Authorization": f"Basic {encoded}",
        "Accept": "application/json",
    }


def build_active_jql(project: str) -> str:
    return (
        f"project = {project} AND assignee = currentUser() "
        f'AND (sprint in openSprints() OR status in ("Selected for Development", '
        f'"In Progress", "On Hold", "QA In Progress", "QA Complete")) '
        f'AND status not in ("Released", "Closed") '
        f"ORDER BY updated DESC"
    )


def parse_jira_response(
    data: dict[str, Any],
    cfg: JiraConfig,
    epic_child_keys: dict[str, set[str]] | None = None,
) -> list[RawJiraIssue]:
    issues: list[RawJiraIssue] = []
    for raw in data.get("issues") or []:
        key = raw.get("key")
        fields = raw.get("fields") or {}
        if not key:
            continue
        status_name = (fields.get("status") or {}).get("name") or "Unknown"
        issue_type = (fields.get("issuetype") or {}).get("name") or "Task"
        story_points = fields.get(cfg.story_points_field)
        sprints = fields.get(cfg.sprint_field) or []
        in_active_sprint = any(
            isinstance(s, dict) and s.get("state") == "active" for s in sprints
        )
        sub_keys = {
            sub.get("key")
            for sub in (fields.get("subtasks") or [])
            if isinstance(sub, dict) and sub.get("key")
        }
        if epic_child_keys and key in epic_child_keys:
            sub_keys |= epic_child_keys[key]
        issues.append(
            RawJiraIssue(
                key=key,
                summary=fields.get("summary") or key,
                status=status_name,
                url=f"{cfg.site}/browse/{key}",
                description=fields.get("description") if isinstance(fields.get("description"), str) else "",
                issue_type=issue_type,
                story_points=float(story_points) if story_points is not None else None,
                in_active_sprint=in_active_sprint,
                sub_item_count=len(sub_keys),
                updated_at=_parse_jira_dt(fields.get("updated")),
            )
        )
    return issues


async def _fetch_epic_child_keys(
    epic_keys: list[str],
    cfg: JiraConfig,
    client: httpx.AsyncClient,
) -> dict[str, set[str]]:
    """Fetch child issue keys for all Epics in a single batched JQL search (paginated)."""
    child_keys: dict[str, set[str]] = {k: set() for k in epic_keys}
    if not epic_keys:
        return child_keys

    url = f"https://api.atlassian.com/ex/jira/{cfg.cloud_id}/rest/api/2/search/jql"
    quoted = ", ".join(f'"{k}"' for k in epic_keys)
    jql = f"parent in ({quoted})"
    next_page_token: str | None = None

    while True:
        params: dict[str, Any] = {
            "jql": jql,
            "maxResults": 100,
            "fields": "parent",
        }
        if next_page_token:
            params["nextPageToken"] = next_page_token
        resp = await client.get(
            url,
            params=params,
            headers=_auth_headers(),
            timeout=20.0,
        )
        resp.raise_for_status()
        payload = resp.json()
        for raw_child in payload.get("issues") or []:
            child_key = raw_child.get("key")
            parent_key = ((raw_child.get("fields") or {}).get("parent") or {}).get("key")
            if child_key and parent_key in child_keys:
                child_keys[parent_key].add(child_key)

        next_page_token = payload.get("nextPageToken")
        if not next_page_token or payload.get("isLast", True):
            break

    return child_keys


async def fetch_jira_issues(
    cfg: JiraConfig,
    client: httpx.AsyncClient,
) -> list[RawJiraIssue]:
    url = f"https://api.atlassian.com/ex/jira/{cfg.cloud_id}/rest/api/2/search/jql"
    fields = f"summary,description,status,issuetype,updated,subtasks,{cfg.story_points_field},{cfg.sprint_field}"
    response = await client.get(
        url,
        params={
            "jql": build_active_jql(cfg.project),
            "maxResults": 100,
            "fields": fields,
        },
        headers=_auth_headers(),
        timeout=20.0,
    )
    response.raise_for_status()
    data = response.json()

    epic_keys = [
        raw["key"]
        for raw in (data.get("issues") or [])
        if raw.get("key")
        and str(((raw.get("fields") or {}).get("issuetype") or {}).get("name") or "")
        .strip()
        .lower()
        == "epic"
    ]
    epic_child_keys = (
        await _fetch_epic_child_keys(epic_keys, cfg, client) if epic_keys else None
    )
    return parse_jira_response(data, cfg, epic_child_keys=epic_child_keys)


def _parse_sub_item(
    raw: dict[str, Any],
    cfg: JiraConfig,
    *,
    default_issue_type: str = "Sub-task",
) -> dict[str, Any] | None:
    sub_key = raw.get("key")
    if not sub_key:
        return None
    fields = raw.get("fields") or {}
    status_obj = fields.get("status") or {}
    status_cat = status_obj.get("statusCategory") or {}
    return {
        "key": sub_key,
        "summary": fields.get("summary") or sub_key,
        "status": status_obj.get("name") or "Unknown",
        "status_category": status_cat.get("key"),
        "issue_type": (fields.get("issuetype") or {}).get("name") or default_issue_type,
        "url": f"{cfg.site}/browse/{sub_key}",
    }


def _parse_blocking_links(
    issuelinks: list[dict[str, Any]],
    cfg: JiraConfig,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Extract deduplicated 'blocked_by' and 'blocks' issues from Jira issuelinks."""
    blocked_by: list[dict[str, Any]] = []
    blocks: list[dict[str, Any]] = []
    seen_blocked_by: set[str] = set()
    seen_blocks: set[str] = set()

    for link in issuelinks:
        if not isinstance(link, dict):
            continue
        link_type = link.get("type") or {}
        if not isinstance(link_type, dict):
            continue
        type_name = str(link_type.get("name") or "").strip().lower()
        inward_desc = str(link_type.get("inward") or "").strip().lower()
        outward_desc = str(link_type.get("outward") or "").strip().lower()

        inward_issue = link.get("inwardIssue")
        if isinstance(inward_issue, dict) and (
            "blocked by" in inward_desc or type_name == "blocks"
        ):
            parsed = _parse_sub_item(inward_issue, cfg, default_issue_type="Task")
            if parsed and parsed["key"] not in seen_blocked_by:
                seen_blocked_by.add(parsed["key"])
                blocked_by.append(parsed)

        outward_issue = link.get("outwardIssue")
        if isinstance(outward_issue, dict) and (
            "blocks" in outward_desc or type_name == "blocks"
        ):
            parsed = _parse_sub_item(outward_issue, cfg, default_issue_type="Task")
            if parsed and parsed["key"] not in seen_blocks:
                seen_blocks.add(parsed["key"])
                blocks.append(parsed)

    return blocked_by, blocks


async def fetch_jira_detail(
    key: str,
    cfg: JiraConfig,
    client: httpx.AsyncClient,
) -> dict[str, Any]:
    """Fetch full Jira issue details on demand for the Item Detail Dialog."""
    url = f"https://api.atlassian.com/ex/jira/{cfg.cloud_id}/rest/api/2/issue/{key}"
    fields = (
        f"summary,status,issuetype,priority,assignee,reporter,labels,description,"
        f"comment,parent,subtasks,issuelinks,created,updated,{cfg.story_points_field},{cfg.sprint_field}"
    )
    response = await client.get(
        url,
        params={"fields": fields},
        headers=_auth_headers(),
        timeout=20.0,
    )
    response.raise_for_status()
    raw = response.json()
    f = raw.get("fields") or {}
    resolved_key = raw.get("key") or key
    issue_type = (f.get("issuetype") or {}).get("name") or "Task"

    sprints = f.get(cfg.sprint_field) or []
    active_sprint = next(
        (s.get("name") for s in sprints if isinstance(s, dict) and s.get("state") == "active"),
        None,
    )
    if not active_sprint and sprints and isinstance(sprints[-1], dict):
        active_sprint = sprints[-1].get("name")

    parent = f.get("parent") or {}
    parent_fields = parent.get("fields") or {}

    raw_comments = (f.get("comment") or {}).get("comments") or []
    comments = [
        {
            "author": (c.get("author") or {}).get("displayName") or "Unknown",
            "body": c.get("body") or "",
            "created_at": c.get("created"),
        }
        for c in raw_comments[-8:]
    ]
    comments.reverse()

    sub_items: list[dict[str, Any]] = []
    seen_sub_keys: set[str] = set()
    for raw_sub in f.get("subtasks") or []:
        parsed = _parse_sub_item(raw_sub, cfg)
        if parsed and parsed["key"] not in seen_sub_keys:
            seen_sub_keys.add(parsed["key"])
            sub_items.append(parsed)

    # Jira Cloud does not include Epic child issues in fields.subtasks;
    # fetch them via JQL parent = "<EPIC_KEY>" and merge/deduplicate by key.
    if issue_type.strip().lower() == "epic":
        search_url = f"https://api.atlassian.com/ex/jira/{cfg.cloud_id}/rest/api/2/search/jql"
        children_resp = await client.get(
            search_url,
            params={
                "jql": f'parent = "{resolved_key}" ORDER BY created ASC',
                "maxResults": 100,
                "fields": "summary,status,issuetype",
            },
            headers=_auth_headers(),
            timeout=20.0,
        )
        children_resp.raise_for_status()
        for raw_child in children_resp.json().get("issues") or []:
            parsed = _parse_sub_item(raw_child, cfg)
            if parsed and parsed["key"] not in seen_sub_keys:
                seen_sub_keys.add(parsed["key"])
                sub_items.append(parsed)

    blocked_by, blocks = _parse_blocking_links(f.get("issuelinks") or [], cfg)

    return {
        "kind": "jira",
        "key": resolved_key,
        "summary": f.get("summary") or key,
        "status": (f.get("status") or {}).get("name") or "Unknown",
        "issue_type": issue_type,
        "priority": (f.get("priority") or {}).get("name"),
        "story_points": f.get(cfg.story_points_field),
        "assignee": (f.get("assignee") or {}).get("displayName"),
        "reporter": (f.get("reporter") or {}).get("displayName"),
        "labels": f.get("labels") or [],
        "sprint": active_sprint,
        "parent": (
            {
                "key": parent.get("key"),
                "summary": parent_fields.get("summary"),
                "url": f"{cfg.site}/browse/{parent.get('key')}" if parent.get("key") else None,
            }
            if parent.get("key")
            else None
        ),
        "sub_items": sub_items,
        "blocked_by": blocked_by,
        "blocks": blocks,
        "description": f.get("description") or "",
        "comments": comments,
        "created_at": f.get("created"),
        "updated_at": f.get("updated"),
        "url": f"{cfg.site}/browse/{key}",
    }
