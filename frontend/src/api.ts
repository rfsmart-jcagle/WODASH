import type { DashboardSnapshot, ItemDetailResponse, Lane, ManualTodo } from "./types";

export async function fetchSnapshot(): Promise<DashboardSnapshot> {
  const res = await fetch("/api/snapshot");
  if (!res.ok) throw new Error(`Failed to fetch snapshot (${res.status})`);
  return res.json();
}

export async function triggerRefresh(): Promise<DashboardSnapshot> {
  const res = await fetch("/api/refresh", { method: "POST" });
  if (!res.ok) throw new Error(`Refresh failed (${res.status})`);
  return res.json();
}

export async function fetchItemDetail(
  itemId: string,
  fresh = false
): Promise<ItemDetailResponse> {
  const encoded = encodeURIComponent(itemId);
  const query = fresh ? "?fresh=true" : "";
  const res = await fetch(`/api/items/${encoded}/detail${query}`);
  if (!res.ok) {
    let msg = `Failed to load item details (${res.status})`;
    try {
      const err = await res.json();
      if (err.detail) msg = String(err.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json();
}

export async function createTodo(payload: {
  title: string;
  notes: string;
  url: string | null;
  lane: Lane;
}): Promise<ManualTodo> {
  const res = await fetch("/api/todos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Failed to create todo (${res.status})`);
  return res.json();
}

export async function updateTodo(
  id: string,
  patch: Partial<{
    title: string;
    notes: string;
    url: string | null;
    lane: Lane;
    archived: boolean;
  }>
): Promise<ManualTodo> {
  const res = await fetch(`/api/todos/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`Failed to update todo (${res.status})`);
  return res.json();
}

export async function deleteTodo(id: string): Promise<void> {
  const res = await fetch(`/api/todos/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`Failed to delete todo (${res.status})`);
}

export async function setItemUrgent(
  itemId: string,
  urgent: boolean
): Promise<{ id: string; urgent: boolean; icebox: boolean }> {
  const res = await fetch(`/api/items/${encodeURIComponent(itemId)}/urgent`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ urgent }),
  });
  if (!res.ok) throw new Error(`Failed to update urgent state (${res.status})`);
  return res.json();
}

export async function setItemIcebox(
  itemId: string,
  icebox: boolean
): Promise<{ id: string; urgent: boolean; icebox: boolean }> {
  const res = await fetch(`/api/items/${encodeURIComponent(itemId)}/icebox`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ icebox }),
  });
  if (!res.ok) throw new Error(`Failed to update icebox state (${res.status})`);
  return res.json();
}

// export function subscribeSnapshots(
//   onSnapshot: (snapshot: DashboardSnapshot) => void,
//   onConnectionChange?: (connected: boolean) => void
// ): () => void {
//   const es = new EventSource("/api/events");

//   es.addEventListener("open", () => {
//     onConnectionChange?.(true);
//   });

//   es.addEventListener("snapshot", (event) => {
//     try {
//       const parsed: DashboardSnapshot = JSON.parse((event as MessageEvent).data);
//       onSnapshot(parsed);
//       onConnectionChange?.(true);
//     } catch {
//       // ignore malformed event
//     }
//   });

//   es.addEventListener("error", () => {
//     onConnectionChange?.(false);
//   });

//   return () => {
//     es.close();
//   };
// }
