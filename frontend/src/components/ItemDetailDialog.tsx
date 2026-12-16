import {
  IconAlertHexagon,
  IconAlertTriangle,
  IconArrowLeft,
  IconArrowRight,
  IconBan,
  IconBox,
  IconClock,
  IconExternalLink,
  IconGitBranch,
  IconGitCommit,
  IconMessageCircle,
  IconRefresh,
  IconRobot,
  IconX,
} from "@tabler/icons-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { fetchItemDetail } from "../api";
import {
  statusBadgeTone,
  subItemStatusTone,
  type ItemDetailResponse,
  type JiraDetail,
  type JiraSubItem,
  type Lane,
  type PrActivityItem,
  type PrCommitSummary,
  type PrDetail,
  type PrReviewThread,
  type TodoDetail,
  type WorkItem,
} from "../types";
import { ItemIcon, JiraIssueTypeIcon, PlatformBrandIcon } from "./ItemIcon";

interface ItemDetailDialogProps {
  itemId: string | null;
  initialItem?: WorkItem | null;
  onClose: () => void;
  onNavigateItem: (id: string, fallbackItem?: WorkItem) => void;
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  onMoveTodo: (id: string, lane: Lane) => Promise<void> | void;
  onArchiveTodo: (id: string) => Promise<void> | void;
  onEditTodo: (item: WorkItem) => void;
  onToggleUrgent: (id: string, urgent: boolean) => Promise<void> | void;
  onToggleIcebox: (id: string, icebox: boolean) => Promise<void> | void;
}

function buildSubItemWorkItem(sub: JiraSubItem): WorkItem {
  const statusLow = sub.status.toLowerCase();
  const catLow = (sub.status_category || "").toLowerCase();
  let lane: Lane = "not_started";
  if (
    catLow === "done" ||
    statusLow.includes("done") ||
    statusLow.includes("closed") ||
    statusLow.includes("released") ||
    statusLow.includes("qa complete")
  ) {
    lane = "done";
  } else if (statusLow.includes("on hold") || statusLow.includes("qa in progress")) {
    lane = "waiting";
  } else if (catLow === "indeterminate" || statusLow.includes("in progress")) {
    lane = "in_progress";
  }
  return {
    id: `jira:${sub.key}`,
    source: "jira",
    lane,
    title: sub.summary,
    url: sub.url,
    native_status: sub.status,
    next_action: null,
    subtitle: sub.key,
    key: sub.key,
    jira_key: sub.key.toUpperCase(),
    linked_ids: [],
    urgent: false,
    icebox: false,
    updated_at: null,
    metadata: {
      key: sub.key,
      issue_type: sub.issue_type,
    },
  };
}

