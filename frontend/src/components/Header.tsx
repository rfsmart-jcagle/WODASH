import {
  IconArchive,
  IconColumns3,
  IconFocusCentered,
  IconLayoutGrid,
  IconLayoutSidebar,
  IconLayoutSidebarRight,
  IconPlus,
  IconRefresh,
  IconRunSprint,
  IconSearch,
  IconSubtask,
} from "@tabler/icons-react";
import { useEffect, useState } from "react";
import type { SyncStatus, ViewMode } from "../types";

interface HeaderProps {
  view: ViewMode;
  onChangeView: (view: ViewMode) => void;
  showNotStarted: boolean;
  onToggleShowNotStarted: () => void;
  showDone: boolean;
  onToggleShowDone: () => void;
  showSubtasks: boolean;
  onToggleShowSubtasks: () => void;
  focusCount: number;
  archivedCount: number;
  onOpenSearch: () => void;
  onOpenArchive: () => void;
  onOpenNewTodo: () => void;
  syncStatus: SyncStatus;
  refreshing: boolean;
  onRefresh: () => void;
}

function formatRelative(iso: string | null, nowMs: number): string {
  if (!iso) return "never";
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 1000));
  if (diffSec < 10) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

export function Header({
  view,
  onChangeView,
  showNotStarted,
  onToggleShowNotStarted,
  showDone,
  onToggleShowDone,
  showSubtasks,
  onToggleShowSubtasks,
  focusCount,
  archivedCount,
  onOpenSearch,
  onOpenArchive,
  onOpenNewTodo,
  syncStatus,
  refreshing,
  onRefresh,
}: HeaderProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [refreshElapsedMs, setRefreshElapsedMs] = useState(0);
  const isRefreshing = refreshing || syncStatus.syncing;
  const isMac =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
  const shortcutLabel = isMac ? "⌘K" : "Ctrl+K";

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 10_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!isRefreshing) {
      setRefreshElapsedMs(0);
      return;
    }
    const startedAt = Date.now();
    setRefreshElapsedMs(0);
    const id = window.setInterval(() => {
      setRefreshElapsedMs(Date.now() - startedAt);
    }, 100);
    return () => window.clearInterval(id);
  }, [isRefreshing]);

  const hasError = !syncStatus.jira.ok || !syncStatus.github.ok;
  const durationLabel =
    syncStatus.total_duration_ms != null
      ? ` · ${(syncStatus.total_duration_ms / 1000).toFixed(1)}s`
      : "";

  return (
    <header className="header">
      <div className="header-left">
        <div className="brand">
          <IconRunSprint size={20} stroke={2.1} className="brand-icon" />
          <h1>WODASH</h1>
        </div>

        <nav className="view-tabs" aria-label="Dashboard views">
          <button
            type="button"
            className={`tab ${view === "grid" ? "active" : ""}`}
            onClick={() => onChangeView("grid")}
          >
            <IconLayoutGrid size={15} stroke={1.9} />
            Grid
          </button>
          <button
            type="button"
            className={`tab ${view === "column" ? "active" : ""}`}
            onClick={() => onChangeView("column")}
          >
            <IconColumns3 size={15} stroke={1.9} />
            Column
          </button>
          <button
            type="button"
            className={`tab ${view === "focus" ? "active" : ""}`}
            onClick={() => onChangeView("focus")}
          >
            <IconFocusCentered size={15} stroke={1.9} />
            Focus
            <span className="count-pill">{focusCount}</span>
          </button>
        </nav>

        <div className="lane-toggles" role="group" aria-label="Display toggles">
          <span className="lane-toggles-label">Show:</span>
          {(view === "column" || view === "grid") && (
            <>
              <label
                className={`lane-toggle ${showNotStarted ? "checked" : ""}`}
                data-tooltip-id="wodash-tooltip"
                data-tooltip-content={
                  showNotStarted ? "Hide Not Started column" : "Show Not Started column"
                }
              >
                <IconLayoutSidebar size={14} stroke={1.8} />
                <span>Not Started</span>
                <input
                  type="checkbox"
                  checked={showNotStarted}
                  onChange={onToggleShowNotStarted}
                />
              </label>
              <label
                className={`lane-toggle ${showDone ? "checked" : ""}`}
                data-tooltip-id="wodash-tooltip"
                data-tooltip-content={showDone ? "Hide Done column" : "Show Done column"}
              >
                <IconLayoutSidebarRight size={14} stroke={1.8} />
                <span>Done</span>
                <input
                  type="checkbox"
                  checked={showDone}
                  onChange={onToggleShowDone}
                />
              </label>
            </>
          )}
          <label
            className={`lane-toggle ${showSubtasks ? "checked" : ""}`}
            data-tooltip-id="wodash-tooltip"
            data-tooltip-content={
              showSubtasks ? "Hide Jira sub-tasks" : "Show Jira sub-tasks"
            }
          >
            <IconSubtask size={14} stroke={1.9} />
            <span>Sub-tasks</span>
            <input
              type="checkbox"
              checked={showSubtasks}
              onChange={onToggleShowSubtasks}
              aria-label="Show Sub-tasks"
            />
          </label>
        </div>
      </div>

      <div className="header-right">
        <button
          type="button"
          className="search-trigger"
          onClick={onOpenSearch}
          data-tooltip-id="wodash-tooltip"
          data-tooltip-content={`Search work items (${shortcutLabel})`}
        >
          <IconSearch size={14} stroke={2} />
          <span>Search</span>
          <kbd className="kbd-hint">{shortcutLabel}</kbd>
        </button>

        <div className={`sync-pill ${hasError ? "has-error" : ""}`}>
          {isRefreshing ? (
            <span>Refreshing... · {(refreshElapsedMs / 1000).toFixed(1)}s</span>
          ) : (
            <span>
              Synced {formatRelative(syncStatus.last_synced_at, nowMs)}
              {durationLabel}
            </span>
          )}
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-icon"
          onClick={onRefresh}
          disabled={isRefreshing}
        >
          <IconRefresh size={14} stroke={2} className={isRefreshing ? "spin" : ""} />
          {isRefreshing ? "Refreshing…" : "Refresh"}
        </button>

        <button type="button" className="btn btn-secondary btn-icon" onClick={onOpenArchive}>
          <IconArchive size={14} stroke={2} />
          Archive ({archivedCount})
        </button>

        <button type="button" className="btn btn-primary btn-icon" onClick={onOpenNewTodo}>
          <IconPlus size={14} stroke={2.3} />
          Todo
        </button>
      </div>
    </header>
  );
}
