# Stage 1: Build React frontend
FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Python backend serving API + built frontend
FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

WORKDIR /app
COPY pyproject.toml uv.lock ./
COPY backend/ ./backend/
COPY config.json ./
RUN uv sync --frozen --no-dev

COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

ENV WODASH_CACHE_DB_PATH=/tmp/wodash-cache.db
ENV WODASH_STATE_PATH=/data/state.yaml
VOLUME ["/data"]
EXPOSE 8420

CMD ["uv", "run", "--no-sync", "wodash", "--host", "0.0.0.0"]