function formatDate(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function formatAge(iso: string | null): string {
  if (!iso) return "";
  const diffMs = Math.max(0, Date.now() - new Date(iso).getTime());
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function toMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

function isFailingCheck(conclusion: string | null, status: string | null): boolean {
  const c = (conclusion || status || "").toUpperCase();
  return ["FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(c);
}

function isPendingCheck(conclusion: string | null, status: string | null): boolean {
  const s = (status || "").toUpperCase();
  const c = (conclusion || "").toUpperCase();
  return s === "IN_PROGRESS" || s === "QUEUED" || c === "PENDING" || c === "EXPECTED";
}

function isCopilot(login: string): boolean {
  return login.toLowerCase().includes("copilot");
}

function openCommentsLabel(count: number): string {
  return `${count} open ${count === 1 ? "comment" : "comments"}`;
}

function itemEyebrowLabel(item: WorkItem, detail?: ItemDetailResponse["detail"]): string {
  let prefix: string;
  if (item.source === "jira") {
    const rawType =
      (detail?.kind === "jira" ? detail.issue_type : undefined) ||
      (item.metadata.issue_type as string | undefined) ||
      "task";
    prefix = `Jira ${rawType.toLowerCase()}`;
  } else if (item.source === "my_prs") {
    const isDraft =
      (detail?.kind === "pr" ? detail.is_draft : undefined) ??
      Boolean(item.metadata.is_draft);
    prefix = isDraft ? "My draft PR" : "My PR";
  } else if (item.source === "prs_to_review") {
    prefix = "PR to review";
  } else {
    prefix = "Todo";
  }
  return item.key ? `${prefix}: ${item.key}` : prefix;
}

function MarkdownBody({ content }: { content: string }) {
  return (
    <div className="md-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

function DiffHunkBlock({ hunk }: { hunk: string }) {
  if (!hunk.trim()) return null;
  const lines = hunk.split("\n");
  return (
    <div className="diff-hunk">
      {lines.map((line, idx) => {
        let cls = "diff-line";
        if (line.startsWith("@@")) cls += " diff-hunk-header";
        else if (line.startsWith("+")) cls += " diff-line-add";
        else if (line.startsWith("-")) cls += " diff-line-del";
        return (
          <div key={idx} className={cls}>
            {line || " "}
          </div>
        );
      })}
    </div>
  );
}

function CommitLine({ commit }: { commit: PrCommitSummary }) {
  return (
    <div className="timeline-commit">
      <IconGitCommit size={14} className="timeline-commit-icon" />
      {commit.url ? (
        <a
          className="mono detail-link inline-ext-link"
          href={commit.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          <PlatformBrandIcon url={commit.url} size={13} />
          {commit.sha}
          <IconExternalLink size={11} />
        </a>
      ) : (
        <span className="mono">{commit.sha}</span>
      )}
      <span className="commit-msg">{commit.message}</span>
      <span className="activity-time">{formatDate(commit.timestamp)}</span>
    </div>
  );
}

function failingCiFact(detail: PrDetail): ReactNode | null {
  const failing = detail.checks.filter((c) => isFailingCheck(c.conclusion, c.status)).length;
  const state = (detail.checks_state || "").toUpperCase();
  if (failing > 0 || state === "FAILURE" || state === "ERROR") {
    return (
      <span className="fact-text fact-text-danger">
        {failing > 0 ? `${failing} failing CI` : "CI failing"}
      </span>
    );
  }
  return null;
}

function AtAGlanceRow({ data }: { data: ItemDetailResponse }) {
  const { item, detail } = data;
  const facts: ReactNode[] = [];

  if (detail.kind === "pr") {
    const isMyPr = item.source === "my_prs";
    const hasConflict = (detail.mergeable || "").toUpperCase() === "CONFLICTING";
    const openCount = detail.unresolved_threads.length;
    const sizeBadge = detail.size_badge ?? (item.metadata.size_badge as string | undefined);
    const sizedAdd =
      detail.sized_additions ??
      (item.metadata.sized_additions as number | undefined) ??
      detail.additions;
    const sizedDel =
      detail.sized_deletions ??
      (item.metadata.sized_deletions as number | undefined) ??
      detail.deletions;
    const hasExcludedDiff = sizedAdd !== detail.additions || sizedDel !== detail.deletions;
    const ciFail = failingCiFact(detail);

    if (isMyPr) {
      if (detail.is_draft) {
        return null;
      }
      const humanRequests = detail.review_requests.filter(
        (r) => r.trim().toLowerCase() !== "infrastructure"
      );
      const requested = humanRequests.length > 0;

      if (item.lane === "done" || item.native_status.toLowerCase() === "approved") {
        facts.push(
          <span key="approved" className="fact-text fact-text-ok">
            Approved!
          </span>
        );
      } else if (item.lane === "waiting") {
        if (requested) {
          facts.push(
            <span key="req" className="fact-text fact-text-ok">
              Review requested ({humanRequests.join(", ")})
            </span>
          );
        } else {
          return null;
        }
      } else {
        // Ready & needs action: failing CI, merge conflict, open comments, review requested/not requested
        if (ciFail) facts.push(<span key="ci">{ciFail}</span>);
        if (hasConflict) {
          facts.push(
            <span key="conflict" className="fact-text fact-text-danger">
              Merge conflict
            </span>
          );
        }
        facts.push(
          <span
            key="comments"
            className={`fact-text ${openCount > 0 ? "fact-text-warn" : ""}`}
          >
            {openCommentsLabel(openCount)}
          </span>
        );
        const isChangesRequested =
          item.native_status.toLowerCase() === "changes requested" ||
          Object.values((item.metadata.reviewers as Record<string, string>) || {}).includes(
            "CHANGES_REQUESTED"
          );
        if (requested) {
          facts.push(
            <span key="req" className="fact-text fact-text-ok">
              Review requested ({humanRequests.join(", ")})
            </span>
          );
        } else if (!isChangesRequested) {
          facts.push(
            <span key="req" className="fact-text fact-text-warn">
              Review not requested
            </span>
          );
        }
      }
    } else if (!detail.my_last_comment_at) {
      // PR to Review (first review): author, size, failing CI, conflict if any, open comments, age
      facts.push(
        <span key="author" className="fact-text">
          by <strong>{detail.author}</strong>
        </span>
      );
      facts.push(
        <span
          key="size"
          className="fact-text"
          data-tooltip-id="wodash-tooltip"
          data-tooltip-content={
            hasExcludedDiff
              ? `${sizeBadge ? `Size ${sizeBadge} based on ` : ""}+${sizedAdd}/-${sizedDel} excluding tests & lockfiles`
              : `+${detail.additions}/-${detail.deletions} across ${detail.changed_files} ${detail.changed_files === 1 ? "file" : "files"}`
          }
        >
          {sizeBadge ? `${sizeBadge} ` : ""}(+{detail.additions}/-{detail.deletions})
        </span>
      );
      if (ciFail) facts.push(<span key="ci">{ciFail}</span>);
      if (hasConflict) {
        facts.push(
          <span key="conflict" className="fact-text fact-text-danger">
            Merge conflict
          </span>
        );
      }
      facts.push(
        <span key="comments" className="fact-text">
          {openCommentsLabel(openCount)}
        </span>
      );
      if (detail.created_at) {
        facts.push(
          <span key="age" className="fact-text">
            Opened {formatAge(detail.created_at)}
          </span>
        );
      }
    } else {
      // PR to Review (re-review / waiting): author, new commits, new comments, failing CI, conflict, open comments
      facts.push(
        <span key="author" className="fact-text">
          by <strong>{detail.author}</strong>
        </span>
      );
      facts.push(
        <span
          key="commits"
          className={`fact-text ${detail.commits_since_my_comment.length > 0 ? "fact-text-accent" : ""}`}
        >
          {detail.commits_since_my_comment.length} new{" "}
          {detail.commits_since_my_comment.length === 1 ? "commit" : "commits"}
        </span>
      );
      facts.push(
        <span
          key="replies"
          className={`fact-text ${detail.comments_since_my_comment.length > 0 ? "fact-text-accent" : ""}`}
        >
          {detail.comments_since_my_comment.length} new{" "}
          {detail.comments_since_my_comment.length === 1 ? "comment" : "comments"}
        </span>
      );
      if (ciFail) facts.push(<span key="ci">{ciFail}</span>);
      if (hasConflict) {
        facts.push(
          <span key="conflict" className="fact-text fact-text-danger">
            Merge conflict
          </span>
        );
      }
      facts.push(
        <span key="comments" className="fact-text">
          {openCommentsLabel(openCount)}
        </span>
      );
    }
  }

  if (facts.length === 0) return null;

  return (
    <div className="glance-row">
      {facts.map((fact, idx) => (
        <span key={idx} className="glance-item">
          {idx > 0 && <span className="glance-sep">·</span>}
          {fact}
        </span>
      ))}
    </div>
  );
}

function UnresolvedTimeline({
  threads,
  commits,
}: {
  threads: PrReviewThread[];
  commits: PrCommitSummary[];
}) {
  if (threads.length === 0) {
    return <p className="detail-muted">No open comments.</p>;
  }

  type TimelineEntry =
    | { kind: "thread"; ts: number; thread: PrReviewThread }
    | { kind: "commit"; ts: number; commit: PrCommitSummary };

  const threadEntries: TimelineEntry[] = threads.map((th) => ({
    kind: "thread",
    ts: toMs(th.comments[0]?.created_at),
    thread: th,
  }));

  const earliestThreadTs = Math.min(...threadEntries.map((e) => e.ts));

  // Include commits that happened after the earliest unresolved comment
  const commitEntries: TimelineEntry[] = commits
    .map((c) => ({ kind: "commit" as const, ts: toMs(c.timestamp), commit: c }))
    .filter((e) => e.ts > earliestThreadTs);

  const combined = [...threadEntries, ...commitEntries].sort((a, b) => a.ts - b.ts);

  return (
    <div className="comment-list">
      {combined.map((entry, idx) => {
        if (entry.kind === "commit") {
          return <CommitLine key={`c-${entry.commit.sha}-${idx}`} commit={entry.commit} />;
        }
        const th = entry.thread;
        return (
          <div key={`t-${idx}`} className="gh-comment-card">
            <div className="gh-comment-header">
              <span className="mono activity-loc">
                {th.path || "General"}
                {th.line != null ? `:${th.line}` : ""}
              </span>
              {th.is_outdated && <span className="meta-tag">outdated</span>}
              <span className="activity-time">{formatDate(th.comments[0]?.created_at ?? null)}</span>
            </div>
            {th.comments[0]?.diff_hunk && <DiffHunkBlock hunk={th.comments[0].diff_hunk} />}
            {th.comments.map((c, cidx) => (
              <div key={cidx} className={cidx === 0 ? "gh-comment-body" : "thread-reply"}>
                <div className="comment-header" style={{ marginBottom: 6 }}>
                  <strong className="author-with-icon">
                    {isCopilot(c.author) ? (
                      <IconRobot size={14} />
                    ) : (
                      <IconMessageCircle size={14} />
                    )}
                    {c.author}
                  </strong>
                  <span className="activity-time">{formatDate(c.created_at)}</span>
                </div>
                <MarkdownBody content={c.body} />
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function ReviewTimeline({
  comments,
  commits,
}: {
  comments: PrActivityItem[];
  commits: PrCommitSummary[];
}) {
  type TimelineEntry =
    | { kind: "comment"; ts: number; item: PrActivityItem }
    | { kind: "commit"; ts: number; commit: PrCommitSummary };

  const entries: TimelineEntry[] = [
    ...comments.map((item) => ({
      kind: "comment" as const,
      ts: toMs(item.created_at),
      item,
    })),
    ...commits.map((commit) => ({
      kind: "commit" as const,
      ts: toMs(commit.timestamp),
      commit,
    })),
  ].sort((a, b) => a.ts - b.ts);

  if (entries.length === 0) {
    return <p className="detail-muted">No new commits or comments since your last comment.</p>;
  }

  return (
    <div className="comment-list">
      {entries.map((entry, idx) => {
        if (entry.kind === "commit") {
          return <CommitLine key={`c-${entry.commit.sha}-${idx}`} commit={entry.commit} />;
        }
        const a = entry.item;
        return (
          <div key={`a-${idx}`} className="gh-comment-card">
            <div className="gh-comment-header">
              <strong className="author-with-icon">
                {isCopilot(a.author) ? <IconRobot size={14} /> : <IconMessageCircle size={14} />}
                {a.author}
              </strong>
              {a.path && (
                <span className="mono activity-loc">
                  {a.path}
                  {a.line != null ? `:${a.line}` : ""}
                </span>
              )}
              {a.state && (
                <span className={`review-state state-${a.state.toLowerCase()}`}>
                  {a.state.replace("_", " ")}
                </span>
              )}
              <span className="activity-time">{formatDate(a.created_at)}</span>
            </div>
            {a.diff_hunk && <DiffHunkBlock hunk={a.diff_hunk} />}
            <div className="gh-comment-body">
              <MarkdownBody content={a.body} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function JiraDetailBody({ detail }: { detail: JiraDetail }) {
  return (
    <div className="detail-sections">
      <div className="detail-block detail-description">
        <h3>Description</h3>
        {detail.description.trim() ? (
          <MarkdownBody content={detail.description} />
        ) : (
          <p className="detail-muted">No description provided.</p>
        )}
      </div>

      <details className="secondary-details">
        <summary>
          More details
          <span className="summary-hint">
            {detail.issue_type}
            {detail.priority ? ` · ${detail.priority}` : ""}
            {detail.comments.length > 0 ? ` · ${detail.comments.length} comment(s)` : ""}
          </span>
        </summary>
        <div className="secondary-content">
          <div className="detail-meta-grid">
            <div className="meta-kv">
              <span className="meta-k">Type</span>
              <span className="meta-v">{detail.issue_type}</span>
            </div>
            {detail.sprint && (
              <div className="meta-kv">
                <span className="meta-k">Sprint</span>
                <span className="meta-v fact-text-ok">{detail.sprint}</span>
              </div>
            )}
            {detail.story_points != null && (
              <div className="meta-kv">
                <span className="meta-k">Story Points</span>
                <span className="meta-v">
                  {detail.story_points}{" "}
                  {detail.story_points === 1 ? "story point" : "story points"}
                </span>
              </div>
            )}
            {detail.parent && (
              <div className="meta-kv meta-kv-wide">
                <span className="meta-k">Epic</span>
                <span className="meta-v">
                  {detail.parent.url ? (
                    <a
                      className="detail-link inline-ext-link"
                      href={detail.parent.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <PlatformBrandIcon
                        source="jira"
                        url={detail.parent.url}
                        size={13}
                        className="icon-jira"
                      />
                      {detail.parent.key}
                      {detail.parent.summary ? ` — ${detail.parent.summary}` : ""}
                      <IconExternalLink size={11} />
                    </a>
                  ) : (
                    <>
                      {detail.parent.key}
                      {detail.parent.summary ? ` — ${detail.parent.summary}` : ""}
                    </>
                  )}
                </span>
              </div>
            )}
            {detail.priority && (
              <div className="meta-kv">
                <span className="meta-k">Priority</span>
                <span className="meta-v">{detail.priority}</span>
              </div>
            )}
            {detail.reporter && (
              <div className="meta-kv">
                <span className="meta-k">Reporter</span>
                <span className="meta-v">{detail.reporter}</span>
              </div>
            )}
            {detail.updated_at && (
              <div className="meta-kv">
                <span className="meta-k">Updated</span>
                <span className="meta-v">{formatDate(detail.updated_at)}</span>
              </div>
            )}
          </div>

          {detail.labels.length > 0 && (
            <div className="detail-tags">
              {detail.labels.map((lbl) => (
                <span key={lbl} className="meta-tag">
                  {lbl}
                </span>
              ))}
            </div>
          )}

          {detail.comments.length > 0 && (
            <div className="detail-block">
              <h3>Recent Comments ({detail.comments.length})</h3>
              <div className="comment-list">
                {detail.comments.map((c, idx) => (
                  <div key={idx} className="gh-comment-card">
                    <div className="gh-comment-header">
                      <strong>{c.author}</strong>
                      <span className="activity-time">{formatDate(c.created_at)}</span>
                    </div>
                    <div className="gh-comment-body">
                      <MarkdownBody content={c.body} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </details>
    </div>
  );
}

function PrDetailBody({ item, detail }: { item: WorkItem; detail: PrDetail }) {
  const isMyPr = item.source === "my_prs";
  const failingChecks = detail.checks.filter((c) => isFailingCheck(c.conclusion, c.status));
  const pendingChecks = detail.checks.filter((c) => isPendingCheck(c.conclusion, c.status));

  return (
    <div className="detail-sections">
      {/* Unboxed GitHub-style PR description */}
      <div className="detail-block detail-description">
        <h3>Description</h3>
        {detail.body.trim() ? (
          <MarkdownBody content={detail.body} />
        ) : (
          <p className="detail-muted">No description provided.</p>
        )}
      </div>

      {/* Surface failing CI links directly if red */}
      {failingChecks.length > 0 && (
        <div className="detail-block">
          <h3>Failing CI Checks ({failingChecks.length})</h3>
          <div className="check-list">
            {failingChecks.map((c, idx) => (
              <div key={idx} className="check-row check-fail">
                <IconX size={14} />
                {c.url ? (
                  <a
                    className="inline-ext-link"
                    href={c.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <PlatformBrandIcon url={c.url} size={13} />
                    {c.name}
                    <IconExternalLink size={11} />
                  </a>
                ) : (
                  <span>{c.name}</span>
                )}
                <span className="check-state">{c.conclusion || c.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Primary comments section with interleaved commits */}
      {isMyPr ? (
        <div className="detail-block">
          <h3>Unresolved Comments ({detail.unresolved_threads.length})</h3>
          <UnresolvedTimeline
            threads={detail.unresolved_threads}
            commits={detail.commits || []}
          />
        </div>
      ) : (
        <div className="detail-block">
          <h3>
            Changes & Comments Since Your Last Comment
            {detail.my_last_comment_at && (
              <span className="heading-sub">
                {" "}
                · last commented {formatDate(detail.my_last_comment_at)}
              </span>
            )}
          </h3>

          {!detail.my_last_comment_at ? (
            <p className="detail-muted">You haven&apos;t commented on this PR yet.</p>
          ) : (
            <ReviewTimeline
              comments={detail.comments_since_my_comment}
              commits={detail.commits_since_my_comment}
            />
          )}
        </div>
      )}

      {/* Secondary details */}
      <details className="secondary-details">
        <summary>
          More details
          <span className="summary-hint">
            +{detail.additions}/-{detail.deletions} · {detail.changed_files} files
          </span>
        </summary>

        <div className="secondary-content">
          <div className="detail-meta-grid">
            <div className="meta-kv">
              <span className="meta-k">Author</span>
              <span className="meta-v">{detail.author}</span>
            </div>
            <div className="meta-kv">
              <span className="meta-k">Diff Size</span>
              <span className="meta-v">
                <span className="diff-add">+{detail.additions}</span>{" "}
                <span className="diff-del">-{detail.deletions}</span> · {detail.changed_files} files
              </span>
            </div>
            <div className="meta-kv meta-kv-wide">
              <span className="meta-k">Branch</span>
              <span className="meta-v mono">
                <IconGitBranch size={13} /> {detail.head_ref} → {detail.base_ref}
              </span>
            </div>
            {detail.assignees.length > 0 && (
              <div className="meta-kv">
                <span className="meta-k">Assignees</span>
                <span className="meta-v">{detail.assignees.join(", ")}</span>
              </div>
            )}
            {detail.review_requests.length > 0 && (
              <div className="meta-kv">
                <span className="meta-k">Review Requested</span>
                <span className="meta-v">{detail.review_requests.join(", ")}</span>
              </div>
            )}
          </div>

          {detail.risk_assessment && (
            <div className="risk-box">
              <div className="risk-header">
                <IconAlertTriangle size={15} />
                <strong>{detail.risk_assessment.heading}</strong>
              </div>
              {detail.risk_assessment.rules.length > 0 && (
                <ul className="risk-list">
                  {detail.risk_assessment.rules.map((r, idx) => (
                    <li key={idx}>
                      <strong>{r.id}:</strong> {r.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {pendingChecks.length > 0 && (
            <div className="detail-block">
              <h3>Pending CI Checks ({pendingChecks.length})</h3>
              <div className="check-list">
                {pendingChecks.map((c, idx) => (
                  <div key={idx} className="check-row check-pending">
                    <IconClock size={14} />
                    <span>{c.name}</span>
                    <span className="check-state">{c.status || c.conclusion}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {detail.reviews.length > 0 && (
            <div className="detail-block">
              <h3>Recent Reviews</h3>
              <div className="review-list">
                {detail.reviews.map((r, idx) => (
                  <div key={idx} className="review-row">
                    <div className="comment-header">
                      <strong>{r.author}</strong>
                      <span className={`review-state state-${r.state.toLowerCase()}`}>
                        {r.state.replace("_", " ")}
                      </span>
                      <span className="activity-time">{formatDate(r.submitted_at)}</span>
                    </div>
                    {r.body.trim() && <MarkdownBody content={r.body} />}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </details>
    </div>
  );
}

function TodoDetailBody({
  item,
  detail,
  onMoveTodo,
  onArchiveTodo,
  onEditTodo,
  onClose,
}: {
  item: WorkItem;
  detail: TodoDetail;
  onMoveTodo: (id: string, lane: Lane) => void;
  onArchiveTodo: (id: string) => void;
  onEditTodo: (item: WorkItem) => void;
  onClose: () => void;
}) {
  return (
    <div className="detail-sections">
      <div className="detail-block detail-description">
        <h3>Description</h3>
        {detail.notes.trim() ? (
          <MarkdownBody content={detail.notes} />
        ) : (
          <p className="detail-muted">No notes added.</p>
        )}
      </div>

      <div className="detail-todo-actions">
        <div className="lane-switcher">
          {(["not_started", "in_progress", "waiting"] as Lane[]).map((lane) => (
            <button
              key={lane}
              type="button"
              className={`btn btn-secondary ${item.lane === lane ? "mini-btn-active" : ""}`}
              onClick={() => onMoveTodo(item.id, lane)}
            >
              {lane === "not_started"
                ? "Not Started"
                : lane === "in_progress"
                  ? "In Progress"
                  : "Waiting / Blocked"}
            </button>
          ))}
        </div>
        <div className="todo-ops">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              onClose();
              onEditTodo(item);
            }}
          >
            Edit Todo
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onArchiveTodo(item.id);
              onClose();
            }}
          >
            Finish & Archive ✓
          </button>
        </div>
      </div>
    </div>
  );
}

export function ItemDetailDialog({
  itemId,
  initialItem = null,
  onClose,
  onNavigateItem,
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  onMoveTodo,
  onArchiveTodo,
  onEditTodo,
  onToggleUrgent,
  onToggleIcebox,
}: ItemDetailDialogProps) {
  const [data, setData] = useState<ItemDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (id: string, fresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchItemDetail(id, fresh);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load details");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!itemId) {
      setData(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setData(null);
    setLoading(true);
    setError(null);
    fetchItemDetail(itemId, false)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load details");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [itemId]);

  useEffect(() => {
    if (!itemId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.ctrlKey && !e.metaKey && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === "o") {
          e.preventDefault();
          if (canGoBack) onGoBack();
        } else if (key === "i") {
          e.preventDefault();
          if (canGoForward) onGoForward();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [itemId, onClose, canGoBack, canGoForward, onGoBack, onGoForward]);

  if (!itemId) return null;

  const activeData = data && data.item.id === itemId ? data : null;
  const item = activeData?.item ?? (initialItem?.id === itemId ? initialItem : undefined);
  const jiraDetail = activeData?.detail.kind === "jira" ? activeData.detail : null;
  const prDetail = activeData?.detail.kind === "pr" ? activeData.detail : null;
  const subItems = jiraDetail?.sub_items ?? [];
  const blockedBy = jiraDetail?.blocked_by ?? [];
  const blocks = jiraDetail?.blocks ?? [];
  const linkedJira = activeData?.linked_items.find((li) => li.source === "jira");
  const linkedPrs =
    activeData?.linked_items.filter(
      (li) => li.source === "my_prs" || li.source === "prs_to_review"
    ) || [];

  const externalLabel =
    item?.source === "jira"
      ? `Open ${item.key || "Jira"}`
      : item?.source === "my_prs" || item?.source === "prs_to_review"
        ? `Open PR #${prDetail?.number ?? ""}`
        : "Open Link";

  const isActionable =
    item && (item.lane === "in_progress" || (item.source === "my_prs" && item.lane === "done"));

  const hasJiraLinks = Boolean(prDetail?.jira_key);
  const hasPrLinks = linkedPrs.length > 0;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="jumplist-nav"
        role="group"
        aria-label="Dialog navigation history"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="jumplist-btn"
          onClick={onGoBack}
          disabled={!canGoBack}
          title="Back (^O)"
          aria-label="Back (^O)"
          data-tooltip-id="wodash-tooltip"
          data-tooltip-content="Back (^O)"
        >
          <IconArrowLeft size={16} stroke={2} />
        </button>
        <button
          type="button"
          className="jumplist-btn"
          onClick={onGoForward}
          disabled={!canGoForward}
          title="Forward (^I)"
          aria-label="Forward (^I)"
          data-tooltip-id="wodash-tooltip"
          data-tooltip-content="Forward (^I)"
        >
          <IconArrowRight size={16} stroke={2} />
        </button>
      </div>
      <div
        className="detail-modal"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="detail-header">
          <div className="detail-title-wrap">
            {item && <ItemIcon item={item} size={20} />}
            <div>
              {item && (
                <div className="detail-eyebrow">
                  <span className="detail-eyebrow-label">
                    {itemEyebrowLabel(item, activeData?.detail)}
                  </span>
                  {jiraDetail?.parent && (
                    <>
                      <span className="detail-eyebrow-sep" aria-hidden="true">
                        •
                      </span>
                      <span className="detail-eyebrow-parent-label">Parent:</span>
                      <button
                        type="button"
                        className="detail-parent-link"
                        onClick={() =>
                          onNavigateItem(
                            `jira:${jiraDetail.parent!.key}`,
                            buildSubItemWorkItem(jiraDetail.parent!)
                          )
                        }
                        title={jiraDetail.parent.summary}
                        data-tooltip-id="wodash-tooltip"
                        data-tooltip-content={jiraDetail.parent.summary}
                      >
                        <JiraIssueTypeIcon
                          issueType={jiraDetail.parent.issue_type}
                          size={13}
                          showTooltip={false}
                        />
                        <span className="mono">{jiraDetail.parent.key}</span>
                      </button>
                    </>
                  )}
                </div>
              )}
              <h2>{item?.title || "Loading…"}</h2>
              {item && (
                <div className="detail-status-row">
                  <span className={`status-badge ${statusBadgeTone(item.native_status)}`}>
                    {item.native_status}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="detail-header-actions">
            {item && item.source !== "manual_todos" && (
              <button
                type="button"
                className="btn btn-secondary btn-icon"
                onClick={() => load(itemId, true)}
                disabled={loading}
                data-tooltip-id="wodash-tooltip"
                data-tooltip-content="Refresh live details"
              >
                <IconRefresh size={14} className={loading ? "spin" : ""} />
              </button>
            )}
            {item && (
              <label
                className={`urgent-toggle ${item.urgent ? "urgent-toggle-checked" : ""}`}
                data-tooltip-id="wodash-tooltip"
                data-tooltip-content="Urgent"
              >
                <input
                  type="checkbox"
                  checked={Boolean(item.urgent)}
                  onChange={(e) => {
                    const nextUrgent = e.target.checked;
                    const prevUrgent = Boolean(item.urgent);
                    const prevIcebox = Boolean(item.icebox);
                    const nextIcebox = nextUrgent ? false : prevIcebox;
                    setData((prev) =>
                      prev
                        ? { ...prev, item: { ...prev.item, urgent: nextUrgent, icebox: nextIcebox } }
                        : prev
                    );
                    Promise.resolve(onToggleUrgent(item.id, nextUrgent)).catch(() => {
                      setData((prev) =>
                        prev
                          ? { ...prev, item: { ...prev.item, urgent: prevUrgent, icebox: prevIcebox } }
                          : prev
                      );
                    });
                  }}
                />
                <IconAlertHexagon size={15} stroke={2} />
              </label>
            )}
            {item && (
              <label
                className={`icebox-toggle ${item.icebox ? "icebox-toggle-checked" : ""}`}
                data-tooltip-id="wodash-tooltip"
                data-tooltip-content="Icebox"
              >
                <input
                  type="checkbox"
                  checked={Boolean(item.icebox)}
                  onChange={(e) => {
                    const nextIcebox = e.target.checked;
                    const prevUrgent = Boolean(item.urgent);
                    const prevIcebox = Boolean(item.icebox);
                    const nextUrgent = nextIcebox ? false : prevUrgent;
                    setData((prev) =>
                      prev
                        ? { ...prev, item: { ...prev.item, urgent: nextUrgent, icebox: nextIcebox } }
                        : prev
                    );
                    Promise.resolve(onToggleIcebox(item.id, nextIcebox)).catch(() => {
                      setData((prev) =>
                        prev
                          ? { ...prev, item: { ...prev.item, urgent: prevUrgent, icebox: prevIcebox } }
                          : prev
                      );
                    });
                  }}
                />
                <IconBox size={15} stroke={2} />
              </label>
            )}
            {item?.url && (
              <a
                className="btn btn-primary btn-icon"
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <PlatformBrandIcon source={item.source} url={item.url} size={15} />
                {externalLabel}
                <IconExternalLink size={13} />
              </a>
            )}
          </div>
        </div>

        {/* Next Step banner */}
        {item?.next_action && (
          <div className={`next-step-banner ${isActionable ? "next-step-active" : ""}`}>
            <IconArrowRight size={16} stroke={2.4} />
            <span className="next-step-label">Next step:</span>
            <strong>{item.next_action}</strong>
          </div>
        )}

        {/* Plain-text at-a-glance facts row */}
        {activeData && <AtAGlanceRow data={activeData} />}

        {/* Specific Jira: and PR(s): links bar */}
        {(hasJiraLinks || hasPrLinks) && (
          <div className="related-bar">
            {hasJiraLinks && prDetail?.jira_key && (
              <div className="related-group">
                <span className="related-label">Linked Jira issue:</span>
                <div className="related-chips">
                  {linkedJira ? (
                    <div className="related-chip-group">
                      <button
                        type="button"
                        className="related-chip"
                        onClick={() => onNavigateItem(linkedJira.id)}
                        data-tooltip-id="wodash-tooltip"
                        data-tooltip-content="View Jira ticket in WODASH"
                      >
                        <ItemIcon item={linkedJira} size={14} />
                        <span className="mono">{linkedJira.key}</span>
                        <span className="related-status">{linkedJira.native_status}</span>
                      </button>
                      {(prDetail.jira_url || linkedJira.url) && (
                        <a
                          className="related-chip-open"
                          href={prDetail.jira_url || linkedJira.url || undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-tooltip-id="wodash-tooltip"
                          data-tooltip-content={`Open ${linkedJira.key || prDetail.jira_key} in Jira`}
                        >
                          <PlatformBrandIcon source="jira" size={13} />
                          <IconExternalLink size={11} />
                        </a>
                      )}
                    </div>
                  ) : (
                    prDetail.jira_url && (
                      <a
                        className="related-chip related-chip-ext"
                        href={prDetail.jira_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-tooltip-id="wodash-tooltip"
                        data-tooltip-content={`Open ${prDetail.jira_key} in Jira`}
                      >
                        <PlatformBrandIcon source="jira" size={14} className="icon-jira" />
                        <span className="mono">{prDetail.jira_key}</span>
                        <IconExternalLink size={12} />
                      </a>
                    )
                  )}
                </div>
              </div>
            )}

            {hasPrLinks && (
              <div className="related-group">
                <span className="related-label">
                  {linkedPrs.length === 1 ? "Linked PR:" : "Linked PRs:"}
                </span>
                <div className="related-chips">
                  {linkedPrs.map((rel) => (
                    <div key={rel.id} className="related-chip-group">
                      <button
                        type="button"
                        className="related-chip"
                        onClick={() => onNavigateItem(rel.id)}
                        data-tooltip-id="wodash-tooltip"
                        data-tooltip-content="View PR in WODASH"
                      >
                        <ItemIcon item={rel} size={14} />
                        <span className="mono">{rel.key || rel.title}</span>
                        <span className="related-status">{rel.native_status}</span>
                      </button>
                      {rel.url && (
                        <a
                          className="related-chip-open"
                          href={rel.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-tooltip-id="wodash-tooltip"
                          data-tooltip-content={`Open ${rel.key} on GitHub`}
                        >
                          <PlatformBrandIcon source={rel.source} url={rel.url} size={13} />
                          <IconExternalLink size={11} />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Jira sub-items (subtasks and Epic children) directly underneath Linked PRs */}
        {subItems.length > 0 && (
          <div className="sub-items-bar">
            <div className="sub-items-header">
              <span className="related-label">Sub-items ({subItems.length})</span>
            </div>
            <div className="sub-items-list">
              {subItems.map((sub) => (
                <button
                  key={sub.key}
                  type="button"
                  className="sub-item-row sub-item-row-clickable"
                  onClick={() => onNavigateItem(`jira:${sub.key}`, buildSubItemWorkItem(sub))}
                  data-tooltip-id="wodash-tooltip"
                  data-tooltip-content={`View ${sub.key} in WODASH`}
                >
                  <span className="sub-item-key mono detail-link inline-ext-link">
                    <PlatformBrandIcon source="jira" url={sub.url} size={13} className="icon-jira" />
                    {sub.key}
                  </span>
                  <span className="sub-item-summary">{sub.summary}</span>
                  <span
                    className={`status-badge sub-item-status ${subItemStatusTone(sub.status, sub.status_category)}`}
                  >
                    {sub.status}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Jira "Blocked by" linked issues */}
        {blockedBy.length > 0 && (
          <div className="sub-items-bar blocked-by-bar">
            <div className="sub-items-header">
              <span className="related-label linked-label-danger">
                <IconBan size={13} stroke={2.2} />
                Blocked by ({blockedBy.length})
              </span>
            </div>
            <div className="sub-items-list">
              {blockedBy.map((linked) => (
                <button
                  key={linked.key}
                  type="button"
                  className="sub-item-row sub-item-row-clickable linked-row-danger"
                  onClick={() => onNavigateItem(`jira:${linked.key}`, buildSubItemWorkItem(linked))}
                  data-tooltip-id="wodash-tooltip"
                  data-tooltip-content={`View ${linked.key} in WODASH`}
                >
                  <span className="sub-item-key mono detail-link inline-ext-link">
                    <PlatformBrandIcon source="jira" url={linked.url} size={13} className="icon-jira" />
                    {linked.key}
                  </span>
                  <span className="sub-item-summary">{linked.summary}</span>
                  <span
                    className={`status-badge sub-item-status ${subItemStatusTone(linked.status, linked.status_category)}`}
                  >
                    {linked.status}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Jira "Blocks" linked issues */}
        {blocks.length > 0 && (
          <div className="sub-items-bar blocks-bar">
            <div className="sub-items-header">
              <span className="related-label linked-label-warn">
                <IconAlertTriangle size={13} stroke={2.2} />
                Blocks ({blocks.length})
              </span>
            </div>
            <div className="sub-items-list">
              {blocks.map((linked) => (
                <button
                  key={linked.key}
                  type="button"
                  className="sub-item-row sub-item-row-clickable linked-row-warn"
                  onClick={() => onNavigateItem(`jira:${linked.key}`, buildSubItemWorkItem(linked))}
                  data-tooltip-id="wodash-tooltip"
                  data-tooltip-content={`View ${linked.key} in WODASH`}
                >
                  <span className="sub-item-key mono detail-link inline-ext-link">
                    <PlatformBrandIcon source="jira" url={linked.url} size={13} className="icon-jira" />
                    {linked.key}
                  </span>
                  <span className="sub-item-summary">{linked.summary}</span>
                  <span
                    className={`status-badge sub-item-status ${subItemStatusTone(linked.status, linked.status_category)}`}
                  >
                    {linked.status}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="detail-body">
          {loading && !activeData && <p className="detail-muted">Loading live details…</p>}
          {error && (
            <div className="detail-error">
              <IconAlertTriangle size={16} />
              <span>{error}</span>
            </div>
          )}
          {activeData && activeData.detail.kind === "jira" && (
            <JiraDetailBody detail={activeData.detail} />
          )}
          {activeData && activeData.detail.kind === "pr" && (
            <PrDetailBody item={activeData.item} detail={activeData.detail} />
          )}
          {activeData && activeData.detail.kind === "todo" && (
            <TodoDetailBody
              item={activeData.item}
              detail={activeData.detail}
              onMoveTodo={(id, lane) => {
                Promise.resolve(onMoveTodo(id, lane)).finally(() => {
                  load(id, false);
                });
              }}
              onArchiveTodo={onArchiveTodo}
              onEditTodo={onEditTodo}
              onClose={onClose}
            />
          )}
        </div>
      </div>
    </div>
  );
}
