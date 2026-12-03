"use client";

import { useEffect, useState } from "react";
import { api, type Note } from "@/lib/api";

/** Personal knowledge management: private notes on one graph entity. */
export default function NotesPanel({ nodeId }: { nodeId: string }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState("");
  const [err, setErr] = useState("");

  const reload = () => api.listNotes(nodeId).then(setNotes).catch(() => {});

  useEffect(() => {
    if (!nodeId) return;
    setNotes([]);
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId]);

  const add = async () => {
    const body = draft.trim();
    if (!body) return;
    setErr("");
    try {
      await api.createNote(nodeId, { body });
      setDraft("");
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save note");
    }
  };

  const saveEdit = async (id: string) => {
    const body = editBody.trim();
    if (!body) return;
    setErr("");
    try {
      await api.updateNote(nodeId, id, { body });
      setEditingId(null);
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not update note");
    }
  };

  const remove = async (id: string) => {
    setErr("");
    try {
      await api.deleteNote(nodeId, id);
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not delete note");
    }
  };

  return (
    <div className="card">
      <h3>My notes · {notes.length}</h3>
      <p className="tiny">Private observations only you can see. Never shared.</p>
      {err && <div className="err">{err}</div>}
      {notes.length === 0 ? (
        <p className="empty">No notes yet — record your first observation below.</p>
      ) : (
        <ul className="list">
          {notes.map((n) => (
            <li key={n.id}>
              {editingId === n.id ? (
                <span className="grow">
                  <textarea
                    value={editBody}
                    onChange={(e) => setEditBody(e.target.value)}
                    rows={3}
                    style={{ width: "100%", font: "inherit" }}
                  />
                  <span className="row mt">
                    <button className="btn-primary btn-sm" onClick={() => saveEdit(n.id)}>
                      Save
                    </button>
                    <button className="btn-sm" onClick={() => setEditingId(null)}>
                      Cancel
                    </button>
                  </span>
                </span>
              ) : (
                <>
                  <span className="grow" style={{ whiteSpace: "pre-wrap" }}>
                    {n.body}
                    <br />
                    <span className="tiny">
                      {new Date(n.updated_at).toLocaleString()}
                      {n.updated_at !== n.created_at ? " · edited" : ""}
                    </span>
                  </span>
                  <button
                    className="btn-sm"
                    onClick={() => {
                      setEditingId(n.id);
                      setEditBody(n.body);
                    }}
                  >
                    Edit
                  </button>
                  <button className="btn-sm" onClick={() => remove(n.id)}>
                    Delete
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="mt">
        <textarea
          placeholder="Add a private observation…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          style={{ width: "100%", font: "inherit" }}
        />
        <div className="row mt">
          <button className="btn-primary btn-sm" onClick={add} disabled={!draft.trim()}>
            Add note
          </button>
        </div>
      </div>
    </div>
  );
}
