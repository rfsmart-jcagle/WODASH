import {
  IconAlertHexagon,
  IconAsterisk,
  IconBolt,
  IconBox,
  IconBrandGithub,
  IconBrandJira,
  IconInfoCircle,
} from "@tabler/icons-react";
import { useState } from "react";
import { partitionIcebox, sortLaneItems } from "../sorting";
import {
  isEpic,
  isInCurrentSprint,
  isSubtask,
  LANES,
  SOURCES,
  type ColumnFilter,
  type Lane,
  type Source,
  type WorkItem,
} from "../types";
import { SourceIcon } from "./ItemIcon";
import { RulesDialog } from "./RulesDialog";
import { WorkItemCard } from "./WorkItemCard";

const COLUMN_FILTER_LABELS: Record<Source, string> = {
  jira: "Jira Tickets",
  my_prs: "GitHub PRs",
  prs_to_review: "PRs to Review",
  manual_todos: "Todos",
};

function renderFilterIcon(source: Source) {
  if (source === "jira") {
    return <IconBrandJira size={14} stroke={1.9} className="item-icon icon-jira" />;
  }
  if (source === "my_prs") {
    return <IconBrandGithub size={14} stroke={1.9} className="item-icon icon-github" />;
  }
  return <SourceIcon source={source} size={14} />;
}

interface ColumnViewProps {
  items: WorkItem[];
  showNotStarted: boolean;
  showDone: boolean;
  showSubtasks: boolean;
  sourceFilter: ColumnFilter;
  onChangeSourceFilter: (source: ColumnFilter) => void;
  onSelectItem: (id: string) => void;
  onMoveTodo: (id: string, lane: Lane) => void;
  onArchiveTodo: (id: string) => void;
  onEditTodo: (item: WorkItem) => void;
}

