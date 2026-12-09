"""Configuration and credential loading for WODASH."""

from __future__ import annotations

import functools
import json
import os
import subprocess
from pathlib import Path

from pydantic import BaseModel, Field

ROOT_DIR = Path(__file__).resolve().parent.parent


class GitHubConfig(BaseModel):
    user: str = ""
    repos: list[str] = Field(
        default_factory=lambda: [
            "RF-SMART-ADRIA/ADRIA-App",
            "RF-SMART-ADRIA/ADRIA-Data",
            "RF-SMART-ADRIA/RFS-MCP-Gateway",
            "RF-SMART-ADRIA/Sharepoint-Ingestion",
            "rfs-internal/ai-help-docs-sync",
        ]
    )
    exclude_logins: list[str] = Field(default_factory=lambda: ["github-actions", "cursor"])


class JiraConfig(BaseModel):
    cloud_id: str = "a463d72a-0f2a-40c5-bfc0-7b70b5cd6abf"
    site: str = "https://rfsmart-products.atlassian.net"
    project: str = "ADR"
    story_points_field: str = "customfield_10024"
    sprint_field: str = "customfield_10020"


class AppConfig(BaseModel):
    port: int = 8420
    poll_interval_seconds: int = 180
    db_path: str = "/tmp/wodash-cache.db"
    state_path: str = str(ROOT_DIR / "data" / "state.yaml")
    github: GitHubConfig = Field(default_factory=GitHubConfig)
    jira: JiraConfig = Field(default_factory=JiraConfig)


def load_config(config_path: Path | None = None) -> AppConfig:
    path = config_path or (ROOT_DIR / "config.json")
    if path.is_file():
        data = json.loads(path.read_text(encoding="utf-8"))
        cfg = AppConfig.model_validate(data)
    else:
        cfg = AppConfig()
    if env_user := get_env_value("GITHUB_USER"):
        cfg.github.user = env_user
    if env_db := get_env_value("WODASH_CACHE_DB_PATH") or get_env_value("WODASH_DB_PATH"):
        cfg.db_path = env_db
    if env_state := get_env_value("WODASH_STATE_PATH"):
        cfg.state_path = env_state
    return cfg


def _parse_dotenv(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        values[key.strip()] = val.strip().strip("\"'")
    return values


def get_env_value(name: str) -> str | None:
    """Resolve an env var from process env, WODASH .env, or sibling .ADRIA-App-env."""
    if value := os.environ.get(name):
        return value.strip()

    candidates: list[Path] = []
    if explicit := os.environ.get("WODASH_ENV_FILE"):
        candidates.append(Path(explicit))
    candidates.extend([
        ROOT_DIR / ".env",
        ROOT_DIR.parent / ".ADRIA-App-env",
    ])
    for candidate in candidates:
        parsed = _parse_dotenv(candidate)
        if val := parsed.get(name):
            return val.strip()
    return None


def get_jira_credentials() -> tuple[str, str]:
    email = get_env_value("JIRA_PERSONAL_EMAIL")
    token = get_env_value("PERSONAL_JIRA_TOKEN")
    if not email or not token:
        missing = [
            k
            for k, v in (
                ("JIRA_PERSONAL_EMAIL", email),
                ("PERSONAL_JIRA_TOKEN", token),
            )
            if not v
        ]
        raise RuntimeError(
            f"Missing Jira credential(s): {', '.join(missing)}. "
            "Set them in environment or WODASH/.env."
        )
    return email, token


@functools.cache
def get_github_token() -> str:
    if token := get_env_value("GITHUB_TOKEN") or get_env_value("GH_TOKEN"):
        return token
    try:
        result = subprocess.run(
            ["gh", "auth", "token"],
            capture_output=True,
            text=True,
            check=True,
            timeout=5,
        )
        token = result.stdout.strip()
        if token:
            return token
    except (FileNotFoundError, subprocess.SubprocessError) as exc:
        raise RuntimeError(
            f"Could not obtain GitHub token from GITHUB_TOKEN or `gh auth token`: {exc}"
        ) from exc
    raise RuntimeError("Empty token returned by `gh auth token`.")
