# WODASH (Work Organization DASHboard)

Local work organization dashboard for the ADRIA team. It pulls your active `ADR` Jira tickets, your open GitHub PRs, teammate PRs to review, and local manual todos into a single view.

## Prerequisites

- [uv](https://docs.astral.sh/uv/) (Python 3.12+)
- Node.js / `npm` (to build the React frontend)
- [GitHub CLI](https://cli.github.com/) logged in via `gh auth login` (or a `GITHUB_TOKEN` in `.env`)
- An [Atlassian API token](https://id.atlassian.com/manage-profile/security/api-tokens)

## Quick Start

1. **Create your `.env` file**

   ```bash
   cp .env.example .env
   ```

   Open `.env` and fill in your `GITHUB_USER`, `JIRA_PERSONAL_EMAIL`, and `PERSONAL_JIRA_TOKEN`.
   (If you already have a sibling `../.ADRIA-App-env` with Jira credentials, WODASH will fall back to it automatically — you only need `GITHUB_USER` in `.env`.)

2. **Build the frontend**

   ```bash
   cd frontend && npm install && npm run build && cd ..
   ```

3. **Run WODASH**

   ```bash
   uv run wodash
   ```

4. Open **http://127.0.0.1:8420** in your browser.

## Docker

You can also run WODASH in Docker without installing `uv` or Node locally:

1. Create `.env` from `.env.example` and fill in `GITHUB_USER`, `JIRA_PERSONAL_EMAIL`, `PERSONAL_JIRA_TOKEN`, **and** `GITHUB_TOKEN` (the container can't read your host `gh` login — run `gh auth token` if you need your token).
2. Start the container:

   ```bash
   docker compose up --build -d
   ```

3. Open **http://127.0.0.1:8420**. Your SQLite database (todos and urgent flags) persists in the `wodash_data` Docker volume.

## Configuration

- **`.env`** (gitignored): All user-specific settings (`GITHUB_USER`, `JIRA_PERSONAL_EMAIL`, `PERSONAL_JIRA_TOKEN`, and optional `GITHUB_TOKEN`).
- **`config.json`** (tracked): Shared ADRIA team settings — watched repositories, Jira site/project/custom fields, port (`8420`), and poll interval (`180s`).

## Local Development

Run the backend with auto-reload and the Vite dev server in two terminals:

```bash
# Terminal 1 (backend on :8420)
uv run wodash --reload

# Terminal 2 (frontend on :5173, proxies /api to :8420)
cd frontend && npm run dev
```

Run tests:

```bash
uv run pytest
```
