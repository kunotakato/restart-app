import { diffDays, isValidDayKey } from "@/lib/dates";
import { countCodePoints } from "@/lib/records";
import type { Note, NoteDraft, NotesData, NoteTextField, NoteType } from "@/types/notes";
import type { DayKey } from "@/types/restart";

export const NOTE_TITLE_MAX = 80;
export const NOTE_TEXT_MAX = 5000;

export const NOTE_TYPES: readonly NoteType[] = ["error", "dev", "learn"];

/** 種類ごとの本文の項目（表示順）。先頭が必須項目 */
export const NOTE_TEXT_FIELDS: Record<NoteType, readonly NoteTextField[]> = {
  error: ["errorText", "cause", "fix"],
  dev: ["done", "decided", "remaining"],
  learn: ["body"],
};

export const REQUIRED_TEXT_FIELD: Record<NoteType, NoteTextField> = {
  error: "errorText",
  dev: "done",
  learn: "body",
};

export const EMPTY_NOTES: NotesData = { schemaVersion: 1, notes: [] };

/** 空白（全角スペース・改行を含む）だけなら空とみなす */
export function isBlank(value: string): boolean {
  return value.trim().length === 0;
}

// ---- 入力フォーム ----

export function emptyDraft(type: NoteType = "error"): NoteDraft {
  return {
    type,
    title: "",
    date: null,
    remainingDone: false,
    errorText: "",
    cause: "",
    fix: "",
    done: "",
    decided: "",
    remaining: "",
    body: "",
  };
}

/** 編集用のフォーム内容。日付は記録の日付で固定する（今日には追従しない） */
export function draftFromNote(note: Note): NoteDraft {
  const draft: NoteDraft = { ...emptyDraft(note.type), title: note.title, date: note.date };
  switch (note.type) {
    case "error":
      return { ...draft, errorText: note.errorText, cause: note.cause, fix: note.fix };
    case "dev":
      return {
        ...draft,
        done: note.done,
        decided: note.decided,
        remaining: note.remaining,
        remainingDone: note.remainingDone,
      };
    case "learn":
      return { ...draft, body: note.body };
  }
}

/** 本文を1項目変える。「残った事」を書き換えたら完了のチェックを外す（付け直しは可能） */
export function setDraftText(draft: NoteDraft, field: NoteTextField, value: string): NoteDraft {
  const next = { ...draft, [field]: value };
  if (field === "remaining" && value !== draft.remaining) next.remainingDone = false;
  return next;
}

/** フォームに表示する日付。本人が変えていなければ今日 */
export function effectiveDate(draft: NoteDraft, today: DayKey): DayKey {
  return draft.date ?? today;
}

// ---- 入力検証 ----

export type NoteFieldError = "empty" | "tooLong" | "invalidDate" | "futureDate";
export type NoteField = "title" | "date" | NoteTextField;
export type NoteErrors = Partial<Record<NoteField, NoteFieldError>>;

export type ValidNoteInput = {
  type: NoteType;
  title: string;
  date: DayKey;
  texts: Partial<Record<NoteTextField, string>>;
  remainingDone: boolean;
};

export function validateNoteTitle(input: string): { ok: true; title: string } | { ok: false; reason: "empty" | "tooLong" } {
  const title = input.trim();
  const length = countCodePoints(title);
  if (length === 0) return { ok: false, reason: "empty" };
  if (length > NOTE_TITLE_MAX) return { ok: false, reason: "tooLong" };
  return { ok: true, title };
}

/** 本文の検証。必須かどうかは空白を除いて判定し、値（字下げなど）はそのまま保存する */
export function validateNoteText(value: string, required: boolean): NoteFieldError | null {
  if (required && isBlank(value)) return "empty";
  if (countCodePoints(value) > NOTE_TEXT_MAX) return "tooLong";
  return null;
}

/**
 * フォームの内容を検証する。today は操作直前に取り直した今日。
 * 未来の日付は入力時だけ拒否する。編集で日付を変えていない（originalDate と同じ）場合は保持する。
 */
