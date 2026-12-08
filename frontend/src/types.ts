export type Source = "jira" | "my_prs" | "prs_to_review" | "manual_todos";

export type Lane = "not_started" | "in_progress" | "waiting" | "done";

export interface WorkItem {
  id: string;
  source: Source;
  lane: Lane;
  title: string;
  url: string | null;
  native_status: string;
  subtitle: string | null;
  key: string | null;
  jira_key: string | null;
  linked_ids: string[];
  updated_at: string | null;
  metadata: Record<string, unknown>;
}

export interface ManualTodo {
  id: string;
  title: string;
  notes: string;
  url: string | null;
  lane: Lane;
  archived: boolean;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface SourceSyncState {
  ok: boolean;
  last_synced_at: string | null;
  duration_ms: number | null;
  error: string | null;
  item_count: number;
}

export interface SyncStatus {
  syncing: boolean;
  last_synced_at: string | null;
  total_duration_ms: number | null;
  jira: SourceSyncState;
  github: SourceSyncState;
}

export interface DashboardSnapshot {
  items: WorkItem[];
  archived_todos: ManualTodo[];
  sync_status: SyncStatus;
}

export const SOURCES: { id: Source; label: string; shortLabel: string }[] = [
  { id: "jira", label: "Jira Tickets", shortLabel: "Jira" },
  { id: "my_prs", label: "My PRs", shortLabel: "My PRs" },
  { id: "prs_to_review", label: "PRs to Review", shortLabel: "Reviews" },
  { id: "manual_todos", label: "Manual Todos", shortLabel: "Todos" },
];

export const LANES: { id: Lane; label: string }[] = [
  { id: "not_started", label: "Not Started" },
  { id: "in_progress", label: "In Progress" },
  { id: "waiting", label: "Waiting / Blocked" },
  { id: "done", label: "Done" },
];

export function isFocusItem(item: WorkItem): boolean {
  return item.lane === "in_progress" || (item.source === "my_prs" && item.lane === "done");
}
