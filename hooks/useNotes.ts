"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { getServerTodaySnapshot, getTodaySnapshot, subscribeToday } from "@/lib/clock";
import {
  draftFromNote,
  effectiveDate,
  emptyDraft,
  EMPTY_NOTES,
  newNoteId,
  setDraftText,
  sortNotes,
  type NoteErrors,
  type NoteField,
} from "@/lib/notes";
import { performAddNote, performDeleteNote, performEditNote, type NoteOutcome } from "@/lib/notes-actions";
import type { NotesNoticeKind } from "@/lib/notes-messages";
import { filterNotes, type NoteTypeFilter } from "@/lib/notes-search";
import {
  getNotesSnapshot,
  getNotesStorage,
  getServerNotesSnapshot,
  interpretNotesSnapshot,
  notifyNotesChanged,
  subscribeNotes,
  type NotesLoadErrorReason,
} from "@/lib/notes-storage";
import type { Note, NoteDraft, NoteTextField, NoteType } from "@/types/notes";
import type { DayKey } from "@/types/restart";

export type NotesNotice = { target: "create" | "list"; kind: NotesNoticeKind };

export type DraftHandlers = {
  setTitle: (value: string) => void;
  setDate: (value: string) => void;
  setText: (field: NoteTextField, value: string) => void;
};

export type NotesState =
  | { phase: "loading" }
  | { phase: "error"; reason: NotesLoadErrorReason; retryAttempts: number; retry: () => void }
  | {
      phase: "ready";
      today: DayKey;
      /** 絞り込み・検索後の一覧（新しい順） */
      notes: Note[];
      total: number;
      typeFilter: NoteTypeFilter;
      setTypeFilter: (value: NoteTypeFilter) => void;
      query: string;
      setQuery: (value: string) => void;
      notice: NotesNotice | null;
      create: DraftHandlers & {
        draft: NoteDraft;
        date: DayKey;
        errors: NoteErrors;
        setType: (type: NoteType) => void;
        submit: () => void;
      };
      edit:
        | (DraftHandlers & {
            id: string;
            draft: NoteDraft;
            errors: NoteErrors;
            setRemainingDone: (value: boolean) => void;
            save: () => void;
            cancel: () => void;
          })
        | null;
      startEdit: (id: string) => void;
      deletingId: string | null;
      requestDelete: (id: string) => void;
      cancelDelete: () => void;
      confirmDelete: () => void;
    };

type Editing = { id: string; draft: NoteDraft; errors: NoteErrors };

function withoutError(errors: NoteErrors, field: NoteField): NoteErrors {
  if (!(field in errors)) return errors;
  const next = { ...errors };
  delete next[field];
  return next;
}

