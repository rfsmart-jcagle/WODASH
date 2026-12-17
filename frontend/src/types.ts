export type Source = "jira" | "my_prs" | "prs_to_review" | "manual_todos";

export type ColumnFilter = Source | "all" | "urgent" | "icebox";

export type Lane = "not_started" | "in_progress" | "waiting" | "done";

export type ViewMode = "column" | "grid" | "focus";

export interface WorkItem {
  id: string;
  source: Source;
  lane: Lane;
  title: string;
  url: string | null;
  native_status: string;
  next_action: string | null;
  subtitle: string | null;
  description?: string | null;
  key: string | null;
  jira_key: string | null;
  linked_ids: string[];
  urgent: boolean;
  icebox: boolean;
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

export interface JiraSubItem {
  key: string;
  summary: string;
  status: string;
  status_category?: string | null;
  issue_type: string;
  url: string;
}

export interface JiraDetail {
  kind: "jira";
  key: string;
  summary: string;
  status: string;
  issue_type: string;
  priority: string | null;
  story_points: number | null;
  assignee: string | null;
  reporter: string | null;
  labels: string[];
  sprint: string | null;
  parent?: JiraSubItem | null;
  sub_items?: JiraSubItem[];
  blocked_by?: JiraSubItem[];
  blocks?: JiraSubItem[];
  description: string;
  comments: { author: string; body: string; created_at: string | null }[];
  created_at: string | null;
  updated_at: string | null;
  url: string;
}

export interface PrCheck {
  name: string;
  status: string | null;
  conclusion: string | null;
  url: string | null;
}

export interface PrReviewThread {
  path: string | null;
  line: number | null;
  is_outdated: boolean;
  comments: { author: string; body: string; diff_hunk?: string; created_at: string | null }[];
}

export interface PrActivityItem {
  kind: "thread" | "review" | "comment";
  author: string;
  body: string;
  diff_hunk?: string;
  created_at: string | null;
  path?: string | null;
  line?: number | null;
  is_resolved?: boolean;
  state?: string | null;
}

export interface PrCommitSummary {
  sha: string;
  message: string;
  author: string;
  timestamp: string | null;
  url: string | null;
}

export interface PrDetail {
  kind: "pr";
  repo: string;
  number: number;
  title: string;
  body: string;
  url: string;
  jira_key: string | null;
  jira_url: string | null;
  is_draft: boolean;
  mergeable: string | null;
  base_ref: string | null;
  head_ref: string | null;
  author: string;
  assignees: string[];
  review_requests: string[];
  additions: number;
  deletions: number;
  sized_additions?: number;
  sized_deletions?: number;
  size_badge?: string;
  changed_files: number;
  checks_state: string | null;
  checks: PrCheck[];
  commits: PrCommitSummary[];
  last_push_at: string | null;
  comments_since_last_push: PrActivityItem[];
  my_last_comment_at: string | null;
  commits_since_my_comment: PrCommitSummary[];
  comments_since_my_comment: PrActivityItem[];
  unresolved_threads: PrReviewThread[];
  reviews: { author: string; state: string; body: string; submitted_at: string | null }[];
  risk_assessment: { heading: string; rules: { id: string; message: string }[] } | null;
  comments: { author: string; body: string; created_at: string | null }[];
  created_at: string | null;
  updated_at: string | null;
}

export interface TodoDetail {
  kind: "todo";
  id: string;
  title: string;
  notes: string;
  url: string | null;
  lane: Lane;
  created_at: string | null;
  updated_at: string | null;
}

export interface ItemDetailResponse {
  item: WorkItem;
  linked_items: WorkItem[];
  detail: JiraDetail | PrDetail | TodoDetail;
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

export function isEpic(item: WorkItem): boolean {
  return (
    item.source === "jira" &&
    String(item.metadata.issue_type || "").trim().toLowerCase() === "epic"
  );
}

export function isSubtask(item: WorkItem): boolean {
  if (item.source !== "jira") return false;
  const issueType = String(item.metadata.issue_type || "").trim().toLowerCase();
  return issueType === "sub-task" || issueType === "subtask";
}

export function isInCurrentSprint(item: WorkItem): boolean {
  return item.source === "jira" && Boolean(item.metadata.in_active_sprint);
}

export function isFocusItem(item: WorkItem): boolean {
  if (item.icebox || isEpic(item)) return false;
  return (
    item.lane === "in_progress" ||
    (item.lane === "not_started" && isInCurrentSprint(item)) ||
    (item.source === "my_prs" && item.lane === "done")
  );
}

export function statusBadgeTone(nativeStatus: string): string {
  const s = nativeStatus.toLowerCase();
  if (s.includes("conflict") || s.includes("ci failing")) return "tone-red";
  if (s.includes("approved") || s.includes("qa complete")) return "tone-green";
  if (s.includes("changes requested") || s.includes("open comment")) return "tone-amber";
  if (s.includes("on hold")) return "tone-purple";
  if (s.includes("draft")) return "tone-muted";
  if (s.includes("changes made") || s.includes("currently reviewing") || s === "in progress")
    return "tone-blue";
  return "tone-neutral";
}

export function subItemStatusTone(status: string, statusCategory?: string | null): string {
  const direct = statusBadgeTone(status);
  if (direct !== "tone-neutral") return direct;
  const cat = (statusCategory || "").toLowerCase();
  const s = status.toLowerCase();
  if (
    cat === "done" ||
    s.includes("done") ||
    s.includes("closed") ||
    s.includes("resolved") ||
    s.includes("released")
  ) {
    return "tone-green";
  }
  if (
    cat === "indeterminate" ||
    s.includes("in progress") ||
    s.includes("review") ||
    s.includes("qa")
  ) {
    return "tone-blue";
  }
  return "tone-muted";
}