export function validateDraft(
  draft: NoteDraft,
  today: DayKey,
  originalDate: DayKey | null = null,
): { ok: true; value: ValidNoteInput } | { ok: false; errors: NoteErrors } {
  const errors: NoteErrors = {};

  const title = validateNoteTitle(draft.title);
  if (!title.ok) errors.title = title.reason;

  const date = effectiveDate(draft, today);
  if (!isValidDayKey(date)) errors.date = "invalidDate";
  else if (diffDays(today, date) > 0 && date !== originalDate) errors.date = "futureDate";

  const texts: Partial<Record<NoteTextField, string>> = {};
  for (const field of NOTE_TEXT_FIELDS[draft.type]) {
    const error = validateNoteText(draft[field], field === REQUIRED_TEXT_FIELD[draft.type]);
    if (error) errors[field] = error;
    texts[field] = draft[field];
  }

  if (Object.keys(errors).length > 0 || !title.ok) return { ok: false, errors };
  return {
    ok: true,
    value: {
      type: draft.type,
      title: title.title,
      date,
      texts,
      remainingDone: draft.type === "dev" && !isBlank(draft.remaining) && draft.remainingDone,
    },
  };
}

function buildNote(input: ValidNoteInput, meta: { id: string; createdAt: string; updatedAt: string }): Note {
  // 項目の並びは読み込み時（lib/notes-storage.ts）と同じにする（保存文字列が無用に変わらないように）
  const base = { id: meta.id, title: input.title, date: input.date, createdAt: meta.createdAt, updatedAt: meta.updatedAt };
  const t = (field: NoteTextField) => input.texts[field] ?? "";
  switch (input.type) {
    case "error":
      return { ...base, type: "error", errorText: t("errorText"), cause: t("cause"), fix: t("fix") };
    case "dev":
      return {
        ...base,
        type: "dev",
        done: t("done"),
        decided: t("decided"),
        remaining: t("remaining"),
        remainingDone: input.remainingDone,
      };
    case "learn":
      return { ...base, type: "learn", body: t("body") };
  }
}

export function createNote(input: ValidNoteInput, id: string, nowIso: string): Note {
  return buildNote(input, { id, createdAt: nowIso, updatedAt: nowIso });
}

/** 編集。id・作成日時・種類は変えない */
export function editNote(note: Note, input: ValidNoteInput, nowIso: string): Note {
  return buildNote({ ...input, type: note.type }, { id: note.id, createdAt: note.createdAt, updatedAt: nowIso });
}

// ---- 一覧の操作（元のデータは変更しない） ----

/** 新しい記録は先頭に置く（同じ日付・同じ作成日時でも新しい方が先になる） */
export function addNote(data: NotesData, note: Note): NotesData {
  return { ...data, notes: [note, ...data.notes] };
}

export function replaceNote(data: NotesData, note: Note): NotesData {
  return { ...data, notes: data.notes.map((n) => (n.id === note.id ? note : n)) };
}

export function removeNote(data: NotesData, id: string): NotesData {
  return { ...data, notes: data.notes.filter((n) => n.id !== id) };
}

function timeOf(iso: string): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

/** date の降順、同じ日なら createdAt の降順。どちらも同じなら元の並び（安定ソート） */
export function sortNotes(notes: readonly Note[]): Note[] {
  return [...notes].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return timeOf(b.createdAt) - timeOf(a.createdAt);
  });
}

/**
 * 記録の ID（UUID v4 形式）。crypto.randomUUID は https・localhost でしか使えないため、
 * IP アドレスでの実機確認でも使える getRandomValues で作る。
 */
export function newNoteId(fill: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
  const bytes = fill(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 記録の本文を、種類ごとの表示順で [項目, 値] の組にする */
export function noteTexts(note: Note): Array<[NoteTextField, string]> {
  switch (note.type) {
    case "error":
      return [
        ["errorText", note.errorText],
        ["cause", note.cause],
        ["fix", note.fix],
      ];
    case "dev":
      return [
        ["done", note.done],
        ["decided", note.decided],
        ["remaining", note.remaining],
      ];
    case "learn":
      return [["body", note.body]];
  }
}