export function ColumnView({
  items,
  showNotStarted,
  showDone,
  showSubtasks,
  sourceFilter,
  onChangeSourceFilter,
  onSelectItem,
  onMoveTodo,
  onArchiveTodo,
  onEditTodo,
}: ColumnViewProps) {
  const [rulesOpen, setRulesOpen] = useState(false);

  const isLaneVisible = (lane: Lane) =>
    (showNotStarted || lane !== "not_started") && (showDone || lane !== "done");

  const visibleLanes = LANES.filter((lane) => isLaneVisible(lane.id));

  const openPrIds = new Set(
    items
      .filter((i) => i.source === "my_prs" || i.source === "prs_to_review")
      .map((i) => i.id)
  );

  // Hide Jira sub-tasks when toggled off, and hide Waiting / Blocked Jira tickets
  // when a corresponding open PR exists so the linked PR(s) are shown instead
  const baseItems = items.filter((item) => {
    if (!showSubtasks && isSubtask(item)) {
      return false;
    }
    if (
      item.source === "jira" &&
      item.lane === "waiting" &&
      item.linked_ids.some((lid) => openPrIds.has(lid))
    ) {
      return false;
    }
    return true;
  });

  const filteredItems =
    sourceFilter === "all"
      ? baseItems
      : sourceFilter === "urgent"
        ? baseItems.filter((item) => item.urgent)
        : sourceFilter === "icebox"
          ? baseItems.filter((item) => item.icebox)
          : baseItems.filter((item) => item.source === sourceFilter);

  const urgentCount = baseItems.filter(
    (i) => i.urgent && isLaneVisible(i.lane)
  ).length;

  const iceboxCount = baseItems.filter(
    (i) => i.icebox && isLaneVisible(i.lane)
  ).length;

  const visibleCount = filteredItems.filter((item) => isLaneVisible(item.lane)).length;

  return (
    <section className="column-view">
      <div className="filter-bar">
        <div className="filter-chips" role="group" aria-label="Filter by source">
          <button
            type="button"
            className={`filter-chip ${sourceFilter === "all" ? "active" : ""}`}
            onClick={() => onChangeSourceFilter("all")}
          >
            <IconAsterisk size={14} stroke={2.1} className="item-icon icon-all" />
            All
            <span className="chip-count">
              {baseItems.filter((i) => isLaneVisible(i.lane)).length}
            </span>
          </button>
          {SOURCES.map((src) => {
            const count = baseItems.filter(
              (i) => i.source === src.id && isLaneVisible(i.lane)
            ).length;
            return (
              <button
                key={src.id}
                type="button"
                className={`filter-chip ${sourceFilter === src.id ? "active" : ""}`}
                onClick={() => onChangeSourceFilter(src.id)}
              >
                {renderFilterIcon(src.id)}
                {COLUMN_FILTER_LABELS[src.id]}
                <span className="chip-count">{count}</span>
              </button>
            );
          })}
          <button
            type="button"
            className={`filter-chip filter-chip-urgent ${sourceFilter === "urgent" ? "active" : ""}`}
            onClick={() => onChangeSourceFilter("urgent")}
          >
            <IconAlertHexagon size={14} stroke={2} className="item-icon icon-urgent" />
            Urgent
            <span className="chip-count">{urgentCount}</span>
          </button>
          <button
            type="button"
            className={`filter-chip filter-chip-icebox ${sourceFilter === "icebox" ? "active" : ""}`}
            onClick={() => onChangeSourceFilter("icebox")}
          >
            <IconBox size={14} stroke={2} className="item-icon icon-icebox" />
            Icebox
            <span className="chip-count">{iceboxCount}</span>
          </button>
        </div>
        <div className="filter-summary-group">
          <span className="filter-summary">
            Showing {visibleCount} {visibleCount === 1 ? "item" : "items"}
          </span>
          <button
            type="button"
            className="rules-info-btn"
            onClick={() => setRulesOpen(true)}
            aria-label="Workflow and display rules"
            data-tooltip-id="wodash-tooltip"
            data-tooltip-content="Workflow & display rules"
          >
            <IconInfoCircle size={15} stroke={1.9} />
          </button>
        </div>
      </div>

      <div
        className="columns-grid"
        data-visible-cols={visibleLanes.length}
        style={{
          gridTemplateColumns: `repeat(${visibleLanes.length}, minmax(0, 1fr))`,
        }}
      >
        {visibleLanes.map((lane) => {
          const colItems = sortLaneItems(
            filteredItems.filter((item) => item.lane === lane.id),
            lane.id
          );

          const { regularItems: nonIceboxItems, iceboxItems } = partitionIcebox(colItems);
          const isInProgress = lane.id === "in_progress";
          const regularItems = isInProgress
            ? nonIceboxItems.filter((item) => !isEpic(item))
            : nonIceboxItems;
          const epicItems = isInProgress
            ? nonIceboxItems.filter((item) => isEpic(item))
            : [];
          const urgentColCount = colItems.filter((item) => item.urgent).length;
          const currentSprintColCount =
            lane.id === "not_started"
              ? nonIceboxItems.filter((item) => isInCurrentSprint(item)).length
              : 0;

          return (
            <div key={lane.id} className="board-column">
              <div className={`grid-col-header lane-${lane.id}`}>
                <span>{lane.label}</span>
                {lane.id === "in_progress" ? (
                  <span className="col-count col-count-summary">
                    <span>{regularItems.length} To Do</span>
                    {urgentColCount > 0 && (
                      <>
                        <span className="col-count-sep" aria-hidden="true">
                          •
                        </span>
                        <span className="col-count-urgent">
                          {urgentColCount} Urgent
                        </span>
                      </>
                    )}
                    <span className="col-count-sep" aria-hidden="true">
                      •
                    </span>
                    <span>{colItems.length} Total</span>
                  </span>
                ) : lane.id === "not_started" ? (
                  <span className="col-count col-count-summary">
                    <span>{currentSprintColCount} In Current Sprint</span>
                    {urgentColCount > 0 && (
                      <>
                        <span className="col-count-sep" aria-hidden="true">
                          •
                        </span>
                        <span className="col-count-urgent">
                          {urgentColCount} Urgent
                        </span>
                      </>
                    )}
                    <span className="col-count-sep" aria-hidden="true">
                      •
                    </span>
                    <span>{colItems.length} Total</span>
                  </span>
                ) : (
                  <span className="col-count">{colItems.length}</span>
                )}
              </div>

              <div className="column-cards">
                {colItems.length === 0 ? (
                  <div className="cell-empty">—</div>
                ) : (
                  <>
                    {regularItems.map((item) => (
                      <WorkItemCard
                        key={item.id}
                        item={item}
                        showLinkedJira={false}
                        onSelectItem={onSelectItem}
                        onMoveTodo={onMoveTodo}
                        onArchiveTodo={onArchiveTodo}
                        onEditTodo={onEditTodo}
                      />
                    ))}
                    {epicItems.length > 0 && (
                      <div className="epics-section">
                        <div className="epics-divider">
                          <span className="epics-divider-label">
                            <IconBolt size={12} stroke={2} /> Epics
                          </span>
                        </div>
                        {epicItems.map((item) => (
                          <WorkItemCard
                            key={item.id}
                            item={item}
                            showLinkedJira={false}
                            onSelectItem={onSelectItem}
                            onMoveTodo={onMoveTodo}
                            onArchiveTodo={onArchiveTodo}
                            onEditTodo={onEditTodo}
                          />
                        ))}
                      </div>
                    )}
                    {iceboxItems.length > 0 && (
                      <div className="icebox-section">
                        <div className="icebox-divider">
                          <span className="icebox-divider-label">
                            <IconBox size={12} stroke={2} /> Icebox
                          </span>
                        </div>
                        {iceboxItems.map((item) => (
                          <WorkItemCard
                            key={item.id}
                            item={item}
                            showLinkedJira={false}
                            onSelectItem={onSelectItem}
                            onMoveTodo={onMoveTodo}
                            onArchiveTodo={onArchiveTodo}
                            onEditTodo={onEditTodo}
                          />
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <RulesDialog open={rulesOpen} onClose={() => setRulesOpen(false)} />
    </section>
  );
}
