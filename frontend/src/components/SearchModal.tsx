import { IconSearch, IconX } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { searchWorkItems, type DescriptionSnippet } from "../search";
import { statusBadgeTone, type Lane, type WorkItem } from "../types";
import { ItemIcon } from "./ItemIcon";

interface SearchModalProps {
  open: boolean;
  items: WorkItem[];
  onClose: () => void;
  onSelectItem: (id: string) => void;
}

const LANE_SHORT_LABELS: Record<Lane, string> = {
  not_started: "Not Started",
  in_progress: "In Progress",
  waiting: "Waiting",
  done: "Done",
};

function SnippetText({ snippet }: { snippet: DescriptionSnippet }) {
  const { text, matchStart, matchEnd } = snippet;
  const before = text.slice(0, matchStart);
  const match = text.slice(matchStart, matchEnd);
  const after = text.slice(matchEnd);
  return (
    <div className="search-snippet">
      {before}
      {match && <mark className="search-highlight">{match}</mark>}
      {after}
    </div>
  );
}

export function SearchModal({
  open,
  items,
  onClose,
  onSelectItem,
}: SearchModalProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const results = useMemo(() => searchWorkItems(items, query), [items, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      // Focus input on next frame so browser doesn't swallow the keystroke
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (activeIndex >= results.length && results.length > 0) {
      setActiveIndex(results.length - 1);
    }
  }, [activeIndex, results.length]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-result-index="${activeIndex}"]`
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const isCtrlNav = e.ctrlKey && !e.metaKey && !e.altKey;
      const keyLower = e.key.toLowerCase();
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === "ArrowDown" || (isCtrlNav && keyLower === "n")) {
        e.preventDefault();
        setActiveIndex((prev) =>
          results.length === 0 ? 0 : (prev + 1) % results.length
        );
      } else if (e.key === "ArrowUp" || (isCtrlNav && keyLower === "p")) {
        e.preventDefault();
        setActiveIndex((prev) =>
          results.length === 0 ? 0 : (prev - 1 + results.length) % results.length
        );
      } else if (e.key === "Enter") {
        const chosen = results[activeIndex];
        if (chosen) {
          e.preventDefault();
          onSelectItem(chosen.item.id);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, results, activeIndex, onClose, onSelectItem]);

  if (!open) return null;

  return (
    <div className="modal-backdrop search-backdrop" onClick={onClose}>
      <div
        className="search-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Search work items"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="search-input-row">
          <IconSearch size={17} stroke={2} className="search-input-icon" />
          <input
            ref={inputRef}
            type="text"
            className="search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search PRs, Jira tickets, titles, descriptions…"
            aria-label="Search PRs, Jira tickets, titles, descriptions"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              className="search-clear-btn"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
            >
              <IconX size={14} stroke={2} />
            </button>
          )}
          <kbd className="kbd-hint">ESC</kbd>
        </div>

        <div className="search-results" ref={listRef} role="listbox">
          {results.length === 0 ? (
            <div className="search-empty">
              No matching work items for &ldquo;{query.trim()}&rdquo;.
            </div>
          ) : (
            results.map((res, idx) => {
              const { item, snippet } = res;
              const isActive = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  data-result-index={idx}
                  className={`search-result ${isActive ? "search-result-active" : ""}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => onSelectItem(item.id)}
                >
                  <div className="search-result-main">
                    <div className="search-result-left">
                      <ItemIcon item={item} size={16} />
                      {item.key && <span className="search-result-key">{item.key}</span>}
                      {item.jira_key && item.source !== "jira" && (
                        <span className="link-chip">{item.jira_key}</span>
                      )}
                      <span className="search-result-title">{item.title}</span>
                    </div>

                    <div className="search-result-right">
                      <span className={`status-badge ${statusBadgeTone(item.native_status)}`}>
                        {item.native_status}
                      </span>
                      <span className={`lane-pill lane-pill-${item.lane}`}>
                        {LANE_SHORT_LABELS[item.lane]}
                      </span>
                    </div>
                  </div>

                  {snippet && <SnippetText snippet={snippet} />}
                </button>
              );
            })
          )}
        </div>

        <div className="search-footer">
          <div className="search-hints">
            <span>
              <kbd className="kbd-hint">↑↓</kbd> /{" "}
              <kbd className="kbd-hint">^N^P</kbd> navigate
            </span>
            <span>
              <kbd className="kbd-hint">↵</kbd> open
            </span>
            <span>
              <kbd className="kbd-hint">esc</kbd> close
            </span>
          </div>
          <span className="search-count">
            {results.length} {results.length === 1 ? "item" : "items"}
          </span>
        </div>
      </div>
    </div>
  );
}
