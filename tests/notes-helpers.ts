import { emptyDraft } from "@/lib/notes";
import type { DevNote, ErrorNote, LearnNote, NoteDraft, NotesData } from "@/types/notes";

export const NOW = "2026-11-26T03:00:00.000Z";

export function errorNote(overrides: Partial<ErrorNote> = {}): ErrorNote {
  return {
    id: "e1",
    type: "error",
    title: "型エラー",
    date: "2026-11-20",
    createdAt: "2026-11-20T01:00:00.000Z",
    updatedAt: "2026-11-20T01:00:00.000Z",
    errorText: "Type error: Type 'string' is not assignable to type 'number'.",
    cause: "引数の型が違った",
    fix: "Number() で変換した",
    ...overrides,
  };
}

export function devNote(overrides: Partial<DevNote> = {}): DevNote {
  return {
    id: "d1",
    type: "dev",
    title: "一覧画面",
    date: "2026-11-21",
    createdAt: "2026-11-21T01:00:00.000Z",
    updatedAt: "2026-11-21T01:00:00.000Z",
    done: "一覧を作った",
    decided: "新しい順に並べる",
    remaining: "検索を作る",
    remainingDone: false,
    ...overrides,
  };
}

export function learnNote(overrides: Partial<LearnNote> = {}): LearnNote {
  return {
    id: "l1",
    type: "learn",
    title: "useSyncExternalStore",
    date: "2026-11-22",
    createdAt: "2026-11-22T01:00:00.000Z",
    updatedAt: "2026-11-22T01:00:00.000Z",
    body: "getSnapshot は毎回同じ値を返す",
    ...overrides,
  };
}

export function notesData(...notes: NotesData["notes"]): NotesData {
  return { schemaVersion: 1, notes };
}

export function draft(overrides: Partial<NoteDraft> = {}): NoteDraft {
  return { ...emptyDraft(overrides.type ?? "error"), title: "タイトル", errorText: "エラー文", ...overrides };
}
