import type { WorkItem } from "./types";

export interface JumplistEntry {
  id: string;
  fallbackItem?: WorkItem;
}

export interface JumplistState {
  entries: JumplistEntry[];
  index: number;
}

const STORAGE_KEY_JUMPLIST = "wodash_jumplist";
const MAX_JUMPLIST_ENTRIES = 100;

export function loadJumplist(): JumplistState {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY_JUMPLIST);
    if (!raw) return { entries: [], index: -1 };
    const parsed = JSON.parse(raw) as Partial<JumplistState>;
    if (!Array.isArray(parsed.entries)) return { entries: [], index: -1 };
    const entries = parsed.entries.filter(
      (entry): entry is JumplistEntry => Boolean(entry && typeof entry.id === "string")
    );
    if (entries.length === 0) return { entries: [], index: -1 };
    const rawIndex = typeof parsed.index === "number" ? parsed.index : entries.length - 1;
    const index = Math.max(0, Math.min(rawIndex, entries.length - 1));
    return { entries, index };
  } catch {
    return { entries: [], index: -1 };
  }
}

export function saveJumplist(state: JumplistState): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY_JUMPLIST, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

export function pushJumplistEntry(
  state: JumplistState,
  id: string,
  fallbackItem?: WorkItem
): JumplistState {
  if (state.index >= 0 && state.entries[state.index]?.id === id) {
    if (fallbackItem && !state.entries[state.index].fallbackItem) {
      const entries = state.entries.slice();
      entries[state.index] = { id, fallbackItem };
      return { entries, index: state.index };
    }
    return state;
  }
  const base = state.index >= 0 ? state.entries.slice(0, state.index + 1) : [];
  const nextEntry: JumplistEntry = fallbackItem ? { id, fallbackItem } : { id };
  const appended = [...base, nextEntry];
  const trimmed =
    appended.length > MAX_JUMPLIST_ENTRIES
      ? appended.slice(appended.length - MAX_JUMPLIST_ENTRIES)
      : appended;
  return {
    entries: trimmed,
    index: trimmed.length - 1,
  };
}
