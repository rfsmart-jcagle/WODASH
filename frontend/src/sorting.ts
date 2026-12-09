import { isInCurrentSprint, type Lane, type Source, type WorkItem } from "./types";

const SOURCE_ORDER: Record<Source, number> = {
  my_prs: 0,
  prs_to_review: 1,
  jira: 2,
  manual_todos: 3,
};

const URGENT_TOP_LANES: ReadonlySet<Lane> = new Set<Lane>(["in_progress", "not_started"]);

function statusPriorityScore(item: WorkItem): number {
  const s = item.native_status.toLowerCase();
  if (s.includes("conflict") || s.includes("ci failing")) return 0;
  if (s.includes("changes requested") || s.includes("open comment")) return 1;
  if (s.includes("changes made") || s.includes("approved")) return 2;
  return 3;
}

export function sortLaneItems(items: WorkItem[], lane: Lane): WorkItem[] {
  const prioritizeUrgent = URGENT_TOP_LANES.has(lane);
  return [...items].sort((a, b) => {
    if (prioritizeUrgent && a.urgent !== b.urgent) {
      return a.urgent ? -1 : 1;
    }
    const sourceDiff = SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source];
    if (sourceDiff !== 0) return sourceDiff;
    if (a.source === "jira" && b.source === "jira") {
      const aSprint = isInCurrentSprint(a);
      const bSprint = isInCurrentSprint(b);
      if (aSprint !== bSprint) {
        return aSprint ? -1 : 1;
      }
    }
    return statusPriorityScore(a) - statusPriorityScore(b);
  });
}

export function partitionIcebox(items: WorkItem[]): {
  regularItems: WorkItem[];
  iceboxItems: WorkItem[];
} {
  const regularItems: WorkItem[] = [];
  const iceboxItems: WorkItem[] = [];
  for (const item of items) {
    if (item.icebox) {
      iceboxItems.push(item);
    } else {
      regularItems.push(item);
    }
  }
  return { regularItems, iceboxItems };
}
