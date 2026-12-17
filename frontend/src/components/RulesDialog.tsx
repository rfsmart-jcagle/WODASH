import {
  IconAlertHexagon,
  IconBolt,
  IconBox,
  IconBrandGithub,
  IconBrandJira,
  IconChecklist,
  IconEye,
  IconInfoCircle,
  IconX,
} from "@tabler/icons-react";
import { useEffect } from "react";

interface RulesDialogProps {
  open: boolean;
  onClose: () => void;
}

export function RulesDialog({ open, onClose }: RulesDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="rules-dialog-title">
      <div className="rules-modal" onClick={(e) => e.stopPropagation()}>
        <div className="rules-header">
          <div className="rules-title-wrap">
            <IconInfoCircle size={20} stroke={1.9} className="item-icon icon-jira" />
            <div>
              <h2 id="rules-dialog-title">How WODASH Organizes &amp; Displays Items</h2>
              <p className="rules-subtitle">
                Workflow lanes, flags, sorting order, and exact classification rules by source.
              </p>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn rules-close-btn"
            onClick={onClose}
            aria-label="Close"
          >
            <IconX size={18} stroke={2} />
          </button>
        </div>

        <div className="rules-body">
          {/* 1. At a Glance */}
          <section className="rules-section">
            <div className="rules-section-head">
              <span className="rules-step-num">1</span>
              <h3>At a Glance</h3>
            </div>
            <p className="rules-lead">
              Every item from Jira, GitHub, and your local Todos is mapped into one of four workflow
              lanes based on whether it needs your action now or is waiting on someone else.
            </p>

            <div className="rules-lane-grid">
              <div className="rules-lane-card lane-card-not_started">
                <div className="rules-lane-title">
                  <span className="lane-pill">Not Started</span>
                </div>
                <p>
                  Ready to pick up: unclaimed PR reviews, Backlog / Selected Jira tickets, and
                  unstarted todos. Can be toggled with <strong>Show Not Started</strong>.
                </p>
              </div>
              <div className="rules-lane-card lane-card-in_progress">
                <div className="rules-lane-title">
                  <span className="lane-pill lane-pill-in_progress">In Progress</span>
                </div>
                <p>
                  Needs your attention now: your active/blocked/approved PRs, reviews you&apos;ve
                  claimed or need to re-review, in-progress Jira tickets, and active todos.
                </p>
              </div>
              <div className="rules-lane-card lane-card-waiting">
                <div className="rules-lane-title">
                  <span className="lane-pill lane-pill-waiting">Waiting / Blocked</span>
                </div>
                <p>
                  Ball is in someone else&apos;s court: your PRs awaiting review or re-review,
                  teammate PRs waiting on author changes, On Hold / QA In Progress tickets, and
                  waiting todos.
                </p>
              </div>
              <div className="rules-lane-card lane-card-done">
                <div className="rules-lane-title">
                  <span className="lane-pill lane-pill-done">Done</span>
                </div>
                <p>
                  Finished work awaiting final release (<code>QA Complete</code> Jira tickets).{" "}
                  <code>Released</code> and <code>Closed</code> Jira tickets are hidden automatically.
                  Can be toggled with <strong>Show Done</strong>.
                </p>
              </div>
            </div>

            <div className="rules-views-row">
              <div className="rules-view-pill-card">
                <strong>Column View</strong>
                <span>
                  Kanban lanes across all sources with source/flag filter pills. In{" "}
                  <strong>Waiting / Blocked</strong>, shows linked open PR(s) instead of the Jira
                  ticket when a ticket has a linked PR.
                </span>
              </div>
              <div className="rules-view-pill-card">
                <strong>Grid View</strong>
                <span>
                  Full matrix with sources as rows and workflow lanes as columns.
                </span>
              </div>
              <div className="rules-view-pill-card">
                <strong>Focus View</strong>
                <span>
                  Streamlined action list of only non-Icebox, non-Epic items needing action,
                  ready to merge, or Not Started in the current sprint.
                </span>
              </div>
            </div>
          </section>

          {/* 2. Flags, Sections & Sorting */}
          <section className="rules-section">
            <div className="rules-section-head">
              <span className="rules-step-num">2</span>
              <h3>Flags, Sections &amp; Sorting</h3>
            </div>

            <div className="rules-flags-grid">
              <div className="rules-flag-card">
                <div className="rules-flag-head">
                  <span className="meta-tag urgent-tag">
                    <IconAlertHexagon size={11} stroke={2.2} /> Urgent
                  </span>
                </div>
                <p>
                  Pinned to the top of <strong>In Progress</strong> and <strong>Not Started</strong>{" "}
                  lanes. Mutually exclusive with Icebox (enabling one clears the other).
                </p>
              </div>

              <div className="rules-flag-card">
                <div className="rules-flag-head">
                  <span className="rules-epic-chip">
                    <IconBolt size={11} stroke={2.2} /> Epics
                  </span>
                </div>
                <p>
                  Jira Epics appear in a dedicated <strong>Epics</strong> section below regular
                  items (above Icebox) in Column View&apos;s <strong>In Progress</strong> lane, are
                  excluded from the <code>To Do</code> count, and are hidden in Focus View.
                </p>
              </div>

              <div className="rules-flag-card">
                <div className="rules-flag-head">
                  <span className="meta-tag icebox-tag">
                    <IconBox size={11} stroke={2.2} /> Icebox
                  </span>
                </div>
                <p>
                  Moved into a separate <strong>Icebox</strong> section at the bottom of every
                  column and grid cell, hidden in Focus View, and excluded from the{" "}
                  <strong>In Progress</strong> <code>To Do</code> count and the{" "}
                  <strong>Not Started</strong> <code>In Current Sprint</code> count.
                </p>
              </div>
            </div>

            <div className="rules-callout">
              <div className="rules-callout-row">
                <strong>Sort order within each lane:</strong>
                <ol className="rules-inline-order">
                  <li>
                    <strong>Urgent first</strong> (in <em>In Progress</em> &amp; <em>Not Started</em>)
                  </li>
                  <li>
                    <strong>Source priority:</strong> My PRs → PRs to Review → Jira Tickets → Manual
                    Todos
                  </li>
                  <li>
                    <strong>Current sprint first (Jira tickets):</strong> Jira tickets in the
                    active sprint always sort ahead of non-sprint Jira tickets within any Jira group
                  </li>
                  <li>
                    <strong>Status urgency:</strong> Merge Conflict / CI Failing → Changes Requested
                    / Open Comments → Changes Made / Approved → everything else
                  </li>
                </ol>
              </div>
              <div className="rules-callout-note">
                <strong>Cross-linking:</strong> Any PR whose branch name or title contains an{" "}
                <code>ADR-###</code> key is automatically linked to its matching Jira ticket. In
                Column View&apos;s <strong>Waiting / Blocked</strong> lane, linked open PR(s) are
                shown instead of the Jira ticket.
              </div>
            </div>
          </section>

          {/* 3. Detailed Classification Rules by Source */}
          <section className="rules-section">
            <div className="rules-section-head">
              <span className="rules-step-num">3</span>
              <h3>Detailed Classification Rules by Source</h3>
            </div>
            <p className="rules-lead">
              Rules are evaluated in strict top-to-bottom priority order — the first matching
              condition determines the item&apos;s lane, status badge, and next step.
            </p>

            {/* My PRs */}
            <div className="rules-source-block">
              <div className="rules-source-title">
                <IconBrandGithub size={15} stroke={1.9} className="item-icon icon-github" />
                <h4>My PRs</h4>
                <span className="rules-source-hint">Open PRs authored by you (priority order)</span>
              </div>
              <table className="rules-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Condition</th>
                    <th>Lane</th>
                    <th>Status / Next Step</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="rules-prio">1</td>
                    <td>PR is marked as Draft</td>
                    <td><span className="lane-pill lane-pill-in_progress">In Progress</span></td>
                    <td>
                      <span className="status-badge tone-muted">Draft</span>{" "}
                      <span className="rules-next">Keep working on this PR</span>
                    </td>
                  </tr>
                  <tr>
                    <td className="rules-prio">2</td>
                    <td>Mergeable state is <code>CONFLICTING</code></td>
                    <td><span className="lane-pill lane-pill-in_progress">In Progress</span></td>
                    <td>
                      <span className="status-badge tone-red">Merge Conflict</span>{" "}
                      <span className="rules-next">Resolve merge conflicts</span>
                    </td>
                  </tr>
                  <tr>
                    <td className="rules-prio">3</td>
                    <td>CI checks state is <code>FAILURE</code> or <code>ERROR</code></td>
                    <td><span className="lane-pill lane-pill-in_progress">In Progress</span></td>
                    <td>
                      <span className="status-badge tone-red">CI Failing</span>{" "}
                      <span className="rules-next">Fix CI issues</span>
                    </td>
                  </tr>
                  <tr>
                    <td className="rules-prio">4a</td>
                    <td>
                      Unresolved threads (human or Copilot) or <code>Changes Requested</code>,{" "}
                      <strong>and</strong> a human reviewer has a pending re-review request
                    </td>
                    <td><span className="lane-pill lane-pill-waiting">Waiting / Blocked</span></td>
                    <td>
                      <span className="status-badge tone-neutral">Awaiting Re-review</span>{" "}
                      <span className="rules-next">Wait for re-review</span>
                    </td>
                  </tr>
                  <tr>
                    <td className="rules-prio">4b</td>
                    <td>
                      Unresolved threads (human or Copilot) or <code>Changes Requested</code>, with
                      no pending human re-review request
                    </td>
                    <td><span className="lane-pill lane-pill-in_progress">In Progress</span></td>
                    <td>
                      <span className="status-badge tone-amber">Changes Requested</span>{" "}
                      <span className="rules-or">or</span>{" "}
                      <span className="status-badge tone-amber">N Open Comment(s)</span>{" "}
                      <span className="rules-next">Respond to requested changes / open comments</span>
                    </td>
                  </tr>
                  <tr>
                    <td className="rules-prio">5</td>
                    <td>
                      At least one human <code>APPROVED</code> review (and no outstanding{" "}
                      <code>CHANGES_REQUESTED</code>)
                    </td>
                    <td><span className="lane-pill lane-pill-in_progress">In Progress</span></td>
                    <td>
                      <span className="status-badge tone-green">Approved</span>{" "}
                      <span className="rules-next">Merge PR</span>
                    </td>
                  </tr>
                  <tr>
                    <td className="rules-prio">6</td>
                    <td>Otherwise (open, ready, clean CI, no unresolved threads or approval yet)</td>
                    <td><span className="lane-pill lane-pill-waiting">Waiting / Blocked</span></td>
                    <td>
                      <span className="status-badge tone-neutral">Awaiting Review</span>{" "}
                      <span className="rules-next">Wait for review</span>
                    </td>
                  </tr>
                </tbody>
              </table>
              <p className="rules-footnote">
                Bots (except Copilot for review threads) and the <code>Infrastructure</code> team
                are ignored when checking pending review requests. Only human reviews count as
                decisive approvals or change requests.
              </p>
            </div>

            {/* PRs to Review */}
            <div className="rules-source-block">
              <div className="rules-source-title">
                <IconEye size={15} stroke={1.9} className="item-icon icon-review" />
                <h4>PRs to Review</h4>
                <span className="rules-source-hint">Open teammate PRs (priority order)</span>
              </div>
              <div className="rules-hidden-note">
                <strong>Hidden automatically when:</strong> authored by you · Draft PR · already
                approved by you (unless the author explicitly re-requested your review) · or
                you&apos;re uninvolved (not assigned, not requested, haven&apos;t reviewed) and
                another teammate is already assigned or has approved (with no changes requested).
              </div>
              <table className="rules-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Condition</th>
                    <th>Lane</th>
                    <th>Status / Next Step</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="rules-prio">1a</td>
                    <td>
                      You already submitted a review (<code>APPROVED</code>,{" "}
                      <code>CHANGES_REQUESTED</code>, or <code>COMMENTED</code>),{" "}
                      <strong>and</strong> you were re-requested or the author pushed new commits
                      after your latest review
                    </td>
                    <td><span className="lane-pill lane-pill-in_progress">In Progress</span></td>
                    <td>
                      <span className="status-badge tone-blue">Changes Made</span>{" "}
                      <span className="rules-next">Re-review new changes</span>
                    </td>
                  </tr>
                  <tr>
                    <td className="rules-prio">1b</td>
                    <td>
                      You already submitted a review, and no re-request or newer commits yet
                    </td>
                    <td><span className="lane-pill lane-pill-waiting">Waiting / Blocked</span></td>
                    <td>
                      <span className="status-badge tone-neutral">Awaiting Changes</span>{" "}
                      <span className="rules-next">Wait for author response</span>
                    </td>
                  </tr>
                  <tr>
                    <td className="rules-prio">2</td>
                    <td>You are assigned to the PR (self-assigned)</td>
                    <td><span className="lane-pill lane-pill-in_progress">In Progress</span></td>
                    <td>
                      <span className="status-badge tone-blue">Currently Reviewing</span>{" "}
                      <span className="rules-next">Finish review &amp; submit feedback</span>
                    </td>
                  </tr>
                  <tr>
                    <td className="rules-prio">3</td>
                    <td>Open &amp; unclaimed</td>
                    <td><span className="lane-pill">Not Started</span></td>
                    <td>
                      <span className="status-badge tone-neutral">Review Requested</span>{" "}
                      <span className="rules-or">or</span>{" "}
                      <span className="status-badge tone-neutral">Open for Review</span>{" "}
                      <span className="rules-next">Assign yourself &amp; start review</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Jira Tickets */}
            <div className="rules-source-block">
              <div className="rules-source-title">
                <IconBrandJira size={15} stroke={1.9} className="item-icon icon-jira" />
                <h4>Jira Tickets</h4>
                <span className="rules-source-hint">Mapped by Jira workflow status</span>
              </div>
              <table className="rules-table">
                <thead>
                  <tr>
                    <th>Jira Status</th>
                    <th>Lane</th>
                    <th>Next Step</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><code>Backlog</code> · <code>Selected for Development</code></td>
                    <td><span className="lane-pill">Not Started</span></td>
                    <td>Start work</td>
                  </tr>
                  <tr>
                    <td><code>In Progress</code></td>
                    <td><span className="lane-pill lane-pill-in_progress">In Progress</span></td>
                    <td>Keep working</td>
                  </tr>
                  <tr>
                    <td><code>On Hold</code></td>
                    <td><span className="lane-pill lane-pill-waiting">Waiting / Blocked</span></td>
                    <td>
                      Wait for SME / blocker{" "}
                      <span className="rules-muted">(hidden in Column View if a linked open PR exists)</span>
                    </td>
                  </tr>
                  <tr>
                    <td><code>QA In Progress</code></td>
                    <td><span className="lane-pill lane-pill-waiting">Waiting / Blocked</span></td>
                    <td>
                      Wait for PR review{" "}
                      <span className="rules-muted">(hidden in Column View if a linked open PR exists)</span>
                    </td>
                  </tr>
                  <tr>
                    <td><code>QA Complete</code></td>
                    <td><span className="lane-pill lane-pill-done">Done</span></td>
                    <td>Wait for prod release</td>
                  </tr>
                  <tr>
                    <td><code>Released</code> · <code>Closed</code></td>
                    <td><span className="status-badge tone-muted">Hidden</span></td>
                    <td>Removed from board automatically</td>
                  </tr>
                  <tr>
                    <td>Any other status</td>
                    <td><span className="lane-pill">Not Started</span></td>
                    <td>Review ticket status</td>
                  </tr>
                </tbody>
              </table>
              <p className="rules-footnote">
                <strong>Current sprint:</strong> Non-Icebox <strong>Not Started</strong> Jira
                tickets in the active sprint are counted in the <strong>Not Started</strong>{" "}
                column&apos;s <code>In Current Sprint</code> summary and appear in{" "}
                <strong>Focus View</strong> (excluding Epics). Within any group of Jira tickets,
                current sprint tickets always sort first. Jira sub-tasks can be toggled on or off
                in all views with <strong>Show: Sub-tasks</strong>.
              </p>
            </div>

            {/* Manual Todos */}
            <div className="rules-source-block">
              <div className="rules-source-title">
                <IconChecklist size={15} stroke={1.9} className="item-icon icon-todo" />
                <h4>Manual Todos</h4>
                <span className="rules-source-hint">Managed directly on the board</span>
              </div>
              <table className="rules-table">
                <thead>
                  <tr>
                    <th>Lane</th>
                    <th>Next Step</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><span className="lane-pill">Not Started</span></td>
                    <td>Start work</td>
                  </tr>
                  <tr>
                    <td><span className="lane-pill lane-pill-in_progress">In Progress</span></td>
                    <td>Continue &amp; finish</td>
                  </tr>
                  <tr>
                    <td><span className="lane-pill lane-pill-waiting">Waiting / Blocked</span></td>
                    <td>Follow up / unblock</td>
                  </tr>
                  <tr>
                    <td><span className="status-badge tone-green">Finish</span></td>
                    <td>Archives the todo (view or restore anytime from the Archive drawer)</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* 4. Focus View & PR Size Badges */}
          <section className="rules-section">
            <div className="rules-section-head">
              <span className="rules-step-num">4</span>
              <h3>Focus View &amp; PR Size Badges</h3>
            </div>

            <div className="rules-two-col">
              <div className="rules-detail-card">
                <h4>What Shows Up in Focus View</h4>
                <ul className="rules-list">
                  <li>
                    Includes all <strong>In Progress</strong> items, <strong>Not Started</strong>{" "}
                    Jira tickets in the <strong>current sprint</strong>, and any{" "}
                    <strong>My PRs</strong> in <strong>Done</strong> — excluding{" "}
                    <strong>Icebox</strong> items and Jira <strong>Epics</strong> (and Jira
                    sub-tasks when <strong>Show: Sub-tasks</strong> is off).
                  </li>
                  <li>
                    <strong>Ready to Merge</strong> group: your approved PRs waiting to be merged.
                  </li>
                  <li>
                    <strong>In Progress — Needs Your Action</strong> group: all other qualifying
                    In Progress items, sorted by Urgent → source → current sprint (Jira) → status
                    priority.
                  </li>
                  <li>
                    <strong>Not Started</strong> group: qualifying Not Started Jira tickets in the
                    current sprint, sorted by Urgent → current sprint → status priority.
                  </li>
                </ul>
              </div>

              <div className="rules-detail-card">
                <h4>PR Size Badges (S / M / L / XL)</h4>
                <p className="rules-small-text">
                  Calculated from <code>max(additions, deletions)</code> on{" "}
                  <strong>Not Started</strong> PRs to Review, excluding test files (
                  <code>tests/</code>, <code>test/</code>, <code>test_*.py</code>,{" "}
                  <code>*_test.py</code>, <code>conftest.py</code>) and lockfiles (
                  <code>*.lock</code>, <code>package-lock.json</code>, <code>yarn.lock</code>,{" "}
                  <code>pnpm-lock.yaml</code>).
                </p>
                <div className="rules-size-legend">
                  <span>
                    <span className="meta-tag size-badge size-s">S</span> ≤ 50 lines
                  </span>
                  <span>
                    <span className="meta-tag size-badge size-m">M</span> 51–250
                  </span>
                  <span>
                    <span className="meta-tag size-badge size-l">L</span> 251–1,000
                  </span>
                  <span>
                    <span className="meta-tag size-badge size-xl">XL</span> &gt; 1,000
                  </span>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
