import { IconAlertHexagon, IconBox } from "@tabler/icons-react";
import {
  LANES,
  SOURCES,
  type ColumnFilter,
  type Lane,
  type Source,
  type WorkItem,
} from "../types";
import { SourceIcon } from "./ItemIcon";
import { WorkItemCard } from "./WorkItemCard";

interface ColumnViewProps {
  items: WorkItem[];
  startedOnly: boolean;
  sourceFilter: ColumnFilter;
  onChangeSourceFilter: (source: ColumnFilter) => void;
  onSelectItem: (id: string) => void;
  onMoveTodo: (id: string, lane: Lane) => void;
  onArchiveTodo: (id: string) => void;
  onEditTodo: (item: WorkItem) => void;
}

const SOURCE_ORDER: Record<Source, number> = {
  my_prs: 0,
  prs_to_review: 1,
  jira: 2,
  manual_todos: 3,
};

function urgencyScore(item: WorkItem): number {
  const s = item.native_status.toLowerCase();
  if (s.includes("conflict") || s.includes("ci failing")) return 0;
  if (s.includes("changes requested") || s.includes("open comment")) return 1;
  if (s.includes("changes made") || s.includes("approved")) return 2;
  return 3;
}

export function ColumnView({
  items,
  startedOnly,
  sourceFilter,
  onChangeSourceFilter,
  onSelectItem,
  onMoveTodo,
  onArchiveTodo,
  onEditTodo,
}: ColumnViewProps) {
  const visibleLanes = startedOnly
    ? LANES.filter((lane) => lane.id !== "not_started")
    : LANES;

  const openPrIds = new Set(
    items
      .filter((i) => i.source === "my_prs" || i.source === "prs_to_review")
      .map((i) => i.id)
  );

  // Hide QA In Progress Jira tickets when a corresponding open PR exists
  const baseItems = items.filter((item) => {
    if (
      item.source === "jira" &&
      item.native_status.toLowerCase() === "qa in progress" &&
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
    (i) => i.urgent && (!startedOnly || i.lane !== "not_started")
  ).length;

  const iceboxCount = baseItems.filter(
    (i) => i.icebox && (!startedOnly || i.lane !== "not_started")
  ).length;

  const visibleCount = filteredItems.filter(
    (item) => !startedOnly || item.lane !== "not_started"
  ).length;

  return (
    <section className="column-view">
      <div className="filter-bar">
        <div className="filter-chips" role="group" aria-label="Filter by source">
          <button
            type="button"
            className={`filter-chip ${sourceFilter === "all" ? "active" : ""}`}
            onClick={() => onChangeSourceFilter("all")}
          >
            All
            <span className="chip-count">
              {baseItems.filter((i) => !startedOnly || i.lane !== "not_started").length}
            </span>
          </button>
          {SOURCES.map((src) => {
            const count = baseItems.filter(
              (i) => i.source === src.id && (!startedOnly || i.lane !== "not_started")
            ).length;
            return (
              <button
                key={src.id}
                type="button"
                className={`filter-chip ${sourceFilter === src.id ? "active" : ""}`}
                onClick={() => onChangeSourceFilter(src.id)}
              >
                <SourceIcon source={src.id} size={14} />
                {src.shortLabel}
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
        <span className="filter-summary">
          Showing {visibleCount} {visibleCount === 1 ? "item" : "items"}
        </span>
      </div>

      <div
        className="columns-grid"
        style={{
          gridTemplateColumns: `repeat(${visibleLanes.length}, minmax(260px, 1fr))`,
        }}
      >
        {visibleLanes.map((lane) => {
          const colItems = filteredItems
            .filter((item) => item.lane === lane.id)
            .sort((a, b) => {
              const sourceDiff = SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source];
              if (sourceDiff !== 0) return sourceDiff;
              return urgencyScore(a) - urgencyScore(b);
            });

          const regularItems = colItems.filter((item) => !item.icebox);
          const iceboxItems = colItems.filter((item) => item.icebox);
          const urgentColCount = colItems.filter((item) => item.urgent).length;

          return (
            <div key={lane.id} className="board-column">
              <div className={`grid-col-header lane-${lane.id}`}>
                <span>{lane.label}</span>
                {lane.id === "in_progress" ? (
                  <span className="col-count col-count-summary">
                    <span>{regularItems.length} To Do</span>
                    <span className="col-count-sep" aria-hidden="true">
                      •
                    </span>
                    <span className={urgentColCount > 0 ? "col-count-urgent" : undefined}>
                      {urgentColCount} Urgent
                    </span>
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
    </section>
  );
}
