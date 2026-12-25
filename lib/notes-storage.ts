import { isValidDayKey } from "@/lib/dates";
import { NOTE_TEXT_FIELDS, REQUIRED_TEXT_FIELD, validateNoteText, validateNoteTitle } from "@/lib/notes";
import type { StorageLike } from "@/lib/storage";
import type { Note, NotesData, NoteTextField, NoteType } from "@/types/notes";

/**
 * ノートの保存。習慣（restart:v1、lib/storage.ts）とはキー・検証・更新通知をすべて分け、
 * 片方が壊れても、もう片方は動くようにする。
 */
export const NOTES_STORAGE_KEY = "restart:notes:v1";

/** getSnapshot が返す値。文字列・null・下の2つの固定値だけ（毎回同じ値なので再描画が止まる） */
export const NOTES_READ_ERROR = Symbol("restart:notes:readError");
export const NOTES_LOADING = Symbol("restart:notes:loading");
export type NotesSnapshot = string | null | typeof NOTES_READ_ERROR | typeof NOTES_LOADING;

export type NotesLoadErrorReason = "readFailed" | "invalidJson" | "invalidShape" | "unsupportedVersion";

export type NotesLoadState =
  | { status: "loading" }
  /** キーなし（まだ1件も保存していない）。正常な状態 */
  | { status: "empty" }
  | { status: "ready"; data: NotesData; raw: string }
  | { status: "error"; reason: NotesLoadErrorReason };

export type NotesSaveResult = { ok: true; raw: string } | { ok: false; reason: "conflict" | "writeFailed" };

// ---- 検証（純粋関数） ----

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function isIsoString(value: unknown): value is string {
  return typeof value === "string" && ISO_PATTERN.test(value) && !Number.isNaN(Date.parse(value));
}

function isNoteType(value: unknown): value is NoteType {
  return value === "error" || value === "dev" || value === "learn";
}

/** 1件の検証。余分な項目は無視し、必要な項目だけで作り直す。未来の日付は保持する */
function parseNote(value: unknown): Note | null {
  if (!isPlainObject(value) || !isNoteType(value.type)) return null;
  if (typeof value.id !== "string" || value.id.length === 0 || value.id.length > 100) return null;
  if (typeof value.title !== "string") return null;
  const title = validateNoteTitle(value.title);
  if (!title.ok || !isValidDayKey(value.date)) return null;
  if (!isIsoString(value.createdAt) || !isIsoString(value.updatedAt)) return null;

  const type = value.type;
  const texts = {} as Record<NoteTextField, string>;
  for (const field of NOTE_TEXT_FIELDS[type]) {
    const text = value[field];
    if (typeof text !== "string" || validateNoteText(text, field === REQUIRED_TEXT_FIELD[type]) !== null) return null;
    texts[field] = text;
  }

  const base = {
    id: value.id,
    title: title.title,
    date: value.date,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
  switch (type) {
    case "error":
      return { ...base, type, errorText: texts.errorText, cause: texts.cause, fix: texts.fix };
    case "dev":
      if (typeof value.remainingDone !== "boolean") return null;
      return {
        ...base,
        type,
        done: texts.done,
        decided: texts.decided,
        remaining: texts.remaining,
        remainingDone: value.remainingDone,
      };
    case "learn":
      return { ...base, type, body: texts.body };
  }
}

/** 保存文字列（またはバックアップの notes 部分）を検証する。1件でも不正なら全体をエラーにする（自動で消さない） */
export function parseNotesValue(
  value: unknown,
): { ok: true; data: NotesData } | { ok: false; reason: Exclude<NotesLoadErrorReason, "readFailed" | "invalidJson"> } {
  if (!isPlainObject(value)) return { ok: false, reason: "invalidShape" };
  if (value.schemaVersion !== 1) {
    return { ok: false, reason: typeof value.schemaVersion === "number" ? "unsupportedVersion" : "invalidShape" };
  }
  if (!Array.isArray(value.notes)) return { ok: false, reason: "invalidShape" };
  const notes: Note[] = [];
  const ids = new Set<string>();
  for (const item of value.notes) {
    const note = parseNote(item);
    if (!note || ids.has(note.id)) return { ok: false, reason: "invalidShape" };
    ids.add(note.id);
    notes.push(note);
  }
  return { ok: true, data: { schemaVersion: 1, notes } };
}

export function parseNotesData(
  raw: string,
): { ok: true; data: NotesData } | { ok: false; reason: Exclude<NotesLoadErrorReason, "readFailed"> } {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "invalidJson" };
  }
  return parseNotesValue(value);
}

export function interpretNotesSnapshot(snapshot: NotesSnapshot): NotesLoadState {
  if (snapshot === NOTES_LOADING) return { status: "loading" };
  if (snapshot === NOTES_READ_ERROR) return { status: "error", reason: "readFailed" };
  if (snapshot === null) return { status: "empty" };
  const parsed = parseNotesData(snapshot);
  if (!parsed.ok) return { status: "error", reason: parsed.reason };
  return { status: "ready", data: parsed.data, raw: snapshot };
}

export function readNotesSnapshot(getStorage: () => StorageLike): NotesSnapshot {
  try {
    return getStorage().getItem(NOTES_STORAGE_KEY);
  } catch {
    return NOTES_READ_ERROR;
  }
}

/**
 * 保存直前に読み直し、表示に使った文字列（expectedRaw）と違えば保存しない（別タブ変更の検出）。
 * 失敗時は何も書き込まない。restart:v1 には触れない。
 */
export function saveNotesData(
  getStorage: () => StorageLike,
  data: NotesData,
  expectedRaw: string | null,
): NotesSaveResult {
  let storage: StorageLike;
  let current: string | null;
  try {
    storage = getStorage();
    current = storage.getItem(NOTES_STORAGE_KEY);
  } catch {
    return { ok: false, reason: "writeFailed" };
  }
  if (current !== expectedRaw) return { ok: false, reason: "conflict" };

  const raw = JSON.stringify(data);
  try {
    storage.setItem(NOTES_STORAGE_KEY, raw);
  } catch {
    return { ok: false, reason: "writeFailed" };
  }
  return { ok: true, raw };
}

// ---- ブラウザとの接続（useSyncExternalStore 用） ----

export function getNotesStorage(): StorageLike {
  return window.localStorage;
}

const listeners = new Set<() => void>();

/** 同一タブでは storage イベントが発生しないため、保存成功後・再試行時に明示的に呼ぶ */
export function notifyNotesChanged(): void {
  for (const listener of listeners) listener();
}

export function subscribeNotes(onChange: () => void): () => void {
  listeners.add(onChange);
  const onStorage = (event: StorageEvent) => {
    if (event.key === NOTES_STORAGE_KEY || event.key === null) onChange();
  };
  const hasWindow = typeof window !== "undefined";
  if (hasWindow) window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    if (hasWindow) window.removeEventListener("storage", onStorage);
  };
}

export function getNotesSnapshot(): NotesSnapshot {
  return readNotesSnapshot(getNotesStorage);
}

export function getServerNotesSnapshot(): NotesSnapshot {
  return NOTES_LOADING;
}