/** /notes の状態と操作。検証・保存・検索は lib/ の関数に任せる */
export function useNotes(): NotesState {
  const snapshot = useSyncExternalStore(subscribeNotes, getNotesSnapshot, getServerNotesSnapshot);
  const today = useSyncExternalStore(subscribeToday, getTodaySnapshot, getServerTodaySnapshot);
  const load = useMemo(() => interpretNotesSnapshot(snapshot), [snapshot]);

  const [draft, setDraft] = useState<NoteDraft>(() => emptyDraft());
  const [errors, setErrors] = useState<NoteErrors>({});
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<NoteTypeFilter>("all");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<NotesNotice | null>(null);
  const [retryAttempts, setRetryAttempts] = useState(0);

  // 画面を移動すると（cacheComponents で状態が残るため）削除の確認だけ閉じる。入力途中の内容は残す
  useEffect(() => () => setDeletingId(null), []);

  const sorted = useMemo(() => (load.status === "ready" ? sortNotes(load.data.notes) : []), [load]);
  const visible = useMemo(() => filterNotes(sorted, typeFilter, query), [sorted, typeFilter, query]);

  if (load.status === "loading" || today === null) return { phase: "loading" };

  if (load.status === "error") {
    return {
      phase: "error",
      reason: load.reason,
      retryAttempts,
      retry: () => {
        setRetryAttempts((n) => n + 1);
        setNotice({ target: "list", kind: "reloaded" });
        notifyNotesChanged();
      },
    };
  }

  const context = {
    data: load.status === "ready" ? load.data : EMPTY_NOTES,
    raw: load.status === "ready" ? load.raw : null,
    getStorage: getNotesStorage,
  };

  /** 保存結果の反映。成功・別タブ変更のときだけ表示を読み直す（失敗時は表示も入力もそのまま） */
  function apply(target: NotesNotice["target"], outcome: NoteOutcome, savedKind: NotesNoticeKind, onSaved: () => void) {
    switch (outcome.kind) {
      case "saved":
        onSaved();
        setNotice({ target, kind: savedKind });
        notifyNotesChanged();
        break;
      case "conflict":
        setNotice({ target, kind: "conflict" });
        notifyNotesChanged();
        break;
      case "saveFailed":
        setNotice({ target, kind: "saveFailed" });
        break;
      case "invalid":
        setNotice({ target, kind: "invalid" });
        break;
    }
  }

  const editingNote = editing ? context.data.notes.find((n) => n.id === editing.id) : undefined;

  return {
    phase: "ready",
    today,
    notes: visible,
    total: sorted.length,
    typeFilter,
    setTypeFilter,
    query,
    setQuery,
    notice,
    create: {
      draft,
      date: effectiveDate(draft, today),
      errors,
      setType: (type) => {
        setDraft((d) => ({ ...d, type }));
        setErrors({});
      },
      setTitle: (value) => {
        setDraft((d) => ({ ...d, title: value }));
        setErrors((e) => withoutError(e, "title"));
      },
      setDate: (value) => {
        setDraft((d) => ({ ...d, date: value }));
        setErrors((e) => withoutError(e, "date"));
      },
      setText: (field, value) => {
        setDraft((d) => setDraftText(d, field, value));
        setErrors((e) => withoutError(e, field));
      },
      submit: () => {
        setNotice(null);
        const outcome = performAddNote({
          ...context,
          draft,
          today: getTodaySnapshot(),
          nowIso: new Date().toISOString(),
          id: newNoteId(),
        });
        if (outcome.kind === "invalid") setErrors(outcome.errors);
        apply("create", outcome, "saved", () => {
          setDraft(emptyDraft(draft.type));
          setErrors({});
        });
      },
    },
    edit:
      editing && editingNote
        ? {
            id: editing.id,
            draft: editing.draft,
            errors: editing.errors,
            setTitle: (value) =>
              setEditing((s) => s && { ...s, draft: { ...s.draft, title: value }, errors: withoutError(s.errors, "title") }),
            setDate: (value) =>
              setEditing((s) => s && { ...s, draft: { ...s.draft, date: value }, errors: withoutError(s.errors, "date") }),
            setText: (field, value) =>
              setEditing((s) => s && { ...s, draft: setDraftText(s.draft, field, value), errors: withoutError(s.errors, field) }),
            setRemainingDone: (value) => setEditing((s) => s && { ...s, draft: { ...s.draft, remainingDone: value } }),
            save: () => {
              setNotice(null);
              const outcome = performEditNote({
                ...context,
                id: editing.id,
                draft: editing.draft,
                today: getTodaySnapshot(),
                nowIso: new Date().toISOString(),
              });
              if (outcome.kind === "invalid") setEditing({ ...editing, errors: outcome.errors });
              apply("list", outcome, "updated", () => setEditing(null));
            },
            cancel: () => setEditing(null),
          }
        : null,
    startEdit: (id) => {
      const note = context.data.notes.find((n) => n.id === id);
      if (!note) return;
      setNotice(null);
      setDeletingId(null);
      setEditing({ id, draft: draftFromNote(note), errors: {} });
    },
    deletingId: deletingId && context.data.notes.some((n) => n.id === deletingId) ? deletingId : null,
    requestDelete: (id) => {
      setNotice(null);
      setDeletingId(id);
    },
    cancelDelete: () => setDeletingId(null),
    confirmDelete: () => {
      if (!deletingId) return;
      setNotice(null);
      const outcome = performDeleteNote({ ...context, id: deletingId });
      apply("list", outcome, "deleted", () => {
        setDeletingId(null);
        if (editing?.id === deletingId) setEditing(null);
      });
    },
  };
}
