import {
  addNote,
  createNote,
  editNote,
  removeNote,
  replaceNote,
  validateDraft,
  type NoteErrors,
} from "@/lib/notes";
import { saveNotesData, type NotesSaveResult } from "@/lib/notes-storage";
import { completeRemaining } from "@/lib/resume";
import type { StorageLike } from "@/lib/storage";
import type { NoteDraft, NotesData } from "@/types/notes";
import type { DayKey } from "@/types/restart";

export type NoteOutcome =
  | { kind: "saved" }
  | { kind: "saveFailed" }
  | { kind: "conflict" }
  | { kind: "invalid"; errors: NoteErrors };

function fromSave(result: NotesSaveResult): NoteOutcome {
  if (result.ok) return { kind: "saved" };
  return result.reason === "conflict" ? { kind: "conflict" } : { kind: "saveFailed" };
}

type SaveContext = {
  /** 表示中のデータと、その元になった保存文字列（キーがなければ null） */
  data: NotesData;
  raw: string | null;
  getStorage: () => StorageLike;
};

/** 登録。today は操作直前に取り直した今日。入力内容は呼び出し側が保持し、成功したときだけ消す */
export function performAddNote(
  params: SaveContext & { draft: NoteDraft; today: DayKey; nowIso: string; id: string },
): NoteOutcome {
  const { data, raw, getStorage, draft, today, nowIso, id } = params;
  const valid = validateDraft(draft, today);
  if (!valid.ok) return { kind: "invalid", errors: valid.errors };
  return fromSave(saveNotesData(getStorage, addNote(data, createNote(valid.value, id, nowIso)), raw));
}

/** 編集。種類は変えない。対象が表示中のデータにない場合は別タブの変更として扱う */
export function performEditNote(
  params: SaveContext & { id: string; draft: NoteDraft; today: DayKey; nowIso: string },
): NoteOutcome {
  const { data, raw, getStorage, id, draft, today, nowIso } = params;
  const note = data.notes.find((n) => n.id === id);
  if (!note) return { kind: "conflict" };
  const valid = validateDraft({ ...draft, type: note.type }, today, note.date);
  if (!valid.ok) return { kind: "invalid", errors: valid.errors };
  return fromSave(saveNotesData(getStorage, replaceNote(data, editNote(note, valid.value, nowIso)), raw));
}

/** 削除。確認は画面側で済ませてから呼ぶ */
export function performDeleteNote(params: SaveContext & { id: string }): NoteOutcome {
  const { data, raw, getStorage, id } = params;
  if (!data.notes.some((n) => n.id === id)) return { kind: "conflict" };
  return fromSave(saveNotesData(getStorage, removeNote(data, id), raw));
}

/**
 * 再開カードの「完了」。対象が表示中のデータにない、または既に完了・書き換え済みなら、
 * 別タブの変更として扱い保存しない（表示中の「残った事」と違うものを完了にしない）。
 */
export function performCompleteRemaining(
  params: SaveContext & { id: string; remaining: string; nowIso: string },
): NoteOutcome {
  const { data, raw, getStorage, id, remaining, nowIso } = params;
  const note = data.notes.find((n) => n.id === id);
  if (!note || note.type !== "dev" || note.remainingDone || note.remaining !== remaining) return { kind: "conflict" };
  return fromSave(saveNotesData(getStorage, replaceNote(data, completeRemaining(note, nowIso)), raw));
}
