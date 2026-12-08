# WODASH

Local work organization dashboard for the ADRIA team. It pulls your active `ADR` Jira tickets, your open GitHub PRs, teammate PRs to review, and manual todos into a single view.

## Prerequisites

- [Docker](https://docs.docker.com/get-docker/) (with `docker compose`)
- A GitHub token (run `gh auth token` if you already use GitHub CLI)
- An [Atlassian API token](https://id.atlassian.com/manage-profile/security/api-tokens)

## Quick Start

1. **Create your `.env` file**

   ```bash
   cp .env.example .env
   ```

   Open `.env` and fill in `GITHUB_USER`, `GITHUB_TOKEN`, `JIRA_PERSONAL_EMAIL`, and `PERSONAL_JIRA_TOKEN`.

2. **Start WODASH**

   ```bash
   docker compose up --build -d
   ```

3. Open **http://127.0.0.1:8420** in your browser.

To stop it:

```bash
docker compose down
```

## Data & Configuration

- **`.env`** (gitignored): All user-specific credentials and `GITHUB_USER`.
- **`data/state.yaml`** (gitignored): Persistent YAML file storing your manual todos and urgent flags, bind-mounted into the container so it survives rebuilds.
- **`config.json`** (tracked): Shared ADRIA team settings — watched repositories, Jira site/project/custom fields, port (`8420`), and poll interval (`180s`).
- **Cache**: External Jira/GitHub sync snapshots are cached in an ephemeral SQLite database inside the container (`/tmp/wodash-cache.db`).

## Running Tests

```bash
uv run pytest
```
