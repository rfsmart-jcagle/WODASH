import { useEffect, useState, type FormEvent } from "react";
import type { Lane, WorkItem } from "../types";

interface TodoModalProps {
  open: boolean;
  editingItem: WorkItem | null;
  onClose: () => void;
  onSubmit: (data: {
    id?: string;
    title: string;
    notes: string;
    url: string | null;
    lane: Lane;
  }) => Promise<void>;
}

export function TodoModal({ open, editingItem, onClose, onSubmit }: TodoModalProps) {
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [url, setUrl] = useState("");
  const [lane, setLane] = useState<Lane>("not_started");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingItem) {
      setTitle(editingItem.title);
      setNotes((editingItem.metadata.notes as string) || "");
      setUrl(editingItem.url || "");
      setLane(editingItem.lane === "done" ? "in_progress" : editingItem.lane);
    } else {
      setTitle("");
      setNotes("");
      setUrl("");
      setLane("not_started");
    }
  }, [open, editingItem]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      await onSubmit({
        id: editingItem?.id,
        title: title.trim(),
        notes: notes.trim(),
        url: url.trim() || null,
        lane,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{editingItem ? "Edit Manual Todo" : "New Manual Todo"}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-form">
          <label className="field">
            <span>Title</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Idea, experiment, or side project…"
              required
              autoFocus
            />
          </label>

          <label className="field">
            <span>Lane</span>
            <select value={lane} onChange={(e) => setLane(e.target.value as Lane)}>
              <option value="not_started">Not Started</option>
              <option value="in_progress">In Progress</option>
              <option value="waiting">Waiting / Blocked</option>
            </select>
          </label>

          <label className="field">
            <span>Link (optional)</span>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…"
            />
          </label>

          <label className="field">
            <span>Notes (optional)</span>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Context, next step, or links…"
            />
          </label>

          <div className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving || !title.trim()}>
              {saving ? "Saving…" : editingItem ? "Save Changes" : "Add Todo"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
